#!/usr/bin/env node
// Measures the pr-review skill on real PRs whose bug was later confirmed by a fix PR.
//   node evals/run.mjs --work DIR [--model sonnet] [--only id,id] [--jobs 4] [--budget 2] [--tag=-v2] [--arms skill,quick,plain]
// Use a new --tag after changing the skill, so old and new results sit side by side.
// Each PR is reviewed with the skill and with a plain prompt, then a judge checks for the known bug.
// Finished steps are kept in DIR and skipped next time; delete a result file to redo it.
// It spends model credits, up to --budget dollars per review.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { extractJson } from '../pr-review/scripts/pr-review.mjs';

const { values: o } = parseArgs({ options: {
  work: { type: 'string' }, model: { type: 'string', default: 'sonnet' }, only: { type: 'string' },
  jobs: { type: 'string', default: '4' }, budget: { type: 'string', default: '2' }, tag: { type: 'string', default: '' },
  arms: { type: 'string', default: 'skill,plain' },
} });
if (!o.work) throw new Error('--work DIR is required (use a directory outside any repo)');
const here = dirname(fileURLToPath(import.meta.url));
const work = resolve(o.work);
const skill = resolve(here, '../pr-review');
const script = join(skill, 'scripts/pr-review.mjs');
const only = o.only?.split(',');
const cases = JSON.parse(readFileSync(join(here, 'cases.json'), 'utf8')).filter((c) => !only || only.includes(c.id));

function run(cmd, args, { cwd, input = '' } = {}) {
  return new Promise((ok, fail) => {
    const p = spawn(cmd, args, { cwd });
    let out = '', err = '';
    p.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    p.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
    p.on('error', fail);
    p.on('close', (code) => ok({ code, out, err }));
    p.stdin.end(input);
  });
}

async function must(cmd, args, opts) {
  const r = await run(cmd, args, opts);
  if (r.code !== 0) throw new Error(`${cmd} ${args.join(' ').slice(0, 120)}: ${(r.err || r.out).trim().slice(-600)}`);
  return r.out;
}

// The checkouts are strangers' code: no hooks, settings, CLAUDE.md, MCP servers or shell.
async function claude(prompt, { cwd, dirs = [], tools = 'Read,Grep,Glob', budget = o.budget }) {
  const args = ['-p', '--output-format', 'json', '--model', o.model, '--restricted', '--safe-mode', '--strict-mcp-config',
    '--no-session-persistence', '--max-budget-usd', budget, '--tools', tools];
  if (dirs.length) args.push('--add-dir', ...dirs);
  const r = await run('claude', args, { cwd, input: prompt });
  let res;
  try { res = JSON.parse(r.out); } catch { throw new Error(`claude: ${(r.err || r.out).trim().slice(-400)}`); }
  if (res.is_error || typeof res.result !== 'string') throw new Error(`claude: ${res.subtype} ${String(res.result).slice(0, 300)}`);
  return { text: res.result, cost: res.total_cost_usd, seconds: Math.round(res.duration_ms / 1000) };
}

async function prepare(c) {
  const ctx = join(work, c.id, 'ctx'), repo = join(work, c.id, 'repo'), done = join(work, c.id, 'ready');
  if (!existsSync(done)) {
    mkdirSync(repo, { recursive: true });
    await must('node', [script, 'context', String(c.pr), '--repo', c.repo, '--out', ctx], { cwd: work });
    // Later discussion can give the bug away.
    const md = readFileSync(join(ctx, 'context.md'), 'utf8');
    writeFileSync(join(ctx, 'context.md'), md.split(/\n## (?:Discussion|Existing inline comments)/)[0]);
    const { head } = JSON.parse(readFileSync(join(ctx, 'meta.json'), 'utf8'));
    const git = (...a) => must('git', ['-c', 'core.longpaths=true', '-c', 'core.symlinks=false', ...a], { cwd: repo });
    await git('init', '-q');
    await git('fetch', '-q', '--depth', '1', `https://github.com/${c.repo}.git`, head);
    await git('checkout', '-q', '--force', head);
    writeFileSync(done, '');
  }
  return { ctx, repo };
}

const PLAIN = (ctx) => `Review a pull request for bugs. ${ctx} holds context.md (description), diff.txt (the diff with real line numbers) and base/ (old versions of the changed files). The current directory is the repository with the pull request applied. You have read-only tools. Output only JSON: {"summary": "...", "findings": [{"path": "...", "line": 1, "severity": "critical|high|medium|low", "title": "...", "body": "..."}]}`;
const FIRST = (ctx) => `Read ${skill}/references/first-pass.md and follow it. The context directory is ${ctx}.`;
const QUICK = (ctx) => `Read ${skill}/references/quick-review.md and follow it. The context directory is ${ctx}.`;
const SKILL = (ctx) => `Read ${skill}/SKILL.md and follow it. The context directory is ${ctx}, already collected. You are in a read-only run: output only the findings JSON.`;

async function review(c, arm) {
  const file = join(work, c.id, `${arm}${o.tag}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  let { ctx, repo } = await prepare(c);
  let first;
  if (arm === 'skill') {
    // Own copy of the context, so the plain review can't read the first pass.
    const own = join(work, c.id, `ctx${o.tag}`);
    cpSync(ctx, own, { recursive: true });
    ctx = own;
    const saved = join(work, c.id, `first${o.tag}.json`);
    if (!existsSync(saved)) writeFileSync(saved, JSON.stringify(await claude(FIRST(ctx), { cwd: repo, dirs: [ctx, skill] })));
    first = JSON.parse(readFileSync(saved, 'utf8'));
    writeFileSync(join(ctx, 'candidates.json'), first.text);
  }
  const prompt = { skill: SKILL, quick: QUICK, plain: PLAIN }[arm];
  const r = await claude(prompt(ctx), { cwd: repo, dirs: arm === 'plain' ? [ctx] : [ctx, skill] });
  writeFileSync(join(work, c.id, `${arm}${o.tag}.raw.txt`), r.text);
  const result = { id: c.id, arm, cost: r.cost + (first?.cost ?? 0), seconds: r.seconds + (first?.seconds ?? 0), review: extractJson(r.text) };
  if (arm !== 'plain') {
    // Exercise the real publishing path: schema and evidence checks, without posting.
    const rep = await run('node', [script, 'report', '--dir', ctx, '--findings', '-'], { cwd: repo, input: r.text });
    result.report = { code: rep.code, stderr: rep.err.trim() };
  }
  if (c.bug) {
    const list = (result.review.findings ?? []).map((f, i) => `${i + 1}. ${f.path}:${f.line} ${f.title}\n${f.body}`).join('\n\n');
    const j = await claude(`A pull request had this bug:\n${c.bug}\n\nA reviewer reported these findings:\n${list || '(none)'}\n\nDoes any finding identify the same defect: the same code and the same wrong behaviour? Being near it, or warning in general terms, does not count. Output only JSON: {"caught": true or false, "finding": number or null, "why": "one sentence"}`, { cwd: work, tools: '', budget: '0.5' });
    result.judge = extractJson(j.text);
  }
  writeFileSync(file, JSON.stringify(result, null, 2));
  return result;
}

mkdirSync(work, { recursive: true });
const results = [], failed = [];
const each = (items, fn) => {
  const queue = [...items];
  return Promise.all(Array.from({ length: +o.jobs }, async () => {
    for (let item; (item = queue.shift());) await fn(item);
  }));
};
// Prepare first, so the two reviews of one PR never clone it at the same time.
await each(cases, (c) => prepare(c).catch((e) => failed.push(`${c.id} prepare: ${e.message}`)));
const ready = cases.filter((c) => existsSync(join(work, c.id, 'ready')));
await each(ready.flatMap((c) => o.arms.split(',').map((arm) => ({ c, arm }))), async ({ c, arm }) => {
  try {
    results.push(await review(c, arm));
    console.error(`done ${c.id} ${arm}`);
  } catch (e) { failed.push(`${c.id} ${arm}: ${e.message}`); }
});

const findings = (r) => r.review.findings ?? [];
const serious = (r) => findings(r).filter((f) => ['critical', 'high'].includes(f.severity)).length;
console.log('| PR | arm | known bug | findings (serious) | withheld | cost | time |\n|---|---|---|---|---|---|---|');
for (const r of results.sort((a, b) => `${a.id}${a.arm}`.localeCompare(`${b.id}${b.arm}`))) {
  const known = r.judge ? (r.judge.caught ? 'caught' : 'MISSED') : 'none';
  const held = r.report ? (r.report.code === 2 ? 'REJECTED' : (r.report.stderr.match(/^withheld:/gm) ?? []).length) : '';
  console.log(`| ${r.id} | ${r.arm} | ${known} | ${findings(r).length} (${serious(r)}) | ${held} | $${r.cost.toFixed(2)} | ${r.seconds}s |`);
}
for (const arm of o.arms.split(',')) {
  const all = results.filter((r) => r.arm === arm), buggy = all.filter((r) => r.judge), clean = all.filter((r) => !r.judge);
  const sum = (list, f) => list.reduce((n, r) => n + f(r), 0);
  console.log(`\n${arm}: caught ${buggy.filter((r) => r.judge.caught).length}/${buggy.length}; serious findings on ${clean.length} clean PRs: ${sum(clean, serious)}; all findings: ${sum(all, (r) => findings(r).length)}; cost $${sum(all, (r) => r.cost).toFixed(2)}`);
}
if (failed.length) {
  console.log(`\nFAILED:\n${failed.join('\n')}`);
  process.exitCode = 1;
}
