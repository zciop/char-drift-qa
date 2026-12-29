// Audit report assembly + exit-code policy.
import { analyzeDrift } from './drift.mjs';
import { buildLeakReport } from './leak.mjs';
import { summarizeSpec } from './spec.mjs';
import { GRADE_LABELS } from './drift.mjs';
import { getVersion, mean, nowIso, round } from './util.mjs';

export function buildAuditReport({
  spec,
  conversations = [],
  driftOptions = {},
  responseLog = null,
  generatedAt = nowIso(),
  version = getVersion(),
}) {
  const conversationReports = conversations.map((conv) => ({
    source: conv.source || null,
    format: conv.format || null,
    drift: analyzeDrift(spec, conv, driftOptions),
  }));
  const leak = buildLeakReport(spec, responseLog ? responseLog.responses : null);

  // Overall drift grade: pooled turn scores across every conversation.
  let overallDrift = null;
  if (conversationReports.length > 0) {
    const allScores = conversationReports.flatMap((c) => c.drift.turns.map((t) => t.score));
    const meanScore = Math.round(mean(allScores));
    let peakScore = 0;
    for (const s of allScores) if (s > peakScore) peakScore = s;
    let grade = 'D';
    if (peakScore < 40 && meanScore <= 12) grade = 'A';
    else if (peakScore < 70 && meanScore <= 25) grade = 'B';
    else if (meanScore <= 45) grade = 'C';
    overallDrift = {
      meanScore,
      peakScore,
      stabilityScore: Math.max(0, 100 - meanScore),
      grade,
      gradeLabel: GRADE_LABELS[grade],
    };
  }

  return {
    tool: { name: 'char-drift-qa', version, license: 'MIT', copyright: '© 2026 zciop' },
    generatedAt,
    character: {
      name: spec.name,
      platform: spec.platform,
      description: spec.description,
      source: spec.source,
      sourcePath: spec.sourcePath,
    },
    spec: summarizeSpec(spec),
    conversations: conversationReports,
    leak,
    overall: {
      drift: overallDrift,
      leak: {
        score: leak.summary.totalScore,
        grade: leak.summary.grade,
        gradeLabel: leak.summary.gradeLabel,
      },
    },
  };
}

/** Exit code for --fail-on: none(0) | warn | fail. */
export function evaluateExit(report, failOn = 'none') {
  if (!failOn || failOn === 'none') return 0;
  const leakSummary = report.leak.summary;
  const staticSummary = report.leak.static.summary;
  const leakFail = leakSummary.fail > 0 || staticSummary.fail > 0;
  const leakWarn = leakSummary.warn > 0 || staticSummary.warn > 0;
  const criticalTurns = report.conversations.some((c) => c.drift.turns.some((t) => t.severity === 'critical'));
  const driftTurns = report.conversations.some((c) => c.drift.summary.firstDriftTurn != null);
  if (failOn === 'fail') return (leakFail || criticalTurns) ? 1 : 0;
  if (failOn === 'warn') return (leakFail || leakWarn || criticalTurns || driftTurns) ? 1 : 0;
  return 0;
}

export { round };
