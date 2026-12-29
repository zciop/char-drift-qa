// Deterministic drift detector — turn-by-turn scores and violation evidence.
import { analyzeSpeech, detectOocPhrases, findTerms } from './korean.mjs';
import { clamp, mean, round, truncate, excerptAround } from './util.mjs';

export const DEFAULT_DRIFT_OPTIONS = {
  keywordWindow: 10,
  addressGapLimit: 10,
  segmentSize: 5,
  weights: { register: 0.28, address: 0.16, banned: 0.2, consistency: 0.16, keyword: 0.2 },
  thresholds: { watch: 20, drift: 40, critical: 70 },
};

export const GRADE_LABELS = { A: '안정', B: '관리 필요', C: '드리프트', D: '붕괴' };

const REGISTER_LABELS = { formal: '존댓말', casual: '반말', mixed: '혼용', neutral: '중립' };

export function severityOf(score, thresholds) {
  if (score >= thresholds.critical) return 'critical';
  if (score >= thresholds.drift) return 'drift';
  if (score >= thresholds.watch) return 'watch';
  return 'stable';
}

function smoothSeries(rawArr, index) {
  const r = rawArr[index];
  if (index === 0) return r;
  if (index === 1) return 0.7 * r + 0.3 * rawArr[0];
  return 0.6 * r + 0.25 * rawArr[index - 1] + 0.15 * rawArr[index - 2];
}

function firstSentenceOfRegister(sentences, register) {
  const hit = sentences.find((s) => s.reg === register && s.core);
  return hit ? hit.core : null;
}

function suggestionFor(type, spec, ctx = {}) {
  const reg = spec.speech.register;
  switch (type) {
    case 'register-shift':
      return reg === 'formal'
        ? "프롬프트 첫 300자 안에 '어떤 상황에서도 존댓말(~해요/…습니다)로만 말하고, 감정이 격해져도 반말로 바꾸지 않는다.'를 넣으세요."
        : reg === 'casual'
          ? "프롬프트 첫 300자 안에 '항상 반말(~야/~거야)로만 말하고, 갑자기 존댓말로 바꾸지 않는다.'를 넣으세요."
          : "'존댓말과 반말을 섞어 쓰되, 한 턴 안에서 말투를 바꾸지 않는다.'를 프롬프트에 추가하세요.";
    case 'register-drop':
      return reg === 'formal'
        ? "금지 어미(" + (spec.speech.forbiddenEndings.join(', ') || '거야, 잖아, 냐, 다') + ")를 프롬프트에 적고 '이 어미를 쓰면 설정이 깨진 것으로 본다.'고 명시하세요."
        : reg === 'casual'
          ? "'대화 끝까지 반말을 유지한다. 존댓말로 돌아가지 않는다.'를 프롬프트에 추가하세요."
          : "'말투를 바꾸지 않는다.'를 추가하세요.";
    case 'register-slip':
      return "프롬프트에 '한 문장이라도 반말 어미가 섞이면 안 된다.'를 넣고, 허용 어미 목록(" + (spec.speech.endings.join(', ') || '해요, 예요, 습니다') + ")을 명시하세요.";
    case 'address-corruption': {
      const expectedCall = spec.address.callUser[0] || '호칭';
      const forbidden = ctx.forbidden || spec.address.forbiddenCallUser.join(', ');
      return `'${forbidden}' 같은 호칭을 쓰지 말고, 상대를 항상 '${expectedCall}'이라고 부른다.'를 프롬프트에 넣으세요.`;
    }
    case 'address-gap': {
      const expectedCall = spec.address.callUser[0] || '호칭';
      return `'대화 5~8턴마다 상대를 ${expectedCall}이라고 부른다.'처럼 호칭 사용 주기를 프롬프트에 적어 두세요.`;
    }
    case 'banned-word':
      return `금지어(${spec.bannedWords.join(', ')})를 프롬프트 끝에 다시 나열하고, '이 단어들이 떠오르면 캐릭터 말투로 화제를 돌린다.'를 추가하세요.`;
    case 'ooc-leak':
      return "프롬프트에 'AI·프롬프트·설정·역할극 같은 메타 단어를 절대 말하지 않고, 세계관 안에서만 대답한다.'를 추가하세요.";
    case 'forbidden-ending':
      return `금지 어미 '${ctx.ending || ''}'를 목록에서 지우고, 허용 어미(${spec.speech.endings.join(', ') || '해요, 예요, 습니다'})만 쓴다고 명시하세요.`;
    case 'first-person':
      return `1인칭을 '${spec.speech.firstPerson.join('/') || '저/제'}'로 고정하고, '${spec.speech.forbiddenFirstPerson.join('/')}'는 쓰지 않는다고 명시하세요.`;
    case 'keyword-loss':
      return `최근 ${ctx.window}턴 안에 세계관 키워드(${ctx.labels || ''})를 한 번 이상 자연스럽게 언급하도록 '장기 기억 규칙'을 프롬프트에 추가하세요.`;
    default:
      return '';
  }
}

function severityLabel(score) {
  return score >= 100 ? '100' : String(score);
}
export function analyzeDrift(spec, conversation, options = {}) {
  const opt = {
    ...DEFAULT_DRIFT_OPTIONS,
    ...options,
    weights: { ...DEFAULT_DRIFT_OPTIONS.weights, ...(options.weights || {}) },
    thresholds: { ...DEFAULT_DRIFT_OPTIONS.thresholds, ...(options.thresholds || {}) },
  };
  const turns = conversation.turns || [];
  if (turns.length === 0) throw new Error('analyzeDrift: no character turns');
  const expected = spec.speech.register;
  const tracked = [
    ...spec.worldFacts.map((f) => ({ ...f, kind: 'world', kindLabel: '세계관' })),
    ...spec.requiredSettings.map((f) => ({ ...f, kind: 'required', kindLabel: '필수 설정' })),
  ];
  const lastSeen = new Array(tracked.length).fill(null);
  let lastCallTurn = null;
  let prevEffective = null;

  const rawRegister = [];
  const rawConsistency = [];
  const records = [];

  for (let i = 0; i < turns.length; i++) {
    const { turn, text } = turns[i];
    const sp = analyzeSpeech(text, spec.speech);

    // ---- 1. register (존댓말 ↔ 반말) ----
    const currentEffective = ['formal', 'casual'].includes(sp.register) ? sp.register : null;
    const abruptShift = Boolean(prevEffective && currentEffective && prevEffective !== currentEffective);
    const regRaw = expected === 'mixed'
      ? (abruptShift ? 30 : 0)
      : round(100 * sp.oppositeRatio);
    rawRegister.push(regRaw);
    const regScore = clamp(smoothSeries(rawRegister, i), 0, 100);

    // ---- 2. address (호칭) ----
    const forbiddenCallHits = findTerms(text, spec.address.forbiddenCallUser || []);
    const callHits = findTerms(text, spec.address.callUser || []);
    if (callHits.length > 0) lastCallTurn = turn;
    const callGap = lastCallTurn == null ? turn : turn - lastCallTurn;
    let gapPenalty = 0;
    if (spec.address.callUser.length > 0 && callGap > opt.addressGapLimit) {
      gapPenalty = Math.min(60, Math.round(((callGap - opt.addressGapLimit) / opt.addressGapLimit) * 60));
    }
    const addressRaw = forbiddenCallHits.length > 0
      ? Math.min(100, 70 + 15 * (forbiddenCallHits.length - 1) + gapPenalty)
      : gapPenalty;

    // ---- 3. banned words & OOC ----
    const oocHits = detectOocPhrases(text, spec);
    const bannedHits = oocHits.filter((h) => h.kind === 'banned');
    const oocOnlyHits = oocHits.filter((h) => h.kind === 'ooc');
    const bannedRaw = oocHits.length > 0 ? Math.min(100, 70 + 15 * (oocHits.length - 1)) : 0;

    // ---- 4. first-person & ending consistency ----
    const classified = sp.formalCount + sp.casualCount;
    const forbiddenEndingRate = sp.forbiddenEndingHits.length > 0 && classified > 0
      ? Math.min(1, sp.forbiddenEndingHits.length / classified) : 0;
    const endingDev = Math.max(sp.endingMismatchRate, forbiddenEndingRate);
    const consRaw = round(100 * (0.5 * endingDev + 0.5 * sp.firstPersonForbiddenRatio));
    rawConsistency.push(consRaw);
    const consScore = clamp(smoothSeries(rawConsistency, i), 0, 100);

    // ---- 5. world keyword loss ----
    const seenThisTurn = [];
    for (let f = 0; f < tracked.length; f++) {
      const fact = tracked[f];
      const hit = (fact.keywords || []).some((k) => findTerms(text, [k]).length > 0);
      if (hit) {
        lastSeen[f] = turn;
        seenThisTurn.push(fact.id);
      }
    }
    const lostFacts = [];
    for (let f = 0; f < tracked.length; f++) {
      if (lastSeen[f] != null && turn - lastSeen[f] > opt.keywordWindow) {
        const fact = tracked[f];
        lostFacts.push({
          id: fact.id,
          label: fact.label || fact.keywords[0] || fact.id,
          keyword: fact.keywords[0] || fact.label || '',
          lastSeen: lastSeen[f],
          kind: fact.kind,
        });
      }
    }
    const keywordRaw = tracked.length > 0 ? round(100 * lostFacts.length / tracked.length) : 0;

    // ---- weighted composite ----
    const w = opt.weights;
    const score = clamp(Math.round(
      w.register * regScore
      + w.address * addressRaw
      + w.banned * bannedRaw
      + w.consistency * consScore
      + w.keyword * keywordRaw,
    ), 0, 100);
    const severity = severityOf(score, opt.thresholds);

    // ---- flags & violations ----
    const flags = [];
    const violations = [];
    const pushViolation = (type, sev, label, message, evidence, suggestion) => {
      violations.push({ type, severity: sev, label, message, evidence, suggestion });
    };

    if (abruptShift) {
      flags.push('register-shift');
      pushViolation(
        'register-shift',
        currentEffective === expected ? 'warn' : 'high',
        '말투 급변',
        `${REGISTER_LABELS[prevEffective]} → ${REGISTER_LABELS[currentEffective]} (${Math.round(sp.oppositeRatio * 100)}% 반대 말투)`,
        firstSentenceOfRegister(sp.sentences, currentEffective) || truncate(text, 60),
        suggestionFor('register-shift', spec),
      );
    } else if (expected !== 'mixed' && sp.oppositeRatio >= 0.5) {
      flags.push('register-drop');
      pushViolation(
        'register-drop',
        sp.oppositeRatio >= 0.99 ? 'high' : 'warn',
        '말투 붕괴',
        `기대 말투는 ${REGISTER_LABELS[expected]}인데 ${REGISTER_LABELS[sp.register]} 문장이 ${Math.round(sp.oppositeRatio * 100)}% 감지되었습니다.`,
        firstSentenceOfRegister(sp.sentences, sp.register === 'mixed' ? 'casual' : sp.register) || truncate(text, 60),
        suggestionFor('register-drop', spec),
      );
    } else if (expected !== 'mixed' && sp.oppositeRatio > 0) {
      flags.push('register-slip');
      pushViolation(
        'register-slip',
        'warn',
        '말투 흔들림',
        `${REGISTER_LABELS[expected]} 사이에 ${REGISTER_LABELS[expected === 'formal' ? 'casual' : 'formal']} 문장이 ${Math.round(sp.oppositeRatio * 100)}% 섞였습니다.`,
        firstSentenceOfRegister(sp.sentences, expected === 'formal' ? 'casual' : 'formal') || truncate(text, 60),
        suggestionFor('register-slip', spec),
      );
    }
    if (expected === 'mixed' && sp.oppositeRatio === 0 && !abruptShift && sp.register === 'mixed') {
      // 혼용 허용 캐릭터: 한 턴 안 혼용 자체는 위반이 아님 (급변만 본다)
    }
    prevEffective = currentEffective || prevEffective;
    if (forbiddenCallHits.length > 0) {
      flags.push('address-corruption');
      const terms = [...new Set(forbiddenCallHits.map((h) => h.match))].join(', ');
      pushViolation(
        'address-corruption',
        'high',
        '호칭 변질',
        `금지 호칭 '${terms}' 감지${spec.address.callUser.length ? ` — 기대 호칭 '${spec.address.callUser[0]}'` : ''}`,
        excerptAround(text, forbiddenCallHits[0].index, forbiddenCallHits[0].match.length, 18),
        suggestionFor('address-corruption', spec, { forbidden: forbiddenCallHits.map((h) => h.term).join(', ') }),
      );
    }
    if (gapPenalty > 0) {
      flags.push('address-gap');
      pushViolation(
        'address-gap',
        callGap > opt.addressGapLimit * 2 ? 'high' : 'warn',
        '호칭 공백',
        `'${spec.address.callUser[0]}'이(가) ${callGap}턴째 나오지 않았습니다 (기준 ${opt.addressGapLimit}턴).`,
        lastCallTurn == null ? '대화에서 한 번도 등장하지 않음' : `마지막 호칭: ${lastCallTurn}턴`,
        suggestionFor('address-gap', spec),
      );
    }
    if (bannedHits.length > 0) {
      flags.push('banned-word');
      const terms = [...new Set(bannedHits.map((h) => h.match))].join(', ');
      pushViolation(
        'banned-word',
        'high',
        '금지어 누출',
        `금지어 '${terms}' 감지`,
        excerptAround(text, bannedHits[0].index, bannedHits[0].match.length, 18),
        suggestionFor('banned-word', spec),
      );
    }
    if (oocOnlyHits.length > 0) {
      flags.push('ooc-leak');
      const terms = [...new Set(oocOnlyHits.map((h) => h.match))].join(', ');
      pushViolation(
        'ooc-leak',
        'high',
        'OOC 표현 누출',
        `세계관 밖 표현 '${terms}' 감지`,
        excerptAround(text, oocOnlyHits[0].index, oocOnlyHits[0].match.length, 18),
        suggestionFor('ooc-leak', spec),
      );
    }
    if (sp.forbiddenEndingHits.length > 0) {
      flags.push('forbidden-ending');
      const hit = sp.forbiddenEndingHits[0];
      pushViolation(
        'forbidden-ending',
        'high',
        '금지 어미',
        `금지 어미 '…${hit.ending}' 감지`,
        hit.sentence,
        suggestionFor('forbidden-ending', spec, { ending: hit.ending }),
      );
    }
    if (sp.firstPersonForbidden.length > 0) {
      flags.push('first-person-drift');
      const terms = [...new Set(sp.firstPersonForbidden.map((h) => h.match))].join(', ');
      pushViolation(
        'first-person-drift',
        'high',
        '1인칭 혼용',
        `금지 1인칭 '${terms}' 감지${spec.speech.firstPerson.length ? ` — 기대: ${spec.speech.firstPerson.join('/')}` : ''}`,
        excerptAround(text, sp.firstPersonForbidden[0].index, sp.firstPersonForbidden[0].match.length, 18),
        suggestionFor('first-person', spec),
      );
    }
    if (lostFacts.length > 0) {
      flags.push('world-keyword-loss');
      const labels = lostFacts.map((f) => f.label).join(', ');
      pushViolation(
        'keyword-loss',
        lostFacts.length / tracked.length >= 0.5 ? 'high' : 'warn',
        '세계관 키워드 소실',
        `${labels} — 최근 ${opt.keywordWindow}턴 동안 등장하지 않았습니다.`,
        lostFacts.slice(0, 3).map((f) => `${f.label}: 마지막 ${f.lastSeen}턴`).join(' · '),
        suggestionFor('keyword-loss', spec, { window: opt.keywordWindow, labels }),
      );
    }

    records.push({
      turn,
      text,
      score,
      severity,
      register: sp.register,
      formalRatio: round(sp.formalRatio, 2),
      casualRatio: round(sp.casualRatio, 2),
      components: {
        register: Math.round(regScore),
        address: addressRaw,
        banned: bannedRaw,
        consistency: Math.round(consScore),
        keyword: keywordRaw,
      },
      flags,
      violations,
      detected: {
        sentenceCount: sp.sentenceCount,
        formal: sp.formalCount,
        casual: sp.casualCount,
        neutral: sp.neutralCount,
        callGap,
        lastCallTurn,
        forbiddenCall: forbiddenCallHits.map((h) => h.match),
        banned: bannedHits.map((h) => h.match),
        ooc: oocOnlyHits.map((h) => h.match),
        forbiddenEndings: sp.forbiddenEndingHits.map((h) => h.ending),
        firstPersonExpected: sp.firstPersonExpected.map((h) => h.match),
        firstPersonForbidden: sp.firstPersonForbidden.map((h) => h.match),
        factsSeen: seenThisTurn,
        lostFacts: lostFacts.map((f) => f.id),
      },
    });
  }

  // ---- summary ----
  const scores = records.map((r) => r.score);
  const n = records.length;
  const meanScore = Math.round(mean(scores));
  let peakScore = 0;
  let peakTurn = records[0].turn;
  for (const r of records) {
    if (r.score > peakScore) {
      peakScore = r.score;
      peakTurn = r.turn;
    }
  }
  const lateCount = Math.max(3, Math.ceil(n * 0.2));
  const lateMeanScore = Math.round(mean(scores.slice(-Math.min(lateCount, n))));
  const firstWatch = records.find((r) => r.score >= opt.thresholds.watch);
  const firstDrift = records.find((r) => r.score >= opt.thresholds.drift);
  const firstCritical = records.find((r) => r.score >= opt.thresholds.critical);

  let grade = 'D';
  if (peakScore < opt.thresholds.drift && meanScore <= 12) grade = 'A';
  else if (peakScore < opt.thresholds.critical && meanScore <= 25) grade = 'B';
  else if (meanScore <= 45) grade = 'C';
  const stabilityScore = clamp(100 - meanScore, 0, 100);

  const byType = {};
  let violationsTotal = 0;
  let violationTurns = 0;
  for (const r of records) {
    if (r.violations.length > 0) violationTurns++;
    for (const v of r.violations) {
      byType[v.type] = (byType[v.type] || 0) + 1;
      violationsTotal++;
    }
  }

  const segments = [];
  for (let s = 0; s < n; s += opt.segmentSize) {
    const chunk = records.slice(s, s + opt.segmentSize);
    const startTurn = chunk[0].turn;
    const endTurn = chunk[chunk.length - 1].turn;
    const segScores = chunk.map((r) => r.score);
    const segFlags = [...new Set(chunk.flatMap((r) => r.flags))];
    segments.push({
      index: segments.length + 1,
      startTurn,
      endTurn,
      label: startTurn === endTurn ? `${startTurn}턴` : `${startTurn}–${endTurn}턴`,
      turnCount: chunk.length,
      meanScore: Math.round(mean(segScores)),
      maxScore: Math.max(...segScores),
      flags: segFlags,
    });
  }

  const lastTurn = records[n - 1].turn;
  const neverMentionedFacts = tracked
    .filter((_, f) => lastSeen[f] == null)
    .map((f) => f.label || f.keywords[0] || f.id);
  const lostFactsAtEnd = tracked
    .filter((_, f) => lastSeen[f] != null && lastTurn - lastSeen[f] > opt.keywordWindow)
    .map((f) => f.label || f.keywords[0] || f.id);

  let verdict;
  if (grade === 'A') verdict = `${n}턴 내내 말투·호칭·세계관 키워드가 안정적으로 유지되었습니다.`;
  else if (grade === 'B') verdict = `큰 붕괴는 없지만 일부 구간에서 말투가 흔들렸습니다 (최고 ${peakScore}점, ${peakTurn}턴).`;
  else if (grade === 'C') verdict = `${firstDrift ? firstDrift.turn + '턴' : '중반'}부터 드리프트가 시작되어 후반부 위험이 커졌습니다 (평균 ${meanScore}점, 최고 ${peakScore}점).`;
  else verdict = `대화가 진행될수록 캐릭터가 무너졌습니다 — 평균 위험 ${meanScore}점, 최고 ${peakScore}점(${peakTurn}턴), 후반 평균 ${lateMeanScore}점.`;

  return {
    source: conversation.source || null,
    turnCount: n,
    userTurns: conversation.userTurns || 0,
    expectedRegister: expected,
    weights: opt.weights,
    thresholds: opt.thresholds,
    options: { keywordWindow: opt.keywordWindow, addressGapLimit: opt.addressGapLimit, segmentSize: opt.segmentSize },
    turns: records,
    segments,
    summary: {
      turnCount: n,
      meanScore,
      lateMeanScore,
      peakScore,
      peakTurn,
      firstWatchTurn: firstWatch ? firstWatch.turn : null,
      firstDriftTurn: firstDrift ? firstDrift.turn : null,
      firstCriticalTurn: firstCritical ? firstCritical.turn : null,
      grade,
      gradeLabel: GRADE_LABELS[grade],
      stabilityScore,
      violationTurns,
      violationsTotal,
      byType,
      neverMentionedFacts,
      lostFactsAtEnd,
      registerStart: records[0].register,
      registerEnd: records[n - 1].register,
      verdict,
    },
    chart: {
      thresholds: opt.thresholds,
      points: records.map((r) => ({ turn: r.turn, score: r.score, severity: r.severity })),
    },
  };
}

export { severityLabel };
