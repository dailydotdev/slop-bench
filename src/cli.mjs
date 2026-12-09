#!/usr/bin/env node
// bench <command> [options]
//
//   plan     [--pilot] [--setups a,b] [--briefs x,y] [--runs N]     show the matrix and what it would cost
//   install  [--setups a,b]                                         install each setup in a clean container and verify it
//   run      --batch NAME [--pilot] [--agent claude|mock] [--yes]   build the pages (claude needs --yes)
//   score    --batch NAME                                           screenshots + every check, per page
//   report   --batch NAME                                           CSV, ranking and the screenshot wall
//   vote     --batch NAME [--pairs N]                               blind pairwise voting page
//   tally    --batch NAME --votes file.json[,more.json]             ranking from votes
//
// Common: --isolation docker|local  --concurrency N  --runs N

import { mkdirSync, existsSync, readFileSync, writeFileSync, cpSync, rmSync, chmodSync, readdirSync } from 'node:fs';
import { join, basename } from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadBench, loadSetups, loadBriefs, loadRunBrief, select, taskText, p } from './lib/config.mjs';
import { runInSandbox, authEnv } from './lib/sandbox.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0];
const opt = name => { const i = argv.indexOf('--' + name); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : undefined; };
const list = v => (typeof v === 'string' ? v.split(',').map(s => s.trim()).filter(Boolean) : undefined);

const bench = loadBench();
const allSetups = loadSetups();
const allBriefs = loadBriefs();

function matrix() {
  const pilot = !!opt('pilot');
  const setups = select(allSetups, list(opt('setups')) || (pilot ? bench.pilot.setups : allSetups.filter(s => s.status !== 'candidate').map(s => s.id)), 'setup');
  const briefs = select(allBriefs, list(opt('briefs')) || (pilot ? bench.pilot.briefs : undefined), 'brief');
  const runs = parseInt(opt('runs') || bench.runs_per_cell, 10);
  const cells = [];
  for (const s of setups) for (const b of briefs) for (let k = 1; k <= runs; k++) {
    cells.push({ setup: s, brief: b, k, run_id: `${s.id}__${b.id}__r${k}` });
  }
  return { setups, briefs, runs, cells };
}

const batchDir = name => p('results', name);
const runDirOf = (batch, id) => join(batchDir(batch), 'runs', id);
const readJSON = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };

async function pool(items, n, fn) {
  let i = 0, stop = false;
  const workers = Array.from({ length: n }, async () => {
    while (!stop && i < items.length) {
      const item = items[i++];
      const r = await fn(item);
      if (r === 'stop') stop = true;
    }
  });
  await Promise.all(workers);
  return stop;
}

// ---------- plan ----------
function plan() {
  const { setups, briefs, runs, cells } = matrix();
  const notReady = setups.filter(s => s.status === 'verify');
  console.log(`${setups.length} setups x ${briefs.length} briefs x ${runs} runs = ${cells.length} pages`);
  console.log(`model ${bench.model}, effort ${bench.effort}, Claude Code ${bench.claude_code_version}`);
  console.log(`setups: ${setups.map(s => s.id).join(', ')}`);
  console.log(`briefs: ${briefs.map(b => b.id).join(', ')}`);
  if (notReady.length) console.log(`\nnot ready (install or script unconfirmed): ${notReady.map(s => s.id).join(', ')}`);
  const unreviewed = setups.filter(s => s.script_review !== 'ido');
  if (unreviewed.length) console.log(`scripts not reviewed yet: ${unreviewed.map(s => s.id).join(', ')}`);
  // Published cost range for one page with this model family: $0.40 to $5.02 (Velox).
  console.log(`\ncost estimate (API pricing, $0.40-$5.02 per page): $${(cells.length * 0.4).toFixed(0)} to $${(cells.length * 5.02).toFixed(0)}`);
  console.log(`per-page cap: ${bench.caps.per_page_usd ? '$' + bench.caps.per_page_usd : 'none'}, total cap: ${bench.caps.total_usd ? '$' + bench.caps.total_usd : 'none'}`);
}

// ---------- lock: record exactly what this batch ran against ----------
function lock(batch, setups) {
  const f = join(batchDir(batch), 'lock.json');
  if (existsSync(f)) return readJSON(f);
  const heads = {};
  for (const s of setups) {
    if (!s.source) continue;
    try { heads[s.id] = execFileSync('git', ['ls-remote', s.source, 'HEAD'], { encoding: 'utf8', timeout: 30000 }).split(/\s/)[0]; }
    catch { heads[s.id] = 'unavailable'; }
  }
  let image = null;
  try { image = execFileSync('docker', ['image', 'inspect', bench.docker.image, '--format', '{{.Id}}'], { encoding: 'utf8' }).trim(); } catch {}
  let slopcop = null;
  try { slopcop = execFileSync('git', ['-C', p('vendor', 'design-slop-cop'), 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch {}
  const data = {
    created: new Date().toISOString(), model: bench.model, effort: bench.effort,
    claude_code_version: bench.claude_code_version, runner_image: image, design_slop_cop: slopcop,
    source_heads: heads, task: taskText(),
  };
  mkdirSync(batchDir(batch), { recursive: true });
  writeFileSync(f, JSON.stringify(data, null, 2));
  return data;
}

function jobFor(cell, agent, extra = {}) {
  return {
    run_id: cell.run_id,
    agent,
    model: bench.model,
    effort: bench.effort,
    brief_id: cell.brief.id,
    setup: { id: cell.setup.id, install: cell.setup.install || [], verify: cell.setup.verify, files: cell.setup.files || {}, script: cell.setup.script },
    task: taskText(),
    followup: cell.setup.followup,
    max_followups: bench.max_followups,
    timeouts: bench.timeouts,
    caps: bench.caps,
    mock: agent === 'mock' ? { fixtures: readdirSync(p('fixtures', 'mock-pages')).filter(d => !d.startsWith('.')).sort().map(d => p('fixtures', 'mock-pages', d)) } : undefined,
    ...extra,
  };
}

function prepareWork(runDir, brief) {
  rmSync(runDir, { recursive: true, force: true });
  const work = join(runDir, 'work');
  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, 'BRIEF.md'), brief.body.trim() + '\n');
  for (const a of brief.assets) cpSync(a.abs, join(work, basename(a.rel)));
  // Snapshot of the exact brief (front matter + data files) for scoring. It sits outside
  // work/, so the agent can't change it and later edits to briefs/ don't touch old runs.
  const snap = join(runDir, 'brief');
  mkdirSync(snap, { recursive: true });
  writeFileSync(join(snap, `${brief.id}.md`), brief.raw);
  for (const a of brief.assets) { mkdirSync(join(snap, a.rel, '..'), { recursive: true }); cpSync(a.abs, join(snap, a.rel)); }
  mkdirSync(join(runDir, 'out'), { recursive: true });
  // The container user may not be our uid (Linux hosts); let it write.
  for (const d of [runDir, work, join(runDir, 'out')]) chmodSync(d, 0o777);
  for (const f of readdirSync(work)) chmodSync(join(work, f), 0o666);
}

// ---------- install check ----------
async function installCheck() {
  const setups = select(allSetups, list(opt('setups')) || allSetups.map(s => s.id), 'setup');
  const isolation = opt('isolation') || bench.isolation;
  const dir = p('results', '_install-check');
  const rows = [];
  await pool(setups, parseInt(opt('concurrency') || bench.concurrency, 10), async s => {
    const cell = { setup: s, brief: allBriefs[0], k: 0, run_id: `install__${s.id}` };
    const runDir = join(dir, s.id);
    prepareWork(runDir, allBriefs[0]);
    if (!(s.install || []).length) { rows.push({ setup: s.id, status: 'no install step', ms: 0 }); return; }
    await runInSandbox({ bench, job: jobFor(cell, 'mock', { install_only: true }), runDir, isolation, agent: 'mock' });
    const d = readJSON(join(runDir, 'out', 'driver.json')) || {};
    rows.push({ setup: s.id, status: d.status || 'harness_error', failed_step: d.install?.failed_step, ms: d.install?.ms, hash: d.installed_hash });
    console.log(`${s.id}: ${d.status}${d.install?.failed_step ? ' at `' + d.install.failed_step + '`' : ''}`);
  });
  const prev = readJSON(join(dir, 'summary.json')) || [];
  const merged = [...prev.filter(r => !rows.some(n => n.setup === r.setup)), ...rows].sort((a, b) => a.setup.localeCompare(b.setup));
  writeFileSync(join(dir, 'summary.json'), JSON.stringify(merged, null, 2));
  console.log(`\nwrote results/_install-check/summary.json (logs in results/_install-check/<setup>/out/install.log)`);
}

// ---------- run ----------
async function run() {
  const batch = opt('batch');
  if (!batch) throw new Error('--batch NAME is required');
  const agent = opt('agent') || 'claude';
  const isolation = opt('isolation') || bench.isolation;
  const { setups, cells } = matrix();

  if (agent === 'claude') {
    if (!Object.keys(authEnv(bench)).length) throw new Error(`no auth: set one of ${bench.auth_env.join(', ')}`);
    if (!opt('yes')) { plan(); console.log('\nThis spends real usage. Re-run with --yes to start.'); return; }
    if (isolation !== 'docker') throw new Error('real runs must use docker isolation');
  }
  const locked = lock(batch, setups);
  console.log(`batch ${batch}: ${cells.length} pages, agent ${agent}, isolation ${isolation}, model ${locked.model}/${locked.effort}`);

  let spent = 0;
  const todo = [];
  for (const c of cells) {
    const d = readJSON(join(runDirOf(batch, c.run_id), 'out', 'driver.json'));
    if (d && !['limited', 'harness_error', 'started'].includes(d.status)) { spent += d.totals?.cost_usd || 0; continue; } // resume: keep finished pages
    todo.push(c);
  }
  console.log(`${cells.length - todo.length} already done, ${todo.length} to build`);

  const conc = parseInt(opt('concurrency') || bench.concurrency, 10);
  let limited = false;
  const stopped = await pool(todo, conc, async c => {
    if (bench.caps.total_usd && spent >= bench.caps.total_usd) { console.log('total cap reached, stopping'); return 'stop'; }
    const runDir = runDirOf(batch, c.run_id);
    prepareWork(runDir, c.brief);
    const t0 = Date.now();
    const code = await runInSandbox({ bench, job: jobFor(c, agent), runDir, isolation, agent });
    const d = readJSON(join(runDir, 'out', 'driver.json')) || { status: 'harness_error' };
    spent += d.totals?.cost_usd || 0;
    console.log(`${c.run_id}: ${d.status} · $${(d.totals?.cost_usd || 0).toFixed(2)} · ${((Date.now() - t0) / 60000).toFixed(1)} min · ${d.turns?.length || 0} turns · total $${spent.toFixed(2)}`);
    if (code === 75 || d.status === 'limited') { limited = true; return 'stop'; }
  });
  if (limited) {
    console.log(`usage limit reached. ${bench.limit_wait_minutes ? `Re-run the same command after ${bench.limit_wait_minutes} minutes; finished pages are kept.` : 'Re-run the same command later; finished pages are kept.'}`);
    process.exitCode = 75;
  } else if (!stopped) console.log(`done. total cost $${spent.toFixed(2)}`);
}

// ---------- score ----------
async function score() {
  const batch = opt('batch');
  const { chromium } = await import('playwright');
  const { scoreRun } = await import('./score/index.mjs');
  const exe = process.env.BENCH_CHROME;
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  const dirs = readdirSync(join(batchDir(batch), 'runs')).filter(d => !d.startsWith('.')).sort();
  const force = !!opt('force');
  for (const id of dirs) {
    const runDir = runDirOf(batch, id);
    if (!force && existsSync(join(runDir, 'score.json'))) continue;
    const briefId = id.split('__')[1];
    const brief = loadRunBrief(runDir, allBriefs.find(b => b.id === briefId));
    const s = await scoreRun({ runDir, brief, browser, bench }).catch(e => ({ error: String(e.stack || e) }));
    if (s.error) writeFileSync(join(runDir, 'score.json'), JSON.stringify(s, null, 2));
    console.log(`${id}: ${s.built === false ? 'no page' : s.error ? 'ERROR ' + s.error.split('\n')[0] : `slopcop ${s.slopcop?.score ?? '?'} · axe ${s.axe?.violations ?? '?'} · invented ${s.invented?.social_proof_flags ?? '?'}+${s.invented?.invented_claims ?? '?'} · forms ${s.forms?.sent ?? '?'}/${s.forms?.expected ?? '?'}`}`);
  }
  await browser.close();
}

const commands = {
  plan,
  install: installCheck,
  run,
  score,
  report: async () => (await import('./report/build.mjs')).buildReport(opt('batch'), { bench, setups: allSetups, briefs: allBriefs }),
  vote: async () => (await import('./vote/build.mjs')).buildVote(opt('batch'), { pairs: parseInt(opt('pairs') || '300', 10) }),
  tally: async () => (await import('./vote/tally.mjs')).tally(opt('batch'), list(opt('votes'))),
};

if (!commands[cmd]) {
  console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 13).map(l => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(cmd ? 1 : 0);
}
await commands[cmd]();
