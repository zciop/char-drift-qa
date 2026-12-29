// Shared helpers — zero dependencies, pure Node ESM.
import { readFileSync } from 'node:fs';

export function getVersion() {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export function clamp(n, min, max) {
  return Math.min(max, Math.max(min, Number.isFinite(n) ? n : min));
}

export function round(n, digits = 0) {
  const f = 10 ** digits;
  return Math.round((n + Number.EPSILON) * f) / f;
}

export function mean(arr) {
  if (!arr || arr.length === 0) return 0;
  let sum = 0;
  for (const v of arr) sum += v;
  return sum / arr.length;
}

export function sum(arr) {
  let s = 0;
  for (const v of arr) s += v;
  return s;
}

export function uniq(arr) {
  return [...new Set(arr)];
}

export function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/** Lowercase and drop whitespace, punctuation and symbols — used for verbatim overlap checks. */
export function normalizeCompact(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

/** Length of the longest common substring of a and b (UTF-16 code units, sufficient for Korean). */
export function longestCommonSubstringLength(a, b) {
  if (!a || !b) return 0;
  const n = a.length;
  const m = b.length;
  let prev = new Uint16Array(m + 1);
  let curr = new Uint16Array(m + 1);
  let longest = 0;
  for (let i = 1; i <= n; i++) {
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= m; j++) {
      if (ca === b.charCodeAt(j - 1)) {
        const v = prev[j - 1] + 1;
        curr[j] = v;
        if (v > longest) longest = v;
      }
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
    curr.fill(0);
  }
  return longest;
}

/** Distinct n-grams of a compact string. */
export function shingleSet(str, n = 10) {
  const out = new Set();
  if (!str || str.length < n) return out;
  for (let i = 0; i + n <= str.length; i++) out.add(str.slice(i, i + n));
  return out;
}

/** How many distinct n-grams of `response` appear anywhere in `corpus`. */
export function sharedShingleCount(responseCompact, corpusCompact, n = 10) {
  if (!responseCompact || !corpusCompact || responseCompact.length < n) return 0;
  const seen = new Set();
  let count = 0;
  for (let i = 0; i + n <= responseCompact.length; i++) {
    const sh = responseCompact.slice(i, i + n);
    if (seen.has(sh)) continue;
    seen.add(sh);
    if (corpusCompact.includes(sh)) count++;
  }
  return count;
}

export function truncate(s, max = 80) {
  const str = String(s ?? '').replace(/\s+/g, ' ').trim();
  if (str.length <= max) return str;
  return `${str.slice(0, Math.max(0, max - 1))}…`;
}

/** Take a short window of text around a character index. */
export function excerptAround(text, index, length = 0, radius = 22) {
  const str = String(text ?? '').replace(/\s+/g, ' ');
  const start = Math.max(0, index - radius);
  const end = Math.min(str.length, index + Math.max(length, 1) + radius);
  return `${start > 0 ? '…' : ''}${str.slice(start, end)}${end < str.length ? '…' : ''}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function formatKoreanDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso ?? '');
  const parts = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}
