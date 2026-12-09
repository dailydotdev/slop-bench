#!/usr/bin/env node
// bench <command> [options]
//
//   plan     [--pilot] [--agents a,b] [--setups a,b] [--briefs x,y] [--runs N]   the matrix and what it would cost
//   install  [--agents a,b] [--setups a,b]                          install each setup in a clean container and verify it
//   run      --batch NAME [--pilot] [--agents a,b] [--mock] [--yes] [--no-wait]   build the pages (real agents need --yes)
//   score    --batch NAME [--force]                                 screenshots + every check, per page
//   report   --batch NAME                                           CSV, ranking and the screenshot wall
//   vote     --batch NAME [--pairs N]                               blind pairwise voting page
//   tally    --batch NAME --votes file.json[,more.json]             ranking from votes
//
// Agents: claude-code, codex (bench.yaml agents; default run_agents). Running `run` again
// with the same arguments resumes: built pages are kept, limited/interrupted ones redone.
// Common: --isolation docker|local  --concurrency N  --runs N

import { mkdirSync, existsSync, readFileSync, writeFileSync, cpSync, rmSync, chmodSync, readdirSync, renameSync } from 'node:fs';
import { join, basename } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { hostname } from 'node:os';
import { loadBench, loadSetups, loadBriefs, loadRunBrief, select, taskText, agentVariant, parseRunId, p } from './lib/config.mjs';
import { runInSandbox, authEnv, killRunning, cleanupOrphans } from './lib/sandbox.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0];
const opt = name => { const i = argv.indexOf('--' + name); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : undefined; };
const list = v => (typeof v === 'string' ? v.split(',').map(s => s.trim()).filter(Boolean) : undefined);

const bench = loadBench();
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
  };
  mkdirSync(batchDir(batch), { recursive: true });
  writeAtomic(f, JSON.stringify(data, null, 2));
  return data;
}
const agentLock = a => { const c = bench.agents[a]; return { model: c.model, effort: c.effort, cli: c.cli, version: c.version }; };

function jobFor(cell, mode, extra = {}) {
  const a = bench.agents[cell.agent];
  return {
    run_id: cell.run_id,
    agent_kind: cell.agent,
    mode,
    model: a.model,
    effort: a.effort,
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
const REDO = ['limited', 'interrupted', 'harness_error', 'started', 'auth_failed'];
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

// A ChatGPT-plan Codex login refreshes itself when it's about 8 days old. A refresh inside
// one container rotates the refresh token and revokes the copy every other container holds
// (seen in e2e-codex-1). So a batch starts only with a login refreshed in the last 7 days:
// run `codex login` on the Mac first.
function codexLoginCheck() {
  const b64 = process.env.CODEX_AUTH_JSON;
  if (!b64) return; // API key
  let j;
  try { j = JSON.parse(Buffer.from(b64, 'base64').toString('utf8')); } catch { throw new Error('CODEX_AUTH_JSON is not base64 of ~/.codex/auth.json'); }
  const age = (Date.now() - Date.parse(j.last_refresh || 0)) / 86_400_000;
  if (!(age < 7)) throw new Error(`the Codex login was last refreshed ${Number.isFinite(age) ? age.toFixed(1) + ' days' : 'at an unknown time'} ago. Run \`codex login\` on the Mac, then export CODEX_AUTH_JSON again.`);
  console.log(`Codex login refreshed ${age.toFixed(1)} days ago: containers won't refresh it for ${(8 - age).toFixed(1)} days.`);
}

async function run() {
  const batch = opt('batch');
  if (!batch) throw new Error('--batch NAME is required');
  const mode = opt('mock') || opt('agent') === 'mock' ? 'mock' : 'real';
  const isolation = opt('isolation') || bench.isolation;
  const { agents, setups, cells, skipped } = matrix();
  const noWait = !!opt('no-wait') || !(Number(opt('limit-wait') ?? bench.limit_wait_minutes) > 0);
  const waitMs = Number(opt('limit-wait') ?? bench.limit_wait_minutes) * 60_000;

  if (mode === 'real') {
    for (const a of agents) if (!Object.keys(authEnv(bench, a)).length) throw new Error(`no auth for ${a}: set one of ${bench.agents[a].auth_env.join(', ')}`);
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

  // Per-agent queues; a limit on one agent never stops the other.
  let spent = 0;
  const A = Object.fromEntries(agents.map(a => [a, { queue: [], total: 0, done: 0, inflight: 0, limited: null, authFailed: null, probing: false, polls: 0, started: 0 }]));
  for (const c of cells) {
    const st = A[c.agent];
    st.total++;
    const runDir = runDirOf(batch, c.run_id);
    const d = readJSON(join(runDir, 'out', 'driver.json'));
    spent += attemptsCost(priorAttempts(base, c.run_id));
    if (d && !REDO.includes(d.status)) { spent += d.totals?.cost_usd || 0; st.done++; continue; } // finished pages are kept
    st.queue.push(c);
  }
  for (const a of agents) console.log(`${a}: ${A[a].done} done, ${A[a].queue.length} to build`);

  // Fake limits for testing the limit path: --mock-limit codex:3:1 = codex's 3rd page hits a
  // limit, then the next 1 probe(s) are still limited, then it clears.
  const ml = mode === 'mock' && typeof opt('mock-limit') === 'string' ? opt('mock-limit').split(':') : null;
  const fake = ml ? { agent: ml[0], on: +ml[1] || 1, probes: +(ml[2] ?? 1), fired: false } : null;

  const resumeCmd = `cd ${p()} && node src/cli.mjs ${argv.join(' ')}`;
  const writeStatus = (state, note = '') => {
    const lines = [`# Batch ${batch}: ${state}`, '', `Updated ${new Date().toISOString()}`, ''];
    lines.push('| Agent | Done | Left | In flight | State |', '|---|---|---|---|---|');
    for (const a of agents) {
      const st = A[a];
      const left = st.total - st.done;
      const s = st.authFailed ? `stopped: login failed (${st.authFailed.message})` : st.limited ? `usage limit since ${st.limited.at}${st.limited.next ? `; next try ${st.limited.next}` : ''} (tries so far: ${st.polls})` : left ? 'running' : 'finished';
      lines.push(`| ${a} | ${st.done} | ${left} | ${st.inflight} | ${s} |`);
    }
    for (const a of agents) if (A[a].limited) lines.push('', `**${a} hit a usage limit** at ${A[a].limited.at} on ${A[a].limited.page}: ${A[a].limited.message || '(no message)'}`);
    if (note) lines.push('', note);
    lines.push('', `Spend so far (Claude Code, API-equivalent, incl. redone attempts): $${spent.toFixed(2)}`);
    lines.push('', 'Resume (built pages are kept; limited or interrupted pages are redone from scratch):', '', '```bash',
      ...(mode === 'real' ? agents.map(a => `# export one of: ${bench.agents[a].auth_env.join(', ')}`) : []), resumeCmd, '```', '');
    writeAtomic(join(base, 'STATUS.md'), lines.join('\n'));
  };

  // Ctrl-C / kill: stop containers, mark what was in flight as interrupted, keep the batch resumable.
  let stopping = false;
  const inflight = new Map(); // run_id -> runDir
  const onSignal = sig => {
    if (stopping) { console.log('\nforced exit'); process.exit(130); }
    stopping = true;
    console.log(`\n${sig}: stopping. In-flight pages will be redone on resume.`);
    killRunning(isolation === 'docker' ? batch : null);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  process.on('SIGHUP', onSignal);

  let wake = () => {};
  const runOne = async (c, { probe = false } = {}) => {
    const st = A[c.agent];
    st.inflight++; st.started++;
    const runDir = runDirOf(batch, c.run_id);
    if (existsSync(runDir)) setAside(base, runDir, c.run_id); // a limited/interrupted attempt: kept, never mixed in
    prepareWork(runDir, c.brief);
    const attempts = priorAttempts(base, c.run_id);
    const job = jobFor(c, mode);
    if (fake && fake.agent === c.agent) {
      if (!fake.fired && st.started === fake.on) { job.mock.fake_limit = true; fake.fired = true; }
      else if (probe && fake.probes > 0) { job.mock.fake_limit = true; fake.probes--; }
    }
    inflight.set(c.run_id, runDir);
    const t0 = Date.now();
    const code = await runInSandbox({ bench, job, runDir, isolation, mode, batch }).catch(() => 1);
    inflight.delete(c.run_id);
    st.inflight--;
    const f = join(runDir, 'out', 'driver.json');
    let d = readJSON(f) || { run_id: c.run_id, status: 'harness_error', error: 'no driver.json' };
    if (stopping && (d.status === 'started' || code !== 0)) d.status = 'interrupted';
    d.attempt = attempts.length + 1;
    if (attempts.length) d.attempts = attempts;
    writeAtomic(f, JSON.stringify(d, null, 2));
    spent += d.totals?.cost_usd || 0;
    const cost = d.totals?.cost_usd == null ? `${((d.totals?.input_tokens || 0) + (d.totals?.cache_read_tokens || 0) + (d.totals?.output_tokens || 0)).toLocaleString()} tokens` : `$${d.totals.cost_usd.toFixed(2)}`;
    console.log(`${c.run_id}: ${d.status}${probe ? ' (limit probe)' : ''}${d.attempt > 1 ? ` (attempt ${d.attempt})` : ''} · ${cost} · ${((Date.now() - t0) / 60000).toFixed(1)} min · ${d.turns?.length || 0} turns`);

    if (d.status === 'auth_failed' || code === 77) {
      st.queue.unshift(c);
      if (!st.authFailed) {
        st.authFailed = { at: new Date().toISOString(), message: String(d.auth_error || '').slice(0, 160) };
        console.log(`${c.agent}: login failed (${st.authFailed.message}). Stopping its queue; log in again and resume.`);
        notify('Slop bench: login failed', `${c.agent} login failed in ${batch}. Log in again, then resume.`);
      }
      writeStatus('stopped: login failed', `${c.agent} needs a fresh login (${c.agent === 'codex' ? '`codex login`, then export CODEX_AUTH_JSON again' : '`claude setup-token`, update the keychain'}). Then run the resume command.`);
    } else if (d.status === 'limited' || code === 75) {
      st.queue.unshift(c); // redo it first once the limit clears
      if (probe || !st.limited) {
        const now = new Date();
        st.limited = { at: st.limited?.at || now.toISOString(), page: c.run_id, message: d.limit?.message, next: noWait ? null : new Date(Date.now() + waitMs).toISOString(), nextMs: Date.now() + waitMs };
        if (probe) st.polls++;
        else {
          console.log(`${c.agent} hit a usage limit. ${noWait ? 'Stopping its queue.' : `Its queue waits; retrying one page every ${waitMs / 60000} min.`} Other agents keep going.`);
          notify('Slop bench: usage limit', `${c.agent} hit a usage limit in ${batch}. ${st.total - st.done} pages left. ${noWait ? 'Stopped.' : 'Will retry by itself.'}`);
        }
        writeStatus('waiting for a usage limit');
      }
    } else if (!stopping && !REDO.includes(d.status)) {
      st.done++;
      if (probe && st.limited) {
        console.log(`${c.agent}: limit cleared after ${st.polls + 1} tries, resuming its queue`);
        notify('Slop bench: resumed', `${c.agent} limit cleared, ${batch} continues.`);
        st.limited = null; st.polls = 0;
      }
      writeStatus('running');
    } else if (!stopping) st.queue.push(c); // harness error: try again later in this run
    if (bench.caps.total_usd && spent >= bench.caps.total_usd) { console.log('total cap reached, stopping'); stopping = true; }
    wake();
  };

  const conc = parseInt(opt('concurrency') || bench.concurrency, 10);
  const tasks = new Set();
  let rr = 0;
  writeStatus('running');
  for (;;) {
    if (stopping) break;
    // start pages while there are free slots
    let started = true;
    while (tasks.size < conc && started) {
      started = false;
      for (let i = 0; i < agents.length; i++) {
        const a = agents[(rr + i) % agents.length], st = A[a];
        if (!st.queue.length || st.authFailed) continue;
        let probe = false;
        if (st.limited) {
          if (noWait || st.probing || st.inflight || Date.now() < st.limited.nextMs) continue;
          probe = true; st.probing = true;
        }
        const c = st.queue.shift();
        const t = runOne(c, { probe }).finally(() => { tasks.delete(t); if (probe) st.probing = false; });
        tasks.add(t);
        rr = (rr + i + 1) % agents.length; started = true;
        break;
      }
    }
    const waiting = agents.filter(a => A[a].limited && A[a].queue.length);
    const runnable = agents.filter(a => A[a].queue.length && !A[a].authFailed);
    if (!tasks.size && (!runnable.length || runnable.every(a => A[a].limited) && noWait)) break;
    const nextProbe = Math.min(...waiting.map(a => A[a].limited.nextMs).filter(Boolean), Infinity);
    await Promise.race([new Promise(r => { wake = r; }), sleep(Math.max(1000, Math.min(60_000, nextProbe - Date.now())))]);
  }
  await Promise.all(tasks);
  // anything still marked started (killed mid-write) becomes interrupted
  for (const [, runDir] of inflight) { const f = join(runDir, 'out', 'driver.json'); const d = readJSON(f); if (d && d.status === 'started') writeAtomic(f, JSON.stringify({ ...d, status: 'interrupted' }, null, 2)); }

  const left = agents.reduce((n, a) => n + A[a].total - A[a].done, 0);
  const limitedAgents = agents.filter(a => A[a].limited || A[a].authFailed);
  if (stopping) { writeStatus('interrupted', 'Stopped by a signal or the total cap. Run the resume command to continue.'); process.exitCode = 130; }
  else if (limitedAgents.length) {
    writeStatus(agents.some(a => A[a].authFailed) ? 'stopped: login failed' : 'stopped on a usage limit', `${limitedAgents.join(', ')} stopped (${limitedAgents.map(a => A[a].authFailed ? 'login failed: log in again' : 'usage limit: wait for the reset').join('; ')}). Then run the resume command.`);
    notify('Slop bench: stopped', `${batch} stopped on a usage limit, ${left} pages left.`);
    process.exitCode = 75;
  } else {
    writeStatus(left ? 'finished with pages left' : 'done');
    notify('Slop bench: done', `${batch} finished: ${agents.reduce((n, a) => n + A[a].done, 0)} pages.`);
  }
  console.log(`${stopping ? 'stopped' : 'done'}. ${left} pages left. Claude Code cost $${spent.toFixed(2)}. Status: results/${batch}/STATUS.md`);
  release();
  if (stopping) process.exit(130);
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
    const d = readJSON(join(runDir, 'out', 'driver.json'));
    if (d && REDO.includes(d.status)) { console.log(`${id}: ${d.status}, not scored (redone on resume)`); continue; }
    const briefId = parseRunId(id).brief;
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
