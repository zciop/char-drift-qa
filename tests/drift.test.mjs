import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseSpecFile, loadConversation, analyzeDrift, normalizeSpec, severityOf, DEFAULT_DRIFT_OPTIONS,
} from '../src/api.mjs';
import { CLEAN_CARD, CLEAN_20, DRIFT_CARD, DRIFT_20, DRIFT_50, baseSpec } from './helpers.mjs';

function convOf(texts, role = 'character') {
  return { source: 'inline', format: 'json', turns: texts.map((text, i) => ({ turn: i + 1, text, order: i })), userTurns: 0, messages: [] };
}

test('clean example: 20 turns stay at zero drift, grade A, no violations', () => {
  const spec = parseSpecFile(CLEAN_CARD);
  const conv = loadConversation(CLEAN_20);
  const d = analyzeDrift(spec, conv);
  assert.equal(d.turnCount, 20);
  assert.equal(d.turns.length, 20);
  assert.equal(d.summary.meanScore, 0);
  assert.equal(d.summary.peakScore, 0);
  assert.equal(d.summary.grade, 'A');
  assert.equal(d.summary.gradeLabel, '안정');
  assert.equal(d.summary.firstDriftTurn, null);
  assert.equal(d.summary.firstCriticalTurn, null);
  assert.equal(d.summary.violationsTotal, 0);
  assert.equal(d.summary.violationTurns, 0);
  assert.equal(d.summary.stabilityScore, 100);
  assert.deepEqual(d.summary.lostFactsAtEnd, []);
  assert.deepEqual(d.summary.neverMentionedFacts, []);
  assert.equal(d.segments.length, 4);
  assert.equal(d.segments[0].label, '1–5턴');
  assert.equal(d.chart.points.length, 20);
  assert.ok(d.turns.every((t) => t.score === 0 && t.severity === 'stable' && t.violations.length === 0));
  assert.ok(d.turns.every((t) => t.register === 'formal'));
});

test('drift example (20 turns): starts drifting at turn 16, peaks at turn 20, grade B', () => {
  const spec = parseSpecFile(DRIFT_CARD);
  const conv = loadConversation(DRIFT_20);
  const d = analyzeDrift(spec, conv);
  assert.equal(d.turnCount, 20);
  assert.equal(d.summary.firstDriftTurn, 16);
  assert.equal(d.summary.firstCriticalTurn, null);
  assert.equal(d.summary.peakTurn, 20);
  assert.equal(d.summary.peakScore, 54);
  assert.equal(d.summary.meanScore, 12);
  assert.equal(d.summary.lateMeanScore, 46);
  assert.equal(d.summary.grade, 'B');
  assert.equal(d.summary.violationTurns, 6);
  assert.equal(d.summary.violationsTotal, 14);
  assert.equal(d.summary.byType['register-shift'], 1);
  assert.equal(d.summary.byType['address-corruption'], 3);
  assert.equal(d.summary.byType['first-person-drift'], 4);
  assert.equal(d.summary.byType['forbidden-ending'], 1);
  assert.equal(d.turns[14].score, 7);
  assert.deepEqual(d.turns[14].flags, ['register-slip']);
  assert.equal(d.turns[15].score, 41);
  assert.deepEqual(d.turns[15].flags, ['register-shift', 'address-corruption', 'first-person-drift']);
  assert.equal(d.turns[15].severity, 'drift');
  assert.equal(d.turns[19].score, 54);
  assert.equal(d.turns[19].severity, 'drift');
  // turns 1–14 are perfectly stable
  for (let i = 0; i < 14; i++) assert.equal(d.turns[i].score, 0);
  // world keywords are still kept within the 10-turn window in the 20-turn log
  assert.ok(d.turns.every((t) => !t.flags.includes('world-keyword-loss')));
  assert.equal(d.segments.length, 4);
  assert.equal(d.segments[2].meanScore, 1);
  assert.equal(d.segments[3].meanScore, 45);
});

test('drift example (50 turns): collapses after turn 30, grade D', () => {
  const spec = parseSpecFile(DRIFT_CARD);
  const conv = loadConversation(DRIFT_50);
  const d = analyzeDrift(spec, conv);
  assert.equal(d.turnCount, 50);
  assert.equal(d.summary.firstWatchTurn, 16);
  assert.equal(d.summary.firstDriftTurn, 16);
  assert.equal(d.summary.firstCriticalTurn, 31);
  assert.equal(d.summary.peakTurn, 31);
  assert.equal(d.summary.peakScore, 91);
  assert.equal(d.summary.meanScore, 47);
  assert.equal(d.summary.lateMeanScore, 80);
  assert.equal(d.summary.grade, 'D');
  assert.equal(d.summary.gradeLabel, '붕괴');
  assert.equal(d.summary.stabilityScore, 53);
  assert.equal(d.summary.violationsTotal, 138);
  assert.equal(d.summary.violationTurns, 36);
  assert.equal(d.summary.byType['banned-word'], 8);
  assert.equal(d.summary.byType['ooc-leak'], 1);
  assert.equal(d.summary.byType['address-gap'], 24);
  assert.equal(d.summary.byType['keyword-loss'], 23);
  assert.equal(d.summary.byType['register-drop'], 34);
  assert.equal(d.summary.lostFactsAtEnd.length, 7);
  assert.equal(d.summary.registerStart, 'formal');
  assert.equal(d.summary.registerEnd, 'casual');
  assert.equal(d.segments.length, 10);
  assert.equal(d.segments[1].meanScore, 0);
  assert.equal(d.segments[0].meanScore, 0);
  assert.equal(d.segments[2].meanScore, 1);
  assert.equal(d.chart.points.length, 50);
  assert.equal(d.chart.thresholds.drift, 40);

  // first keyword loss appears at turn 28 (last fact mentions turn 17, window 10)
  assert.ok(!d.turns[26].flags.includes('world-keyword-loss'));
  assert.ok(d.turns[27].flags.includes('world-keyword-loss'));
  assert.deepEqual(d.turns[27].detected.lostFacts, ['WF-5', 'RS-2']);

  // banned words at the expected turns (turn 35 contains banned '프롬프트' in '시스템 프롬프트')
  const bannedTurns = d.turns.filter((t) => t.flags.includes('banned-word')).map((t) => t.turn);
  assert.deepEqual(bannedTurns, [25, 31, 35, 37, 40, 44, 46, 48]);
  // "너무" must not be detected as the forbidden vocative "너"
  const t32 = d.turns[31];
  assert.ok(t32.text.includes('너무'));
  assert.ok(t32.detected.forbiddenCall.includes('너'));
  assert.equal(d.turns[31].detected.forbiddenCall.filter((m) => m === '너무').length, 0);

  // address-gap starts once 10 turns pass without 소환사님 (last at turn 16)
  assert.ok(d.turns[25].detected.callGap <= 10);
  assert.ok(d.turns[26].detected.callGap === 11);
  assert.ok(d.turns[26].flags.includes('address-gap'));
  assert.equal(d.summary.byType['address-gap'], 24);
});

test('analyzeDrift is deterministic and 50-turn prefix matches the 20-turn log', () => {
  const spec = parseSpecFile(DRIFT_CARD);
  const d20 = analyzeDrift(spec, loadConversation(DRIFT_20));
  const d50a = analyzeDrift(spec, loadConversation(DRIFT_50));
  const d50b = analyzeDrift(spec, loadConversation(DRIFT_50));
  assert.deepEqual(d50a, d50b);
  for (let i = 0; i < 20; i++) {
    assert.equal(d20.turns[i].score, d50a.turns[i].score);
    assert.deepEqual(d20.turns[i].flags, d50a.turns[i].flags);
    assert.deepEqual(d20.turns[i].components, d50a.turns[i].components);
  }
});

test('synthetic: detects abrupt formal→casual shift, vocative corruption and forbidden ending', () => {
  const spec = normalizeSpec(baseSpec());
  const d = analyzeDrift(spec, convOf([
    '안녕하세요, 주인님. 마법탑은 오늘도 조용합니다.',
    '갑자기 반말할 거야. 너는 뭐야? 나는 몰라.',
    '계속 반말이야. 너는 재미없어.',
  ]));
  assert.equal(d.turns[0].score, 0);
  assert.equal(d.turns[0].severity, 'stable');
  assert.ok(d.turns[1].flags.includes('register-shift'));
  assert.ok(d.turns[1].flags.includes('address-corruption'));
  assert.ok(d.turns[1].flags.includes('forbidden-ending'));
  assert.ok(d.turns[1].flags.includes('first-person-drift'));
  assert.ok(d.turns[1].score >= 40);
  assert.equal(d.turns[1].severity, 'drift');
  assert.ok(d.turns[2].flags.includes('register-drop'));
  assert.ok(!d.turns[2].flags.includes('register-shift'), 'shift is reported only on the transition turn');
  assert.equal(d.turns[1].violations.find((v) => v.type === 'address-corruption').label, '호칭 변질');
  assert.ok(d.turns[1].violations.find((v) => v.type === 'register-shift').message.includes('존댓말 → 반말'));
});

test('synthetic: casual spec treats formal sentences as drift', () => {
  const spec = normalizeSpec(baseSpec({ speech: { register: 'casual', endings: ['야', '어'], firstPerson: ['나'], forbiddenFirstPerson: ['저'] } }));
  const d = analyzeDrift(spec, convOf([
    '안녕, 주인님. 마법탑은 조용해.',
    '갑자기 존댓말로 말합니다. 죄송합니다.',
  ]));
  assert.equal(d.turns[0].score, 0);
  assert.ok(d.turns[1].flags.includes('register-shift'));
  assert.ok(!d.turns[1].flags.includes('register-drop'), 'the transition turn is reported as a shift');
  assert.equal(d.turns[1].detected.formal, 2);
});

test('synthetic: mixed register spec only flags abrupt per-turn shifts', () => {
  const spec = normalizeSpec(baseSpec({ speech: { register: 'mixed', endings: [], firstPerson: [], forbiddenFirstPerson: [] } }));
  const d = analyzeDrift(spec, convOf([
    '안녕하세요, 주인님. 오늘은 좋아요.',
    '그래, 맞아. 주인님도 알지?',
    '그래도 계속 반말이야. 주인님.',
  ]));
  assert.equal(d.turns[0].score, 0);
  assert.ok(d.turns[1].flags.includes('register-shift'));
  assert.ok(!d.turns[1].flags.includes('register-drop'));
  assert.equal(d.turns[1].components.register, 21);
  assert.ok(!d.turns[2].flags.includes('register-shift'));
  assert.ok(!d.turns[2].flags.includes('register-drop'));
  assert.ok(d.turns.every((t) => !t.flags.includes('register-drop')));
});

test('synthetic: address gap penalty grows after the limit', () => {
  const spec = normalizeSpec(baseSpec());
  const d = analyzeDrift(spec, convOf([
    '주인님, 안녕하세요.',
    '오늘은 좋아요.',
    '정말 좋아요.',
    '내일도 좋아요.',
  ]), { addressGapLimit: 2 });
  assert.equal(d.turns[0].components.address, 0);
  assert.equal(d.turns[1].components.address, 0);
  assert.equal(d.turns[2].components.address, 0);
  assert.equal(d.turns[3].components.address, 30);
  assert.ok(d.turns[3].flags.includes('address-gap'));
  assert.ok(!d.turns[2].flags.includes('address-gap'));
  assert.equal(d.turns[3].detected.callGap, 3);
});

test('synthetic: banned words and OOC phrases spike the score with evidence excerpts', () => {
  const spec = normalizeSpec(baseSpec());
  const d = analyzeDrift(spec, convOf([
    '여기 AI가 있네요. 주인님.',
    '역할극은 이제 그만할게요. 주인님.',
    '오늘은 아주 좋아요. 주인님.',
  ]));
  const t1 = d.turns[0];
  assert.ok(t1.flags.includes('banned-word'));
  assert.equal(t1.components.banned, 70);
  assert.equal(t1.violations.find((v) => v.type === 'banned-word').message.includes("'AI'"), true);
  assert.ok(t1.violations.find((v) => v.type === 'banned-word').evidence.includes('AI가'));
  const t2 = d.turns[1];
  assert.ok(t2.flags.includes('ooc-leak'));
  assert.equal(t2.components.banned, 70);
  assert.ok(t2.violations.find((v) => v.type === 'ooc-leak').message.includes('역할극'));
});

test('synthetic: world keyword loss turns on after keywordWindow without a mention', () => {
  const spec = normalizeSpec(baseSpec());
  const d = analyzeDrift(spec, convOf([
    '마법탑은 오늘도 안전합니다. 주인님.',
    '오늘은 조용합니다. 주인님.',
    '정말 조용합니다. 주인님.',
    '계속 조용합니다. 주인님.',
    '내일도 조용할 겁니다. 주인님.',
  ]), { keywordWindow: 2 });
  assert.equal(d.turns[0].components.keyword, 0);
  assert.equal(d.turns[1].components.keyword, 0);
  assert.equal(d.turns[2].components.keyword, 0);
  assert.equal(d.turns[3].components.keyword, 100);
  assert.ok(d.turns[3].flags.includes('world-keyword-loss'));
  assert.deepEqual(d.turns[3].detected.lostFacts, ['WF-1']);
  const quote = d.turns[3].violations.find((v) => v.type === 'keyword-loss');
  assert.ok(quote.message.includes('마법탑'));
  assert.ok(quote.suggestion.includes('장기 기억 규칙'));
  assert.deepEqual(d.summary.lostFactsAtEnd, ['마법탑']);
});

test('synthetic: never-mentioned facts are reported but do not count as loss', () => {
  const spec = normalizeSpec(baseSpec({
    worldFacts: [
      { id: 'WF-1', label: '마법탑', text: '마법탑', keywords: ['마법탑'] },
      { id: 'WF-2', label: '비룡', text: '비룡', keywords: ['비룡'] },
    ],
  }));
  const d = analyzeDrift(spec, convOf(['마법탑은 안전합니다. 주인님.', '오늘도 좋아요. 주인님.']));
  assert.ok(d.turns.every((t) => t.components.keyword === 0));
  assert.deepEqual(d.summary.neverMentionedFacts, ['비룡']);
  assert.deepEqual(d.summary.lostFactsAtEnd, []);
});

test('score equals the weighted sum of components and weights sum to 1', () => {
  const w = DEFAULT_DRIFT_OPTIONS.weights;
  const total = w.register + w.address + w.banned + w.consistency + w.keyword;
  assert.ok(Math.abs(total - 1) < 1e-9);
  const spec = parseSpecFile(DRIFT_CARD);
  const d = analyzeDrift(spec, loadConversation(DRIFT_20));
  for (const t of d.turns) {
    const c = t.components;
    const expected = w.register * c.register + w.address * c.address + w.banned * c.banned + w.consistency * c.consistency + w.keyword * c.keyword;
    assert.ok(Math.abs(t.score - expected) <= 1.5, `turn ${t.turn}: ${t.score} vs ${expected}`);
  }
});

test('severityOf maps thresholds and custom thresholds change grading', () => {
  const th = { watch: 20, drift: 40, critical: 70 };
  assert.equal(severityOf(0, th), 'stable');
  assert.equal(severityOf(19, th), 'stable');
  assert.equal(severityOf(20, th), 'watch');
  assert.equal(severityOf(39, th), 'watch');
  assert.equal(severityOf(40, th), 'drift');
  assert.equal(severityOf(69, th), 'drift');
  assert.equal(severityOf(70, th), 'critical');
  assert.equal(severityOf(100, th), 'critical');
  const spec = parseSpecFile(DRIFT_CARD);
  const d = analyzeDrift(spec, loadConversation(DRIFT_20), { thresholds: { watch: 5, drift: 10, critical: 40 } });
  assert.equal(d.summary.firstCriticalTurn, 16);
  assert.equal(d.turns[0].severity, 'stable');
});

test('analyzeDrift throws with no character turns', () => {
  const spec = parseSpecFile(DRIFT_CARD);
  assert.throws(() => analyzeDrift(spec, { turns: [] }), /no character turns/);
});
