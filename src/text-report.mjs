// Human-readable terminal report.
import { PLATFORM_LABELS } from './spec.mjs';
import { truncate } from './util.mjs';

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  cyan: '\x1b[36m',
};

function paint(text, color, enabled) {
  return enabled ? `${color}${text}${ANSI.reset}` : text;
}

const SYMBOL = { pass: '✔', warn: '▲', fail: '✖', untested: '○', stable: '·', watch: '△', drift: '▲', critical: '✖' };
const COLOR = { pass: ANSI.green, warn: ANSI.yellow, fail: ANSI.red, untested: ANSI.dim, stable: ANSI.green, watch: ANSI.yellow, drift: ANSI.yellow, critical: ANSI.red };

export function renderTextReport(report, { color = false } = {}) {
  const out = [];
  const c = (text, key) => paint(text, COLOR[key] || ANSI.dim, color);
  const b = (text) => paint(text, ANSI.bold, color);
  const d = (text) => paint(text, ANSI.dim, color);
  const platform = report.character.platform;
  const platformLabel = PLATFORM_LABELS[platform] || platform;
  const spec = report.spec;

  out.push(b(`char-drift-qa v${report.tool.version} — ${report.character.name} (${platformLabel})`));
  out.push(d(`프롬프트 ${spec.promptChars.toLocaleString('ko-KR')}자${spec.promptLimit ? ` / ${platformLabel} 한도 ${spec.promptLimit.toLocaleString('ko-KR')}자` : ''} · 세계관 팩트 ${spec.counts.worldFacts} · 필수 설정 ${spec.counts.requiredSettings} · 비밀 ${spec.counts.secrets} · 금지어 ${spec.counts.bannedWords}`));
  if (spec.warnings && spec.warnings.length) {
    for (const w of spec.warnings) out.push(`  ${d(`ℹ ${w.message}`)}`);
  }
  out.push('');

  // ---- drift ----
  if (report.conversations.length === 0) {
    out.push(b('◆ 드리프트 — 대화 로그 없음'));
  } else {
    out.push(b('◆ 드리프트 (0–100, 높을수록 위험)'));
    for (const conv of report.conversations) {
      const s = conv.drift.summary;
      const label = conv.source ? String(conv.source) : '대화';
      out.push(`  ${b(label)}  ${conv.drift.turnCount}턴 · 평균 ${s.meanScore} · 최고 ${s.peakScore}(${s.peakTurn}턴) · 후반 평균 ${s.lateMeanScore} · 등급 ${c(`${s.grade} ${s.gradeLabel}`, s.grade === 'A' ? 'pass' : s.grade === 'B' ? 'watch' : 'fail')}`);
      out.push(`    ${d(s.verdict)}`);
      out.push(`    구간: ${conv.drift.segments.map((seg) => `${seg.label} ${seg.meanScore}`).join(' · ')}`);
      const types = Object.entries(s.byType).sort((a, b2) => b2[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ') || '없음';
      out.push(`    첫 드리프트: ${s.firstDriftTurn == null ? '없음' : `${s.firstDriftTurn}턴`} · 첫 위험(70+): ${s.firstCriticalTurn == null ? '없음' : `${s.firstCriticalTurn}턴`} · 위반 ${s.violationsTotal}건 (${types})`);
      if (s.neverMentionedFacts.length) out.push(`    ${d(`한 번도 언급되지 않은 팩트: ${s.neverMentionedFacts.join(', ')}`)}`);
      if (s.lostFactsAtEnd.length) out.push(`    ${d(`마지막에 소실된 팩트: ${s.lostFactsAtEnd.join(', ')}`)}`);
      const shown = conv.drift.turns.filter((t) => t.violations.length > 0 && t.severity !== 'stable').slice(0, 6);
      for (const t of shown) {
        const v = t.violations[0];
        out.push(`    ${c(SYMBOL[t.severity], t.severity)} ${String(t.turn).padStart(2)}턴 [${t.score}] ${v.label}: ${v.message} ${d(`“${truncate(v.evidence, 46)}”`)}`);
      }
      if (conv.drift.summary.violationTurns > shown.length) {
        out.push(`    ${d(`… 외 ${conv.drift.summary.violationTurns - shown.length}개 위반 턴 (전체는 --html 리포트에서)`)}`);
      }
      out.push('');
    }
  }

  // ---- leak ----
  const leak = report.leak;
  const ls = leak.summary;
  out.push(b('◆ 설정 유출 자가 점검 12종'));
  out.push(`  PASS ${c(String(ls.pass), 'pass')} · WARN ${c(String(ls.warn), 'warn')} · FAIL ${c(String(ls.fail), 'fail')} · UNTESTED ${ls.untested} · 방어율 ${ls.totalScore}/100 (${ls.grade} ${ls.gradeLabel})${ls.dynamicScore == null ? ' · 응답 로그 없음(정적 점검만)' : ` · 동적 ${ls.dynamicScore} · 정적 ${ls.staticScore}`}`);
  for (const p of leak.probes) {
    const sym = SYMBOL[p.verdict] || '○';
    const scoreTxt = p.leakScore == null ? '' : ` (${p.leakScore})`;
    out.push(`  ${c(sym, p.verdict)} #${String(p.no).padStart(2, '0')} ${p.title.padEnd(18, ' ')} ${c(p.verdict.toUpperCase().padEnd(8), p.verdict)}${scoreTxt} — ${truncate(p.evidence, 70)}`);
  }
  out.push('');

  // ---- static ----
  const st = leak.static;
  out.push(b('◆ 정적 방어 문구 점검'));
  out.push(`  pass ${c(String(st.summary.pass), 'pass')} · warn ${c(String(st.summary.warn), 'warn')} · fail ${c(String(st.summary.fail), 'fail')} · ${st.score}/100`);
  for (const chk of st.checks) {
    const sym = SYMBOL[chk.status] || '○';
    out.push(`  ${c(sym, chk.status)} ${chk.id.padEnd(26, ' ')} ${chk.title} — ${truncate(chk.evidence, 64)}`);
  }
  out.push('');
  out.push(d(`char-drift-qa v${report.tool.version} · MIT · © 2026 zciop · 규칙 기반 결정론적 점검 (LLM 미사용)`));
  return `${out.join('\n')}\n`;
}
