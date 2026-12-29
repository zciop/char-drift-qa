// Public programmatic API for char-drift-qa.
export { getVersion, escapeHtml, normalizeCompact, longestCommonSubstringLength, sharedShingleCount } from './util.mjs';
export {
  PLATFORM_LIMITS, PLATFORM_LABELS, SpecError, normalizeSpec, parseJsonSpec, parseMarkdownSpec,
  parseSpecText, parseSpecFile, summarizeSpec,
} from './spec.mjs';
export {
  termRegex, findTerms, countTerm, normalizeRegister, normalizeSuffixes, splitSentences, stripNoise,
  classifySentenceRegister, analyzeSpeech, detectOocPhrases, DEFAULT_OOC_PATTERNS,
} from './korean.mjs';
export {
  ConversationError, normalizeRole, parseConversationText, loadConversation,
} from './conversation.mjs';
export {
  DEFAULT_DRIFT_OPTIONS, GRADE_LABELS, severityOf, analyzeDrift,
} from './drift.mjs';
export {
  PROBES, getProbe, renderProbeSheet, renderResponseTemplate,
} from './probes.mjs';
export {
  ResponseLogError, STATIC_CHECK_DEFS, runStaticChecks, judgeResponse, parseResponseLog,
  loadResponseLog, leakGrade, buildLeakReport,
} from './leak.mjs';
export { buildAuditReport, evaluateExit } from './audit.mjs';
export { renderTextReport } from './text-report.mjs';
export { renderHtmlReport } from './html.mjs';
