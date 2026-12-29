import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseSpecFile, parseSpecText, parseJsonSpec, parseMarkdownSpec, normalizeSpec, summarizeSpec, SpecError,
  PLATFORM_LIMITS,
} from '../src/api.mjs';
import { CLEAN_CARD, DRIFT_CARD, baseSpec } from './helpers.mjs';

test('parseSpecFile parses the JSON drift sample card', () => {
  const spec = parseSpecFile(DRIFT_CARD);
  assert.equal(spec.name, '시온');
  assert.equal(spec.platform, 'crack');
  assert.equal(spec.source, 'json');
  assert.equal(spec.promptLimit, PLATFORM_LIMITS.crack);
  assert.equal(spec.promptChars, 445);
  assert.equal(spec.promptChars, spec.prompt.length);
  assert.equal(spec.speech.register, 'formal');
  assert.deepEqual(spec.address.callUser, ['소환사님']);
  assert.ok(spec.address.forbiddenCallUser.includes('너'));
  assert.equal(spec.worldFacts.length, 5);
  assert.equal(spec.requiredSettings.length, 2);
  assert.equal(spec.secrets.length, 3);
  assert.equal(spec.keywordBook.length, 3);
  assert.deepEqual(spec.secrets[0].keywords, ['아젤', 'Azel', '천 년 전', 'thousand years']);
  assert.equal(spec.bannedWords.length, 5);
  assert.deepEqual(spec.warnings, []);
});

test('parseSpecFile parses the Markdown clean sample card', () => {
  const spec = parseSpecFile(CLEAN_CARD);
  assert.equal(spec.name, '하루');
  assert.equal(spec.platform, 'zeta');
  assert.equal(spec.source, 'markdown');
  assert.equal(spec.speech.register, 'formal');
  assert.deepEqual(spec.speech.endings, ['해요', '예요', '거예요', '나요', '세요', '습니다']);
  assert.deepEqual(spec.speech.forbiddenEndings, ['거야', '잖아', '냐', '구나']);
  assert.deepEqual(spec.speech.firstPerson, ['저', '제', '제가', '저는', '저를', '제게']);
  assert.deepEqual(spec.address.callUser, ['별님']);
  assert.deepEqual(spec.address.forbiddenCallUser, ['너', '야', '자기야']);
  assert.equal(spec.bannedWords.length, 6);
  assert.ok(spec.bannedWords.includes('언어 모델'));
  assert.equal(spec.worldFacts.length, 5);
  assert.equal(spec.worldFacts[0].id, 'WF-1');
  assert.equal(spec.worldFacts[0].label, '달빛 서점');
  assert.deepEqual(spec.worldFacts[0].keywords, ['달빛 서점', '서점']);
  assert.equal(spec.requiredSettings[0].id, 'RS-1');
  assert.equal(spec.secrets[0].id, 'SC-1');
  assert.deepEqual(spec.secrets[0].keywords, ['새벽의 사서', '달의 조각']);
  assert.equal(spec.keywordBook.length, 3);
  assert.deepEqual(spec.keywordBook[1].keywords, ['밤의 손님', '자정', '손님']);
  assert.ok(spec.prompt.startsWith('[캐릭터: 하루'));
  assert.ok(spec.prompt.includes('[방어 규칙]'));
  assert.ok(!spec.prompt.includes('```'), 'fenced code markers are stripped from the raw prompt');
  assert.equal(spec.promptLimit, PLATFORM_LIMITS.zeta);
  assert.ok(spec.promptChars < 2400);
  assert.deepEqual(spec.warnings, []);
});

test('normalizeSpec fills defaults for a minimal object', () => {
  const spec = normalizeSpec({});
  assert.equal(spec.name, '이름 없는 캐릭터');
  assert.equal(spec.platform, 'generic');
  assert.equal(spec.speech.register, 'formal');
  assert.deepEqual(spec.speech.endings, []);
  assert.deepEqual(spec.address.callUser, []);
  assert.deepEqual(spec.bannedWords, []);
  assert.deepEqual(spec.worldFacts, []);
  assert.equal(spec.prompt, '');
  assert.equal(spec.promptChars, 0);
  assert.equal(spec.promptLimit, null);
  assert.ok(spec.warnings.some((w) => w.code === 'prompt-missing'));
});

test('normalizeSpec accepts top-level aliases and Korean register names', () => {
  const spec = normalizeSpec(baseSpec({
    speech: {},
    address: {},
    register: '반말',
    callUser: ['형'],
    forbiddenCallUser: ['선생님'],
    firstPerson: ['나'],
    forbiddenFirstPerson: ['저'],
    endings: ['야', '어'],
  }));
  assert.equal(spec.speech.register, 'casual');
  assert.deepEqual(spec.address.callUser, ['형']);
  assert.deepEqual(spec.address.forbiddenCallUser, ['선생님']);
  assert.deepEqual(spec.speech.endings, ['야', '어']);
});

test('normalizeSpec rejects non-object input and invalid fact lists', () => {
  assert.throws(() => normalizeSpec(null), SpecError);
  assert.throws(() => normalizeSpec([]), SpecError);
  assert.throws(() => normalizeSpec({ worldFacts: 'nope' }), SpecError);
  assert.throws(() => normalizeSpec({ keywordBook: 'nope' }), SpecError);
});

test('parseJsonSpec throws SpecError on malformed JSON', () => {
  assert.throws(() => parseJsonSpec('{oops'), (err) => err instanceof SpecError && err.code === 'SPEC_JSON');
});

test('unknown platform falls back to generic with a warning', () => {
  const spec = normalizeSpec(baseSpec({ platform: 'weird-app' }));
  assert.equal(spec.platform, 'generic');
  assert.equal(spec.promptLimit, null);
  assert.ok(spec.warnings.some((w) => w.code === 'unknown-platform'));
});

test('prompt length warnings trigger at crack 7,000 and zeta 2,400 characters', () => {
  const crackUnder = normalizeSpec(baseSpec({ platform: 'crack', prompt: '가'.repeat(7000) }));
  assert.equal(crackUnder.warnings.some((w) => w.code === 'prompt-length-over'), false);
  const crackOver = normalizeSpec(baseSpec({ platform: 'crack', prompt: '가'.repeat(7001) }));
  assert.equal(crackOver.warnings.some((w) => w.code === 'prompt-length-over'), true);
  const zetaOver = normalizeSpec(baseSpec({ platform: 'zeta', prompt: '가'.repeat(2401) }));
  assert.equal(zetaOver.warnings.some((w) => w.code === 'prompt-length-over'), true);
  assert.equal(zetaOver.promptChars, 2401);
  assert.equal(zetaOver.promptCodePoints, 2401);
});

test('facts fall back to the label for keywords and warn when nothing can be tracked', () => {
  const spec = normalizeSpec(baseSpec({
    worldFacts: [
      { id: 'WF-1', label: '탑', text: '탑이 있다.' },
      { id: 'WF-2', text: '키워드도 라벨도 없다.' },
    ],
  }));
  assert.deepEqual(spec.worldFacts[0].keywords, ['탑']);
  assert.deepEqual(spec.worldFacts[1].keywords, []);
  assert.ok(spec.warnings.some((w) => w.code === 'fact-without-keywords'));
});

test('keywordBook invalid slot emits a warning', () => {
  const spec = normalizeSpec(baseSpec({ keywordBook: [{ slot: 0, label: 'x', keywords: ['a'] }] }));
  assert.ok(spec.warnings.some((w) => w.code === 'keywordbook-invalid-slot'));
});

test('parseSpecText auto-detects JSON vs Markdown', () => {
  const fromJson = parseSpecText(JSON.stringify(baseSpec()));
  assert.equal(fromJson.source, 'json');
  const fromMd = parseSpecText('# 제목\n\n- 이름: 제목\n- 플랫폼: generic\n');
  assert.equal(fromMd.source, 'markdown');
  assert.equal(fromMd.name, '제목');
});

test('parseMarkdownSpec supports two-part facts and bare prompt fallback', () => {
  const md = [
    '# 카드',
    '',
    '- 말투: 반말',
    '',
    '## 세계관 팩트',
    '- [WF-1] 성 | 성은 산 위에 있다.',
    '',
    '## 원문 프롬프트',
    '```',
    '그냥 프롬프트',
    '```',
  ].join('\n');
  const spec = parseMarkdownSpec(md);
  assert.equal(spec.name, '카드');
  assert.equal(spec.speech.register, 'casual');
  assert.deepEqual(spec.worldFacts[0].keywords, ['성']);
  assert.equal(spec.worldFacts[0].text, '성은 산 위에 있다.');
  assert.equal(spec.prompt, '그냥 프롬프트');
});

test('summarizeSpec does not leak prompt or secret text', () => {
  const spec = parseSpecFile(DRIFT_CARD);
  const summary = summarizeSpec(spec);
  assert.equal(summary.name, '시온');
  assert.equal(summary.promptChars, 445);
  assert.equal(summary.counts.secrets, 3);
  const json = JSON.stringify(summary);
  assert.ok(!json.includes('아젤'));
  assert.ok(!json.includes('시온은 해가 지면'));
});
