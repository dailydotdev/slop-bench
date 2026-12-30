#!/usr/bin/env node
// bench <command> [options]
//
//   plan     [--pilot] [--agents a,b] [--setups a,b] [--briefs x,y] [--runs N]   the matrix and what it would cost
//   install  [--agents a,b] [--setups a,b]                          install each setup in a clean container and verify it
//   run      --batch NAME [--pilot] [--agents a,b] [--mock] [--yes] [--no-wait]   build the pages (real agents need --yes)
//   score    --batch NAME [--force] [--agent A] [--concurrency N]   screenshots + every check, per page
//            [--only invented [--offline]]   only the invented-content check (page-extract.json)
//   report   --batch NAME                                           CSV, ranking and the screenshot wall
//   vote     --batch NAME [--pairs N]                               blind pairwise voting page
//   tally    --batch NAME --votes file.json[,more.json]             ranking from votes
//
// Agents: claude-code, codex (bench.yaml agents; default run_agents). Running `run` again
// with the same arguments resumes: built pages are kept, limited/interrupted ones redone.
// Common: --isolation docker|local  --concurrency N  --runs N

import { mkdirSync, existsSync, readFileSync, writeFileSync, cpSync, rmSync, chmodSync, readdirSync, renameSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { hostname } from 'node:os';
import { createHash } from 'node:crypto';
import { loadBench, loadSetups, loadBriefs, loadRunBrief, select, taskText, agentVariant, parseRunId, p } from './lib/config.mjs';
import { runInSandbox, authEnv, killRunning, cleanupOrphans } from './lib/sandbox.mjs';
import { checkPage, monitorLine } from './monitor.mjs';
import { orderQueue } from './lib/order.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0];
const opt = name => { const i = argv.indexOf('--' + name); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : undefined; };
const list = v => (typeof v === 'string' ? v.split(',').map(s => s.trim()).filter(Boolean) : undefined);

const bench = loadBench();
// --variant codex=astra: use an agent's `variants:` entry from bench.yaml (model, effort, CLI
// version, runner image) instead of its defaults. A batch keeps the settings it was locked with.
for (const v of (opt('variant') && opt('variant') !== true ? String(opt('variant')).split(',') : [])) {
  const [a, name] = v.split('=');
  const def = bench.agents[a]?.variants?.[name];
  if (!def) throw new Error(`unknown variant ${v} (bench.yaml agents.${a}.variants: ${Object.keys(bench.agents[a]?.variants || {}).join(', ') || 'none'})`);
  bench.agents[a] = { ...bench.agents[a], ...def, variant: name };
}
const agentImage = a => bench.agents[a]?.image || bench.docker?.image || 'thousand-page-runner:1';
const allSetups = loadSetups();
const allBriefs = loadBriefs();

function matrix() {
  const pilot = !!opt('pilot');
  const agents = list(opt('agents')) || bench.run_agents || Object.keys(bench.agents);
  for (const a of agents) if (!bench.agents[a]) throw new Error(`unknown agent: ${a} (bench.yaml agents: ${Object.keys(bench.agents).join(', ')})`);
  const setups = select(allSetups, list(opt('setups')) || (pilot ? bench.pilot.setups : allSetups.filter(s => s.status !== 'candidate').map(s => s.id)), 'setup');
  const briefs = select(allBriefs, list(opt('briefs')) || (pilot ? bench.pilot.briefs : undefined), 'brief');
  const runs = parseInt(opt('runs') || bench.runs_per_cell, 10);
  const cells = [], skipped = [];
  for (const agent of agents) for (const s0 of setups) {
    const { setup: s, reason } = agentVariant(s0, agent);
    if (!s) { skipped.push({ agent, setup: s0.id, reason }); continue; }
    for (const b of briefs) for (let k = 1; k <= runs; k++) cells.push({ agent, setup: s, brief: b, k, run_id: `${agent}__${s.id}__${b.id}__r${k}` });
  }
  return { agents, setups, briefs, runs, cells, skipped };
}

const batchDir = name => p('results', name);
const runDirOf = (batch, id) => join(batchDir(batch), 'runs', id);
const readJSON = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
// Atomic write: a crash never leaves half a file behind.
const writeAtomic = (f, data) => { writeFileSync(f + '.tmp', data); renameSync(f + '.tmp', f); };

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
  const { agents, setups, briefs, runs, cells, skipped } = matrix();
  const notReady = setups.filter(s => s.status === 'verify');
  console.log(`${agents.length} agents x ${setups.length} setups x ${briefs.length} briefs x ${runs} runs = ${cells.length} pages${skipped.length ? ` (${skipped.length} agent/setup pairs have no path)` : ''}`);
  for (const a of agents) { const c = bench.agents[a]; console.log(`${a}: ${c.model}, effort ${c.effort}, ${c.cli} ${c.version} · ${cells.filter(x => x.agent === a).length} pages`); }
  for (const s of skipped) console.log(`  no ${s.agent} path for ${s.setup}: ${s.reason}`);
  console.log(`setups: ${setups.map(s => s.id).join(', ')}`);
  console.log(`briefs: ${briefs.map(b => b.id).join(', ')}`);
  if (notReady.length) console.log(`\nnot ready (install or script unconfirmed): ${notReady.map(s => s.id).join(', ')}`);
  const unreviewed = setups.filter(s => !s.script_review);
  if (unreviewed.length) console.log(`scripts not reviewed yet: ${unreviewed.map(s => s.id).join(', ')}`);
  // Published cost range for one page with this model family: $0.40 to $5.02 (Velox).
  const cc = cells.filter(c => c.agent === 'claude-code').length;
  if (cc) console.log(`\nClaude Code cost estimate (API pricing, $0.40-$5.02 per page): $${(cc * 0.4).toFixed(0)} to $${(cc * 5.02).toFixed(0)}. Codex reports tokens only.`);
  console.log(`per-page cap: ${bench.caps.per_page_usd ? '$' + bench.caps.per_page_usd : 'none'}, total cap: ${bench.caps.total_usd ? '$' + bench.caps.total_usd : 'none'}`);
}

// ---------- lock: record exactly what this batch ran against ----------
function lock(batch, setups, agents) {
  const f = join(batchDir(batch), 'lock.json');
  if (existsSync(f)) {
    const old = readJSON(f);
    // A batch started before Codex existed, or with fewer agents: add the new ones.
    const add = agents.filter(a => !old.agents?.[a]);
    // Limit changes (e.g. longer timeouts before production) are kept with their time.
    if (JSON.stringify(old.timeouts || null) !== JSON.stringify(bench.timeouts)) {
      old.timeouts_changes = [...(old.timeouts_changes || []), { at: new Date().toISOString(), from: old.timeouts || null, to: bench.timeouts }];
      old.timeouts = bench.timeouts;
      writeAtomic(f, JSON.stringify(old, null, 2));
    }
    // Queue order (run-major, seeded shuffle per agent). The seed is kept, so a resume builds the same order.
    const order = queueOrderWanted();
    if (order && (old.queue_order?.mode !== order)) {
      old.queue_order_changes = [...(old.queue_order_changes || []), { at: new Date().toISOString(), from: old.queue_order?.mode || 'setup-major (setup, brief, run as listed)', to: order }];
      old.queue_order = { mode: order, seed: old.queue_order?.seed ?? randomSeed(), set_at: new Date().toISOString() };
      writeAtomic(f, JSON.stringify(old, null, 2));
    }
    const changed = agents.map(a => lockMismatch(old, a)).filter(Boolean);
    if (changed.length) throw new Error(`batch ${batch} was locked with other agent settings (${changed.join('; ')}); start a new batch for them`);
    if (add.length) { old.agents = { ...(old.agents || { 'claude-code': { model: old.model, effort: old.effort, version: old.claude_code_version } }) }; for (const a of add) old.agents[a] = agentLock(a); writeAtomic(f, JSON.stringify(old, null, 2)); }
    return old;
  }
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
  const cc = bench.agents['claude-code'];
  const data = {
    created: new Date().toISOString(),
    agents: Object.fromEntries(agents.map(a => [a, agentLock(a)])),
    // kept for older readers: the Claude Code settings
    model: cc.model, effort: cc.effort, claude_code_version: cc.version,
    runner_image: image, design_slop_cop: slopcop,
    source_heads: heads, task: taskText(),
    timeouts: bench.timeouts,
    ...(queueOrderWanted() ? { queue_order: { mode: queueOrderWanted(), seed: randomSeed(), set_at: new Date().toISOString() } } : {}),
  };
  mkdirSync(batchDir(batch), { recursive: true });
  writeAtomic(f, JSON.stringify(data, null, 2));
  return data;
}
const agentLock = a => { const c = bench.agents[a]; return { model: c.model, effort: c.effort, cli: c.cli, version: c.version, ...(c.variant ? { variant: c.variant } : {}), ...(c.image ? { image: c.image } : {}), ...(c.env ? { env: c.env } : {}) }; };
// An existing batch keeps its model, effort, CLI version and image: a resume with other settings is refused.
const lockMismatch = (old, a) => { const l = old.agents?.[a]; if (!l) return null; const now = agentLock(a);
  const diff = ['model', 'effort', 'version'].filter(k => l[k] && now[k] && l[k] !== now[k]);
  if ((l.image || null) !== (now.image || null)) diff.push('image');
  return diff.length ? `${a}: ${diff.map(k => `${k} ${l[k] ?? 'default'} → ${now[k] ?? 'default'}`).join(', ')}` : null; };

function jobFor(cell, mode, extra = {}) {
  const a = bench.agents[cell.agent];
  return {
    run_id: cell.run_id,
    agent_kind: cell.agent,
    mode,
    model: a.model,
    effort: a.effort,
    image: agentImage(cell.agent),
    pricing: bench.pricing?.[a.model]?.cost_from_tokens ? bench.pricing[a.model] : undefined,
    brief_id: cell.brief.id,
    setup: { id: cell.setup.id, install: cell.setup.install || [], verify: cell.setup.verify, files: cell.setup.files || {}, script: cell.setup.script },
    task: taskText(),
    followup: cell.setup.followup,
    max_followups: bench.max_followups,
    timeouts: bench.timeouts,
    caps: bench.caps,
    mock: mode === 'mock' ? { fixtures: readdirSync(p('fixtures', 'mock-pages')).filter(d => !d.startsWith('.')).sort().map(d => p('fixtures', 'mock-pages', d)) } : undefined,
    ...extra,
  };
}

// What a page was built from: the brief (text + data files), the setup's agent variant
// (install, verify, files, script, follow-up) with the task text, and the runner image.
// Recorded on every page; a page kept from an earlier run (e.g. the smoke pages carried into
// production) is checked against the current values, so a mismatch is visible.
const sha16 = x => createHash('sha256').update(x).digest('hex').slice(0, 16);

// ---------- queue order ----------
// 'run-shuffled': every setup x brief page of run 1 first, then run 2, ... run 5; within a run
// the pages are shuffled with a seed from lock.json, separately per agent. So no setup is tied
// to a time of day, drift (service load, model or skill updates) spreads over all setups, and
// a batch stopped early still has data for every setup. 'listed' keeps setup, brief, run order.
const queueOrderWanted = () => (opt('queue-order') || bench.queue_order || 'run-shuffled') === 'listed' ? null : 'run-shuffled';
const randomSeed = () => parseInt(createHash('sha256').update(String(Math.random()) + Date.now()).digest('hex').slice(0, 8), 16);
const imageIdCache = {};
const imageId = agent => { const img = agentImage(agent); if (!(img in imageIdCache)) { try { imageIdCache[img] = execFileSync('docker', ['image', 'inspect', img, '--format', '{{.Id}}']).toString().trim().replace('sha256:', '').slice(0, 16); } catch { imageIdCache[img] = null; } } return imageIdCache[img]; };
function fingerprint(cell) {
  const s = cell.setup, b = cell.brief;
  return {
    brief: sha16(Buffer.concat([Buffer.from(b.raw), ...(b.assets || []).map(a => readFileSync(a.abs))])),
    setup: sha16(JSON.stringify({ install: s.install || [], verify: s.verify || null, files: s.files || {}, files_rename: s.files_rename || null, script: s.script || null, followup: s.followup || null, task: taskText() })),
    image: imageId(cell.agent),
  };
}
const sameFingerprint = (a, b) => a && b && a.brief === b.brief && a.setup === b.setup && a.image === b.image;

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
  const agents = list(opt('agents')) || ['claude-code'];
  const ids = list(opt('setups')) || allSetups.map(s => s.id);
  const isolation = opt('isolation') || bench.isolation;
  const dir = p('results', '_install-check');
  const items = [];
  for (const agent of agents) for (const s0 of select(allSetups, ids, 'setup')) {
    const { setup: s, reason } = agentVariant(s0, agent);
    items.push({ agent, s0, s, reason });
  }
  const rows = [];
  await pool(items, parseInt(opt('concurrency') || bench.concurrency, 10), async ({ agent, s0, s, reason }) => {
    const key = agent === 'claude-code' ? s0.id : `${agent}__${s0.id}`;
    if (!s) { rows.push({ setup: key, agent, status: 'no path', reason }); console.log(`${key}: no ${agent} path (${reason})`); return; }
    const cell = { agent, setup: s, brief: allBriefs[0], k: 0, run_id: `install__${key}` };
    const runDir = join(dir, key);
    prepareWork(runDir, allBriefs[0]);
    if (!(s.install || []).length) { rows.push({ setup: key, agent, status: 'no install step', ms: 0 }); console.log(`${key}: no install step`); return; }
    await runInSandbox({ bench, job: jobFor(cell, 'mock', { install_only: true }), runDir, isolation, mode: 'mock', batch: '_install-check' });
    const d = readJSON(join(runDir, 'out', 'driver.json')) || {};
    rows.push({ setup: key, agent, status: d.status || 'harness_error', failed_step: d.install?.failed_step, ms: d.install?.ms, hash: d.installed_hash });
    console.log(`${key}: ${d.status}${d.install?.failed_step ? ' at `' + d.install.failed_step + '`' : ''} (${((d.install?.ms || 0) / 1000).toFixed(1)} s)`);
  });
  const prev = readJSON(join(dir, 'summary.json')) || [];
  const merged = [...prev.filter(r => !rows.some(n => n.setup === r.setup)), ...rows].sort((a, b) => a.setup.localeCompare(b.setup));
  writeAtomic(join(dir, 'summary.json'), JSON.stringify(merged, null, 2));
  console.log(`\nwrote results/_install-check/summary.json (logs in results/_install-check/<setup>/out/install.log)`);
}

// ---------- run ----------
// Statuses that mean "not finished": the page is redone from scratch on the next run.
const REDO = ['limited', 'transient', 'auth_failed', 'interrupted', 'harness_error', 'started'];
const sleep = ms => new Promise(r => setTimeout(r, ms));

// One run at a time per batch. A lock whose process is gone (crash, kill -9) is taken over.
function acquireBatchLock(base) {
  const f = join(base, '.run.lock');
  const cur = readJSON(f);
  if (cur?.pid && cur.host === hostname()) {
    let alive = false;
    try { process.kill(cur.pid, 0); alive = true; } catch {}
    if (alive && cur.pid !== process.pid) throw new Error(`batch is already running (pid ${cur.pid}, since ${cur.started}). Stop it first, or wait.`);
    if (!alive) console.log(`taking over a stale lock from pid ${cur.pid} (no longer running)`);
  }
  writeAtomic(f, JSON.stringify({ pid: process.pid, host: hostname(), started: new Date().toISOString(), argv }, null, 2));
  return () => { try { if (readJSON(f)?.pid === process.pid) rmSync(f); } catch {} };
}

// Keep the Mac awake while the batch runs (caffeinate exits with us).
function keepAwake() {
  if (process.platform !== 'darwin') return;
  try { spawn('caffeinate', ['-i', '-w', String(process.pid)], { detached: true, stdio: 'ignore' }).unref(); } catch {}
}

function notify(title, msg) {
  if (process.platform !== 'darwin' || opt('no-notify')) return;
  const q = t => '"' + String(t).replace(/[\\"]/g, '') + '"';
  try { spawn('osascript', ['-e', `display notification ${q(msg)} with title ${q(title)}`], { stdio: 'ignore', detached: true }).unref(); } catch {}
}

// Earlier attempts of a page, kept under results/<batch>/attempts/<run_id>/aN (never scored).
function priorAttempts(base, runId) {
  const dir = join(base, 'attempts', runId);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(d => /^a\d+$/.test(d)).sort((a, b) => a.slice(1) - b.slice(1)).map(d => {
    const r = readJSON(join(dir, d, 'out', 'driver.json')) || {};
    return { attempt: +d.slice(1), status: r.status || 'missing', cost_usd: r.totals?.cost_usd ?? null, input_tokens: r.totals?.input_tokens || 0, output_tokens: r.totals?.output_tokens || 0, cache_read_tokens: r.totals?.cache_read_tokens || 0, wall_ms: r.wall_ms || 0, limit: r.limit, kept_at: `attempts/${runId}/${d}` };
  });
}
function setAside(base, runDir, runId) {
  if (!existsSync(runDir)) return;
  const dir = join(base, 'attempts', runId);
  mkdirSync(dir, { recursive: true });
  const n = priorAttempts(base, runId).length + 1;
  renameSync(runDir, join(dir, `a${n}`));
}
const attemptsCost = a => a.reduce((s, x) => s + (x.cost_usd || 0), 0);

// A ChatGPT-plan Codex login refreshes itself when it's about 8 days old, and a refresh (or
// a new `codex login` on the Mac) revokes the copy other containers hold. So:
//   - CODEX_AUTH_FILE=~/.codex/auth.json: the login is re-read for every Codex page, so a
//     mid-batch `codex login` is picked up, and a Codex queue paused on a failed login
//     resumes by itself when a newer login appears in that file;
//   - a batch starts only with a login refreshed in the last 7 days.
function codexAuthText() {
  const f = process.env.CODEX_AUTH_FILE;
  if (f) { try { return readFileSync(f, 'utf8'); } catch { return null; } }
  const b64 = process.env.CODEX_AUTH_JSON;
  return b64 ? Buffer.from(b64, 'base64').toString('utf8') : null;
}
const codexAuthStamp = () => { const f = process.env.CODEX_AUTH_FILE; try { return f ? statSync(f).mtimeMs : 0; } catch { return 0; } };
function codexLoginCheck() {
  const raw = codexAuthText();
  if (!raw) return; // API key
  let j;
  try { j = JSON.parse(raw); } catch { throw new Error('the Codex login is not readable JSON (CODEX_AUTH_FILE or base64 CODEX_AUTH_JSON)'); }
  const age = (Date.now() - Date.parse(j.last_refresh || 0)) / 86_400_000;
  if (!(age < 7)) throw new Error(`the Codex login was last refreshed ${Number.isFinite(age) ? age.toFixed(1) + ' days' : 'at an unknown time'} ago. Run \`codex login\` on the Mac first.`);
  console.log(`Codex login refreshed ${age.toFixed(1)} days ago${process.env.CODEX_AUTH_FILE ? ', re-read for every page' : ''}.`);
}

// Why an agent's queue is paused: a usage limit, an outage, or a failed login.
const PAUSE = {
  75: { kind: 'limit', status: 'limited', title: 'usage limit' },
  76: { kind: 'transient', status: 'transient', title: 'outage or dropped connection' },
  77: { kind: 'auth', status: 'auth_failed', title: 'login failed' },
};
const pauseFor = d => Object.values(PAUSE).find(x => x.status === d.status);

async function run() {
  const batch = opt('batch');
  if (!batch) throw new Error('--batch NAME is required');
  const mode = opt('mock') || opt('agent') === 'mock' ? 'mock' : 'real';
  const isolation = opt('isolation') || bench.isolation;
  const { agents, setups, cells, skipped } = matrix();
  const limitWait = Number(opt('limit-wait') ?? bench.limit_wait_minutes);
  const noWait = !!opt('no-wait') || !(limitWait > 0);
  const waitMs = kind => kind === 'limit' ? limitWait * 60_000 : null;
  const transientBase = Number(opt('transient-wait') ?? bench.transient_wait_minutes ?? 2) * 60_000;

  if (mode === 'real') {
    for (const a of agents) if (!Object.keys(authEnv(bench, a)).length) throw new Error(`no auth for ${a}: set one of ${bench.agents[a].auth_env.join(', ')}${a === 'codex' ? ' (or CODEX_AUTH_FILE=~/.codex/auth.json)' : ''}`);
    if (!opt('yes')) { plan(); console.log('\nThis spends real usage. Re-run with --yes to start.'); return; }
    if (isolation !== 'docker') throw new Error('real runs must use docker isolation');
    if (agents.includes('codex')) codexLoginCheck();
  }
  const base = batchDir(batch);
  mkdirSync(join(base, 'runs'), { recursive: true });
  const release = acquireBatchLock(base);
  if (isolation === 'docker') cleanupOrphans(batch);
  keepAwake();
  const locked = lock(batch, setups, agents);
  for (const s of skipped) console.log(`(no ${s.agent} path for ${s.setup}: ${s.reason})`);
  console.log(`batch ${batch}: ${cells.length} pages, ${mode === 'mock' ? 'MOCK agents' : agents.map(a => `${a} ${locked.agents[a].model}/${locked.agents[a].effort}`).join(' + ')}, isolation ${isolation}`);

  // Per-agent queues; a pause on one agent never stops the other.
  let spent = 0;
  const A = Object.fromEntries(agents.map(a => [a, { queue: [], total: 0, done: 0, held: 0, inflight: 0, paused: null, probing: false, polls: 0, started: 0 }]));
  // Held setups (the monitor saw one setup break twice on one agent): skipped until
  // --unhold agent__setup[,..] or --unhold all.
  const heldFile = join(base, 'held.json');
  const held = readJSON(heldFile) || {};
  const mismatched = [];
  const unhold = list(opt('unhold'));
  if (unhold) { for (const k of unhold.includes('all') ? Object.keys(held) : unhold) delete held[k]; writeAtomic(heldFile, JSON.stringify(held, null, 2)); }
  for (const c of cells) {
    const st = A[c.agent];
    st.total++;
    if (held[`${c.agent}__${c.setup.id}`] && !readJSON(join(runDirOf(batch, c.run_id), 'out', 'driver.json'))?.status?.match(/^(built|no_page|agent_error|timeout|over_budget)$/)) { st.held++; continue; }
    const d = readJSON(join(runDirOf(batch, c.run_id), 'out', 'driver.json'));
    spent += attemptsCost(priorAttempts(base, c.run_id));
    if (d && !REDO.includes(d.status)) { // finished pages are kept
      spent += d.totals?.cost_usd || 0; st.done++;
      {
        const now = fingerprint(c);
        if (!d.fingerprint) { d.fingerprint = now; d.fingerprint_recorded = `${new Date().toISOString()} (page built before fingerprints; recorded when kept)`; writeAtomic(join(runDirOf(batch, c.run_id), 'out', 'driver.json'), JSON.stringify(d, null, 2)); }
        else if (!sameFingerprint(d.fingerprint, now)) mismatched.push(`${c.run_id} (${['brief', 'setup', 'image'].filter(k => d.fingerprint[k] !== now[k]).join(', ')} changed)`);
      }
      continue;
    }
    st.queue.push(c);
  }
  if (locked.queue_order?.mode === 'run-shuffled') for (const a of agents) A[a].queue = orderQueue(A[a].queue, a, locked.queue_order.seed);
  for (const a of agents) console.log(`${a}: ${A[a].done} done, ${A[a].queue.length} to build${A[a].held ? `, ${A[a].held} held` : ''}`);
  console.log(`queue order: ${locked.queue_order ? `${locked.queue_order.mode} (seed ${locked.queue_order.seed})` : 'listed'}; next up: ${agents.map(a => A[a].queue.slice(0, 3).map(c => c.run_id).join(', ')).join(' | ')}`);
  if (mismatched.length) console.log(`kept pages built from a different brief, setup or image (not rebuilt; rebuild only on request):\n  ${mismatched.join('\n  ')}`);
  for (const [k, v] of Object.entries(held)) console.log(`held: ${k} (${v.reason}). --unhold ${k} to build it.`);

  // Fake failures for testing, no model calls: --mock-fail codex:3:1[:limit|transient|auth]
  // = codex's 3rd page fails that way, then the next 1 retry fails too, then it clears.
  // (--mock-limit is the same with kind limit.)
  const mf = mode === 'mock' ? (opt('mock-fail') || opt('mock-limit')) : null;
  const fake = typeof mf === 'string' ? (([agent, on, probes, kind]) => ({ agent, on: +on || 1, probes: +(probes ?? 1), kind: kind || 'limit', fired: false }))(mf.split(':')) : null;

  const resumeCmd = `cd ${p()} && node src/cli.mjs ${argv.join(' ')}`;
  const writeStatus = (state, note = '') => {
    const lines = [`# Batch ${batch}: ${state}`, '', `Updated ${new Date().toISOString()}`, ''];
    lines.push('| Agent | Done | Left | In flight | State |', '|---|---|---|---|---|');
    for (const a of agents) {
      const st = A[a], left = st.total - st.done - st.held, pz = st.paused;
      const s = pz ? `paused: ${pz.title} since ${pz.at}${pz.next ? `; next try ${pz.next}` : pz.kind === 'auth' ? (a === 'codex' && process.env.CODEX_AUTH_FILE ? '; resumes when a newer login appears' : '; log in again, then resume') : ''} (tries so far: ${st.polls})` : left ? 'running' : 'finished';
      lines.push(`| ${a} | ${st.done} | ${left} | ${st.inflight} | ${s}${st.held ? ` · ${st.held} held` : ''} |`);
    }
    const hk = Object.entries(held);
    if (hk.length) lines.push('', '**Held setups** (broke on 2 pages; the rest of the batch keeps going):', ...hk.map(([k, v]) => `- ${k}: ${v.reason} (${v.at}). Resume with \`--unhold ${k}\` to build its pages.`));
    if (existsSync(join(base, 'MONITOR.md'))) lines.push('', 'Per-page checks: MONITOR.md');
    if (mismatched.length) lines.push('', `**Kept pages built from a different brief, setup or image** (not rebuilt): ${mismatched.join('; ')}`);
    for (const a of agents) if (A[a].paused) lines.push('', `**${a}: ${A[a].paused.title}** at ${A[a].paused.at} on ${A[a].paused.page}: ${A[a].paused.message || '(no message)'}`);
    if (note) lines.push('', note);
    lines.push('', `Spend so far (Claude Code, API-equivalent, incl. redone attempts): $${spent.toFixed(2)}`);
    lines.push('', 'Resume (built pages are kept; paused or interrupted pages are redone from scratch):', '', '```bash',
      ...(mode === 'real' ? agents.map(a => `# ${a}: ${a === 'codex' ? 'CODEX_AUTH_FILE=~/.codex/auth.json, or ' : ''}one of ${bench.agents[a].auth_env.join(', ')}`) : []), resumeCmd, '```', '');
    writeAtomic(join(base, 'STATUS.md'), lines.join('\n'));
  };

  // Ctrl-C / kill: stop containers, mark what was in flight as interrupted, keep the batch resumable.
  let stopping = false;
  const inflight = new Map();
  const onSignal = sig => {
    if (stopping) { console.log('\nforced exit'); process.exit(130); }
    stopping = true;
    console.log(`\n${sig}: stopping. In-flight pages will be redone on resume.`);
    killRunning(isolation === 'docker' ? batch : null);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  process.on('SIGHUP', onSignal);
  // SIGUSR2: drain. Finish the pages in flight, start no new ones, then exit cleanly
  // (to pick up a code change without redoing a page).
  let draining = false;
  process.on('SIGUSR2', () => { if (draining) return; draining = true; console.log(`\nSIGUSR2: draining. ${inflight.size} page(s) in flight will finish; no new pages start.`); wake(); });

  const pause = (st, c, d, info, probe) => {
    const now = Date.now();
    if (probe) st.polls++;
    const wait = info.kind === 'limit' ? waitMs('limit') : info.kind === 'transient' ? Math.min(15 * 60_000, transientBase * 2 ** st.polls) : null;
    const first = !st.paused;
    st.paused = { ...info, at: st.paused?.at || new Date(now).toISOString(), atMs: st.paused?.atMs || now, page: c.run_id,
      message: String(d.limit?.message || d.transient?.message || d.auth_error || '').slice(0, 300),
      next: noWait || !wait ? null : new Date(now + wait).toISOString(), nextMs: noWait || !wait ? null : now + wait,
      authStamp: info.kind === 'auth' ? codexAuthStamp() : null };
    if (first) {
      const how = info.kind === 'auth' ? (c.agent === 'codex' && process.env.CODEX_AUTH_FILE && !noWait ? 'It resumes when a newer login appears.' : 'Log in again, then resume.') : noWait ? 'Stopping its queue.' : `Retrying one page in ${Math.round(wait / 60000)} min.`;
      console.log(`${c.agent}: ${info.title}. ${how} Other agents keep going.`);
      notify(`Slop bench: ${info.title}`, `${c.agent} paused in ${batch} (${info.title}). ${st.total - st.done} pages left. ${how}`);
    }
    writeStatus(`paused (${agents.filter(a => A[a].paused).map(a => `${a}: ${A[a].paused.title}`).join('; ')})`);
  };
  const resume = (st, agent, why) => {
    console.log(`${agent}: ${why}, resuming its queue`);
    notify('Slop bench: resumed', `${agent} ${why}; ${batch} continues.`);
    st.paused = null; st.polls = 0;
    writeStatus('running');
  };

  // Monitor: every finished page is scored right away and checked (src/monitor.mjs).
  // Results go to monitor.jsonl and MONITOR.md; problems send a notification; a setup that
  // breaks on 2 pages for one agent is held (its other pages skipped), the rest goes on.
  const monitorOn = !opt('no-monitor');
  let monitorChain = Promise.resolve(), browser = null;
  const installSummary = readJSON(p('results', '_install-check', 'summary.json')) || [];
  const history = [], brokenCount = {};
  for (const l of (existsSync(join(base, 'monitor.jsonl')) ? readFileSync(join(base, 'monitor.jsonl'), 'utf8').split('\n') : []).filter(Boolean)) {
    try { const r = JSON.parse(l); history.push({ setup: r.setup, agent: r.agent, minutes: r.minutes, tokens: r.tokens, cost: r.cost }); } catch {}
  }
  const monitorPage = async (c, runDir, d) => {
    if (!browser) { const { chromium } = await import('playwright'); browser = await chromium.launch(process.env.BENCH_CHROME ? { executablePath: process.env.BENCH_CHROME } : {}); }
    const { scoreRun, rescoreInvented } = await import('./score/index.mjs');
  const only = opt('only'), offline = !!opt('offline'); // --only invented [--offline]: claims-only rescore
    const brief = loadRunBrief(runDir, c.brief);
    let s = await scoreRun({ runDir, brief, browser, bench }).catch(e => ({ error: String(e.stack || e) }));
    if (s.error && !stopping) { // one retry with a fresh browser
      await browser.close().catch(() => {});
      const { chromium } = await import('playwright'); browser = await chromium.launch(process.env.BENCH_CHROME ? { executablePath: process.env.BENCH_CHROME } : {});
      s = await scoreRun({ runDir, brief, browser, bench }).catch(e => ({ error: String(e.stack || e) }));
    }
    if (s.error) writeFileSync(join(runDir, 'score.json'), JSON.stringify(s, null, 2));
    const key = `${c.agent}__${c.setup.id}`;
    const installHash = installSummary.find(x => x.setup === (c.agent === 'codex' ? `codex__${c.setup.id}` : c.setup.id))?.hash || null;
    const setupDef = allSetups.find(x => x.id === c.setup.id) || c.setup;
    const r = checkPage({ runDir, driver: d, score: s, ctx: { setupDef, agent: c.agent, installHash, history: [...history] } });
    history.push({ setup: r.setup, agent: r.agent, minutes: r.minutes, tokens: r.tokens, cost: r.cost });
    const mf = join(base, 'MONITOR.md');
    if (!existsSync(mf)) writeFileSync(mf, `# Monitor: ${batch}

One line per finished page: OK, or what looks wrong (**BROKEN** = not built or skill not loaded; warn = worth a look; info = recorded only).

`);
    writeFileSync(join(base, 'monitor.jsonl'), JSON.stringify(r) + '\n', { flag: 'a' });
    writeFileSync(mf, monitorLine(r) + '\n', { flag: 'a' });
    const problems = r.issues.filter(i => i.level !== 'info');
    console.log(`  monitor ${c.run_id}: ${problems.length ? problems.map(i => `${i.level} ${i.code}`).join(', ') : 'OK'}`);
    if (problems.length) notify(`Slop bench: ${r.broken ? 'BROKEN' : 'check'} ${c.agent} ${c.setup.id}`, problems.map(i => `${i.code}: ${i.msg}`).join('; ').slice(0, 200));
    if (r.broken && (brokenCount[key] = (brokenCount[key] || 0) + 1) >= 2 && !held[key]) {
      const reason = `broken on 2 pages (${[...new Set(r.issues.filter(i => i.level === 'broken').map(i => i.code))].join(', ')})`;
      held[key] = { at: new Date().toISOString(), reason };
      writeAtomic(heldFile, JSON.stringify(held, null, 2));
      const st = A[c.agent], before = st.queue.length;
      st.queue = st.queue.filter(x => x.setup.id !== c.setup.id);
      st.held += before - st.queue.length;
      console.log(`HELD ${key}: ${reason}. ${before - st.queue.length} pages skipped; the rest of the batch keeps going.`);
      writeFileSync(mf, `- **HELD ${key}**: ${reason}. Its remaining pages are skipped; resume with \`--unhold ${key}\`.\n`, { flag: 'a' });
      notify('Slop bench: setup held', `${key} ${reason}. Rest of ${batch} keeps going.`);
      writeStatus(agents.some(a => A[a].paused) ? 'paused' : 'running');
    }
    wake();
  };

  let wake = () => {};
  const runOne = async (c, { probe = false } = {}) => {
    const st = A[c.agent];
    st.inflight++; st.started++;
    const runDir = runDirOf(batch, c.run_id);
    if (existsSync(runDir)) setAside(base, runDir, c.run_id); // an unfinished attempt: kept, never mixed in
    prepareWork(runDir, c.brief);
    const attempts = priorAttempts(base, c.run_id);
    const job = jobFor(c, mode);
    const fp = fingerprint(c);
    if (mode === 'mock' && list(opt('mock-noskill'))?.includes(`${c.agent}:${c.setup.id}`)) job.mock.fake = 'noskill';
    if (fake && fake.agent === c.agent) {
      if (!fake.fired && st.started === fake.on) { job.mock.fake = fake.kind; fake.fired = true; }
      else if (probe && fake.probes > 0) { job.mock.fake = fake.kind; fake.probes--; }
    }
    inflight.set(c.run_id, runDir);
    const t0 = Date.now();
    const code = await runInSandbox({ bench, job, runDir, isolation, mode, batch }).catch(() => 1);
    inflight.delete(c.run_id);
    st.inflight--;
    const f = join(runDir, 'out', 'driver.json');
    const d = readJSON(f) || { run_id: c.run_id, status: 'harness_error', error: 'no driver.json' };
    if (stopping && (d.status === 'started' || code !== 0)) d.status = 'interrupted';
    d.attempt = attempts.length + 1;
    if (fp) d.fingerprint = fp;
    if (attempts.length) d.attempts = attempts;
    writeAtomic(f, JSON.stringify(d, null, 2));
    spent += d.totals?.cost_usd || 0;
    const cost = d.totals?.cost_usd == null ? `${((d.totals?.input_tokens || 0) + (d.totals?.cache_read_tokens || 0) + (d.totals?.output_tokens || 0)).toLocaleString()} tokens` : `$${d.totals.cost_usd.toFixed(2)}`;
    console.log(`${c.run_id}: ${d.status}${probe ? ' (retry)' : ''}${d.attempt > 1 ? ` (attempt ${d.attempt})` : ''} · ${cost} · ${((Date.now() - t0) / 60000).toFixed(1)} min · ${d.turns?.length || 0} turns`);

    const info = PAUSE[code] || pauseFor(d);
    if (!stopping && info) { st.queue.unshift(c); pause(st, c, d, info, probe); }
    else if (!stopping && !REDO.includes(d.status)) {
      st.done++;
      if (monitorOn) monitorChain = monitorChain.then(() => monitorPage(c, runDir, d)).catch(e => console.log(`monitor error on ${c.run_id}: ${e.message}`));
      if (probe && st.paused) resume(st, c.agent, `${st.paused.title} cleared after ${st.polls + 1} tries`);
      else writeStatus(agents.some(a => A[a].paused) ? 'paused' : 'running');
    } else if (!stopping) st.queue.push(c); // harness error: try again later in this run
    if (bench.caps.total_usd && spent >= bench.caps.total_usd) { console.log('total cap reached, stopping'); stopping = true; }
    wake();
  };

  const perAgentOpt = opt('per-agent');
  const perAgent = a => perAgentOpt ? parseInt(perAgentOpt, 10) : bench.concurrency_per_agent?.[a] ?? Infinity;
  const conc = parseInt(opt('concurrency') || (bench.concurrency_per_agent ? agents.reduce((n, a) => n + perAgent(a), 0) : bench.concurrency), 10);
  console.log(`concurrency: ${agents.map(a => `${a} ${perAgent(a)}`).join(', ')} (at most ${conc} at once)`);
  const tasks = new Set();
  let rr = 0;
  writeStatus('running');
  for (;;) {
    if (stopping) break;
    // a Codex queue paused on a failed login resumes when a newer login is saved
    for (const a of agents) {
      const pz = A[a].paused;
      if (pz?.kind === 'auth' && !noWait && a === 'codex' && process.env.CODEX_AUTH_FILE && codexAuthStamp() > pz.authStamp) resume(A[a], a, 'a newer Codex login appeared');
    }
    let started = !draining;
    while (tasks.size < conc && started) {
      started = false;
      for (let i = 0; i < agents.length; i++) {
        const a = agents[(rr + i) % agents.length], st = A[a];
        if (!st.queue.length || st.inflight >= perAgent(a)) continue;
        let probe = false;
        if (st.paused) {
          if (noWait || st.paused.kind === 'auth' || st.probing || st.inflight || Date.now() < st.paused.nextMs) continue;
          probe = true; st.probing = true;
        }
        const c = st.queue.shift();
        const t = runOne(c, { probe }).finally(() => { tasks.delete(t); if (probe) st.probing = false; });
        tasks.add(t);
        rr = (rr + i + 1) % agents.length; started = true;
        break;
      }
    }
    const left = agents.filter(a => A[a].queue.length);
    const canWait = a => !noWait && (A[a].paused.kind !== 'auth' || (a === 'codex' && !!process.env.CODEX_AUTH_FILE));
    if (!tasks.size && (draining || !left.length || left.every(a => A[a].paused && !canWait(a)))) break;
    const nextProbe = Math.min(...left.map(a => A[a].paused?.nextMs).filter(Boolean), Infinity);
    const authWatch = left.some(a => A[a].paused?.kind === 'auth') ? 15_000 : 60_000;
    await Promise.race([new Promise(r => { wake = r; }), sleep(Math.max(1000, Math.min(authWatch, nextProbe - Date.now())))]);
  }
  await Promise.all(tasks);
  await monitorChain;
  if (browser) await browser.close().catch(() => {});
  for (const [, runDir] of inflight) { const f = join(runDir, 'out', 'driver.json'); const d = readJSON(f); if (d && d.status === 'started') writeAtomic(f, JSON.stringify({ ...d, status: 'interrupted' }, null, 2)); }

  const left = agents.reduce((n, a) => n + A[a].total - A[a].done - A[a].held, 0);
  const pausedAgents = agents.filter(a => A[a].paused);
  if (draining && !stopping) { writeStatus('drained', 'Stopped after the pages in flight finished (SIGUSR2). Run the resume command to continue.'); }
  else if (stopping) { writeStatus('interrupted', 'Stopped by a signal or the total cap. Run the resume command to continue.'); process.exitCode = 130; }
  else if (pausedAgents.length) {
    writeStatus('stopped', `${pausedAgents.map(a => `${a}: ${A[a].paused.title}`).join('; ')}. ${pausedAgents.some(a => A[a].paused.kind === 'auth') ? 'Log in again, then' : 'After the reset or the outage,'} run the resume command.`);
    notify('Slop bench: stopped', `${batch} stopped (${pausedAgents.map(a => A[a].paused.title).join(', ')}), ${left} pages left.`);
    process.exitCode = 75;
  } else {
    writeStatus(left ? 'finished with pages left' : 'done');
    notify('Slop bench: done', `${batch} finished: ${agents.reduce((n, a) => n + A[a].done, 0)} pages.`);
  }
  console.log(`${stopping ? 'stopped' : draining ? 'drained' : 'done'}. ${left} pages left. Claude Code cost $${spent.toFixed(2)}. Status: results/${batch}/STATUS.md`);
  release();
  if (stopping) process.exit(130);
}

// ---------- score ----------
// --agent claude-code|codex limits it to one agent's pages; --concurrency N scores N pages at
// once, each worker with its own browser (results are the same as one at a time).
async function score() {
  const batch = opt('batch');
  const { chromium } = await import('playwright');
  const { scoreRun, rescoreInvented } = await import('./score/index.mjs');
  const only = opt('only'), offline = !!opt('offline'); // --only invented [--offline]: claims-only rescore
  const launch = () => chromium.launch(process.env.BENCH_CHROME ? { executablePath: process.env.BENCH_CHROME } : {});
  const agent = opt('agent');
  const ids = list(opt('ids')); // --ids a,b: only these pages
  const dirs = readdirSync(join(batchDir(batch), 'runs')).filter(d => !d.startsWith('.') && (!agent || parseRunId(d).agent === agent) && (!ids || ids.includes(d))).sort();
  const force = !!opt('force');
  const workers = Math.max(1, parseInt(opt('concurrency') || '1', 10));
  let next = 0, stop = false;
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { stop = true; console.log(`${sig}: finishing the pages in progress`); });
  async function worker() {
    let browser = await launch();
    while (next < dirs.length && !stop) {
      const id = dirs[next++];
      const runDir = runDirOf(batch, id);
      if (!force && !only && existsSync(join(runDir, 'score.json'))) continue;
      if (only && !existsSync(join(runDir, 'score.json'))) continue;
      const d = readJSON(join(runDir, 'out', 'driver.json'));
      if (d && REDO.includes(d.status)) { console.log(`${id}: ${d.status}, not scored (redone on resume)`); continue; }
      const briefId = parseRunId(id).brief;
      const brief = loadRunBrief(runDir, allBriefs.find(b => b.id === briefId));
      if (only === 'invented') { // claims-only rescore: score.json keeps everything else
        const s = await rescoreInvented({ runDir, brief, browser, offline }).catch(e => ({ error: String(e.stack || e) }));
        const inv = s.invented || {};
        console.log(`${id}: ${s.error ? 'ERROR ' + s.error.split('\n')[0] : s.built === false ? 'no page' : `social ${inv.social_proof_flags ?? '?'} · claims ${inv.invented_claims ?? '?'} · derived ${inv.derived_numbers ?? '?'} (was ${(s.invented_legacy?.social_proof_flags ?? 0)}+${s.invented_legacy?.invented_claims ?? 0})`}`);
        continue;
      }
      let s = await scoreRun({ runDir, brief, browser, bench }).catch(e => ({ error: String(e.stack || e) }));
      if (s.error && !stop) { // one retry with a fresh browser
        await browser.close().catch(() => {});
        browser = await launch();
        s = await scoreRun({ runDir, brief, browser, bench }).catch(e => ({ error: String(e.stack || e) }));
      }
      if (s.error) writeFileSync(join(runDir, 'score.json'), JSON.stringify(s, null, 2));
      console.log(`${id}: ${s.built === false ? 'no page' : s.error ? 'ERROR ' + s.error.split('\n')[0] : `slopcop ${s.slopcop?.score ?? '?'} · axe ${s.axe?.violations ?? '?'} · invented ${s.invented?.social_proof_flags ?? '?'}+${s.invented?.invented_claims ?? '?'} · forms ${s.forms?.sent ?? '?'}/${s.forms?.expected ?? '?'}`}`);
    }
    await browser.close().catch(() => {});
  }
  await Promise.all(Array.from({ length: Math.min(workers, dirs.length) }, worker));
  console.log(`scored ${dirs.length} page(s)${agent ? ` (${agent})` : ''} with ${workers} worker(s).`);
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
