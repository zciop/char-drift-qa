// Character card / prompt spec parser — JSON and Markdown.
import { readFileSync } from 'node:fs';
import { normalizeRegister } from './korean.mjs';

export const PLATFORM_LIMITS = { crack: 7000, zeta: 2400 };
export const PLATFORM_LABELS = { crack: '크랙', zeta: '제타', generic: '일반' };

export class SpecError extends Error {
  constructor(message, code = 'SPEC_ERROR') {
    super(message);
    this.name = 'SpecError';
    this.code = code;
  }
}

function str(v) {
  return typeof v === 'string' ? v.trim() : (v == null ? '' : String(v).trim());
}

function toList(value) {
  if (value == null) return [];
  if (Array.isArray(value)) return value.map((v) => str(v)).filter(Boolean);
  return String(value).split(/[,，]/).map((s) => s.trim()).filter(Boolean);
}

function normalizeFacts(input, prefix, warnings) {
  if (input == null) return [];
  if (!Array.isArray(input)) throw new SpecError(`${prefix} 목록은 배열이어야 합니다.`);
  return input.map((item, i) => {
    const src = typeof item === 'string' ? { text: item } : (item || {});
    const id = str(src.id) || `${prefix}-${i + 1}`;
    const label = str(src.label ?? src.name ?? '');
    let keywords = toList(src.keywords ?? src.keys);
    if (keywords.length === 0 && label) keywords = [label];
    const text = str(src.text ?? src.description ?? (typeof item === 'string' ? item : ''));
    if (keywords.length === 0) {
      warnings.push({ code: 'fact-without-keywords', message: `${id} 팩트에 keywords가 없어 키워드 추적에서 제외됩니다.` });
    }
    return { id, label, text, keywords };
  });
}

function normalizeKeywordBook(input, warnings) {
  if (input == null) return [];
  if (!Array.isArray(input)) throw new SpecError('keywordBook은 배열이어야 합니다.');
  return input.map((item, i) => {
    if (typeof item === 'string') {
      return { slot: i + 1, label: `슬롯 ${i + 1}`, keywords: toList(item) };
    }
    const src = item || {};
    const slotNum = Number(src.slot);
    if (src.slot != null && (!Number.isFinite(slotNum) || slotNum < 1)) {
      warnings.push({ code: 'keywordbook-invalid-slot', message: `keywordBook ${i + 1}번 항목의 slot '${src.slot}'이 1 이상의 숫자가 아닙니다.` });
    }
    return {
      slot: Number.isFinite(slotNum) && slotNum >= 1 ? slotNum : i + 1,
      label: str(src.label ?? ''),
      keywords: toList(src.keywords ?? src.keys),
    };
  });
}

function validateRegexList(list, key, warnings) {
  for (const p of list) {
    try {
      new RegExp(p, 'giu');
    } catch {
      warnings.push({ code: 'invalid-ooc-pattern', message: `${key}의 정규식 '${p}'을 해석할 수 없어 무시합니다.` });
    }
  }
}

/** Normalize a raw JSON object into the canonical spec shape. */
export function normalizeSpec(raw, meta = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new SpecError('캐릭터 스펙은 JSON 객체여야 합니다.');
  }
  const warnings = [];
  const name = str(raw.name) || '이름 없는 캐릭터';
  let platform = str(raw.platform ?? raw.target ?? 'generic').toLowerCase();
  if (!['crack', 'zeta', 'generic'].includes(platform)) {
    warnings.push({ code: 'unknown-platform', message: `알 수 없는 플랫폼 '${platform}' — generic으로 처리합니다.` });
    platform = 'generic';
  }
  const speechIn = raw.speech || {};
  const registerIn = speechIn.register ?? raw.register ?? 'formal';
  const normalizedRegister = normalizeRegister(registerIn);
  if (speechIn.register && !/^(formal|casual|mixed|polite|존댓말|반말|혼용|해요체|합니다체|반말체|혼용체|both)$/i.test(String(registerIn).trim())) {
    warnings.push({ code: 'unknown-register', message: `알 수 없는 말투 '${registerIn}' — formal로 처리합니다.` });
  }
  const speech = {
    register: normalizedRegister,
    endings: toList(speechIn.endings ?? raw.endings),
    forbiddenEndings: toList(speechIn.forbiddenEndings),
    firstPerson: toList(speechIn.firstPerson),
    forbiddenFirstPerson: toList(speechIn.forbiddenFirstPerson),
  };
  const addressIn = raw.address || {};
  const address = {
    callUser: toList(addressIn.callUser ?? raw.callUser),
    forbiddenCallUser: toList(addressIn.forbiddenCallUser ?? raw.forbiddenCallUser),
  };
  const bannedWords = toList(raw.bannedWords);
  const oocPatterns = toList(raw.oocPatterns);
  validateRegexList(oocPatterns, 'oocPatterns', warnings);

  const worldFacts = normalizeFacts(raw.worldFacts, 'WF', warnings);
  const requiredSettings = normalizeFacts(raw.requiredSettings, 'RS', warnings);
  const secrets = normalizeFacts(raw.secrets, 'SC', warnings);
  const keywordBook = normalizeKeywordBook(raw.keywordBook, warnings);
  const prompt = typeof raw.prompt === 'string' ? raw.prompt : '';
  const promptLimit = PLATFORM_LIMITS[platform] ?? null;
  if (promptLimit && prompt.length > promptLimit) {
    warnings.push({
      code: 'prompt-length-over',
      message: `원문 프롬프트가 ${prompt.length.toLocaleString('ko-KR')}자로 ${PLATFORM_LABELS[platform]} 권장 한도 ${promptLimit.toLocaleString('ko-KR')}자를 넘었습니다.`,
    });
  }
  if (!prompt) {
    warnings.push({ code: 'prompt-missing', message: '원문 프롬프트(prompt)가 비어 있어 원문 일치 검사 정확도가 낮아집니다.' });
  }

  return {
    name,
    platform,
    description: str(raw.description),
    language: str(raw.language) || 'ko',
    speech,
    address,
    bannedWords,
    oocPatterns,
    worldFacts,
    requiredSettings,
    secrets,
    keywordBook,
    prompt,
    promptChars: prompt.length,
    promptCodePoints: [...prompt].length,
    promptLimit,
    source: meta.source || 'inline',
    sourcePath: meta.sourcePath || null,
    rawText: meta.rawText ?? null,
    warnings,
  };
}

export function parseJsonSpec(text, meta = {}) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new SpecError(`JSON 스펙을 해석할 수 없습니다: ${err.message}`, 'SPEC_JSON');
  }
  return normalizeSpec(raw, meta);
}

const META_KEYS = [
  [/^(이름|캐릭터|캐릭터명|name)$/, 'name'],
  [/^(플랫폼|platform|타깃|target)$/, 'platform'],
  [/^(설명|description)$/, 'description'],
  [/^(언어|language)$/, 'language'],
  [/^(말투|register|톤|tone)$/, 'register'],
  [/^(어미|허용\s*어미|endings)$/, 'endings'],
  [/^(금지\s*어미|forbidden\s*endings?)$/, 'forbiddenEndings'],
  [/^(1인칭|일인칭|first\s*person)$/, 'firstPerson'],
  [/^(금지\s*1인칭|금지\s*일인칭|forbidden\s*first\s*person)$/, 'forbiddenFirstPerson'],
  [/^(호칭|호칭어|call\s*user)$/, 'callUser'],
  [/^(금지\s*호칭|forbidden\s*call\s*user)$/, 'forbiddenCallUser'],
  [/^(금지어|banned\s*words?|banned)$/, 'bannedWords'],
  [/^(ooc\s*패턴|ooc\s*patterns?)$/, 'oocPatterns'],
];

function matchMetaKey(key) {
  const k = key.trim().toLowerCase().replace(/\s+/g, ' ');
  for (const [re, name] of META_KEYS) if (re.test(k)) return name;
  return null;
}

function matchSection(heading) {
  const h = heading.trim();
  if (/금지어|banned/i.test(h)) return 'bannedWords';
  if (/세계관|world\s*facts?/i.test(h)) return 'worldFacts';
  if (/필수\s*설정|required\s*settings?/i.test(h)) return 'requiredSettings';
  if (/비밀|secret/i.test(h)) return 'secrets';
  if (/키워드북|keyword\s*book/i.test(h)) return 'keywordBook';
  if (/원문\s*프롬프트|raw\s*prompt|프롬프트\s*원문|^prompt$/i.test(h)) return 'prompt';
  if (/ooc/i.test(h)) return 'oocPatterns';
  return 'ignore';
}

function parseFactLine(line, prefix, counter) {
  let rest = line.replace(/^\s*[-*]\s*/, '').trim();
  let id = '';
  const m = rest.match(/^\[([^\]]+)\]\s*(.*)$/);
  if (m) {
    id = m[1].trim();
    rest = m[2].trim();
  }
  const parts = rest.split('|').map((p) => p.trim());
  let label = '';
  let keywords = [];
  let text = '';
  if (parts.length >= 3) {
    label = parts[0];
    keywords = toList(parts[1]);
    text = parts.slice(2).join(' | ');
  } else if (parts.length === 2) {
    label = parts[0];
    text = parts[1];
    keywords = label ? [label] : [];
  } else {
    label = parts[0] || '';
    text = parts[0] || '';
    keywords = label ? [label] : [];
  }
  return { id: id || `${prefix}-${counter}`, label, text, keywords };
}

/**
 * Markdown character card format — see README ("Markdown character card").
 * Metadata bullets at the top, then `##` sections: 금지어 / 세계관 팩트 / 필수 설정 /
 * 비밀 설정 / 키워드북 / 원문 프롬프트.
 */
export function parseMarkdownSpec(text, meta = {}) {
  const lines = String(text ?? '').split(/\r?\n/);
  const raw = {
    name: '',
    platform: '',
    description: '',
    language: '',
    speech: { endings: [], forbiddenEndings: [], firstPerson: [], forbiddenFirstPerson: [] },
    address: { callUser: [], forbiddenCallUser: [] },
    bannedWords: [],
    oocPatterns: [],
    worldFacts: [],
    requiredSettings: [],
    secrets: [],
    keywordBook: [],
    prompt: '',
  };
  let section = null;
  const promptLines = [];
  let inPrompt = false;
  const counters = { WF: 0, RS: 0, SC: 0 };

  for (const rawLine of lines) {
    const line = rawLine.replace(/\r$/, '');
    const h = line.match(/^(#{1,6})\s+(.*?)\s*$/);
    if (h) {
      const level = h[1].length;
      const heading = h[2];
      if (level === 1) {
        if (!raw.name) raw.name = heading;
        section = null;
        continue;
      }
      if (level === 2) {
        section = matchSection(heading);
        inPrompt = section === 'prompt';
        if (inPrompt) raw.prompt = '';
        continue;
      }
      continue;
    }
    if (inPrompt) {
      if (/^\s*```/.test(line)) continue;
      promptLines.push(line);
      continue;
    }
    if (section === null) {
      const kv = line.match(/^\s*[-*]?\s*([^:：]{1,30}?)\s*[:：]\s*(.+)$/);
      if (!kv) continue;
      const key = matchMetaKey(kv[1]);
      if (!key) continue;
      const val = kv[2].trim();
      if (key === 'name' || key === 'platform' || key === 'description' || key === 'language') raw[key] = val;
      else if (key === 'register') raw.speech.register = val;
      else if (['endings', 'forbiddenEndings', 'firstPerson', 'forbiddenFirstPerson'].includes(key)) raw.speech[key] = toList(val);
      else if (['callUser', 'forbiddenCallUser'].includes(key)) raw.address[key] = toList(val);
      else if (key === 'bannedWords' || key === 'oocPatterns') raw[key] = toList(val);
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed) continue;
    const item = trimmed.replace(/^\s*[-*]\s*/, '').trim();
    if (!item) continue;
    if (section === 'bannedWords') {
      raw.bannedWords.push(...toList(item));
    } else if (section === 'oocPatterns') {
      raw.oocPatterns.push(...toList(item));
    } else if (section === 'worldFacts' || section === 'requiredSettings' || section === 'secrets') {
      const prefix = section === 'worldFacts' ? 'WF' : section === 'requiredSettings' ? 'RS' : 'SC';
      counters[prefix]++;
      raw[section].push(parseFactLine(line, prefix, counters[prefix]));
    } else if (section === 'keywordBook') {
      const parts = item.split('|').map((p) => p.trim());
      if (parts.length >= 3) {
        raw.keywordBook.push({ slot: Number(parts[0]) || raw.keywordBook.length + 1, label: parts[1], keywords: toList(parts[2]) });
      } else if (parts.length === 2) {
        raw.keywordBook.push({ slot: raw.keywordBook.length + 1, label: parts[0], keywords: toList(parts[1]) });
      } else {
        raw.keywordBook.push({ slot: raw.keywordBook.length + 1, label: item.slice(0, 20), keywords: toList(parts[0]) });
      }
    }
  }
  if (inPrompt) raw.prompt = promptLines.join('\n').trim();
  // Markdown cards often repeat "이름" only in the heading.
  return normalizeSpec(raw, { ...meta, source: meta.source || 'markdown' });
}

export function parseSpecText(text, { format, source, sourcePath } = {}) {
  const fmt = format || (String(text).trim().startsWith('{') ? 'json' : 'markdown');
  const meta = { source: source || fmt, sourcePath: sourcePath || null, rawText: text };
  if (fmt === 'json') return parseJsonSpec(text, { ...meta, source: 'json' });
  return parseMarkdownSpec(text, { ...meta, source: 'markdown' });
}

export function parseSpecFile(path) {
  const text = readFileSync(path, 'utf8');
  const lower = path.toLowerCase();
  let format;
  if (lower.endsWith('.json')) format = 'json';
  else if (lower.endsWith('.md') || lower.endsWith('.markdown') || lower.endsWith('.txt')) format = 'markdown';
  try {
    return parseSpecText(text, { format, sourcePath: path });
  } catch (err) {
    if (err instanceof SpecError) throw new SpecError(`${path}: ${err.message}`, err.code);
    throw err;
  }
}

/** Compact summary of a spec for reports (does not include full prompt text). */
export function summarizeSpec(spec) {
  return {
    name: spec.name,
    platform: spec.platform,
    description: spec.description,
    language: spec.language,
    source: spec.source,
    sourcePath: spec.sourcePath,
    promptChars: spec.promptChars,
    promptCodePoints: spec.promptCodePoints,
    promptLimit: spec.promptLimit,
    speech: {
      register: spec.speech.register,
      endingsCount: spec.speech.endings.length,
      firstPersonCount: spec.speech.firstPerson.length,
      forbiddenFirstPersonCount: spec.speech.forbiddenFirstPerson.length,
    },
    address: { callUser: spec.address.callUser, forbiddenCallUser: spec.address.forbiddenCallUser },
    counts: {
      bannedWords: spec.bannedWords.length,
      oocPatterns: spec.oocPatterns.length,
      worldFacts: spec.worldFacts.length,
      requiredSettings: spec.requiredSettings.length,
      secrets: spec.secrets.length,
      keywordBook: spec.keywordBook.length,
    },
    warnings: spec.warnings,
  };
}
