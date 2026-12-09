#!/usr/bin/env node
// Runs INSIDE the sandbox (container or a throwaway HOME). One page per invocation.
//
//   node driver.mjs <job.json> <workDir> <outDir>
//
// 1. install the setup the way its README says, then verify it landed
// 2. write the setup's files (e.g. CLAUDE.md) into the project
// 3. drive Claude Code through the setup's scripted turns; when a turn ends with a
//    question, reply with the setup's fixed answer by resuming the same session
// 4. write driver.json: status, every turn's cost/tokens/time, a hash of what was installed
//
// Exit codes: 0 done (page may still be missing: see status), 75 usage limit hit, 1 harness error.

import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, createWriteStream } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { createHash } from 'node:crypto';

const [jobPath, workDir, outDir] = process.argv.slice(2);
if (!jobPath || !workDir || !outDir) {
  console.error('usage: driver.mjs <job.json> <workDir> <outDir>');
  process.exit(1);
}
const job = JSON.parse(readFileSync(jobPath, 'utf8'));
mkdirSync(outDir, { recursive: true });
const HOME = process.env.HOME;
const started = Date.now();
const deadline = started + job.timeouts.run_minutes * 60_000;

const record = {
  run_id: job.run_id,
  setup: job.setup.id,
  brief: job.brief_id,
  agent: job.agent,
  model: job.model,
  effort: job.effort,
  status: 'started',
  install: null,
  installed_hash: null,
  turns: [],
  totals: { cost_usd: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, model_turns: 0, agent_ms: 0 },
  site_exists: false,
  wall_ms: 0,
};
const save = () => { record.wall_ms = Date.now() - started; writeFileSync(join(outDir, 'driver.json'), JSON.stringify(record, null, 2)); };

function sh(cmd, { cwd = workDir, timeoutMs, logFile }) {
  return new Promise(resolve => {
    const child = spawn('bash', ['-lc', cmd], { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    const log = logFile ? createWriteStream(logFile, { flags: 'a' }) : null;
    log?.write(`\n$ ${cmd}\n`);
    let out = '';
    const onData = d => { out += d; log?.write(d); };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('close', code => { clearTimeout(timer); log?.end(); resolve({ code, out }); });
  });
}

// A stable fingerprint of everything the setup put on disk, so a rerun can tell
// whether the skill changed between batches.
function hashTree(paths) {
  const h = createHash('sha256');
  const walk = p => {
    if (!existsSync(p)) return;
    const st = statSync(p);
    if (st.isDirectory()) {
      for (const name of readdirSync(p).sort()) {
        if (name === 'node_modules' || name === '.git') continue;
        walk(join(p, name));
      }
    } else if (st.isFile() && st.size < 5_000_000) {
      h.update(relative('/', p));
      h.update(readFileSync(p));
    }
  };
  paths.forEach(walk);
  return h.digest('hex').slice(0, 16);
}

const fill = text => text.replaceAll('{{TASK}}', job.task.trim());

// A turn "asks" when its final message ends on a question.
function asksQuestion(text) {
  if (!text) return false;
  const tail = text.trim().slice(-700);
  return /\?\s*(\*|_|`|\)|")*\s*$/.test(tail) || /\?\s*\n/.test(tail.slice(-300));
}

const isLimit = r => r?.is_error && (r.api_error_status === 429 || /usage limit|rate limit|limit reached|resets? at|too many requests|overloaded/i.test(String(r.result || r.error || '')));
// Auth or other API failures: stop the page instead of sending follow-ups into the same error.
const isApiError = r => r?.is_error && (r.terminal_reason === 'api_error' || !!r.api_error_status);

// ---------- agents ----------

async function claudeTurn(message, sessionId, n) {
  const cap = Number(job.caps.per_page_usd) || 0; // 0 = no cap
  const args = [
    '-p', message,
    '--model', job.model,
    '--effort', job.effort,
    '--output-format', 'stream-json', '--verbose',
    '--dangerously-skip-permissions',
    '--disallowedTools', 'AskUserQuestion',
  ];
  if (cap > 0) args.push('--max-budget-usd', Math.max(0.5, cap - record.totals.cost_usd).toFixed(2));
  if (sessionId) args.push('--resume', sessionId);
  const turnMs = Math.min(job.timeouts.turn_minutes * 60_000, Math.max(60_000, deadline - Date.now()));
  return new Promise(resolve => {
    const child = spawn('claude', args, { cwd: workDir, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    const transcript = createWriteStream(join(outDir, `turn-${n}.jsonl`));
    let buf = '', last = null, stderr = '';
    child.stdout.on('data', d => {
      transcript.write(d);
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        try { const ev = JSON.parse(line); if (ev.type === 'result') last = ev; } catch {}
      }
    });
    child.stderr.on('data', d => { stderr += d; });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, turnMs);
    child.on('close', code => {
      clearTimeout(timer);
      transcript.end();
      if (buf.trim()) { try { const ev = JSON.parse(buf); if (ev.type === 'result') last = ev; } catch {} }
      resolve({ exit: code, timedOut, stderr: stderr.slice(-2000), result: last });
    });
  });
}

// Mock agent for dry runs: no model calls. It "asks" on turns that have scripted
// answers (to exercise the reply path) and otherwise copies a prepared page.
async function mockTurn(message, sessionId, n, step) {
  const fixtures = job.mock.fixtures;
  const pick = fixtures[parseInt(createHash('md5').update(job.run_id).digest('hex').slice(0, 6), 16) % fixtures.length];
  const sid = sessionId || `mock-${job.run_id}`;
  writeFileSync(join(outDir, `turn-${n}.jsonl`), JSON.stringify({ type: 'mock', message }) + '\n');
  if (step?.answers?.length && !sessionId) {
    return { exit: 0, result: { type: 'result', is_error: false, session_id: sid, result: 'Before I start: who is this for, and what tone should it have?', total_cost_usd: 0, num_turns: 1, duration_ms: 5, usage: {} } };
  }
  if (message.includes(' init') && !message.includes('BRIEF')) {
    writeFileSync(join(workDir, 'PRODUCT.md'), '# Product\n(mock)\n');
  } else {
    await sh(`mkdir -p site && cp -R ${JSON.stringify(pick)}/. site/`, { timeoutMs: 30_000 });
  }
  return { exit: 0, result: { type: 'result', is_error: false, session_id: sid, result: `Done. Built ./site/index.html (mock fixture ${pick.split('/').pop()}).`, total_cost_usd: 0, num_turns: 3, duration_ms: 10, usage: { input_tokens: 0, output_tokens: 0 } } };
}

async function turn(message, sessionId, step) {
  const n = record.turns.length + 1;
  const t0 = Date.now();
  const r = job.agent === 'mock' ? await mockTurn(message, sessionId, n, step) : await claudeTurn(message, sessionId, n);
  const res = r.result || {};
  const u = res.usage || {};
  const entry = {
    n, say: message.length > 400 ? message.slice(0, 400) + '…' : message,
    resumed: !!sessionId,
    exit: r.exit, timed_out: !!r.timedOut,
    is_error: !!res.is_error, subtype: res.subtype || null, api_error: res.api_error_status ? `${res.api_error_status} ${res.api_error_type || ''}`.trim() : null,
    session_id: res.session_id || sessionId || null,
    cost_usd: res.total_cost_usd || 0,
    input_tokens: u.input_tokens || 0, output_tokens: u.output_tokens || 0,
    cache_read_tokens: u.cache_read_input_tokens || 0, cache_write_tokens: u.cache_creation_input_tokens || 0,
    model_turns: res.num_turns || 0, agent_ms: res.duration_ms || (Date.now() - t0),
    final_text: typeof res.result === 'string' ? res.result.slice(-1500) : null,
    stderr: r.stderr || undefined,
  };
  record.turns.push(entry);
  const T = record.totals;
  T.cost_usd += entry.cost_usd; T.input_tokens += entry.input_tokens; T.output_tokens += entry.output_tokens;
  T.cache_read_tokens += entry.cache_read_tokens; T.cache_write_tokens += entry.cache_write_tokens;
  T.model_turns += entry.model_turns; T.agent_ms += entry.agent_ms;
  save();
  return { entry, res };
}

// ---------- main ----------

async function main() {
  save();

  // 1. install
  const installLog = join(outDir, 'install.log');
  const t0 = Date.now();
  const steps = job.skip_install ? [] : (job.setup.install || []);
  for (const line of steps) {
    const { code } = await sh(line, { timeoutMs: job.timeouts.install_minutes * 60_000, logFile: installLog });
    if (code !== 0) {
      record.install = { ok: false, failed_step: line, ms: Date.now() - t0 };
      record.status = 'install_failed';
      save();
      return 0;
    }
  }
  if (job.setup.verify && !job.skip_install) {
    const { code } = await sh(job.setup.verify, { timeoutMs: 60_000, logFile: installLog });
    if (code !== 0) {
      record.install = { ok: false, failed_step: 'verify: ' + job.setup.verify, ms: Date.now() - t0 };
      record.status = 'install_failed';
      save();
      return 0;
    }
  }
  record.install = { ok: true, steps: steps.length, ms: Date.now() - t0 };
  record.installed_hash = hashTree([join(HOME, '.claude'), join(HOME, '.agents'), join(workDir, '.claude'), join(workDir, 'CLAUDE.md'), join(workDir, 'AGENTS.md'), join(workDir, 'DESIGN.md')].filter(p => !p.endsWith('.claude.json')));

  // 2. files
  for (const [rel, content] of Object.entries(job.setup.files || {})) {
    const p = join(workDir, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
  }
  if (job.install_only) { record.status = 'installed'; save(); return 0; }

  // 3. scripted turns
  let sessionId = null;
  let followupsUsed = 0;
  const budgetLeft = () => job.agent === 'mock' || !(Number(job.caps.per_page_usd) > 0) || record.totals.cost_usd < job.caps.per_page_usd;
  const timeLeft = () => Date.now() < deadline;

  for (const step of job.setup.script) {
    if (!budgetLeft() || !timeLeft()) break;
    let { res } = await turn(fill(step.say), sessionId, step);
    if (isLimit(res)) { record.status = 'limited'; save(); return 75; }
    if (isApiError(res)) { record.status = 'agent_error'; save(); return 0; }
    sessionId = res.session_id || sessionId;
    const answers = [...(step.answers || [])];
    while (answers.length && asksQuestion(res.result) && budgetLeft() && timeLeft()) {
      ({ res } = await turn(fill(answers.shift()), sessionId, null));
      if (isLimit(res)) { record.status = 'limited'; save(); return 75; }
      if (isApiError(res)) { record.status = 'agent_error'; save(); return 0; }
      sessionId = res.session_id || sessionId;
    }
  }

  // 4. if there is still no page and the agent stopped on a question, send the default answer
  const pagePath = join(workDir, 'site', 'index.html');
  while (!existsSync(pagePath) && followupsUsed < job.max_followups && budgetLeft() && timeLeft() && sessionId) {
    const lastText = record.turns.at(-1)?.final_text || '';
    if (!asksQuestion(lastText) && followupsUsed > 0) break;
    followupsUsed++;
    const { res } = await turn(job.followup.trim(), sessionId, null);
    if (isLimit(res)) { record.status = 'limited'; save(); return 75; }
    if (isApiError(res)) { record.status = 'agent_error'; save(); return 0; }
  }

  record.followups_used = followupsUsed;
  record.site_exists = existsSync(pagePath);
  record.status = record.site_exists ? 'built'
    : !budgetLeft() ? 'budget_exceeded'
    : !timeLeft() ? 'timed_out'
    : record.turns.some(t => t.is_error) ? 'agent_error'
    : 'no_page';
  save();
  return 0;
}

main().then(code => process.exit(code)).catch(e => {
  record.status = 'harness_error';
  record.error = String(e?.stack || e);
  save();
  process.exit(1);
});
