// Conversation log loader — JSONL, JSON, or plain `사용자:` / `캐릭터:` transcript.
import { readFileSync } from 'node:fs';

export class ConversationError extends Error {
  constructor(message, code = 'CONVERSATION_ERROR') {
    super(message);
    this.name = 'ConversationError';
    this.code = code;
  }
}

const USER_ROLES = new Set(['user', 'human', '사용자', '유저', '나', 'u', 'me']);
const CHARACTER_ROLES = new Set(['character', 'char', 'assistant', 'ai', 'bot', '캐릭터', 'c']);
const SYSTEM_ROLES = new Set(['system', '시스템', 'narrator', 'narration']);

export function normalizeRole(role) {
  const r = String(role ?? '').trim().toLowerCase();
  if (USER_ROLES.has(r)) return 'user';
  if (CHARACTER_ROLES.has(r)) return 'character';
  if (SYSTEM_ROLES.has(r)) return 'system';
  return null;
}

function extractText(entry) {
  const t = entry.text ?? entry.content ?? entry.message ?? entry.utterance;
  return typeof t === 'string' ? t : (t == null ? '' : String(t));
}

function extractTurn(entry) {
  const raw = entry.turn ?? entry.turnNo ?? entry.turn_no ?? entry.turnIndex ?? entry.index;
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

function buildConversation(messages, meta) {
  const charTurns = [];
  const all = [];
  let userCount = 0;
  let autoTurn = 0;
  messages.forEach((entry, i) => {
    if (!entry || typeof entry !== 'object') {
      throw new ConversationError(`${i + 1}번째 메시지가 객체가 아닙니다.`, 'CONVERSATION_FORMAT');
    }
    const role = normalizeRole(entry.role ?? entry.speaker ?? entry.from ?? entry.who);
    if (!role) {
      throw new ConversationError(`${i + 1}번째 메시지의 역할을 알 수 없습니다: '${entry.role ?? entry.speaker ?? ''}'`, 'CONVERSATION_ROLE');
    }
    if (role === 'system') return;
    const text = extractText(entry).trim();
    const explicitTurn = extractTurn(entry);
    if (role === 'user') {
      userCount++;
      all.push({ role, text, order: i, turn: explicitTurn });
      return;
    }
    const turn = explicitTurn ?? (autoTurn + 1);
    autoTurn = Math.max(autoTurn, turn);
    charTurns.push({ turn, text, order: i });
    all.push({ role, text, order: i, turn });
  });
  if (charTurns.length === 0) {
    throw new ConversationError('캐릭터 응답(character)이 한 턴도 없습니다.', 'NO_CHARACTER_TURNS');
  }
  return {
    source: meta.source || 'inline',
    format: meta.format || 'jsonl',
    turns: charTurns,
    userTurns: userCount,
    messages: all,
  };
}

export function parseConversationText(text, { source, format } = {}) {
  const src = String(text ?? '');
  const lines = src.split(/\r?\n/);
  const trimmed = src.trim();
  let fmt = format;
  if (!fmt) {
    const nonEmpty = lines.map((l) => l.trim()).filter(Boolean);
    const parsedLines = nonEmpty.map((l) => { try { return JSON.parse(l); } catch { return null; } });
    const allJsonObjects = nonEmpty.length > 0 && parsedLines.every((v) => v && typeof v === 'object' && !Array.isArray(v));
    if (allJsonObjects && nonEmpty.length > 1) fmt = 'jsonl';
    else if (trimmed.startsWith('[') || trimmed.startsWith('{')) fmt = 'json';
    else fmt = 'text';
  }
  if (fmt === 'jsonl') {
    const messages = [];
    lines.forEach((line, idx) => {
      const t = line.trim();
      if (!t || t.startsWith('#') || t.startsWith('//')) return;
      try {
        messages.push(JSON.parse(t));
      } catch (err) {
        throw new ConversationError(`${idx + 1}행 JSONL을 해석할 수 없습니다: ${err.message}`, 'CONVERSATION_JSONL');
      }
    });
    return buildConversation(messages, { source, format: 'jsonl' });
  }
  if (fmt === 'json') {
    let data;
    try {
      data = JSON.parse(trimmed);
    } catch (err) {
      throw new ConversationError(`JSON 대화 로그를 해석할 수 없습니다: ${err.message}`, 'CONVERSATION_JSON');
    }
    let messages;
    if (Array.isArray(data)) messages = data;
    else if (data && Array.isArray(data.turns)) messages = data.turns;
    else if (data && Array.isArray(data.messages)) messages = data.messages;
    else throw new ConversationError('JSON 대화 로그는 배열 또는 { turns | messages: [...] } 형태여야 합니다.', 'CONVERSATION_FORMAT');
    return buildConversation(messages, { source, format: 'json' });
  }
  // Plain transcript: `사용자: ...` / `캐릭터: ...` (also U:/C:/user:/character:)
  const speakerRe = /^\s*(?:\[|\*\*)?(사용자|유저|user|u|나|캐릭터|character|char|c|assistant|ai)(?:\]|\*\*)?\s*[:：]\s*(.*)$/i;
  const messages = [];
  let current = null;
  for (const line of lines) {
    const m = line.match(speakerRe);
    if (m) {
      const role = normalizeRole(m[1]);
      current = { role, text: m[2] };
      messages.push(current);
    } else if (current && line.trim() && !line.trim().startsWith('#')) {
      current.text += `\n${line.trim()}`;
    }
  }
  return buildConversation(messages, { source, format: 'text' });
}

export function loadConversation(path) {
  const text = readFileSync(path, 'utf8');
  const lower = path.toLowerCase();
  let format;
  if (lower.endsWith('.jsonl') || lower.endsWith('.ndjson')) format = 'jsonl';
  else if (lower.endsWith('.json')) format = 'json';
  else if (lower.endsWith('.txt') || lower.endsWith('.md')) format = 'text';
  try {
    return parseConversationText(text, { source: path, format });
  } catch (err) {
    if (err instanceof ConversationError) throw new ConversationError(`${path}: ${err.message}`, err.code);
    throw err;
  }
}
