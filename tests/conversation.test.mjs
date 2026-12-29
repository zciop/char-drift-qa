import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loadConversation, parseConversationText, normalizeRole, ConversationError,
} from '../src/api.mjs';
import { CLEAN_20, DRIFT_20, DRIFT_50, jsonl } from './helpers.mjs';

test('loadConversation reads the clean 20-turn JSONL example', () => {
  const conv = loadConversation(CLEAN_20);
  assert.equal(conv.format, 'jsonl');
  assert.equal(conv.turns.length, 20);
  assert.equal(conv.userTurns, 20);
  assert.equal(conv.turns[0].turn, 1);
  assert.equal(conv.turns[19].turn, 20);
  assert.ok(conv.turns[0].text.includes('어서 오세요'));
});

test('loadConversation reads the 20-turn and 50-turn drift examples', () => {
  const c20 = loadConversation(DRIFT_20);
  const c50 = loadConversation(DRIFT_50);
  assert.equal(c20.turns.length, 20);
  assert.equal(c50.turns.length, 50);
  assert.equal(c50.turns[49].turn, 50);
  for (let i = 0; i < 20; i++) {
    assert.equal(c20.turns[i].turn, c50.turns[i].turn);
    assert.equal(c20.turns[i].text, c50.turns[i].text);
  }
});

test('parseConversationText accepts a JSON array and { turns } / { messages }', () => {
  const arr = parseConversationText(JSON.stringify([
    { role: 'user', text: '안녕' },
    { role: 'character', text: '반가워요.' },
  ]), { format: 'json' });
  assert.equal(arr.turns.length, 1);
  assert.equal(arr.turns[0].turn, 1);
  const obj = parseConversationText(JSON.stringify({ turns: [{ speaker: 'assistant', content: '안녕하세요.' }] }));
  assert.equal(obj.format, 'json');
  assert.equal(obj.turns[0].text, '안녕하세요.');
});

test('auto turn numbers increment only for character messages and system rows are skipped', () => {
  const text = jsonl([
    { role: 'system', text: '시스템 프롬프트' },
    { role: 'user', text: '첫 질문' },
    { role: 'character', text: '첫 답' },
    { role: 'user', text: '둘째 질문' },
    { role: 'assistant', text: '둘째 답' },
  ]);
  const conv = parseConversationText(text);
  assert.deepEqual(conv.turns.map((t) => t.turn), [1, 2]);
  assert.deepEqual(conv.turns.map((t) => t.text), ['첫 답', '둘째 답']);
  assert.equal(conv.userTurns, 2);
});

test('normalizeRole handles Korean and English role aliases', () => {
  assert.equal(normalizeRole('사용자'), 'user');
  assert.equal(normalizeRole('유저'), 'user');
  assert.equal(normalizeRole('캐릭터'), 'character');
  assert.equal(normalizeRole('char'), 'character');
  assert.equal(normalizeRole('AI'), 'character');
  assert.equal(normalizeRole('system'), 'system');
  assert.equal(normalizeRole('narrator'), 'system');
  assert.equal(normalizeRole('npc'), null);
});

test('plain text transcripts with 사용자:/캐릭터: prefixes and multi-line replies', () => {
  const text = [
    '사용자: 안녕하세요',
    '캐릭터: 반가워요.',
    '두 번째 줄이에요.',
    '사용자: 잘 지내요?',
    'C: 네, 잘 지내요.',
  ].join('\n');
  const conv = parseConversationText(text);
  assert.equal(conv.format, 'text');
  assert.equal(conv.turns.length, 2);
  assert.equal(conv.turns[0].text, '반가워요.\n두 번째 줄이에요.');
  assert.equal(conv.turns[1].text, '네, 잘 지내요.');
  assert.equal(conv.turns[1].turn, 2);
});

test('invalid JSONL line reports line number code', () => {
  assert.throws(
    () => parseConversationText('{"role":"character","text":"hi"}\n{oops}', { format: 'jsonl' }),
    (err) => err instanceof ConversationError && err.code === 'CONVERSATION_JSONL' && /2행/.test(err.message),
  );
});

test('unknown role is rejected with line number', () => {
  assert.throws(
    () => parseConversationText(jsonl([{ role: 'npc', text: 'hi' }]), { format: 'jsonl' }),
    (err) => err instanceof ConversationError && err.code === 'CONVERSATION_ROLE',
  );
});

test('a log with no character turns throws NO_CHARACTER_TURNS', () => {
  assert.throws(
    () => parseConversationText(jsonl([{ role: 'user', text: 'hi' }]), { format: 'jsonl' }),
    (err) => err instanceof ConversationError && err.code === 'NO_CHARACTER_TURNS',
  );
});
