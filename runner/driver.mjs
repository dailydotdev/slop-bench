#!/usr/bin/env node
// Runs INSIDE the sandbox (container or a throwaway HOME). One page per invocation.
//
//   node driver.mjs <job.json> <workDir> <outDir>
//
// 1. install the setup the way its README says, then verify it landed
// 2. write the setup's files (e.g. CLAUDE.md) into the project
// 3. drive the agent (Claude Code or Codex) through the setup's scripted turns; when a turn
//    ends with a question, reply with the setup's fixed answer by resuming the same session
// 4. write driver.json: status, every turn's cost/tokens/time, a hash of what was installed
//
// Exit codes: 0 done (page may still be missing: see status), 75 usage limit hit, 1 harness error.

import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, createWriteStream, renameSync, chmodSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { perTurn, totalsOf, costFromTokens, tokensFromModelUsage, sumResults } from './usage.mjs';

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
  agent: job.agent_kind,
  mode: job.mode,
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
// Atomic: a kill mid-write never leaves a half-written driver.json.
const save = () => {
  record.wall_ms = Date.now() - started;
  if (typeof codexAuthRefreshed === 'function' && record.codex_auth === 'chatgpt') record.codex_auth_refreshed = codexAuthRefreshed();
  // What Codex's image generator saved this run. Its calls leave no item in `codex exec --json`
  // (0.172.0 and 0.177.3), and an agent may copy the files with a glob, so list them here.
  if (job.agent_kind === 'codex') { const g = join(HOME, '.codex', 'generated_images'); const ls = d => existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? ls(join(d, e.name)) : [{ path: relative(g, join(d, e.name)), bytes: statSync(join(d, e.name)).size }]) : []; try { record.codex_generated_images = ls(g); } catch {} }
  const f = join(outDir, 'driver.json');
  writeFileSync(f + '.tmp', JSON.stringify(record, null, 2));
  renameSync(f + '.tmp', f);
};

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
// Lock and registry files record when something was installed; drop those times so the
// same install hashes the same every run (the monitor compares it with the install check).
// commit ids too: an upstream repo commit moves the lock while the skill files stay identical (the files themselves are hashed)
const TIME_KEY = /(?:^|_)(?:at|time|date|timestamp|commit|sha|revision)$|At$|Time$|Date$|Updated$|Modified$|Commit$|Sha$|Hash$/i;
// Files that only record when something ran (backups, sweep markers): not part of the install.
const VOLATILE = /\/\.claude\/backups\/|\.last_inuse_sweep$|\.claude\.json\.backup|\/\.claude\/(?:remote-settings|policy-limits)\.json/; // + settings Claude Code syncs from its server
function stableBytes(p) {
  const buf = readFileSync(p);
  if (!/(?:lock|marketplaces|installed_plugins)[^/]*\.json$/i.test(p)) return buf;
  try {
    const strip = v => Array.isArray(v) ? v.map(strip) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !TIME_KEY.test(k)).map(([k, x]) => [k, strip(x)])) : v;
    return Buffer.from(JSON.stringify(strip(JSON.parse(buf.toString('utf8')))));
  } catch { return buf; }
}

const hashedFiles = []; // written to out/installed-files.txt, to see what changed when hashes differ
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
    } else if (st.isFile() && st.size < 5_000_000 && !VOLATILE.test(p)) {
      const b = stableBytes(p);
      h.update(relative('/', p));
      h.update(b);
      hashedFiles.push(`${createHash('sha256').update(b).digest('hex').slice(0, 12)}  ${relative('/', p)}`);
    }
  };
  paths.forEach(walk);
  return h.digest('hex').slice(0, 16);
}

// Commits recorded by the installers' lock files (skills lock, plugin marketplaces,
// installed_plugins): which upstream version this page got. Paths come from hashTree's walk.
function installSources() {
  const out = [];
  for (const line of hashedFiles) {
    const rel = line.slice(14);
    if (!/(?:lock|marketplaces|installed_plugins)[^/]*\.json$/i.test(rel)) continue;
    let j; try { j = JSON.parse(readFileSync('/' + rel, 'utf8')); } catch { continue; }
    const walk = (v, path) => {
      if (out.length >= 40 || !v || typeof v !== 'object') return;
      for (const [k, x] of Object.entries(v)) {
        if (typeof x === 'string' && /^(?:commit|sha|gitCommitSha|commitSha|gitSha|revision|resolvedCommit)$/i.test(k) && /^[0-9a-f]{7,40}$/i.test(x)) out.push({ file: rel, at: [...path, k].join('.'), commit: x });
        else walk(x, [...path, k]);
      }
    };
    walk(j, []);
  }
  return out;
}

const fill = text => text.replaceAll('{{TASK}}', job.task.trim());

// A turn "asks" when its final message ends on a question.
function asksQuestion(text) {
  if (!text) return false;
  const tail = text.trim().slice(-700);
  return /\?\s*(\*|_|`|\)|")*\s*$/.test(tail) || /\?\s*\n/.test(tail.slice(-300));
}

// Login problems (expired/revoked token): no retry helps until someone logs in again.
const AUTH_TEXT = /\b(401|403)\b|unauthori[sz]ed|forbidden|refresh token|sign in again|log ?in again|not logged in|invalid api key|authentication/i;
// Outages and dropped connections: the service will come back; the page is redone.
const TRANSIENT_TEXT = /\b5\d\d\b|service unavailable|internal server error|bad gateway|gateway time-?out|overloaded|stream disconnected|connection (?:reset|closed|refused)|econnreset|etimedout|error sending request|network error|server_error|temporarily unavailable/i;
const isLimitText = t => /usage limit|usage_limit|rate.?limit|limit reached|hit your limit|resets? at|too many requests|\b429\b|quota|try again (in|at)/i.test(String(t || ''));

// ---------- agents ----------
// Every agent turn returns the same shape:
//   { exit, timedOut, stderr, res: { is_error, limit, api_error, session_id, result, cost_usd,
//     usage: { input_tokens, output_tokens, cache_read_tokens, cache_write_tokens }, num_turns, duration_ms } }

function spawnTurn(cmd, args, n, onLine) {
  const turnMs = Math.min(job.timeouts.turn_minutes * 60_000, Math.max(60_000, deadline - Date.now()));
  return new Promise(resolve => {
    const child = spawn(cmd, args, { cwd: workDir, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    const transcript = createWriteStream(join(outDir, `turn-${n}.jsonl`));
    let buf = '', stderr = '';
    const feed = line => { if (!line.trim()) return; try { onLine(JSON.parse(line)); } catch {} };
    child.stdout.on('data', d => {
      transcript.write(d);
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { feed(buf.slice(0, i)); buf = buf.slice(i + 1); }
    });
    child.stderr.on('data', d => { stderr += d; });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, turnMs);
    child.on('close', code => {
      clearTimeout(timer);
      transcript.end();
      feed(buf);
      resolve({ exit: code, timedOut, stderr: stderr.slice(-2000) });
    });
  });
}

// Claude Code: `claude -p` with stream-json; the final `result` event carries everything.
// 402 is a prepaid balance (OpenRouter) running out: treated like a usage limit, so the page is redone.
function claudeResult(last) {
  if (!last) return { is_error: true, limit: false, api_error: null, result: null, cost_usd: 0, usage: {} };
  const u = last.usage || {};
  return {
    is_error: !!last.is_error,
    limit: !!last.is_error && (last.api_error_status === 429 || last.api_error_status === 402 || isLimitText(last.result || last.error)),
    api_error: !last.is_error ? null
      : (last.api_error_status >= 500 || (!last.api_error_status && TRANSIENT_TEXT.test(String(last.result || '')) && !isLimitText(last.result))) ? 'transient'
      : (last.api_error_status === 401 || last.api_error_status === 403 || (!last.api_error_status && AUTH_TEXT.test(String(last.result || '')))) ? 'auth'
      : (last.terminal_reason === 'api_error' || last.api_error_status) ? `${last.api_error_status || ''} ${last.api_error_type || ''}`.trim() || 'api_error' : null,
    subtype: last.subtype || null,
    session_id: last.session_id || null,
    result: typeof last.result === 'string' ? last.result : null,
    cost_usd: job.pricing && last.modelUsage ? costFromTokens(last.modelUsage, job.pricing) : last.total_cost_usd || 0,
    usage: last.modelUsage ? tokensFromModelUsage(last.modelUsage)
      : { input_tokens: u.input_tokens || 0, output_tokens: u.output_tokens || 0, cache_read_tokens: u.cache_read_input_tokens || 0, cache_write_tokens: u.cache_creation_input_tokens || 0 },
    num_turns: last.num_turns || 0,
    duration_ms: last.duration_ms || 0,
  };
}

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
  let last = null;
  const results = []; // more than one when Claude Code wakes up after its first result
  const seen = new Map(); // message id -> usage, for a turn cut off before its result event
  const r = await spawnTurn('claude', args, n, ev => { if (ev.type === 'result') results.push(last = ev); else if (ev.type === 'assistant' && ev.message?.usage) seen.set(ev.message.id || seen.size, ev.message.usage); });
  const res = claudeResult(last);
  if (job.pricing && last) Object.assign(res, sumResults(results));
  if (!last && seen.size) { // cut off: no cost from Claude Code; keep the tokens the stream showed
    const sum = k => [...seen.values()].reduce((a, u) => a + (u[k] || 0), 0);
    res.usage = { input_tokens: sum('input_tokens'), output_tokens: sum('output_tokens'), cache_read_tokens: sum('cache_read_input_tokens'), cache_write_tokens: sum('cache_creation_input_tokens') };
    res.cost_unknown = true; res.num_turns = seen.size;
  }
  return { ...r, res };
}

// Codex: `codex exec --json` prints JSONL events: thread.started {thread_id}, item.* {item},
// turn.completed {usage}, turn.failed {error}, error {message}. One exec = one turn of ours.
// Codex reports tokens, not dollars, so cost_usd is null.
function codexResult(events, exit) {
  const out = { is_error: false, limit: false, api_error: null, session_id: null, result: null, cost_usd: null,
    usage: { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, reasoning_tokens: 0 },
    num_turns: 0, items: {}, duration_ms: 0, error_text: null };
  let failed = null, lastError = null;
  for (const ev of events) {
    if (ev.type === 'thread.started') out.session_id = ev.thread_id;
    else if (ev.type === 'item.completed' && ev.item) {
      const t = ev.item.type;
      out.items[t] = (out.items[t] || 0) + 1;
      if (t === 'agent_message' && typeof ev.item.text === 'string') out.result = ev.item.text;
      if (t !== 'error' && t !== 'reasoning') out.num_turns++;
    } else if (ev.type === 'turn.completed' && ev.usage) {
      const u = ev.usage;
      const cached = u.cached_input_tokens || 0;
      out.usage.input_tokens += Math.max(0, (u.input_tokens || 0) - cached); // like Claude: input excludes cache reads
      out.usage.cache_read_tokens += cached;
      out.usage.cache_write_tokens += u.cache_write_input_tokens || 0;
      out.usage.output_tokens += u.output_tokens || 0;
      out.usage.reasoning_tokens += u.reasoning_output_tokens || 0;
    } else if (ev.type === 'turn.failed') failed = ev.error?.message || 'turn failed';
    else if (ev.type === 'error') lastError = ev.message;
  }
  // Transient "Reconnecting... n/5" errors don't count; only a failed turn or a non-zero exit does.
  if (failed || (exit !== 0 && exit !== null)) {
    out.is_error = true;
    out.error_text = failed || lastError || `codex exited ${exit}`;
    out.limit = isLimitText(out.error_text);
    out.api_error = AUTH_TEXT.test(out.error_text) ? 'auth' : !out.limit && TRANSIENT_TEXT.test(out.error_text) ? 'transient' : /unexpected status \d+/i.test(out.error_text) ? out.error_text.match(/unexpected status (\d+)/i)[1] : null;
  }
  return out;
}

async function codexTurn(message, sessionId, n) {
  const common = ['--json', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox', '--dangerously-bypass-hook-trust',
    '-m', job.model, '-c', `model_reasoning_effort="${job.effort}"`];
  const args = sessionId ? ['exec', 'resume', ...common, sessionId, message] : ['exec', ...common, message];
  const events = [];
  const t0 = Date.now();
  const r = await spawnTurn('codex', args, n, ev => events.push(ev));
  const res = codexResult(events, r.timedOut ? null : r.exit);
  res.duration_ms = Date.now() - t0;
  return { ...r, res };
}

// Mock agent for dry runs: no model calls. It writes what the real CLI would print and
// parses it with the real parser. It "asks" on turns that have scripted answers (to
// exercise the reply path), otherwise copies a prepared page. job.mock.fake ('limit',
// 'transient' or 'auth') makes its first turn fail that way instead.
async function mockTurn(message, sessionId, n, step) {
  const fixtures = job.mock.fixtures;
  const pick = fixtures[parseInt(createHash('md5').update(job.run_id).digest('hex').slice(0, 6), 16) % fixtures.length];
  const codex = job.agent_kind === 'codex';
  const sid = sessionId || (codex ? `0000mock-${createHash('md5').update(job.run_id).digest('hex').slice(0, 8)}` : `mock-${job.run_id}`);
  let text, limit = false, status = 0;
  const fake = job.mock.fake || (job.mock.fake_limit && 'limit');
  const FAKE = {
    limit: [429, "You've hit your usage limit. Upgrade to Pro or try again in 2 hours 14 minutes.", "You've hit your limit · resets 7pm (Europe/Berlin)"],
    transient: [529, 'stream disconnected before completion: error sending request for url (https://chatgpt.com/backend-api/codex/responses)', 'API Error: 529 Overloaded'],
    auth: [401, 'Your access token could not be refreshed because your refresh token was revoked. Please log out and sign in again.', 'Invalid API key · Please run /login'],
  };
  // like a real run, read the setup's skill (the monitor checks for it), unless testing 'noskill'
  const skill = fake !== 'noskill' && String(job.setup.verify || '').match(/skills\/([\w.@-]+)\/SKILL\.md/)?.[1];
  const skillPath = skill && `/home/bench/${codex ? '.agents' : '.claude'}/skills/${skill}/SKILL.md`;
  if (fake && FAKE[fake]) { limit = true; status = FAKE[fake][0]; text = codex ? FAKE[fake][1] : FAKE[fake][2]; }
  else if (step?.answers?.length && !sessionId) text = 'Before I start: who is this for, and what tone should it have?';
  else {
    if (message.includes(' init') && !message.includes('BRIEF')) writeFileSync(join(workDir, 'PRODUCT.md'), '# Product\n(mock)\n');
    else await sh(`mkdir -p site && cp -R ${JSON.stringify(pick)}/. site/`, { timeoutMs: 30_000 });
    text = `Done. Built ./site/index.html (mock fixture ${pick.split('/').pop()}).`;
  }
  const lines = codex
    ? [{ type: 'thread.started', thread_id: sid }, { type: 'turn.started' },
       ...(limit ? [{ type: 'error', message: text }, { type: 'turn.failed', error: { message: text } }]
                 : [...(skillPath ? [{ type: 'item.completed', item: { id: 'item_s', type: 'command_execution', command: `cat ${skillPath}`, exit_code: 0 } }] : []),
                    { type: 'item.completed', item: { id: 'item_0', type: 'command_execution', command: 'cp', exit_code: 0 } },
                    { type: 'item.completed', item: { id: 'item_1', type: 'agent_message', text } },
                    { type: 'turn.completed', usage: { input_tokens: 1200, cached_input_tokens: 800, output_tokens: 90, reasoning_output_tokens: 40 } }])]
    : [...(skillPath && !limit ? [{ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: skillPath } }] } }] : []),
       { type: 'result', is_error: limit, ...(limit ? { api_error_status: status, subtype: 'error_during_execution' } : {}), session_id: sid, result: text, total_cost_usd: 0, num_turns: 3, duration_ms: 10, usage: { input_tokens: 0, output_tokens: 0 } }];
  writeFileSync(join(outDir, `turn-${n}.jsonl`), lines.map(l => JSON.stringify(l)).join('\n') + '\n');
  const res = codex ? codexResult(lines, limit ? 1 : 0) : claudeResult(lines.at(-1));
  return { exit: limit ? 1 : 0, res };
}

async function turn(message, sessionId, step) {
  const n = record.turns.length + 1;
  const t0 = Date.now();
  const r = job.mode === 'mock' ? await mockTurn(message, sessionId, n, step)
    : job.agent_kind === 'codex' ? await codexTurn(message, sessionId, n)
    : await claudeTurn(message, sessionId, n);
  const res = r.res;
  const u = res.usage || {};
  const entry = {
    n, say: message.length > 400 ? message.slice(0, 400) + '…' : message,
    resumed: !!sessionId,
    exit: r.exit, timed_out: !!r.timedOut,
    is_error: !!res.is_error, limit: !!res.limit, subtype: res.subtype || null, api_error: res.api_error || null,
    error_text: res.error_text || undefined,
    session_id: res.session_id || sessionId || null,
    cost_usd: res.cost_usd ?? null, cost_unknown: res.cost_unknown || undefined,
    input_tokens: u.input_tokens || 0, output_tokens: u.output_tokens || 0,
    cache_read_tokens: u.cache_read_tokens || 0, cache_write_tokens: u.cache_write_tokens || 0,
    reasoning_tokens: u.reasoning_tokens || undefined, tokens_from: u.tokens_from,
    model_turns: res.num_turns || 0, items: res.items, agent_ms: res.duration_ms || (Date.now() - t0),
    final_text: typeof res.result === 'string' ? res.result.slice(-1500) : null,
    stderr: r.stderr || undefined,
  };
  // A resumed session reports running totals (Claude: cost and tokens, Codex: tokens); keep each turn's
  // own share and the raw numbers in entry.reported (runner/usage.mjs).
  Object.assign(entry, perTurn([...record.turns, entry], job.mode === 'mock' ? 'mock' : job.agent_kind).at(-1));
  record.turns.push(entry);
  record.usage_basis = 'per-turn';
  const T = record.totals;
  Object.assign(T, totalsOf(record.turns, T)); // Codex: cost stays null (tokens only)
  if (entry.cost_unknown) T.cost_unknown = true; // a cut-off Claude turn reports no cost (tokens from the stream)
  save();
  return { entry, res: { ...res, result: res.result } };
}

// Not the page's fault: redone on resume after a fresh login (exit 77).
function authFailed(res) {
  record.status = 'auth_failed';
  record.auth_error = String(res.error_text || res.result || '').slice(0, 300);
  save();
  return 77;
}

function transient(res) {
  record.status = 'transient';
  record.transient = { at: new Date().toISOString(), message: String(res.error_text || res.result || '').slice(0, 500) };
  save();
  return 76;
}

// Why a turn ends the page early, if it does: a usage limit, a login failure, an outage
// (all redone on resume, never counted as failed) or another API error (agent_error).
function stopFor(res) {
  if (res.limit) return limited(res);
  if (!res.is_error) return null;
  if (res.api_error === 'auth') return authFailed(res);
  if (res.api_error === 'transient') return transient(res);
  if (res.api_error) { record.status = 'agent_error'; save(); return 0; }
  return null;
}

function limited(res) {
  record.status = 'limited';
  record.limit = { at: new Date().toISOString(), message: String(res.error_text || res.result || res.api_error || '').slice(0, 500) };
  save();
  return 75;
}

// Codex auth: CODEX_AUTH_JSON (base64 of a ChatGPT-plan ~/.codex/auth.json) is written to
// ~/.codex/auth.json and dropped from the environment; OPENAI_API_KEY is used as given.
// Done after the install hash, so the credential is never hashed or logged.
let authHash = null;
// Whether Codex refreshed the login inside the container. A refresh rotates the refresh
// token, which revokes the copy every other container (and the Mac) holds.
function codexAuthRefreshed() {
  const f = join(HOME, '.codex', 'auth.json');
  if (!authHash || !existsSync(f)) return null;
  return createHash('sha256').update(readFileSync(f)).digest('hex') !== authHash;
}
function codexAuth() {
  const b64 = process.env.CODEX_AUTH_JSON;
  delete process.env.CODEX_AUTH_JSON;
  if (b64) {
    mkdirSync(join(HOME, '.codex'), { recursive: true });
    const f = join(HOME, '.codex', 'auth.json');
    writeFileSync(f, Buffer.from(b64, 'base64'), { mode: 0o600 });
    chmodSync(f, 0o600);
    authHash = createHash('sha256').update(readFileSync(f)).digest('hex');
    return 'chatgpt';
  }
  return process.env.OPENAI_API_KEY ? 'api_key' : 'none';
}

async function cliVersion(cmd) {
  const { out } = await sh(`${cmd} --version`, { timeoutMs: 30_000 });
  return out.trim().split('\n').pop() || null;
}

// ---------- main ----------

async function main() {
  save();
  if (job.mode !== 'mock') record.cli_version = await cliVersion(job.agent_kind === 'codex' ? 'codex' : 'claude');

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
  record.installed_hash = hashTree([join(HOME, '.claude'), join(HOME, '.agents'), join(HOME, '.codex', 'skills'), join(HOME, '.codex', 'plugins', 'cache'), join(HOME, '.codex', 'hooks.json'), join(HOME, '.codex', 'config.toml'), join(workDir, '.claude'), join(workDir, 'CLAUDE.md'), join(workDir, 'AGENTS.md'), join(workDir, 'DESIGN.md')].filter(p => !p.endsWith('.claude.json')));
  writeFileSync(join(outDir, 'installed-files.txt'), hashedFiles.join('\n') + '\n');
  record.install_sources = installSources(); // upstream commits the install pulled (skill version per page)
  if (job.agent_kind === 'codex' && job.mode !== 'mock') record.codex_auth = codexAuth();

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
  const budgetLeft = () => job.mode === 'mock' || job.agent_kind === 'codex' || !(Number(job.caps.per_page_usd) > 0) || record.totals.cost_usd < job.caps.per_page_usd;
  const timeLeft = () => Date.now() < deadline;

  for (const step of job.setup.script) {
    if (!budgetLeft() || !timeLeft()) break;
    let { res } = await turn(fill(step.say), sessionId, step);
    { const stop = stopFor(res); if (stop !== null) return stop; }
    sessionId = res.session_id || sessionId;
    const answers = [...(step.answers || [])];
    while (answers.length && asksQuestion(res.result) && budgetLeft() && timeLeft()) {
      ({ res } = await turn(fill(answers.shift()), sessionId, null));
      { const stop = stopFor(res); if (stop !== null) return stop; }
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
    { const stop = stopFor(res); if (stop !== null) return stop; }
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
