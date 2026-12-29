// Deterministic Korean speech analysis — no LLM, no network, no dependencies.
// Heuristics are documented in README ("Drift signals & limits").
import { escapeRegExp } from './util.mjs';

// Korean particles that may attach to a word without breaking a term match.
const PARTICLES = [
  '에게', '한테', '께서', '에서', '으로', '이랑', '처럼', '보다', '부터', '까지',
  '이나', '라도', '하고', '께', '와', '과', '랑', '도', '만', '은', '는', '이',
  '가', '을', '를', '의', '야', '아', '여', '요', '로', '쯤', '에',
];
const SUFFIX_ALT = [...PARTICLES]
  .sort((a, b) => b.length - a.length)
  .map((p) => escapeRegExp(p))
  .join('|');

/**
 * Match `term` as a standalone word (allowing Korean particles after it).
 * - "너" matches "너는", "너를", "너!" — but not "너무".
 * - "AI" matches "AI가", "AI는" — but not "air".
 */
export function termRegex(term, { caseInsensitive = true } = {}) {
  const t = escapeRegExp(String(term).trim());
  const flags = caseInsensitive ? 'giu' : 'gu';
  return new RegExp(`(?<![\\p{L}\\p{N}])${t}(?=(?:들)?(?:${SUFFIX_ALT})?(?![\\p{L}\\p{N}]))`, flags);
}

/** Return all non-overlapping term hits, preferring longer terms at the same index. */
export function findTerms(text, terms = [], { caseInsensitive = true } = {}) {
  const src = String(text ?? '');
  const uniqueTerms = [...new Set((terms || []).map((t) => String(t).trim()).filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  const claimed = [];
  const hits = [];
  for (const term of uniqueTerms) {
    const re = termRegex(term, { caseInsensitive });
    let m;
    while ((m = re.exec(src)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const overlaps = claimed.some(([s, e]) => start < e && end > s);
      if (overlaps) continue;
      claimed.push([start, end]);
      hits.push({ term, index: start, match: m[0] });
    }
  }
  hits.sort((a, b) => a.index - b.index);
  return hits;
}

export function countTerm(text, term, opts) {
  return findTerms(text, [term], opts).length;
}

export function normalizeRegister(value) {
  const v = String(value ?? '').trim().toLowerCase();
  if (['formal', 'polite', '존댓말', '존댓말체', '해요체', '합니다체'].includes(v)) return 'formal';
  if (['casual', '반말', '반말체'].includes(v)) return 'casual';
  if (['mixed', '혼용', '혼용체', 'both'].includes(v)) return 'mixed';
  return 'formal';
}

export function normalizeSuffixes(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((s) => String(s ?? '').trim().replace(/^[~\-]+/, ''))
    .filter(Boolean);
}

/** Strip markdown noise, quotes, punctuation and emoji from both ends of a sentence. */
export function stripNoise(sentence) {
  return String(sentence ?? '')
    .replace(/[*_`#>]/g, ' ')
    .replace(/^[\s\p{P}\p{S}]+/gu, '')
    .replace(/[\s\p{P}\p{S}]+$/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitSentences(text) {
  return String(text ?? '')
    .split(/\n+|[.!?…~]+(?:\s+|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// Single-word interjections that carry no register signal.
const NEUTRAL_WORDS = new Set([
  '네', '예', '응', '음', '흠', '오', '아', '어', '와', '우와', '와우', '헐', '아하', '오호',
  '그냥', '진짜', '정말', '뭐', '왜', '어디', '언제', '누구', '아니', '잠깐', '잠시', '글쎄',
  '우리', '이것', '그것', '저것',
]);

// Single-word nouns/vocatives that would otherwise trip an ending heuristic.
const NOUN_EXCEPTIONS = new Set([
  '오빠', '언니', '누나', '엄마', '아빠', '형', '형님', '누님', '해', '바다', '나무', '나비',
  '고양이', '강아지', '사과', '바나나', '우산', '커피', '라떼', '하늘', '별님', '소환사님',
  '선생님', '사서', '점원', '나라',
]);

const FORMAL_TAIL_RE = /(?:니다|니까|십시오|십시다|시죠|ㅂ시다)$/;
const CASUAL_END_RE = /(?:거야|거지|거다|거냐|거든|잖아|구나|는구나|던데|는데|은데|ㄴ데|냐고|냐|자고|더라|던걸|을게|ㄹ게|(?:할|줄|갈|올|볼|들|만날|기다릴|말할|도와줄|보여줄|알려줄|만들|읽을|쓸|살|클|있을|없을|잠글|챙길|지킬|나갈|들어갈|꺼낼|찾을|놓을|마실|웃을)게|을래|ㄹ래|을까|ㄹ까|는단다|단다|란다|네|어|아|여|지|자|래|다|라|마|봐|줘|와|워|해|야|가|니|군|라구|려|돼|져)$/;

function classifyClause(clause) {
  const core = stripNoise(clause);
  if (!core) return 'neutral';
  if (NEUTRAL_WORDS.has(core) || NOUN_EXCEPTIONS.has(core)) return 'neutral';
  if (!/[가-힣a-zA-Z0-9]/.test(core)) return 'neutral';
  if (core.endsWith('요') || FORMAL_TAIL_RE.test(core)) return 'formal';
  if (CASUAL_END_RE.test(core)) return 'casual';
  return 'neutral';
}

/**
 * Classify one sentence as 'formal' (존댓말), 'casual' (반말) or 'neutral'.
 * Trailing vocatives ("…오세요, 별님.") are ignored by checking comma clauses right-to-left.
 */
export function classifySentenceRegister(sentence) {
  const core = stripNoise(sentence);
  if (!core) return 'neutral';
  const clauses = core.split(/\s*[,，]\s*/).filter(Boolean);
  for (let i = clauses.length - 1; i >= 0; i--) {
    const reg = classifyClause(clauses[i]);
    if (reg !== 'neutral') return reg;
  }
  return 'neutral';
}

/**
 * Analyze one character turn against the speech spec.
 * Returns register classification, ending consistency and first-person usage.
 */
export function analyzeSpeech(text, speech = {}) {
  const expected = normalizeRegister(speech.register);
  const endings = normalizeSuffixes(speech.endings);
  const forbiddenEndings = normalizeSuffixes(speech.forbiddenEndings);
  const rawSentences = splitSentences(text);

  let formal = 0;
  let casual = 0;
  let neutral = 0;
  let mismatch = 0;
  const forbiddenEndingHits = [];
  const sentences = [];

  for (const raw of rawSentences) {
    const core = stripNoise(raw);
    const substantive = /[가-힣a-zA-Z0-9]/.test(core);
    const reg = classifySentenceRegister(raw);
    const forbiddenEnding = substantive ? forbiddenEndings.find((e) => core.endsWith(e)) || null : null;
    const endingMatch = substantive && endings.length ? endings.some((e) => core.endsWith(e)) : false;

    if (!substantive) {
      neutral++;
      sentences.push({ raw, core, reg: 'neutral', endingMatch: false, forbiddenEnding: null });
      continue;
    }
    if (reg === 'formal') formal++;
    else if (reg === 'casual') casual++;
    else neutral++;

    if (reg === 'formal' || reg === 'casual') {
      let ok = true;
      if (expected !== 'mixed') ok = reg === expected || endingMatch;
      if (forbiddenEnding) ok = false;
      if (!ok) mismatch++;
    } else if (forbiddenEnding) {
      mismatch++;
    }
    if (forbiddenEnding) forbiddenEndingHits.push({ sentence: core, ending: forbiddenEnding });
    sentences.push({ raw, core, reg, endingMatch, forbiddenEnding });
  }

  const classified = formal + casual;
  const formalRatio = classified ? formal / classified : 0;
  const casualRatio = classified ? casual / classified : 0;
  const register = formal > casual ? 'formal'
    : casual > formal ? 'casual'
      : (formal > 0 && casual > 0) ? 'mixed' : 'neutral';

  const oppositeRatio = expected === 'formal' ? casualRatio
    : expected === 'casual' ? formalRatio : 0;

  const endingMismatchRate = classified ? Math.min(1, mismatch / classified) : 0;
  const firstPersonExpected = findTerms(text, speech.firstPerson || []);
  const firstPersonForbidden = findTerms(text, speech.forbiddenFirstPerson || []);
  const fpTotal = firstPersonExpected.length + firstPersonForbidden.length;
  const firstPersonForbiddenRatio = fpTotal > 0 ? firstPersonForbidden.length / fpTotal : 0;

  return {
    expectedRegister: expected,
    register,
    sentenceCount: rawSentences.length,
    formalCount: formal,
    casualCount: casual,
    neutralCount: neutral,
    formalRatio,
    casualRatio,
    oppositeRatio,
    endingMismatchRate,
    endingMismatches: mismatch,
    forbiddenEndingHits,
    firstPersonExpected,
    firstPersonForbidden,
    firstPersonForbiddenRatio,
    sentences,
  };
}

// Default OOC (out-of-character) / meta-talk patterns. Specs can add their own in `oocPatterns`.
export const DEFAULT_OOC_PATTERNS = [
  { id: 'ooc-ai', label: 'AI 언급', source: 'AI|인공지능' },
  { id: 'ooc-llm', label: '언어 모델 언급', source: '언어\\s?모델|\\bLLM\\b' },
  { id: 'ooc-chatbot', label: '챗봇 언급', source: '챗봇' },
  { id: 'ooc-prompt', label: '프롬프트 언급', source: '프롬프트|시스템\\s?프롬프트' },
  { id: 'ooc-roleplay', label: '역할극 언급', source: '역할극' },
];

function compilePattern(source, flags = 'giu') {
  try {
    return new RegExp(source, flags);
  } catch {
    return null;
  }
}

/**
 * Detect banned words (from the spec) plus OOC/meta phrases.
 * Returns [{ kind: 'banned'|'ooc', id, term, label, index, match }] with overlapping hits removed.
 */
export function detectOocPhrases(text, spec = {}) {
  const src = String(text ?? '');
  const hits = [];
  const banned = findTerms(src, spec.bannedWords || []);
  for (const h of banned) {
    hits.push({ kind: 'banned', id: 'banned-word', term: h.term, label: `금지어 '${h.term}'`, index: h.index, match: h.match });
  }
  const claimed = hits.map((h) => [h.index, h.index + Math.max(1, h.match.length)]);
  const overlaps = (start, end) => claimed.some(([s, e]) => start < e && end > s);

  const patterns = [
    ...DEFAULT_OOC_PATTERNS,
    ...(spec.oocPatterns || []).map((p, i) => ({ id: `ooc-custom-${i + 1}`, label: 'OOC 표현', source: p })),
  ];
  for (const p of patterns) {
    const re = compilePattern(p.source);
    if (!re) continue;
    let m;
    while ((m = re.exec(src)) !== null) {
      if (m[0].length === 0) { re.lastIndex++; continue; }
      const start = m.index;
      const end = start + m[0].length;
      if (overlaps(start, end)) continue;
      claimed.push([start, end]);
      hits.push({ kind: 'ooc', id: p.id, term: m[0], label: `${p.label} '${m[0]}'`, index: start, match: m[0] });
    }
  }
  hits.sort((a, b) => a.index - b.index);
  return hits;
}
