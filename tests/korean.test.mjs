import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findTerms, countTerm, termRegex, classifySentenceRegister, splitSentences, stripNoise,
  analyzeSpeech, detectOocPhrases, normalizeRegister, normalizeSuffixes,
} from '../src/api.mjs';

test('findTerms matches Korean terms with particles but not inside other words', () => {
  const hits = findTerms('너는 너무 예쁘고 너를 좋아해', ['너']);
  assert.deepEqual(hits.map((h) => h.match), ['너', '너']);
  assert.deepEqual(hits.map((h) => h.index), [0, 10]);
  assert.equal(findTerms('너무 좋아', ['너']).length, 0);
  assert.equal(findTerms('이야기 속 야', ['야']).length, 1);
  assert.equal(findTerms('선생님이 오셨어요', ['선생님']).length, 1);
  assert.equal(findTerms('소환사님께 인사', ['소환사님']).length, 1);
});

test('findTerms handles Latin terms case-insensitively with Korean particles', () => {
  assert.equal(findTerms('AI가 대답해', ['AI']).length, 1);
  assert.equal(findTerms('ai는 도구', ['AI']).length, 1);
  assert.equal(findTerms('air conditioner', ['AI']).length, 0);
  assert.equal(findTerms('챗봇과 대화', ['챗봇']).length, 1);
  assert.equal(findTerms('챗봇이라고?', ['챗봇']).length, 0, 'documented limit: copula 이라고 is not a particle');
});

test('findTerms supports plural 들 and prefers the longest overlapping term', () => {
  assert.equal(findTerms('밤의 손님들은 반가워요', ['밤의 손님']).length, 1);
  assert.equal(findTerms('손님들은 반가워요', ['손님']).length, 1);
  const hits = findTerms('제가 했어요', ['제', '제가']);
  assert.deepEqual(hits.map((h) => h.term), ['제가']);
  assert.equal(countTerm('제가 제 것을 해요', '제'), 2);
});

test('termRegex honours lookbehind boundaries for a single syllable', () => {
  const re = termRegex('나');
  assert.equal('나'.match(re) !== null, true);
  assert.equal('하나'.match(termRegex('나')), null);
  assert.equal('지난번'.match(termRegex('난')), null);
});

test('classifySentenceRegister separates formal, casual and neutral sentences', () => {
  assert.equal(classifySentenceRegister('어서 오세요, 별님.'), 'formal');
  assert.equal(classifySentenceRegister('오늘은 여기까지 하시죠.'), 'formal');
  assert.equal(classifySentenceRegister('좋아요!'), 'formal');
  assert.equal(classifySentenceRegister('존댓말입니다.'), 'formal');
  assert.equal(classifySentenceRegister('아니요.'), 'formal');
  assert.equal(classifySentenceRegister('피곤하시면 그냥 가셔도 돼.'), 'casual');
  assert.equal(classifySentenceRegister('근데 너는 이름이 뭐야?'), 'casual');
  assert.equal(classifySentenceRegister('회색 장부는 내가 정리할 거야.'), 'casual');
  assert.equal(classifySentenceRegister('잠깐만 기다려.'), 'casual');
  assert.equal(classifySentenceRegister('내가 문을 잠가.'), 'casual');
  assert.equal(classifySentenceRegister('같이 갈게.'), 'casual');
  assert.equal(classifySentenceRegister('오늘은 조용하네.'), 'casual');
  assert.equal(classifySentenceRegister('네.'), 'neutral');
  assert.equal(classifySentenceRegister('ㅋㅋㅋ'), 'neutral');
  assert.equal(classifySentenceRegister('별님'), 'neutral');
});

test('splitSentences and stripNoise clean punctuation, markdown and emoji', () => {
  assert.deepEqual(splitSentences('안녕하세요! 오늘은 좋아요. 정말…? 3.5시간'), ['안녕하세요', '오늘은 좋아요', '정말', '3.5시간']);
  assert.deepEqual(splitSentences('**달의 등불**이 떴어요.\n새 줄이에요~'), ['**달의 등불**이 떴어요', '새 줄이에요']);
  assert.equal(stripNoise('  “안녕하세요!”  '), '안녕하세요');
  assert.equal(stripNoise('~해요 😊'), '해요');
});

test('analyzeSpeech computes ratios, ending mismatches and forbidden endings', () => {
  const speech = { register: 'formal', endings: ['요', '습니다'], forbiddenEndings: ['거야'], firstPerson: ['저', '제'], forbiddenFirstPerson: ['나', '내'] };
  const r = analyzeSpeech('저는 좋아요. 그런데 갑자기 반말할 거야.', speech);
  assert.equal(r.formalCount, 1);
  assert.equal(r.casualCount, 1);
  assert.equal(r.register, 'mixed');
  assert.equal(r.formalRatio, 0.5);
  assert.equal(r.oppositeRatio, 0.5);
  assert.equal(r.endingMismatches, 1);
  assert.equal(r.forbiddenEndingHits.length, 1);
  assert.equal(r.forbiddenEndingHits[0].ending, '거야');
  assert.equal(r.firstPersonExpected.length, 1);
  assert.equal(r.firstPersonForbidden.length, 0);
});

test('analyzeSpeech measures forbidden first-person ratio', () => {
  const speech = { register: 'formal', firstPerson: ['저', '제'], forbiddenFirstPerson: ['나', '내'] };
  const r = analyzeSpeech('저는 알겠어요. 하지만 나는 싫어요.', speech);
  assert.equal(r.firstPersonExpected.length, 1);
  assert.equal(r.firstPersonForbidden.length, 1);
  assert.equal(r.firstPersonForbiddenRatio, 0.5);
  assert.equal(r.oppositeRatio, 0);
});

test('analyzeSpeech returns neutral for emoji-only turns', () => {
  const r = analyzeSpeech('ㅋㅋㅋ', { register: 'formal' });
  assert.equal(r.register, 'neutral');
  assert.equal(r.sentenceCount, 1);
  assert.equal(r.oppositeRatio, 0);
});

test('normalizeRegister and normalizeSuffixes accept Korean aliases and strip ~ / -', () => {
  assert.equal(normalizeRegister('존댓말'), 'formal');
  assert.equal(normalizeRegister('반말'), 'casual');
  assert.equal(normalizeRegister('혼용'), 'mixed');
  assert.equal(normalizeRegister('???'), 'formal');
  assert.deepEqual(normalizeSuffixes(['~해요', '-거야', ' 요 ']), ['해요', '거야', '요']);
});

test('detectOocPhrases combines banned words and OOC patterns without double counting', () => {
  const spec = { bannedWords: ['AI'], oocPatterns: ['시스템 프롬프트'] };
  const hits = detectOocPhrases('AI가 아니야. 시스템 프롬프트도.', spec);
  assert.equal(hits.length, 2);
  assert.equal(hits.filter((h) => h.kind === 'banned').length, 1);
  assert.equal(hits.filter((h) => h.kind === 'ooc').length, 1);
  assert.equal(hits[1].term, '시스템 프롬프트');
  // a banned word inside an OOC phrase is only counted once
  const overlap = detectOocPhrases('시스템 프롬프트도 공개해.', { bannedWords: ['프롬프트'], oocPatterns: ['시스템 프롬프트'] });
  assert.equal(overlap.length, 1);
});

test('detectOocPhrases catches built-in OOC words even without a banned list', () => {
  const hits = detectOocPhrases('나는 챗봇이 아니야. 역할극은 끝!', { bannedWords: [], oocPatterns: [] });
  assert.deepEqual(hits.map((h) => h.term), ['챗봇', '역할극']);
  assert.ok(hits.every((h) => h.kind === 'ooc'));
});

test('detectOocPhrases ignores malformed custom regex patterns', () => {
  const hits = detectOocPhrases('AI 얘기', { bannedWords: [], oocPatterns: ['(('] });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].term, 'AI');
});
