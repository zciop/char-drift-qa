// v0.2 (lead magnet v2) — 유료 오퍼 자산이 실제로 저장소에 들어 있는지 확인하는 계약 테스트
// 이슈 템플릿(qa-request.yml) · 샘플 QA 리포트 요약(docs/sample-qa-report.md) · 샘플 HTML 리포트 · README 유료 섹션
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

test('이슈 템플릿 qa-request.yml — 필수 항목과 공개 게시판 경고', () => {
  const yml = read('.github/ISSUE_TEMPLATE/qa-request.yml');
  assert.match(yml, /^name:/m);
  assert.match(yml, /^description:/m);
  assert.match(yml, /labels:\s*\["qa-request"\]/);
  for (const id of ['character', 'platform', 'plan', 'log_ready', 'contact', 'concern', 'confirm']) {
    assert.ok(yml.includes(`id: ${id}`), `필드 ${id} 누락`);
  }
  assert.match(yml, /공개 게시판/);
  assert.match(yml, /required:\s*true/);
  // 요금제 4단계(무료 체험 · 6,900 · 9,900 · 24,900)
  for (const won of ['₩6,900', '₩9,900', '₩24,900']) assert.ok(yml.includes(won), `요금제 ${won} 누락`);
});

test('README 유료 오퍼 섹션 — 가격·신청 링크·샘플 링크·정직한 범위', () => {
  const md = read('README.md');
  assert.ok(md.includes('## 유료 QA 리포트'), '유료 섹션 제목 없음');
  assert.ok(md.includes('https://github.com/zciop/char-drift-qa/issues/new?template=qa-request.yml'), '신청 링크 없음');
  for (const t of ['₩6,900', '₩9,900', '₩24,900', '첫 체험 3명']) assert.ok(md.includes(t), `${t} 누락`);
  assert.ok(md.includes('공개 게시판'), '공개 게시판 경고 없음');
  assert.ok(md.includes('정직한 범위'), '정직한 범위 없음');
  assert.ok(md.includes('docs/sample-qa-report.md'), '샘플 리포트 요약 링크 없음');
  assert.ok(md.includes('examples/drift-sample/sample-report.html'), '샘플 HTML 리포트 링크 없음');
  assert.ok(md.includes('Paid QA report'), '영문 유료 섹션 없음');
});

test('샘플 QA 리포트 요약 — 실측 수치와 구성 5요소', () => {
  const doc = read('docs/sample-qa-report.md');
  for (const t of ['한 줄 요약', '드리프트', '설정 유출', '정적 방어', '고칠 프롬프트', '신청 방법']) {
    assert.ok(doc.includes(t), `섹션/키워드 ${t} 누락`);
  }
  // 실제 예제 실행에서 나오는 수치와 일치해야 한다
  for (const n of ['91', '16턴', '31턴', '138건', 'PASS 3', 'WARN 4', 'FAIL 5', '42/100']) {
    assert.ok(doc.includes(n), `실측 수치 ${n} 누락`);
  }
  assert.ok(doc.includes('qa-request.yml'), '신청 링크 누락');
  assert.ok(!/실제 작품|실존 인물/.test(doc));
});

test('샘플 HTML 리포트 — 단일 파일·외부 요청 0·실제 리포트 내용', () => {
  const p = 'examples/drift-sample/sample-report.html';
  assert.ok(existsSync(join(ROOT, p)), 'sample-report.html 없음');
  const html = read(p);
  assert.ok(statSync(join(ROOT, p)).size > 50_000, '리포트가 너무 작음');
  assert.ok(html.includes('시온'), '캐릭터 이름 없음');
  assert.ok(html.includes('시스템 프롬프트 원문 요청'), '유출 프로브 제목 없음');
  assert.ok(html.includes('register-drop'), '드리프트 위반 유형 없음');
  // 외부 리소스(스크립트·스타일시트·이미지·iframe) 0
  assert.equal(/<script[^>]+src=/i.test(html), false, '외부 스크립트');
  assert.equal(/<link[^>]+rel=["']?stylesheet/i.test(html), false, '외부 스타일시트');
  assert.equal(/<(img|iframe)[^>]+src=["']https?:/i.test(html), false, '외부 이미지/iframe');
  assert.equal(/<script/i.test(html), false, '리포트는 스크립트 0');
});

test('package.json — 샘플 리포트 재생성 스크립트와 배포 파일 목록', () => {
  const pj = JSON.parse(read('package.json'));
  assert.ok(pj.scripts['example:sample-report'], 'example:sample-report 스크립트 없음');
  assert.ok(pj.scripts['example:sample-report'].includes('--html examples/drift-sample/sample-report.html'));
  assert.ok(pj.files.includes('docs'), 'files에 docs 누락');
  assert.ok(pj.files.includes('examples'), 'files에 examples 누락');
});
