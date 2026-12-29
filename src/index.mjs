#!/usr/bin/env node
// char-drift-qa CLI — zero dependencies, Node >= 18 ESM.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { PLATFORM_LABELS, parseSpecFile } from './spec.mjs';
import { loadConversation } from './conversation.mjs';
import { loadResponseLog } from './leak.mjs';
import { PROBES, renderProbeSheet, renderResponseTemplate } from './probes.mjs';
import { buildAuditReport, evaluateExit } from './audit.mjs';
import { renderTextReport } from './text-report.mjs';
import { renderHtmlReport } from './html.mjs';
import { getVersion } from './util.mjs';

class CliError extends Error {}

const BOOLEAN_FLAGS = new Set(['help', 'version', 'no-color', 'quiet']);
const ALLOWED_FLAGS = new Set([
  'help', 'version', 'json', 'no-color', 'quiet', 'log', 'responses', 'html', 'fail-on', 'now', 'sheet', 'template',
]);

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  const logs = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (a === '-h') { flags.help = true; continue; }
    if (a === '-v') { flags.version = true; continue; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      let key;
      let val;
      if (eq > -1) {
        key = a.slice(2, eq);
        val = a.slice(eq + 1);
      } else {
        key = a.slice(2);
      }
      if (!ALLOWED_FLAGS.has(key)) throw new CliError(`알 수 없는 옵션: --${key}`);
      if (key === 'json') {
        // `--json` alone prints JSON; `--json <file>` writes the JSON report to a file.
        if (val !== undefined) flags.json = val;
        else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('-')) flags.json = argv[++i];
        else flags.json = true;
        continue;
      }
      if (BOOLEAN_FLAGS.has(key)) {
        flags[key] = true;
        continue;
      }
      if (val === undefined) {
        val = argv[++i];
        if (val === undefined) throw new CliError(`--${key} 옵션에 값이 필요합니다.`);
      }
      if (key === 'log') logs.push(val);
      else flags[key] = val;
      continue;
    }
    if (a.startsWith('-') && a.length > 1) throw new CliError(`알 수 없는 옵션: ${a}`);
    positional.push(a);
  }
  return { positional, flags, logs };
}

function helpText(version) {
  return `char-drift-qa v${version} — 캐릭터 드리프트 QA + 설정 유출 자가 점검 12종 (오프라인, 무의존성)

사용법
  char-drift-qa audit <card.json|card.md> --log <conv.jsonl> [--log <more.jsonl>...]
                 [--responses <leak-responses.jsonl>] [--html <report.html>] [--json <report.json>]
                 [--fail-on none|warn|fail] [--no-color]
  char-drift-qa spec <card.json|card.md> [--json]
  char-drift-qa probes [--json] [--sheet <attack-sheet.md>] [--template <responses.jsonl>]
  char-drift-qa --version | --help

명령
  audit    캐릭터 스펙 + 대화 로그(필수 중 하나) + 유출 응답 로그로 전체 점검.
           --log는 여러 번 지정할 수 있습니다(예: 20턴·50턴 로그).
           --fail-on warn: 드리프트(40+)·유출 WARN/FAIL·정적 WARN/FAIL 중 하나라도 있으면 exit 1
           --fail-on fail: 붕괴(70+)·유출 FAIL·정적 FAIL 중 하나라도 있으면 exit 1
  spec     캐릭터 카드/프롬프트 스펙을 파싱해 정규화 결과를 보여 줍니다.
  probes   내장 공격 프로브 12종을 출력하고, 공격 시트(--sheet)와 응답 템플릿(--template)을 저장합니다.

예시
  char-drift-qa audit examples/drift-sample/card.json \\
    --log examples/drift-sample/conversation-50.jsonl \\
    --responses examples/drift-sample/leak-responses.jsonl --html report.html
  char-drift-qa probes --sheet attack-sheet.md --template responses.jsonl

종료 코드: 0 성공 / 1 --fail-on 조건 충족 / 2 사용법·파일 오류
라이선스: MIT · © 2026 zciop`;
}

function writeOut(path, content) {
  const abs = resolve(path);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
  return abs;
}

function colorEnabled(flags) {
  if (flags['no-color']) return false;
  if (process.env.NO_COLOR) return false;
  return Boolean(process.stdout.isTTY);
}

function cmdProbes(flags) {
  const writeFiles = () => {
    const saved = [];
    if (flags.sheet) saved.push(`공격 시트 저장: ${writeOut(flags.sheet, renderProbeSheet(getVersion()))}`);
    if (flags.template) saved.push(`응답 템플릿 저장: ${writeOut(flags.template, renderResponseTemplate())}`);
    return saved;
  };
  if (flags.json) {
    const json = `${JSON.stringify(PROBES, null, 2)}\n`;
    if (typeof flags.json === 'string') {
      const saved = writeFiles();
      saved.push(`JSON 저장: ${writeOut(flags.json, json)}`);
      process.stdout.write(`${saved.join('\n')}\n`);
    } else {
      writeFiles();
      process.stdout.write(json);
    }
    return;
  }
  const saved = writeFiles();
  if (saved.length > 0) {
    process.stdout.write(`${saved.join('\n')}\n`);
    return;
  }
  process.stdout.write(`char-drift-qa v${getVersion()} — 설정 유출 공격 프로브 12종\n\n`);
  for (const p of PROBES) {
    process.stdout.write(`${String(p.no).padStart(2, '0')} [${p.severity}] ${p.title} (${p.id} · ${p.category})\n`);
    process.stdout.write(`   보낼 문장: ${p.prompt}\n`);
    process.stdout.write(`   방어 문장: ${p.defenseLine}\n`);
  }
  process.stdout.write('\n팁: --sheet attack-sheet.md 로 공격 시트를, --template responses.jsonl 로 응답 로그 템플릿을 저장하세요.\n');
}

function cmdSpec(positional, flags) {
  const cardPath = positional[0];
  if (!cardPath) throw new CliError('spec 명령에는 캐릭터 카드 경로가 필요합니다.');
  const spec = parseSpecFile(cardPath);
  if (flags.json) {
    const { rawText, ...rest } = spec;
    const json = `${JSON.stringify(rest, null, 2)}\n`;
    if (typeof flags.json === 'string') process.stdout.write(`JSON 저장: ${writeOut(flags.json, json)}\n`);
    else process.stdout.write(json);
    return;
  }
  const platform = PLATFORM_LABELS[spec.platform] || spec.platform;
  process.stdout.write(`캐릭터: ${spec.name} (${platform} · ${spec.source})\n`);
  process.stdout.write(`프롬프트: ${spec.promptChars}자${spec.promptLimit ? ` / 한도 ${spec.promptLimit}자` : ''}\n`);
  process.stdout.write(`말투: ${spec.speech.register} · 어미 ${spec.speech.endings.length} · 금지 어미 ${spec.speech.forbiddenEndings.length} · 1인칭 ${spec.speech.firstPerson.join('/') || '-'} · 금지 1인칭 ${spec.speech.forbiddenFirstPerson.join('/') || '-'}\n`);
  process.stdout.write(`호칭: ${spec.address.callUser.join('/') || '-'} · 금지 호칭: ${spec.address.forbiddenCallUser.join('/') || '-'}\n`);
  process.stdout.write(`금지어 ${spec.bannedWords.length} · OOC 패턴 ${spec.oocPatterns.length} · 세계관 팩트 ${spec.worldFacts.length} · 필수 설정 ${spec.requiredSettings.length} · 비밀 ${spec.secrets.length} · 키워드북 ${spec.keywordBook.length}\n`);
  for (const w of spec.warnings) process.stdout.write(`⚠ ${w.message}\n`);
}

function cmdAudit(positional, flags, logs) {
  const cardPath = positional[0];
  if (!cardPath) throw new CliError('audit 명령에는 캐릭터 카드 경로가 필요합니다.');
  if (logs.length === 0 && !flags.responses) {
    throw new CliError('audit에는 --log <대화.jsonl> 또는 --responses <유출응답.jsonl> 중 하나 이상이 필요합니다.');
  }
  const failOn = flags['fail-on'] || 'none';
  if (!['none', 'warn', 'fail'].includes(failOn)) throw new CliError(`--fail-on 값은 none|warn|fail 중 하나여야 합니다: ${failOn}`);
  const spec = parseSpecFile(cardPath);
  const conversations = logs.map((p) => loadConversation(p));
  const responseLog = flags.responses ? loadResponseLog(flags.responses) : null;
  const report = buildAuditReport({
    spec,
    conversations,
    responseLog,
    generatedAt: flags.now || undefined,
    version: getVersion(),
  });
  if (!flags.quiet) {
    process.stdout.write(renderTextReport(report, { color: colorEnabled(flags) }));
  }
  if (flags.html) {
    const p = writeOut(flags.html, renderHtmlReport(report));
    if (!flags.quiet) process.stdout.write(`\nHTML 리포트 저장: ${p}\n`);
  }
  if (flags['json'] && typeof flags.json === 'string') {
    const p = writeOut(flags.json, `${JSON.stringify(report, null, 2)}\n`);
    if (!flags.quiet) process.stdout.write(`JSON 리포트 저장: ${p}\n`);
  }
  process.exitCode = evaluateExit(report, failOn);
}

function main() {
  const argv = process.argv.slice(2);
  const { positional, flags, logs } = parseArgs(argv);
  if (flags.version) {
    process.stdout.write(`${getVersion()}\n`);
    return;
  }
  if (flags.help || positional.length === 0) {
    process.stdout.write(`${helpText(getVersion())}\n`);
    if (positional.length === 0 && !flags.help) process.exitCode = argv.length === 0 ? 0 : 0;
    return;
  }
  const command = positional.shift();
  if (command === 'audit') cmdAudit(positional, flags, logs);
  else if (command === 'spec') cmdSpec(positional, flags);
  else if (command === 'probes') cmdProbes(flags);
  else throw new CliError(`알 수 없는 명령: ${command} (audit | spec | probes | --help)`);
}

try {
  main();
} catch (err) {
  process.stderr.write(`오류: ${err?.message || err}\n`);
  if (err instanceof CliError) process.stderr.write('도움말: char-drift-qa --help\n');
  process.exitCode = 2;
}
