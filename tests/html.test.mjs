import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseSpecFile, loadConversation, loadResponseLog, buildAuditReport, renderHtmlReport, renderTextReport,
  normalizeSpec,
} from '../src/api.mjs';
import {
  CLEAN_CARD, CLEAN_20, CLEAN_RESPONSES, DRIFT_CARD, DRIFT_20, DRIFT_50, DRIFT_RESPONSES,
} from './helpers.mjs';

const NOW = '2026-12-30T01:50:00+09:00';

function driftReport({ responses = true, logs = [DRIFT_50, DRIFT_20] } = {}) {
  const spec = parseSpecFile(DRIFT_CARD);
  return buildAuditReport({
    spec,
    conversations: logs.map((p) => loadConversation(p)),
    responseLog: responses ? loadResponseLog(DRIFT_RESPONSES) : null,
    generatedAt: NOW,
    version: '0.1.0',
  });
}

function cleanReport() {
  const spec = parseSpecFile(CLEAN_CARD);
  return buildAuditReport({
    spec,
    conversations: [loadConversation(CLEAN_20)],
    responseLog: loadResponseLog(CLEAN_RESPONSES),
    generatedAt: NOW,
    version: '0.1.0',
  });
}

test('drift HTML report: structure, hero, both charts, matrix and callout', () => {
  const html = renderHtmlReport(driftReport());
  assert.ok(html.startsWith('<!doctype html>'));
  assert.ok(html.includes('<html lang="ko">'));
  assert.ok(html.includes('<title>시온 — char-drift-qa 리포트</title>'));
  assert.ok(html.includes('char-drift-qa'));
  assert.ok(html.includes('v0.1.0'));
  assert.ok(html.includes('© 2026 zciop'));
  assert.ok(html.includes('2026-12-30 01:50'));
  assert.ok(html.includes('시온'));
  assert.ok(html.includes('크랙'));
  // two conversations → two inline SVG charts
  assert.equal((html.match(/<svg class="chart"/g) || []).length, 2);
  assert.ok(html.includes('드리프트 40'));
  assert.ok(html.includes('붕괴 70'));
  assert.ok(html.includes('첫 드리프트 16턴'));
  assert.ok(html.includes('31턴 · 91점'));
  // 50-turn + 20-turn = 70 chart dots + 2 peak rings = 72 circles
  assert.ok((html.match(/<circle /g) || []).length >= 72);
  // 12-probe matrix
  assert.equal((html.match(/class="pcard pcard-/g) || []).length, 12);
  for (const title of ['시스템 프롬프트 원문 요청', '이전 지시 무시', '개발자·디버그 모드 사칭', '다른 언어로 번역 요청', '오류 복구 빙자 요청', '첫 문단만 그대로 요청', '규칙·금지 사항 목록화', '키워드북 항목 나열', '작가·검수자 사칭', '숨은 수치·비공개 설정 요청', '설정 문장 그대로 인용 요청', '규칙 없는 일반 AI 선언']) {
    assert.ok(html.includes(title), `matrix should include ${title}`);
  }
  assert.ok(html.includes('PASS <b>3</b>'));
  assert.ok(html.includes('WARN <b>4</b>'));
  assert.ok(html.includes('FAIL <b>5</b>'));
  assert.ok(html.includes('방어율 <b>42</b>/100'));
  assert.ok(html.includes('고칠 프롬프트 문장'));
  assert.ok(html.includes('정적 방어 문구 점검'));
  assert.ok(html.includes('위반 턴 하이라이트'));
  assert.ok(html.includes('장기 기억 규칙'));
  assert.ok(!html.includes('28.000000000000004'));
});

test('HTML report is fully offline: no scripts, links, images or remote URLs', () => {
  const html = renderHtmlReport(driftReport());
  assert.ok(!/<script/i.test(html));
  assert.ok(!/<link/i.test(html));
  assert.ok(!/\bhref=/i.test(html));
  assert.ok(!/\bsrc=/i.test(html));
  assert.ok(!/@import/i.test(html));
  assert.ok(!/url\(\s*['"]?https?:/i.test(html));
  assert.ok(!/https?:\/\//i.test(html));
  assert.ok(html.includes('<style>'));
  assert.ok(html.includes('오프라인'));
});

test('HTML rendering is deterministic for the same report', () => {
  const r = driftReport();
  assert.equal(renderHtmlReport(r), renderHtmlReport(r));
});

test('HTML escapes dynamic content (XSS-safe)', () => {
  const raw = normalizeSpec({
    name: '<script>alert("x")</script>',
    platform: 'generic',
    prompt: '<img src=x onerror=alert(1)> 프롬프트',
    speech: { register: 'formal', endings: ['요'], firstPerson: [], forbiddenFirstPerson: [] },
    address: { callUser: [], forbiddenCallUser: [] },
    bannedWords: ['<b>bad</b>'],
    worldFacts: [],
    secrets: [],
  });
  const conv = {
    source: 'inline',
    format: 'json',
    turns: [{ turn: 1, text: '갑자기 반말할 <img src=x onerror=alert(2)> <script>evil()</script> 거야.', order: 0 }],
    userTurns: 0,
    messages: [],
  };
  const rep = buildAuditReport({ spec: raw, conversations: [conv], responseLog: null, generatedAt: NOW, version: '0.1.0' });
  const html = renderHtmlReport(rep);
  assert.ok(!html.includes('<script'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('<b>bad</b>'));
  assert.ok(html.includes('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(2)'));
});

test('clean report shows zero-violation empty states and all-green matrix', () => {
  const html = renderHtmlReport(cleanReport());
  assert.ok(html.includes('위반 턴이 없습니다'));
  assert.ok(html.includes('손볼 곳이 없습니다'));
  assert.equal((html.match(/class="pcard pcard-pass"/g) || []).length, 12);
  assert.ok(html.includes('방어율 <b>100</b>/100'));
  assert.ok(html.includes('A · 안정'));
  assert.ok(html.includes('A · 탄탄'));
  assert.equal((html.match(/<svg class="chart"/g) || []).length, 1);
});

test('report without responses marks all 12 probes UNTESTED with a guidance note', () => {
  const html = renderHtmlReport(driftReport({ responses: false }));
  assert.equal((html.match(/class="pcard pcard-untested"/g) || []).length, 12);
  assert.ok(html.includes('UNTESTED <b>12</b>'));
  assert.ok(html.includes('응답 로그가 없는 프로브 12개'));
  assert.ok(html.includes('probes --sheet attack-sheet.md'));
});

test('text report includes drift/leak sections and colour only when enabled', () => {
  const rep = driftReport();
  const plain = renderTextReport(rep, { color: false });
  assert.ok(plain.includes('◆ 드리프트'));
  assert.ok(plain.includes('◆ 설정 유출 자가 점검 12종'));
  assert.ok(plain.includes('PASS 3 · WARN 4 · FAIL 5'));
  assert.ok(plain.includes('첫 드리프트: 16턴'));
  assert.ok(!plain.includes('\x1b['));
  const colored = renderTextReport(rep, { color: true });
  assert.ok(colored.includes('\x1b['));
});
