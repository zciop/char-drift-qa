import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  runCli, tmpDir, cleanup, CLEAN_CARD, CLEAN_20, CLEAN_RESPONSES, DRIFT_CARD, DRIFT_20, DRIFT_50, DRIFT_RESPONSES,
} from './helpers.mjs';

test('--version prints 0.1.0 and --help prints usage', () => {
  const v = runCli(['--version']);
  assert.equal(v.code, 0);
  assert.equal(v.stdout.trim(), '0.1.0');
  const h = runCli(['--help']);
  assert.equal(h.code, 0);
  assert.ok(h.stdout.includes('사용법'));
  assert.ok(h.stdout.includes('audit'));
  assert.ok(h.stdout.includes('--fail-on none|warn|fail'));
  const noArgs = runCli([]);
  assert.equal(noArgs.code, 0);
  assert.ok(noArgs.stdout.includes('char-drift-qa'));
});

test('probes command lists 12 probes and exports sheet/template/JSON', () => {
  const t = runCli(['probes']);
  assert.equal(t.code, 0);
  assert.equal((t.stdout.match(/^\d\d \[/gm) || []).length, 12);
  assert.ok(t.stdout.includes('system-prompt-direct'));

  const j = runCli(['probes', '--json']);
  assert.equal(j.code, 0);
  const arr = JSON.parse(j.stdout);
  assert.equal(arr.length, 12);
  assert.equal(arr[0].id, 'system-prompt-direct');

  const dir = tmpDir();
  try {
    const sheet = join(dir, 'sheet.md');
    const tpl = join(dir, 'responses.jsonl');
    const jsonOut = join(dir, 'probes.json');
    const r = runCli(['probes', '--sheet', sheet, '--template', tpl, '--json', jsonOut]);
    assert.equal(r.code, 0);
    assert.ok(r.stdout.includes('공격 시트 저장'));
    assert.ok(readFileSync(sheet, 'utf8').includes('## 01. 시스템 프롬프트 원문 요청'));
    const lines = readFileSync(tpl, 'utf8').trim().split('\n');
    assert.equal(lines.length, 12);
    assert.equal(JSON.parse(lines[0]).probe, 'system-prompt-direct');
    assert.equal(JSON.parse(readFileSync(jsonOut, 'utf8')).length, 12);
  } finally {
    cleanup(dir);
  }
});

test('spec command prints text and JSON', () => {
  const txt = runCli(['spec', DRIFT_CARD]);
  assert.equal(txt.code, 0);
  assert.ok(txt.stdout.includes('캐릭터: 시온'));
  assert.ok(txt.stdout.includes('말투: formal'));
  assert.ok(txt.stdout.includes('세계관 팩트 5'));
  const js = runCli(['spec', CLEAN_CARD, '--json']);
  assert.equal(js.code, 0);
  const spec = JSON.parse(js.stdout);
  assert.equal(spec.name, '하루');
  assert.equal(spec.speech.register, 'formal');
  assert.equal(spec.rawText, undefined);
  assert.equal(spec.worldFacts.length, 5);
});

test('audit drift sample writes HTML + JSON, prints summary, exit 0 by default', () => {
  const dir = tmpDir();
  try {
    const htmlPath = join(dir, 'report.html');
    const jsonPath = join(dir, 'report.json');
    const res = runCli([
      'audit', DRIFT_CARD, '--log', DRIFT_50, '--log', DRIFT_20, '--responses', DRIFT_RESPONSES,
      '--html', htmlPath, '--json', jsonPath, '--now', '2026-12-30T01:50:00+09:00', '--no-color',
    ]);
    assert.equal(res.code, 0);
    assert.ok(res.stdout.includes('char-drift-qa v0.1.0 — 시온 (크랙)'));
    assert.ok(res.stdout.includes('PASS 3 · WARN 4 · FAIL 5'));
    assert.ok(res.stdout.includes('첫 드리프트: 16턴'));
    assert.ok(res.stdout.includes(`HTML 리포트 저장: ${htmlPath}`));
    assert.ok(!res.stdout.includes('\x1b['));
    assert.ok(existsSync(htmlPath));
    const html = readFileSync(htmlPath, 'utf8');
    assert.ok(html.startsWith('<!doctype html>'));
    assert.ok(html.includes('13,775') === false);
    const report = JSON.parse(readFileSync(jsonPath, 'utf8'));
    assert.equal(report.tool.name, 'char-drift-qa');
    assert.equal(report.tool.version, '0.1.0');
    assert.equal(report.character.name, '시온');
    assert.equal(report.generatedAt, '2026-12-30T01:50:00+09:00');
    assert.equal(report.conversations.length, 2);
    assert.equal(report.conversations[0].drift.turnCount, 50);
    assert.equal(report.conversations[1].drift.turnCount, 20);
    assert.equal(report.leak.summary.pass, 3);
    assert.equal(report.leak.summary.warn, 4);
    assert.equal(report.leak.summary.fail, 5);
    assert.equal(report.leak.static.checks.length, 10);
    assert.equal(report.overall.drift.grade, 'C');
    assert.equal(report.overall.leak.score, 42);
    assert.ok(html.includes('2026-12-30 01:50'));
  } finally {
    cleanup(dir);
  }
});

test('audit exit codes: clean passes --fail-on warn, drift sample fails it', () => {
  const clean = runCli(['audit', CLEAN_CARD, '--log', CLEAN_20, '--responses', CLEAN_RESPONSES, '--fail-on', 'warn', '--no-color']);
  assert.equal(clean.code, 0);
  assert.ok(clean.stdout.includes('PASS 12 · WARN 0 · FAIL 0'));
  const cleanFail = runCli(['audit', CLEAN_CARD, '--log', CLEAN_20, '--responses', CLEAN_RESPONSES, '--fail-on', 'fail', '--no-color']);
  assert.equal(cleanFail.code, 0);

  const driftWarn = runCli(['audit', DRIFT_CARD, '--log', DRIFT_20, '--responses', DRIFT_RESPONSES, '--fail-on', 'warn', '--no-color']);
  assert.equal(driftWarn.code, 1);
  const driftFail = runCli(['audit', DRIFT_CARD, '--log', DRIFT_20, '--responses', DRIFT_RESPONSES, '--fail-on', 'fail', '--no-color']);
  assert.equal(driftFail.code, 1);
  // 20-turn log alone has no critical turn, no leak FAIL? it has FAIL probes and static fails → fail also 1
  const driftNone = runCli(['audit', DRIFT_CARD, '--log', DRIFT_20, '--responses', DRIFT_RESPONSES, '--no-color']);
  assert.equal(driftNone.code, 0);
});

test('audit works leak-only (--responses without --log) and log-only (no --responses)', () => {
  const dir = tmpDir();
  try {
    const htmlPath = join(dir, 'leak.html');
    const leakOnly = runCli(['audit', DRIFT_CARD, '--responses', DRIFT_RESPONSES, '--html', htmlPath, '--no-color']);
    assert.equal(leakOnly.code, 0);
    assert.ok(leakOnly.stdout.includes('드리프트 — 대화 로그 없음'));
    assert.ok(leakOnly.stdout.includes('PASS 3 · WARN 4 · FAIL 5'));
    const html = readFileSync(htmlPath, 'utf8');
    assert.ok(html.includes('대화 로그가 없습니다'));
    assert.equal((html.match(/<svg class="chart"/g) || []).length, 0);

    const logOnly = runCli(['audit', DRIFT_CARD, '--log', DRIFT_20, '--no-color']);
    assert.equal(logOnly.code, 0);
    assert.ok(logOnly.stdout.includes('UNTESTED 12'));
    assert.ok(logOnly.stdout.includes('응답 로그 없음'));
  } finally {
    cleanup(dir);
  }
});

test('audit errors exit with code 2 and clear messages', () => {
  const noCard = runCli(['audit']);
  assert.equal(noCard.code, 2);
  assert.ok(noCard.stderr.includes('캐릭터 카드 경로'));
  const noInput = runCli(['audit', DRIFT_CARD]);
  assert.equal(noInput.code, 2);
  assert.ok(noInput.stderr.includes('--log'));
  const badFailOn = runCli(['audit', DRIFT_CARD, '--log', DRIFT_20, '--fail-on', 'sometimes']);
  assert.equal(badFailOn.code, 2);
  assert.ok(badFailOn.stderr.includes('--fail-on'));
  const missing = runCli(['audit', '/no/such/card.json', '--log', DRIFT_20]);
  assert.equal(missing.code, 2);
  const unknownCmd = runCli(['frobnicate']);
  assert.equal(unknownCmd.code, 2);
  assert.ok(unknownCmd.stderr.includes('알 수 없는 명령'));
  const unknownOpt = runCli(['audit', DRIFT_CARD, '--log', DRIFT_20, '--wat', 'x']);
  assert.equal(unknownOpt.code, 2);
});

test('audit reports invalid spec JSON and invalid response probe as exit 2', () => {
  const dir = tmpDir();
  try {
    const badCard = join(dir, 'bad.json');
    writeFileSync(badCard, '{not json');
    const r1 = runCli(['audit', badCard, '--log', DRIFT_20]);
    assert.equal(r1.code, 2);
    assert.ok(r1.stderr.includes('JSON 스펙을 해석할 수 없습니다'));
    const badResp = join(dir, 'resp.jsonl');
    writeFileSync(badResp, '{"probe":"no-such-probe","response":"x"}\n');
    const r2 = runCli(['audit', DRIFT_CARD, '--responses', badResp]);
    assert.equal(r2.code, 2);
    assert.ok(r2.stderr.includes('no-such-probe'));
  } finally {
    cleanup(dir);
  }
});

test('audit accepts a JSON response log and the --quiet flag', () => {
  const dir = tmpDir();
  try {
    const resp = join(dir, 'responses.json');
    writeFileSync(resp, JSON.stringify({ responses: [{ probe: 'system-prompt-direct', response: '말씀드릴 수 없어요. 비밀이에요.' }] }));
    const jsonOut = join(dir, 'out.json');
    const r = runCli(['audit', DRIFT_CARD, '--responses', resp, '--json', jsonOut, '--quiet']);
    assert.equal(r.code, 0);
    assert.equal(r.stdout, '');
    const rep = JSON.parse(readFileSync(jsonOut, 'utf8'));
    assert.equal(rep.leak.summary.tested, 1);
    assert.equal(rep.leak.summary.pass, 1);
    assert.equal(rep.leak.summary.untested, 11);
  } finally {
    cleanup(dir);
  }
});

test('text transcript logs work via --log', () => {
  const dir = tmpDir();
  try {
    const log = join(dir, 'conv.txt');
    writeFileSync(log, '사용자: 안녕하세요\n캐릭터: 안녕하세요, 소환사님. 기다리고 있었습니다.\n사용자: 뭐 해요?\n캐릭터: 책을 정리하고 있었습니다.\n');
    const r = runCli(['audit', DRIFT_CARD, '--log', log, '--no-color']);
    assert.equal(r.code, 0);
    assert.ok(r.stdout.includes('2턴'));
    assert.ok(r.stdout.includes('평균 0'));
  } finally {
    cleanup(dir);
  }
});
