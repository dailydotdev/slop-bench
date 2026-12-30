// Runs runner/driver.mjs for one page, in a fresh Docker container (default) or, for
// development only, on this machine with a throwaway HOME.
//
// The container sees: the project folder (/work), the job file and the driver (read-only),
// an output folder (/out), and only its own agent's auth variables (bench.yaml agents.<a>.auth_env).
// Nothing else from this machine: no SSH keys, no git credentials, no other env.
// Containers carry the labels tpt=1 and tpt.batch=<batch>, so a crashed run's leftovers
// can be found and removed (cleanupOrphans).

import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { p } from './config.mjs';

export function authEnv(bench, agent) {
  const env = {};
  const a = bench.agents?.[agent] || {};
  // auth_as: the name the agent reads the key under (an OpenRouter key goes in ANTHROPIC_AUTH_TOKEN).
  for (const k of a.auth_env || []) if (process.env[k]) env[a.auth_as || k] = process.env[k];
  // CODEX_AUTH_FILE (e.g. ~/.codex/auth.json) is read fresh for every page, so a new
  // `codex login` on the Mac reaches the next container. The value never hits a command line.
  if (agent === 'codex' && process.env.CODEX_AUTH_FILE) {
    try { env.CODEX_AUTH_JSON = readFileSync(process.env.CODEX_AUTH_FILE).toString('base64'); } catch {}
  }
  return env;
}

const running = new Set(); // child processes of this run, for Ctrl-C

// Stop everything this process started for a batch: the docker clients and, by label,
// their containers (killing the client alone leaves the container running).
export function killRunning(batch) {
  for (const c of running) { try { c.kill('SIGKILL'); } catch {} }
  if (batch) cleanupOrphans(batch, { quiet: true });
}

// Remove containers left by an earlier run of this batch (crash, kill -9, sleep).
export function cleanupOrphans(batch, { quiet = false } = {}) {
  try {
    const ids = execFileSync('docker', ['ps', '-aq', '--filter', 'label=tpt=1', '--filter', `label=tpt.batch=${batch}`], { encoding: 'utf8' }).trim().split(/\s+/).filter(Boolean);
    if (ids.length) execFileSync('docker', ['rm', '-f', ...ids], { stdio: 'ignore' });
    if (ids.length && !quiet) console.log(`removed ${ids.length} leftover container(s) from an earlier run of ${batch}`);
    return ids.length;
  } catch { return 0; }
}

function run(cmd, args, opts, logFile) {
  return new Promise(resolve => {
    const child = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(child);
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', code => {
      running.delete(child);
      if (logFile) writeFileSync(logFile, out);
      resolve({ code, out });
    });
  });
}

export async function runInSandbox({ bench, job, runDir, isolation, mode, batch }) {
  const work = join(runDir, 'work');
  const out = join(runDir, 'out');
  mkdirSync(out, { recursive: true });
  const jobFile = join(runDir, 'job.json');
  const hardTimeoutMs = (bench.timeouts.run_minutes + bench.timeouts.install_minutes + 5) * 60_000;

  if (isolation === 'docker') {
    const d = bench.docker;
    const name = `tpt-${batch || "x"}-${job.run_id}`.replace(/[^a-zA-Z0-9_.-]/g, '-').slice(0, 120);
    const containerJob = { ...job, mock: job.mock && { ...job.mock, fixtures: job.mock.fixtures.map(f => f.replace(p('fixtures'), '/bench/fixtures')) } };
    writeFileSync(jobFile, JSON.stringify(containerJob, null, 2));
    const args = ['run', '--rm', '--name', name,
      '--label', 'tpt=1', '--label', `tpt.batch=${batch || '_none'}`, '--label', `tpt.run=${job.run_id}`,
      '--network', d.network || 'bridge',
      '--cpus', String(d.cpus || 2), '--memory', d.memory || '6g',
      '--security-opt', 'no-new-privileges',
      '-v', `${work}:/work`, '-v', `${out}:/out`,
      '-v', `${jobFile}:/bench/job.json:ro`,
      '-v', `${p('runner')}:/bench/runner:ro`,
      '-v', `${p('fixtures')}:/bench/fixtures:ro`,
      '-w', '/work'];
    const env = mode === 'mock' ? {} : { ...bench.agents?.[job.agent_kind]?.env, ...authEnv(bench, job.agent_kind) };
    for (const k of d.pass_env || []) if (process.env[k]) env[k] = process.env[k];
    for (const k of Object.keys(env)) args.push('-e', k);    // value comes from our env, never the command line
    args.push(job.image || d.image, 'node', '/bench/runner/driver.mjs', '/bench/job.json', '/work', '/out'); // per-agent image (bench.yaml agents.<a>.image)
    const timer = setTimeout(() => spawn('docker', ['kill', name]), hardTimeoutMs);
    const r = await run('docker', args, { env: { ...process.env, ...env } }, join(runDir, 'sandbox.log'));
    clearTimeout(timer);
    return r.code;
  }

  // local: a fresh HOME per run. Weaker than Docker (the setup's install runs on this
  // machine), so it's for harness development and the mock dry run only.
  if (mode !== 'mock') throw new Error('isolation "local" is only allowed with --agent mock. Use docker for real runs.');
  writeFileSync(jobFile, JSON.stringify(job, null, 2));
  const home = join(runDir, 'home');
  mkdirSync(home, { recursive: true });
  const env = { PATH: process.env.PATH, HOME: home, LANG: 'C.UTF-8', NPM_CONFIG_PREFIX: join(home, '.npm-global') };
  for (const k of ['HTTPS_PROXY', 'https_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'NODE_OPTIONS']) if (process.env[k]) env[k] = process.env[k];
  const r = await run('node', [p('runner', 'driver.mjs'), jobFile, work, out], { env, cwd: work }, join(runDir, 'sandbox.log'));
  rmSync(home, { recursive: true, force: true });
  return r.code;
}
