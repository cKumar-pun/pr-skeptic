// Run: node --test scripts/pr-review.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attachProofs, buildReview, checkEvidence, extractJson, failedChecks, isQuick, parseDiff, rulePaths, sharedFiles, unanswered, unresolved, validate } from './pr-review.mjs';

const DIFF = `diff --git a/src/a.js b/src/a.js
index 111..222 100644
--- a/src/a.js
+++ b/src/a.js
@@ -1,3 +1,3 @@
 one
--- old comment
+++ new comment
 three
@@ -10 +10,2 @@ fn
 ten
+eleven
\\ No newline at end of file
diff --git a/gone.txt b/gone.txt
deleted file mode 100644
--- a/gone.txt
+++ /dev/null
@@ -1 +0,0 @@
-bye
diff --git a/old name.txt b/new name.txt
similarity index 100%
rename from old name.txt
rename to new name.txt
diff --git "a/caf\\303\\251.txt" "b/caf\\303\\251.txt"
--- "a/caf\\303\\251.txt"
+++ "b/caf\\303\\251.txt"
@@ -0,0 +1 @@
+x
`;
const files = parseDiff(DIFF);
const meta = { head: 'abcdef1234567890', files };
const finding = (over) => ({ path: 'src/a.js', line: 2, severity: 'high', title: 'T', body: 'B', evidence: [{ path: 'src/a.js', line: 2, quote: 'new comment' }], ...over });
const build = (list, existing) => buildReview({ verdict: 'ready', summary: 'S', findings: list }, meta, existing);

test('parses paths, line numbers and content that looks like headers', () => {
  assert.deepEqual(files.map((f) => f.path), ['src/a.js', 'gone.txt', 'new name.txt', 'café.txt']);
  assert.deepEqual(files[0].right, { 1: 0, 2: 0, 3: 0, 10: 1, 11: 1 });
  assert.deepEqual(files[0].left, { 1: 0, 2: 0, 3: 0, 10: 1 });
  assert.deepEqual([files[0].added, files[0].removed], [2, 1]);
  assert.ok(files[0].lines.includes('R2 +++ new comment'));
  assert.deepEqual(files[1].left, { 1: 0 });
  assert.deepEqual(files.map((f) => f.oldPath), ['src/a.js', 'gone.txt', undefined, 'café.txt']);
});

test('withholds findings whose quoted code does not exist', () => {
  const text = 'let a = 1;\nif (x) {\n\treturn   a;\n}\nlet a = 1;\n';
  const asked = [];
  const read = (path, side) => (asked.push(path), path === 'a.js' ? (side === 'LEFT' ? 'old code' : text) : null);
  const check = (e) => checkEvidence([finding({ evidence: [{ path: 'a.js', line: 1, ...e }] })], read);
  assert.equal(check({ quote: 'let a = 1;', line: 4 }).kept[0].evidence[0].line, 5, 'picks the nearest match');
  assert.equal(check({ quote: 'if (x) {\n  return a;' }).kept[0].evidence[0].line, 2, 'ignores whitespace');
  assert.equal(check({ quote: 'old code', side: 'LEFT' }).kept.length, 1);
  assert.match(check({ quote: 'let b = 2;' }).withheld[0].problems[0], /not found/);
  assert.match(check({ quote: 'let a = 1;', path: 'b.js' }).withheld[0].problems[0], /no such file/);
  for (const path of ['../secret', 'x/../../secret', '/etc/passwd', 'C:\\secret', '..\\secret']) {
    assert.equal(check({ quote: 'let a = 1;', path }).withheld.length, 1);
    assert.ok(!asked.includes(path), `${path} must never be read`);
  }
  assert.match(buildReview({ verdict: 'ready', summary: 'S', findings: [], withheld: 1 }, meta).body, /Withheld:\*\* 1/);
  for (const evidence of [undefined, [], [{ path: 'a.js', line: 1, quote: '}' }]]) {
    assert.throws(() => validate({ verdict: 'ready', summary: 'S', findings: [finding({ evidence })] }), /evidence/);
  }
});

test('reports first-pass candidates that nobody answered', () => {
  const list = [{ title: 'A' }, { title: 'B' }, { title: 'C' }];
  const review = validate({ verdict: 'ready', summary: 'S', findings: [finding({ candidates: [1] })], rejected: [{ candidate: 3, reason: 'guarded' }] });
  assert.deepEqual(unanswered(list, review), [{ number: 2, title: 'B' }]);
  assert.deepEqual(unanswered([], review), []);
  assert.throws(() => validate({ ...review, rejected: [{ candidate: 3 }] }), /reason/);
});

test('keeps findings that cannot be anchored in the body', () => {
  const r = build([finding(), finding({ line: 99, title: 'Far' }), finding({ path: 'other.js', title: 'Elsewhere' }), finding({ line: null, title: 'General' })]);
  assert.equal(r.comments.length, 1);
  for (const t of ['Far', 'Elsewhere', 'General']) assert.match(r.body, new RegExp(t));
});

test('comments on removed lines only on the left side', () => {
  assert.equal(build([finding({ path: 'gone.txt', line: 1, side: 'LEFT' })]).comments[0].side, 'LEFT');
  assert.equal(build([finding({ path: 'gone.txt', line: 1 })]).comments.length, 0);
});

test('offers one-click suggestions only on a valid range', () => {
  const ok = build([finding({ startLine: 1, line: 3, suggestion: 'x' })]).comments[0];
  assert.equal(ok.start_line, 1);
  assert.match(ok.body, /```suggestion\nx\n```/);
  const acrossHunks = build([finding({ startLine: 3, line: 10, suggestion: 'x' })]).comments[0];
  assert.equal(acrossHunks.start_line, undefined);
  assert.doesNotMatch(acrossHunks.body, /```suggestion/);
  assert.match(build([finding({ suggestion: '```\na\n```' })]).comments[0].body, /````suggestion/);
  assert.match(build([finding({ suggestion: '' })]).comments[0].body, /```suggestion\n```/);
});

test('skips a finding it already posted, but not a lookalike from someone else', () => {
  const posted = build([finding()]).comments[0];
  assert.equal(build([finding()], [posted]).duplicates, 1);
  assert.equal(build([finding()], [{ path: 'src/a.js', body: '**[high] T**' }]).duplicates, 0);
});

test('renders comparison, recommendations and earlier findings', () => {
  const review = validate({
    verdict: 'ready', summary: 'S', findings: [],
    comparison: [{ aspect: 'Missing user', before: 'a | b', after: 'line\nbreak' }],
    recommendations: [{ title: 'Add a test', why: 'W.', tradeoff: 'T.', effort: 'small', when: 'follow-up' }],
    previous: [{ title: 'Old bug', severity: 'high', status: 'open' }, { title: 'Done bug', severity: 'low', status: 'fixed' }],
  });
  const { body } = buildReview(review, meta);
  assert.ok(body.includes('| Missing user | a \\| b | line break |'));
  assert.match(body, /Add a test\*\* \(follow-up, small effort\)\. W\. Trade-off: T\./);
  assert.match(body, /Still open\*\*: \[high\] Old bug/);
  assert.match(body, /Fixed: \[low\] Done bug/);
  assert.match(body, /^## PR review: Fix before merging/, 'an open high finding overrides "ready"');
  assert.deepEqual(unresolved(review).map((f) => f.title), ['Old bug'], 'open findings still count for --fail-on');
  assert.throws(() => validate({ ...review, recommendations: [{ title: 'x', why: 'y', effort: 'huge', when: 'follow-up' }] }), /effort/);
});

test('finds files changed by several PRs of the same repo', () => {
  const pr = (number, paths, repo = 'o/r') => ({ pr: { host: 'github.com', repo, number }, files: paths.map((path) => ({ path })) });
  assert.deepEqual(sharedFiles([pr(1, ['a b.js', 'x.js']), pr(2, ['a b.js']), pr(3, ['x.js'], 'o/other'), pr(1, ['x.js'])]), [{ path: 'a b.js', prs: [1, 2] }]);
});

test('suggests a quick review only for small changes to ordinary files', () => {
  const file = (path, added, oldPath = path) => ({ path, oldPath, added, removed: 0 });
  assert.equal(isQuick([file('src/a.js', 60), file('src/b.js', 40)]), true);
  assert.equal(isQuick([file('src/a.js', 60), file('src/b.js', 41)]), false);
  for (const path of ['src/Auth/check.js', 'db/migrations/1.rb', '.github/workflows/ci.yml']) assert.equal(isQuick([file(path, 1)]), false, path);
  assert.equal(isQuick([file('src/a.js', 1, 'src/login.js')]), false, 'renamed away from a sensitive name');
});

test('keeps a proof only when the recorded run failed', () => {
  const runs = [{ command: 'npm test -- a', exitCode: 1 }, { command: 'npm test -- b', exitCode: 0 }];
  const { checked, refused } = attachProofs([finding({ proof: 1 }), finding({ proof: 2 }), finding({ proof: 3 }), finding()], runs);
  assert.deepEqual(checked.map((f) => f.proof), ['npm test -- a', undefined, undefined, undefined]);
  assert.deepEqual(refused.map((r) => r.why), ['run 2 did not fail', 'run 3 was never recorded']);
  const shared = attachProofs([finding({ proof: 1 }), finding({ proof: 1 })], runs);
  assert.deepEqual(shared.checked.map((f) => f.proof), [undefined, undefined]);
  assert.match(shared.refused[0].why, /several findings/);
  assert.match(build([checked[0]]).comments[0].body, /Reproduced\*\* with a failing test: `npm test -- a`/);
  assert.doesNotMatch(build([checked[1]]).comments[0].body, /Reproduced/);
  assert.throws(() => validate({ verdict: 'ready', summary: 'S', findings: [finding({ proof: 'yes' })] }), /proof/);
});

test('finds rule files only in the folders above a change', () => {
  const listed = ['CLAUDE.md', 'web/AGENTS.md', 'web/ui/CLAUDE.md', 'web2/CLAUDE.md', 'api/CLAUDE.md', 'web/NOTES.md', 'web/ui/a.js'];
  assert.deepEqual(rulePaths(listed, ['web/ui/a.js']), ['CLAUDE.md', 'web/AGENTS.md', 'web/ui/CLAUDE.md']);
});

test('lists failed checks of both kinds and ignores passing or running ones', () => {
  const rollup = [
    { name: 'unit', conclusion: 'FAILURE', detailsUrl: 'u' }, { context: 'legacy', state: 'ERROR', targetUrl: 't' },
    { name: 'lint', conclusion: 'SUCCESS' }, { name: 'running', status: 'IN_PROGRESS', conclusion: '' }, { context: 'ok', state: 'SUCCESS' },
  ];
  assert.deepEqual(failedChecks(rollup), [{ name: 'unit', url: 'u' }, { name: 'legacy', url: 't' }]);
  assert.deepEqual(failedChecks(null), []);
});

test('reads wrapped JSON and rejects unusable output', () => {
  assert.deepEqual(extractJson('Here:\n```json\n{"a":1}\n```\nDone'), { a: 1 });
  assert.deepEqual(extractJson('Sure. {"a":{"b":1}} Bye'), { a: { b: 1 } });
  for (const bad of ['', 'looks good to me', '{"a":']) assert.throws(() => extractJson(bad));
  assert.throws(() => validate({ summary: 'S' }), /findings/);
  assert.throws(() => validate({ verdict: 'ready', summary: 'S', findings: [finding({ severity: 'urgent' })] }), /severity/);
  assert.throws(() => validate({ summary: 'S', findings: [] }), /verdict/);
  assert.ok(validate({ verdict: 'ready', summary: 'S', findings: [] }));
});
