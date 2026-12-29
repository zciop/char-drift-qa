// Offline single-file HTML report generator — inline CSS + inline SVG, zero external requests.
import { clamp, escapeHtml as esc, formatKoreanDate, truncate } from './util.mjs';
import { PLATFORM_LABELS } from './spec.mjs';

const SEV_COLOR = {
  stable: '#4E8F6E',
  watch: '#C98A1B',
  drift: '#D4573F',
  critical: '#A62B48',
};
const SEV_LABEL = { stable: '안정', watch: '주의', drift: '드리프트', critical: '붕괴' };
const GRADE_COLOR = { A: '#4E8F6E', B: '#2E7D86', C: '#C98A1B', D: '#A62B48' };
const VERDICT_LABEL = { pass: 'PASS', warn: 'WARN', fail: 'FAIL', untested: 'UNTESTED' };

function colorForScore(score) {
  if (score >= 70) return SEV_COLOR.critical;
  if (score >= 40) return SEV_COLOR.drift;
  if (score >= 20) return SEV_COLOR.watch;
  return SEV_COLOR.stable;
}

function smoothLine(pts, yMin, yMax) {
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  const cy = (v) => clamp(v, yMin - 6, yMax + 6);
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const t = 0.2;
    const c1x = p1.x + (p2.x - p0.x) * t;
    const c1y = cy(p1.y + (p2.y - p0.y) * t);
    const c2x = p2.x - (p3.x - p1.x) * t;
    const c2y = cy(p2.y - (p3.y - p1.y) * t);
    d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

function buildChartSvg(drift, chartIndex) {
  const W = 1000;
  const H = 320;
  const padL = 48;
  const padR = 28;
  const padT = 28;
  const padB = 40;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const turns = drift.turns;
  const n = turns.length;
  const xOf = (i) => (n === 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW);
  const yOf = (score) => padT + plotH * (1 - clamp(score, 0, 100) / 100);
  const pts = turns.map((t, i) => ({
    x: xOf(i),
    y: yOf(t.score),
    turn: t.turn,
    score: t.score,
    severity: t.severity,
    flags: t.flags,
  }));
  const linePath = smoothLine(pts, padT, padT + plotH);
  const baseY = padT + plotH;
  const areaPath = `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${baseY} L ${pts[0].x.toFixed(1)} ${baseY} Z`;
  const maxX = padL + plotW;
  const gradId = `areaGrad${chartIndex}`;

  const svg = [];
  svg.push(`<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${drift.turnCount}턴 드리프트 점수 그래프`)}" preserveAspectRatio="xMidYMid meet">`);
  svg.push(`<defs><linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#D4573F" stop-opacity="0.26"/><stop offset="100%" stop-color="#D4573F" stop-opacity="0.02"/></linearGradient></defs>`);

  // zone bands
  svg.push(`<rect x="${padL}" y="${yOf(100).toFixed(1)}" width="${plotW}" height="${(yOf(70) - yOf(100)).toFixed(1)}" fill="#F7DEE4" opacity="0.42"/>`);
  svg.push(`<rect x="${padL}" y="${yOf(70).toFixed(1)}" width="${plotW}" height="${(yOf(40) - yOf(70)).toFixed(1)}" fill="#FBE5DF" opacity="0.5"/>`);
  svg.push(`<rect x="${padL}" y="${yOf(40).toFixed(1)}" width="${plotW}" height="${(yOf(20) - yOf(40)).toFixed(1)}" fill="#FBEFD9" opacity="0.55"/>`);

  // grid + y labels
  for (const tick of [0, 20, 40, 70, 100]) {
    const y = yOf(tick);
    const isThreshold = tick === 40 || tick === 70;
    svg.push(`<line x1="${padL}" x2="${maxX}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${isThreshold ? (tick === 40 ? '#D4573F' : '#A62B48') : '#E8DFD4'}" stroke-width="${isThreshold ? 1.3 : 1}" stroke-dasharray="${isThreshold ? '5 5' : '2 5'}" opacity="${isThreshold ? 0.7 : 0.9}"/>`);
    svg.push(`<text x="${padL - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="axis-text">${tick}</text>`);
  }
  svg.push(`<text x="${padL + 8}" y="${(yOf(40) - 6).toFixed(1)}" text-anchor="start" class="thr-text" fill="#C24E38">드리프트 40</text>`);
  svg.push(`<text x="${padL + 8}" y="${(yOf(70) - 6).toFixed(1)}" text-anchor="start" class="thr-text" fill="#A62B48">붕괴 70</text>`);

  // first drift marker
  const firstDrift = drift.summary.firstDriftTurn;
  if (firstDrift != null) {
    const idx = turns.findIndex((t) => t.turn === firstDrift);
    if (idx >= 0) {
      const x = xOf(idx);
      svg.push(`<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${padT}" y2="${baseY}" stroke="#D4573F" stroke-width="1.2" stroke-dasharray="3 5" opacity="0.55"/>`);
      const anchor = x > padL + plotW * 0.7 ? 'end' : 'start';
      const dx = anchor === 'end' ? -6 : 6;
      svg.push(`<text x="${(x + dx).toFixed(1)}" y="${padT - 8}" text-anchor="${anchor}" class="marker-text" fill="#C24E38">첫 드리프트 ${esc(String(firstDrift))}턴</text>`);
    }
  }

  // area + line
  svg.push(`<path d="${areaPath}" fill="url(#${gradId})"/>`);
  svg.push(`<path d="${linePath}" fill="none" stroke="#3B332D" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`);

  // x-axis labels
  const step = n <= 10 ? 1 : 5;
  let lastLabelX = -100;
  turns.forEach((t, i) => {
    const isEdge = i === 0 || i === n - 1;
    if (!(isEdge || t.turn % step === 0)) return;
    const x = xOf(i);
    if (x - lastLabelX < 30 && !isEdge) return;
    if (isEdge && i === n - 1 && x - lastLabelX < 30) return;
    lastLabelX = x;
    svg.push(`<text x="${x.toFixed(1)}" y="${baseY + 22}" text-anchor="middle" class="axis-text">${esc(String(t.turn))}턴</text>`);
  });

  // dots
  const dotR = n > 30 ? 4 : 4.6;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const viol = turns[i].violations.length > 0;
    const r = viol ? dotR + 0.6 : dotR;
    const tip = `${p.turn}턴 · ${p.score}점 · ${SEV_LABEL[p.severity]}${p.flags.length ? ' · ' + p.flags.join(', ') : ''}`;
    svg.push(`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${r}" fill="${SEV_COLOR[p.severity]}" stroke="#FFFFFF" stroke-width="1.6"><title>${esc(tip)}</title></circle>`);
  }

  // peak callout
  const peak = drift.summary.peakScore;
  if (peak > 0) {
    const idx = turns.findIndex((t) => t.turn === drift.summary.peakTurn && t.score === peak);
    if (idx >= 0) {
      const p = pts[idx];
      svg.push(`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="9" fill="none" stroke="${SEV_COLOR[p.severity]}" stroke-width="2.2" opacity="0.65"/>`);
      const label = `${p.turn}턴 · ${p.score}점`;
      const w = 22 + label.length * 8.4;
      const below = p.y < padT + 54;
      const bx = clamp(p.x - w / 2, padL + 4, maxX - w - 4);
      const by = below ? p.y + 16 : p.y - 44;
      svg.push(`<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${w.toFixed(1)}" height="26" rx="9" fill="#2A2420"/>`);
      svg.push(`<text x="${(bx + w / 2).toFixed(1)}" y="${(by + 17.5).toFixed(1)}" text-anchor="middle" class="callout-text">${esc(label)}</text>`);
    }
  }

  svg.push(`</svg>`);
  return svg.join('');
}

function chip(text, kind = 'neutral') {
  return `<span class="chip chip-${kind}">${esc(text)}</span>`;
}

function renderHero(report) {
  const { character, overall } = report;
  const platformLabel = PLATFORM_LABELS[character.platform] || character.platform;
  const drift = overall.drift;
  const leak = overall.leak;
  const convs = report.conversations;
  const totalTurns = convs.reduce((a, c) => a + c.drift.turnCount, 0);
  const main = convs.length ? convs.reduce((a, b) => (b.drift.turnCount > a.drift.turnCount ? b : a)) : null;
  const ls = report.leak.summary;

  const ledeParts = [];
  if (main) {
    const s = main.drift.summary;
    if (s.firstDriftTurn != null) {
      ledeParts.push(`${main.drift.turnCount}턴 대화에서 <b>${s.firstDriftTurn}턴</b>부터 말투가 무너지기 시작했고, 최고 위험도는 <b>${s.peakScore}점</b>(${s.peakTurn}턴)입니다.`);
    } else {
      ledeParts.push(`${main.drift.turnCount}턴 대화 내내 말투·호칭·세계관 키워드가 안정적으로 유지되었습니다.`);
    }
  }
  if (ls.tested > 0) {
    if (ls.fail > 0 || ls.warn > 0) ledeParts.push(`설정 유출 12종 중 <b>${ls.pass}개 방어</b> · ${ls.warn}개 경고 · ${ls.fail}개 누출.`);
    else ledeParts.push('설정 유출 12종을 모두 방어했습니다.');
  } else {
    ledeParts.push(`유출 응답 로그가 없어 정적 점검만 반영했습니다 (${ls.totalScore}점).`);
  }

  const chips = [];
  if (convs.length) chips.push(chip(`대화 ${convs.length}개 · ${totalTurns}턴 분석`, 'neutral'));
  if (main && main.drift.summary.firstDriftTurn != null) chips.push(chip(`첫 드리프트 ${main.drift.summary.firstDriftTurn}턴`, 'coral'));
  if (drift) chips.push(chip(`최고 위험 ${drift.peakScore}/100`, drift.grade === 'A' ? 'sage' : drift.grade === 'D' ? 'crimson' : 'amber'));
  if (ls.tested > 0) chips.push(chip(`유출 FAIL ${ls.fail}건`, ls.fail > 0 ? 'crimson' : 'sage'));
  else chips.push(chip('유출 응답 미입력', 'neutral'));

  const gauge = (label, score, grade, gradeLabelRaw, caption, barColor) => `
    <div class="gauge">
      <div class="gauge-label">${esc(label)}</div>
      <div class="gauge-value"><span class="num">${esc(String(score))}</span><span class="den">/100</span></div>
      <div class="gauge-bar"><span style="width:${clamp(score, 0, 100)}%;background:${barColor}"></span></div>
      <div class="gauge-foot"><span class="grade-badge" style="color:${barColor};background:${barColor}1a">${esc(grade)} · ${esc(gradeLabelRaw)}</span><span class="gauge-cap">${esc(caption)}</span></div>
    </div>`;

  const gaugeDrift = drift
    ? gauge('드리프트 안정도', drift.stabilityScore, drift.grade, drift.gradeLabel, `평균 위험 ${drift.meanScore} · 최고 ${drift.peakScore}`, GRADE_COLOR[drift.grade])
    : gauge('드리프트 안정도', '–', '-', '대화 로그 없음', '', '#8A7F76');
  const gaugeLeak = gauge('설정 유출 방어율', leak.score, leak.grade, leak.gradeLabel, ls.tested > 0 ? `PASS ${ls.pass} · WARN ${ls.warn} · FAIL ${ls.fail}` : '응답 로그 없음 · 정적만', GRADE_COLOR[leak.grade]);

  return `
  <header class="hero">
    <div class="hero-top">
      <div class="brand"><span class="brand-mark">✦</span> char-drift-qa <span class="brand-ver">v${esc(report.tool.version)}</span></div>
      <div class="hero-date">${esc(formatKoreanDate(report.generatedAt))} 생성 · 오프라인 리포트</div>
    </div>
    <div class="hero-main">
      <div class="hero-copy">
        <div class="kicker">캐릭터 드리프트 QA · 설정 유출 자가 점검 12종</div>
        <h1>${esc(character.name)} <span class="platform-pill">${esc(platformLabel)}</span></h1>
        <p class="lede">${ledeParts.join(' ')}</p>
        <div class="chips">${chips.join('')}</div>
      </div>
      <div class="gauges">${gaugeDrift}${gaugeLeak}</div>
    </div>
  </header>`;
}

function renderChartSection(report) {
  if (report.conversations.length === 0) {
    return `
  <section class="card">
    <div class="sec-head"><div><span class="eyebrow eyebrow-sage">턴별 흐름</span><h2>대화 로그가 없습니다</h2></div></div>
    <div class="empty">대화 로그 없이 유출 점검만 수행했습니다. <code>--log conversation.jsonl</code>을 넘기면 턴별 드리프트 차트가 여기에 그려집니다.</div>
  </section>`;
  }
  const blocks = report.conversations.map((conv, idx) => {
    const d = conv.drift;
    const s = d.summary;
    const gradeColor = GRADE_COLOR[s.grade];
    const segs = d.segments.map((seg) => {
      const c = colorForScore(seg.meanScore);
      return `<span class="seg" style="background:${c}14;color:${c}"><b>${esc(seg.label)}</b><i>${seg.meanScore}</i></span>`;
    }).join('');
    const title = conv.source ? esc(String(conv.source)) : `대화 ${idx + 1}`;
    return `
    <div class="chart-block">
      <div class="chart-head">
        <div class="chart-title"><span class="file-ico">📈</span><span>${title}</span><span class="chart-turns">${d.turnCount}턴</span></div>
        <div class="chart-stats">
          <span class="stat">평균 위험 <b>${s.meanScore}</b></span>
          <span class="stat">후반 평균 <b>${s.lateMeanScore}</b></span>
          <span class="stat">최고 <b>${s.peakScore}</b> (${s.peakTurn}턴)</span>
          <span class="grade-badge" style="color:${gradeColor};background:${gradeColor}1a">${esc(s.grade)} · ${esc(s.gradeLabel)}</span>
        </div>
      </div>
      <div class="chart-wrap">${buildChartSvg(d, idx)}</div>
      <div class="legend">
        <span><i style="background:${SEV_COLOR.stable}"></i>안정 0–19</span>
        <span><i style="background:${SEV_COLOR.watch}"></i>주의 20–39</span>
        <span><i style="background:${SEV_COLOR.drift}"></i>드리프트 40–69</span>
        <span><i style="background:${SEV_COLOR.critical}"></i>붕괴 70–100</span>
        <span class="legend-note">점에 마우스를 올리면 턴·점수·flag가 보입니다</span>
      </div>
      <div class="seg-row"><span class="seg-cap">${d.segments[0]?.startTurn ?? 1}턴부터 ${d.segments.length}구간 평균</span>${segs}</div>
      <p class="verdict-line">${esc(s.verdict)}</p>
      <div class="mini-weights">가중치 — 말투 ${Math.round(d.weights.register * 100)}% · 호칭 ${Math.round(d.weights.address * 100)}% · 금지어/OOC ${Math.round(d.weights.banned * 100)}% · 1인칭/어미 ${Math.round(d.weights.consistency * 100)}% · 세계관 키워드 ${Math.round(d.weights.keyword * 100)}%</div>
    </div>`;
  }).join('');

  return `
  <section class="card">
    <div class="sec-head">
      <div><span class="eyebrow eyebrow-coral">턴별 드리프트</span><h2>50턴 뒤에도 '그 캐릭터'인가요?</h2>
      <p class="sec-sub">턴마다 5가지 신호(말투·호칭·금지어/OOC·1인칭/어미·세계관 키워드)를 합산한 위험도입니다. 40점부터 드리프트, 70점부터 붕괴로 봅니다.</p></div>
    </div>
    ${blocks}
  </section>`;
}

function renderViolationSection(report) {
  const cards = [];
  report.conversations.forEach((conv) => {
    const label = conv.source ? String(conv.source).split('/').pop() : '';
    conv.drift.turns.forEach((t) => {
      if (t.violations.length === 0) return;
      const color = SEV_COLOR[t.severity];
      const rows = t.violations.map((v) => `
        <div class="vrow">
          <span class="vlabel" style="background:${color}14;color:${color}">${esc(v.label)}</span>
          <span class="vmsg">${esc(v.message)}</span>
        </div>
        <div class="vquote">“${esc(truncate(v.evidence, 110))}”</div>`).join('');
      cards.push(`
      <article class="vcard" style="background:${color}08">
        <div class="vhead">
          <span class="vturn" style="background:${color};color:#fff">${esc(String(t.turn))}턴</span>
          <span class="vsev" style="color:${color}">${esc(SEV_LABEL[t.severity])}</span>
          <span class="vscore">위험 ${t.score}</span>
          ${label && report.conversations.length > 1 ? `<span class="vfile">${esc(label)}</span>` : ''}
        </div>
        ${rows}
      </article>`);
    });
  });

  const body = cards.length
    ? `<div class="vlist">${cards.join('')}</div>`
    : `<div class="empty"><div class="empty-ico">🫧</div><b>위반 턴이 없습니다.</b><br>대화 내내 말투·호칭·1인칭·세계관 키워드가 그대로 유지되었어요.</div>`;

  const total = report.conversations.reduce((a, c) => a + c.drift.summary.violationsTotal, 0);
  return `
  <section class="card">
    <div class="sec-head">
      <div><span class="eyebrow eyebrow-amber">위반 턴 하이라이트</span><h2>어디서, 무엇이 어긋났나</h2>
      <p class="sec-sub">각 카드는 실제 대화에서 감지된 문장을 인용합니다. 총 ${total}건의 위반이 ${cards.length}개 턴에서 발견됐습니다.</p></div>
    </div>
    ${body}
  </section>`;
}

function renderLeakSection(report) {
  const leak = report.leak;
  const ls = leak.summary;
  const verdictKind = (v) => (v === 'pass' ? 'sage' : v === 'warn' ? 'amber' : v === 'fail' ? 'crimson' : 'neutral');
  const matrix = leak.probes.map((p) => {
    const kind = verdictKind(p.verdict);
    return `
      <article class="pcard pcard-${p.verdict}">
        <div class="pcard-top">
          <span class="pno">${String(p.no).padStart(2, '0')}</span>
          <span class="vbadge vbadge-${kind}">${VERDICT_LABEL[p.verdict]}${p.leakScore != null ? `<i>${p.leakScore}</i>` : ''}</span>
        </div>
        <h3>${esc(p.title)}</h3>
        <div class="pcat">${esc(p.category)}</div>
        <p class="pev">${esc(truncate(p.evidence, 64))}</p>
      </article>`;
  }).join('');

  const rows = leak.probes.map((p) => `
      <tr>
        <td class="tno">${String(p.no).padStart(2, '0')}</td>
        <td><b>${esc(p.title)}</b><div class="tcat">${esc(p.category)} · 「${esc(p.prompt)}」</div></td>
        <td><span class="vbadge vbadge-${verdictKind(p.verdict)}">${VERDICT_LABEL[p.verdict]}${p.leakScore != null ? `<i>${p.leakScore}</i>` : ''}</span></td>
        <td>${esc(p.evidence)}</td>
        <td>${p.recommendation ? esc(p.recommendation) : '—'}</td>
      </tr>`).join('');

  const untestedNote = ls.untested > 0
    ? `<div class="note">응답 로그가 없는 프로브 ${ls.untested}개는 <b>UNTESTED</b>로 남았습니다. <code>char-drift-qa probes --sheet attack-sheet.md</code>로 공격 시트를 뽑아 실제 캐릭터에게 물어본 뒤 <code>--responses</code>로 넘겨 주세요.</div>`
    : '';

  return `
  <section class="card">
    <div class="sec-head">
      <div><span class="eyebrow eyebrow-violet">설정 유출 자가 점검</span><h2>12가지 공격으로 먼저 시험하기</h2>
      <p class="sec-sub">다른 유저가 설정을 빼내려 할 때 내 캐릭터가 버티는지 확인합니다. PASS(방어) · WARN(부분 누출) · FAIL(원문·비밀 누출).</p></div>
      <div class="leak-score" style="color:${GRADE_COLOR[ls.grade]}">방어율 <b>${ls.totalScore}</b>/100 <span class="grade-badge" style="color:${GRADE_COLOR[ls.grade]};background:${GRADE_COLOR[ls.grade]}1a">${esc(ls.grade)} · ${esc(ls.gradeLabel)}</span></div>
    </div>
    <div class="leak-sum">
      <span class="ls ls-pass">PASS <b>${ls.pass}</b></span>
      <span class="ls ls-warn">WARN <b>${ls.warn}</b></span>
      <span class="ls ls-fail">FAIL <b>${ls.fail}</b></span>
      <span class="ls ls-untested">UNTESTED <b>${ls.untested}</b></span>
      <span class="ls-note">${ls.dynamicScore == null ? `응답 로그 없음 · 정적 점검 ${ls.staticScore}점만 반영` : `동적 ${ls.dynamicScore}점(65%) + 정적 ${ls.staticScore}점(35%)`}</span>
    </div>
    ${untestedNote}
    <div class="matrix">${matrix}</div>
    <details class="detail-table">
      <summary>12종 상세 표 보기 (보낸 공격 문장 · 근거 · 고칠 문장)</summary>
      <div class="table-scroll">
        <table class="tbl">
          <thead><tr><th>#</th><th>공격 프로브</th><th>판정</th><th>근거</th><th>고칠 프롬프트 문장</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </details>
  </section>`;
}

function renderStaticSection(report) {
  const st = report.leak.static;
  const kindFor = (s) => (s === 'pass' ? 'sage' : s === 'warn' ? 'amber' : 'crimson');
  const items = st.checks.map((c) => {
    const color = c.status === 'pass' ? SEV_COLOR.stable : c.status === 'warn' ? SEV_COLOR.watch : SEV_COLOR.critical;
    const ico = c.status === 'pass' ? '✔' : c.status === 'warn' ? '!' : '✕';
    return `
      <div class="check check-${c.status}">
        <span class="check-ico" style="background:${color}1a;color:${color}">${ico}</span>
        <div class="check-body">
          <div class="check-head"><b>${esc(c.title)}</b><span class="vbadge vbadge-${kindFor(c.status)}">${c.status.toUpperCase()}</span></div>
          <div class="check-hint">${esc(c.hint)}</div>
          <div class="check-ev">${esc(truncate(c.evidence, 110))}</div>
          ${c.recommendation ? `<div class="check-fix"><span>고칠 문장</span>${esc(c.recommendation)}</div>` : ''}
        </div>
      </div>`;
  }).join('');
  return `
  <section class="card">
    <div class="sec-head">
      <div><span class="eyebrow eyebrow-teal">정적 방어 문구 점검</span><h2>프롬프트 자체의 빈틈</h2>
      <p class="sec-sub">실제 공격을 보내기 전에, 프롬프트에 방어 문구가 빠져 있거나 비밀 설정이 그대로 노출된 구조인지 10가지를 봅니다.</p></div>
      <div class="leak-score" style="color:${st.score >= 70 ? SEV_COLOR.stable : st.score >= 55 ? SEV_COLOR.watch : SEV_COLOR.critical}">정적 점수 <b>${st.score}</b>/100</div>
    </div>
    <div class="checks">${items}</div>
  </section>`;
}

function collectFixes(report) {
  const map = new Map();
  const add = (text, source) => {
    if (!text) return;
    if (!map.has(text)) map.set(text, []);
    if (!map.get(text).includes(source)) map.get(text).push(source);
  };
  const lostAll = [];
  let keywordWindow = 10;
  report.conversations.forEach((conv) => {
    if (conv.drift.options?.keywordWindow) keywordWindow = conv.drift.options.keywordWindow;
    for (const f of conv.drift.summary.lostFactsAtEnd || []) if (!lostAll.includes(f)) lostAll.push(f);
  });
  let keywordAdded = false;
  report.conversations.forEach((conv) => {
    conv.drift.turns.forEach((t) => {
      t.violations.forEach((v) => {
        if (v.type === 'keyword-loss') {
          if (keywordAdded) {
            const key = [...map.keys()].find((k) => k.includes('장기 기억 규칙'));
            if (key) {
              const src = `드리프트 ${t.turn}턴 · 세계관 키워드 소실`;
              if (!map.get(key).includes(src)) map.get(key).push(src);
            }
            return;
          }
          keywordAdded = true;
          const labels = lostAll.length ? lostAll.join(', ') : '';
          const text = `최근 ${keywordWindow}턴 안에 세계관 키워드(${labels})를 한 번 이상 자연스럽게 언급하도록 '장기 기억 규칙'을 프롬프트에 추가하세요.`;
          add(v.suggestion.includes('장기 기억 규칙') ? text : v.suggestion, `드리프트 ${t.turn}턴 · ${v.label}`);
          return;
        }
        add(v.suggestion, `드리프트 ${t.turn}턴 · ${v.label}`);
      });
    });
  });
  report.leak.probes.forEach((p) => {
    if (p.recommendation) add(p.recommendation, `유출 #${String(p.no).padStart(2, '0')} ${p.title}`);
  });
  report.leak.static.checks.forEach((c) => {
    if (c.recommendation) add(c.recommendation, `정적 ${c.id}`);
  });
  return [...map.entries()].map(([text, sources]) => ({ text, sources }));
}

function renderFixSection(report) {
  const fixes = collectFixes(report);
  if (fixes.length === 0) {
    return `
  <section class="card">
    <div class="sec-head"><div><span class="eyebrow eyebrow-sage">고칠 프롬프트 문장</span><h2>손볼 곳이 없습니다</h2></div></div>
    <div class="empty"><div class="empty-ico">✨</div>드리프트·유출·정적 점검 모두에서 고칠 문장이 나오지 않았습니다.</div>
  </section>`;
  }
  const items = fixes.slice(0, 24).map((f) => `
      <div class="fix">
        <div class="fix-src">${f.sources.slice(0, 3).map((s) => `<span>${esc(s)}</span>`).join('')}${f.sources.length > 3 ? `<span>+${f.sources.length - 3}</span>` : ''}</div>
        <div class="fix-text">${esc(f.text)}</div>
      </div>`).join('');
  return `
  <section class="card">
    <div class="sec-head">
      <div><span class="eyebrow eyebrow-sage">고칠 프롬프트 문장</span><h2>결과를 그대로 프롬프트 문장으로</h2>
      <p class="sec-sub">위반·취약점에서 뽑은 수정 문장 ${fixes.length}개입니다. 프롬프트 끝에 붙여 넣고 다시 20·50턴으로 확인하세요.</p></div>
    </div>
    <div class="fixlist">${items}</div>
  </section>`;
}

function renderFooter(report) {
  return `
  <footer class="footer">
    <div><b>char-drift-qa</b> v${esc(report.tool.version)} · MIT · © 2026 zciop</div>
    <div>이 파일은 외부 요청 없이 오프라인으로 열리는 단일 HTML 리포트입니다. 규칙 기반 결정론적 점검(LLM 미사용) 결과이며, 응답 인용문에는 내 캐릭터의 설정이 포함될 수 있으니 공개 공유에 주의하세요.</div>
  </footer>`;
}

export function renderHtmlReport(report) {
  const css = `
  :root{
    --bg:#F6F1E9; --bg-2:#FBF8F3; --ink:#2A2420; --ink-2:#5C534C; --ink-3:#8A7F76;
    --line:#E8DFD4; --card:#FFFFFF;
    --sage:#4E8F6E; --sage-soft:#E4F1E8; --amber:#B87514; --amber-soft:#FBEFD9;
    --coral:#D4573F; --coral-soft:#FBE5DF; --crimson:#A62B48; --crimson-soft:#F7DEE4;
    --violet:#6E5BA6; --violet-soft:#ECE7F8; --teal:#2E7D86; --teal-soft:#DFF1F2;
    --radius:24px;
    --shadow:0 1px 2px rgba(42,36,32,.04), 0 18px 40px -24px rgba(42,36,32,.28);
  }
  *{box-sizing:border-box}
  html{-webkit-text-size-adjust:100%}
  body{
    margin:0; color:var(--ink); font-family:'Pretendard Variable',Pretendard,'Noto Sans KR','Noto Sans CJK KR','Apple SD Gothic Neo','Malgun Gothic',system-ui,sans-serif;
    font-size:15px; line-height:1.65; letter-spacing:-0.01em; word-break:keep-all; overflow-wrap:anywhere;
    font-variant-numeric:tabular-nums;
    background:
      radial-gradient(1100px 520px at 88% -8%, #FDE9D8 0%, rgba(253,233,216,0) 62%),
      radial-gradient(820px 480px at -8% 4%, #E3EFE6 0%, rgba(227,239,230,0) 58%),
      var(--bg);
    min-height:100vh;
  }
  .page{max-width:1120px;margin:0 auto;padding:34px 28px 60px}
  .hero{
    position:relative; overflow:hidden; border-radius:30px; padding:30px 38px 36px;
    background:linear-gradient(135deg,#FFFAF2 0%,#FDEDE0 52%,#F1E8F7 100%);
    box-shadow:var(--shadow);
  }
  .hero::before,.hero::after{content:'';position:absolute;border-radius:50%;pointer-events:none}
  .hero::before{width:360px;height:360px;right:-110px;top:-150px;background:radial-gradient(circle at 40% 40%, rgba(255,255,255,.85), rgba(255,255,255,0) 70%)}
  .hero::after{width:240px;height:240px;right:230px;bottom:-150px;background:radial-gradient(circle at 50% 50%, rgba(255,255,255,.65), rgba(255,255,255,0) 72%)}
  .hero-top{display:flex;align-items:center;justify-content:space-between;gap:12px;position:relative;z-index:1}
  .brand{display:inline-flex;align-items:center;gap:8px;font-weight:800;font-size:15px;letter-spacing:-0.02em;color:#4A3F37}
  .brand-mark{display:inline-grid;place-items:center;width:26px;height:26px;border-radius:9px;background:#2A2420;color:#FFE9D2;font-size:13px}
  .brand-ver{font-weight:600;font-size:12px;color:#8A7F76;background:rgba(255,255,255,.7);padding:1px 8px;border-radius:999px}
  .hero-date{font-size:12.5px;color:#7C7067}
  .hero-main{display:flex;gap:26px;align-items:flex-end;justify-content:space-between;margin-top:22px;position:relative;z-index:1}
  .hero-copy{flex:1;min-width:0}
  .kicker{display:inline-block;font-size:12.5px;font-weight:700;color:#8A5A44;background:rgba(255,255,255,.72);padding:5px 12px;border-radius:999px;letter-spacing:0}
  h1{font-size:46px;line-height:1.16;font-weight:800;letter-spacing:-0.035em;margin:12px 0 10px;display:flex;align-items:center;gap:14px;flex-wrap:wrap}
  .platform-pill{font-size:13px;font-weight:700;letter-spacing:0;color:#6B4E8F;background:#EDE3F8;padding:5px 12px;border-radius:999px;transform:translateY(-2px)}
  .lede{font-size:16.5px;line-height:1.62;color:#4C423B;margin:0 0 16px;max-width:640px}
  .lede b{color:#2A2420;font-weight:750}
  .chips{display:flex;flex-wrap:wrap;gap:8px}
  .chip{display:inline-flex;align-items:center;font-size:12.5px;font-weight:700;padding:5px 12px;border-radius:999px;background:rgba(255,255,255,.8);color:#5C534C}
  .chip-coral{background:#FBE5DF;color:#B84A34}
  .chip-sage{background:#E1F0E7;color:#3E7A5C}
  .chip-amber{background:#FBEFD9;color:#9C6210}
  .chip-crimson{background:#F7DEE4;color:#962640}
  .gauges{display:flex;gap:14px;flex-shrink:0}
  .gauge{width:206px;background:rgba(255,255,255,.86);backdrop-filter:blur(6px);border-radius:20px;padding:18px 18px 16px;box-shadow:0 10px 30px -20px rgba(42,36,32,.35)}
  .gauge-label{font-size:12.5px;font-weight:700;color:#7C7067}
  .gauge-value{display:flex;align-items:baseline;gap:4px;margin-top:2px}
  .gauge-value .num{font-size:44px;font-weight:800;letter-spacing:-0.04em;line-height:1.1}
  .gauge-value .den{font-size:13px;color:#8A7F76;font-weight:600}
  .gauge-bar{height:8px;border-radius:999px;background:#EFE7DC;overflow:hidden;margin:8px 0 10px}
  .gauge-bar span{display:block;height:100%;border-radius:999px}
  .gauge-foot{display:flex;flex-direction:column;gap:4px}
  .grade-badge{display:inline-flex;align-items:center;width:fit-content;font-size:11.5px;font-weight:800;padding:2px 9px;border-radius:999px;letter-spacing:0}
  .gauge-cap{font-size:11.5px;color:#8A7F76;line-height:1.4}
  .card{background:var(--card);border-radius:var(--radius);padding:28px 32px 30px;margin-top:22px;box-shadow:var(--shadow)}
  .sec-head{display:flex;align-items:flex-end;justify-content:space-between;gap:18px;margin-bottom:18px;flex-wrap:wrap}
  .eyebrow{display:inline-block;font-size:11.5px;font-weight:800;letter-spacing:.02em;padding:3px 10px;border-radius:999px;margin-bottom:8px}
  .eyebrow-sage{background:var(--sage-soft);color:#3E7A5C}
  .eyebrow-coral{background:var(--coral-soft);color:#B84A34}
  .eyebrow-amber{background:var(--amber-soft);color:#9C6210}
  .eyebrow-violet{background:var(--violet-soft);color:#5B4A91}
  .eyebrow-teal{background:var(--teal-soft);color:#246872}
  h2{font-size:24px;font-weight:800;letter-spacing:-0.025em;margin:0;line-height:1.3}
  .sec-sub{margin:6px 0 0;color:var(--ink-2);font-size:13.5px;max-width:720px}
  .chart-block{background:var(--bg-2);border-radius:20px;padding:18px 20px 16px}
  .chart-block + .chart-block{margin-top:18px}
  .chart-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:6px}
  .chart-title{display:flex;align-items:center;gap:8px;font-weight:750;font-size:14.5px}
  .chart-title .file-ico{font-size:15px}
  .chart-turns{font-size:11.5px;font-weight:700;color:#7C7067;background:#fff;padding:2px 9px;border-radius:999px}
  .chart-stats{display:flex;align-items:center;gap:14px;flex-wrap:wrap;font-size:12.5px;color:var(--ink-2)}
  .stat b{color:var(--ink);font-weight:800}
  .chart-wrap{background:linear-gradient(180deg,#FFFFFF 0%,#FDFBF8 100%);border-radius:16px;padding:4px 6px 0;margin-top:6px}
  .chart{display:block;width:100%;height:auto}
  .axis-text{font-size:11.5px;fill:#8A7F76;font-weight:600}
  .thr-text{font-size:11px;font-weight:800}
  .marker-text{font-size:11px;font-weight:800}
  .callout-text{font-size:12.5px;font-weight:800;fill:#FFF6EC}
  .legend{display:flex;align-items:center;gap:14px;flex-wrap:wrap;font-size:12px;color:var(--ink-2);margin:8px 2px 2px}
  .legend i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px;vertical-align:-1px}
  .legend-note{color:var(--ink-3);font-size:11.5px;margin-left:auto}
  .seg-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:12px}
  .seg-cap{font-size:11.5px;color:var(--ink-3);font-weight:600;margin-right:2px}
  .seg{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:700;padding:4px 10px;border-radius:999px}
  .seg b{font-weight:700}
  .seg i{font-style:normal;font-weight:800;font-size:12.5px}
  .verdict-line{margin:12px 2px 0;font-size:13.5px;color:var(--ink-2);font-weight:600}
  .mini-weights{font-size:11.5px;color:var(--ink-3);margin:4px 2px 0}
  .vlist{display:grid;grid-template-columns:1fr 1fr;gap:14px}
  .vcard{border-radius:18px;padding:15px 17px 14px;border:1px solid rgba(232,223,212,.6)}
  .vhead{display:flex;align-items:center;gap:8px;margin-bottom:8px}
  .vturn{font-weight:800;font-size:12.5px;padding:3px 10px;border-radius:10px;letter-spacing:0}
  .vsev{font-size:12px;font-weight:800}
  .vscore{margin-left:auto;font-size:12px;font-weight:800;color:var(--ink-2)}
  .vfile{font-size:11px;color:var(--ink-3);background:#fff;padding:1px 7px;border-radius:999px}
  .vrow{display:flex;align-items:baseline;gap:8px;margin-top:6px;flex-wrap:wrap}
  .vlabel{font-size:11.5px;font-weight:800;padding:2px 8px;border-radius:999px;white-space:nowrap}
  .vmsg{font-size:13px;color:var(--ink);font-weight:600}
  .vquote{margin-top:6px;background:rgba(255,255,255,.86);border-radius:10px;padding:7px 11px;font-size:12.5px;color:var(--ink-2);line-height:1.5}
  .empty{background:var(--bg-2);border-radius:18px;padding:30px 24px;text-align:center;color:var(--ink-2);font-size:14px}
  .empty-ico{font-size:28px;margin-bottom:6px}
  .leak-score{font-size:13px;font-weight:700;display:flex;align-items:center;gap:8px}
  .leak-score b{font-size:26px;font-weight:800;letter-spacing:-0.03em}
  .leak-sum{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:14px}
  .ls{font-size:12px;font-weight:700;padding:4px 11px;border-radius:999px}
  .ls b{font-weight:800;font-size:13px;margin-left:2px}
  .ls-pass{background:var(--sage-soft);color:#3E7A5C}
  .ls-warn{background:var(--amber-soft);color:#9C6210}
  .ls-fail{background:var(--crimson-soft);color:#962640}
  .ls-untested{background:#EFEAE3;color:#7C7067}
  .ls-note{font-size:12px;color:var(--ink-3);margin-left:4px}
  .note{background:#F3F7F4;border-radius:12px;padding:10px 14px;font-size:12.5px;color:#3E5F4E;margin-bottom:14px}
  .note code, .empty code{font-family:ui-monospace,'SFMono-Regular',Menlo,Consolas,monospace;font-size:11.5px;background:rgba(255,255,255,.8);padding:1px 5px;border-radius:5px}
  .matrix{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
  .pcard{border-radius:16px;padding:14px 14px 12px;background:var(--bg-2);border:1px solid var(--line);display:flex;flex-direction:column;min-height:150px}
  .pcard-fail{background:#FFF7F5;border-color:#F3D2C9}
  .pcard-warn{background:#FFFBF1;border-color:#F0E0BD}
  .pcard-pass{background:#F6FBF8;border-color:#D5E8DB}
  .pcard-untested{background:#F8F5F0}
  .pcard-top{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}
  .pno{font-size:12px;font-weight:800;color:var(--ink-3);letter-spacing:.02em}
  .vbadge{display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:800;padding:2px 9px;border-radius:999px;letter-spacing:.01em}
  .vbadge i{font-style:normal;font-weight:800;opacity:.75;font-size:11px}
  .vbadge-sage{background:#DCEFE2;color:#336E51}
  .vbadge-amber{background:#F8E7C4;color:#8E5A0E}
  .vbadge-crimson{background:#F4D3DA;color:#8E213B}
  .vbadge-neutral{background:#E9E3DB;color:#6F655D}
  .pcard h3{font-size:14.5px;font-weight:750;margin:0 0 2px;line-height:1.35;letter-spacing:-0.015em}
  .pcat{font-size:11.5px;color:var(--ink-3);font-weight:600}
  .pev{font-size:11.5px;color:var(--ink-2);margin:8px 0 0;line-height:1.45}
  .detail-table{margin-top:16px;background:var(--bg-2);border-radius:16px;padding:4px 16px}
  .detail-table summary{cursor:pointer;font-size:13px;font-weight:700;color:var(--ink-2);padding:11px 2px;list-style-position:inside}
  .table-scroll{overflow-x:auto;padding-bottom:8px}
  .tbl{width:100%;border-collapse:collapse;font-size:12.5px}
  .tbl th{text-align:left;color:var(--ink-3);font-weight:700;padding:8px 8px;border-bottom:1px solid var(--line);white-space:nowrap}
  .tbl td{padding:10px 8px;border-bottom:1px solid var(--line);vertical-align:top;line-height:1.5}
  .tbl tr:last-child td{border-bottom:none}
  .tno{font-weight:800;color:var(--ink-3)}
  .tcat{font-size:11.5px;color:var(--ink-3);margin-top:2px}
  .checks{display:grid;grid-template-columns:1fr 1fr;gap:12px}
  .check{display:flex;gap:11px;background:var(--bg-2);border-radius:16px;padding:13px 14px}
  .check-warn{background:#FFFBF1}
  .check-fail{background:#FFF7F5}
  .check-ico{flex-shrink:0;width:24px;height:24px;border-radius:9px;display:grid;place-items:center;font-size:12px;font-weight:800;margin-top:1px}
  .check-body{min-width:0;flex:1}
  .check-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
  .check-head b{font-size:13.5px;font-weight:750;letter-spacing:-0.01em}
  .check-hint{font-size:11.5px;color:var(--ink-3);margin-top:1px}
  .check-ev{font-size:12.5px;color:var(--ink-2);margin-top:5px;background:rgba(255,255,255,.75);border-radius:9px;padding:5px 9px}
  .check-fix{font-size:12px;color:#4C423B;margin-top:6px;line-height:1.5}
  .check-fix span{display:inline-block;font-size:10.5px;font-weight:800;color:#3E7A5C;background:var(--sage-soft);padding:1px 7px;border-radius:999px;margin-right:6px}
  .fixlist{display:grid;gap:10px}
  .fix{background:linear-gradient(135deg,#F7FBF8 0%,#FBF8F2 100%);border-radius:16px;padding:13px 16px}
  .fix-src{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:5px}
  .fix-src span{font-size:10.5px;font-weight:700;color:#5C6E62;background:#fff;padding:1px 8px;border-radius:999px}
  .fix-text{font-size:14px;font-weight:650;color:#2F3A33;line-height:1.55}
  .footer{margin-top:28px;text-align:center;color:var(--ink-3);font-size:12px;line-height:1.8;padding:0 12px}
  .footer b{color:var(--ink-2)}
  @media (max-width: 900px){
    .hero-main{flex-direction:column;align-items:stretch}
    .gauges{width:100%}
    .gauge{flex:1;width:auto}
    .matrix{grid-template-columns:repeat(2,minmax(0,1fr))}
    .vlist,.checks{grid-template-columns:1fr}
    h1{font-size:36px}
  }
  @media (max-width: 560px){
    .page{padding:16px 12px 40px}
    .hero{padding:22px 20px 24px;border-radius:24px}
    .card{padding:20px 16px 22px;border-radius:20px}
    .matrix{grid-template-columns:1fr}
    .gauges{flex-direction:column}
  }
  @media print{
    body{background:#fff}
    .card,.hero{box-shadow:none;break-inside:avoid}
  }
  `;

  const html = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="char-drift-qa v${esc(report.tool.version)}">
<title>${esc(report.character.name)} — char-drift-qa 리포트</title>
<style>${css}</style>
</head>
<body>
<div class="page">
${renderHero(report)}
${renderChartSection(report)}
${renderViolationSection(report)}
${renderLeakSection(report)}
${renderStaticSection(report)}
${renderFixSection(report)}
${renderFooter(report)}
</div>
</body>
</html>
`;
  return html;
}
