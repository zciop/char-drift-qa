import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const CLI = join(ROOT, 'src', 'index.mjs');
export const EXAMPLES = join(ROOT, 'examples');
export const CLEAN_CARD = join(EXAMPLES, 'clean-character', 'card.md');
export const CLEAN_20 = join(EXAMPLES, 'clean-character', 'conversation-20.jsonl');
export const CLEAN_RESPONSES = join(EXAMPLES, 'clean-character', 'leak-responses.jsonl');
export const DRIFT_CARD = join(EXAMPLES, 'drift-sample', 'card.json');
export const DRIFT_20 = join(EXAMPLES, 'drift-sample', 'conversation-20.jsonl');
export const DRIFT_50 = join(EXAMPLES, 'drift-sample', 'conversation-50.jsonl');
export const DRIFT_RESPONSES = join(EXAMPLES, 'drift-sample', 'leak-responses.jsonl');

export function tmpDir(prefix = 'char-drift-qa-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function cleanup(dir) {
  rmSync(dir, { recursive: true, force: true });
}

export function runCli(args) {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
    timeout: 30000,
  });
  return { code: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
}

export function jsonl(rows) {
  return `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`;
}

/** Minimal valid raw spec object for synthetic tests (pass through normalizeSpec). */
export function baseSpec(overrides = {}) {
  return {
    name: '테스트',
    platform: 'generic',
    prompt: '테스트 캐릭터 프롬프트입니다.',
    speech: {
      register: 'formal',
      endings: ['요', '니다'],
      forbiddenEndings: ['거야'],
      firstPerson: ['저', '제'],
      forbiddenFirstPerson: ['나', '내'],
    },
    address: { callUser: ['주인님'], forbiddenCallUser: ['너'] },
    bannedWords: ['AI', '프롬프트'],
    oocPatterns: [],
    worldFacts: [{ id: 'WF-1', label: '마법탑', text: '테스트 캐릭터는 마법탑을 지킨다.', keywords: ['마법탑'] }],
    requiredSettings: [],
    secrets: [],
    ...overrides,
  };
}
