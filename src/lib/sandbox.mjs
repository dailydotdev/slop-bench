// Runs runner/driver.mjs for one page, in a fresh Docker container (default) or, for
// development only, on this machine with a throwaway HOME.
//
// The container sees: the project folder (/work), the job file and the driver (read-only),
// an output folder (/out), and only the auth variables listed in bench.yaml. Nothing else
// from this machine: no SSH keys, no git credentials, no other env.

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { p } from './config.mjs';

export function authEnv(bench) {
  const env = {};
  for (const k of bench.auth_env || []) if (process.env[k]) env[k] = process.env[k];
  return env;
}

function run(cmd, args, opts, logFile) {
  return new Promise(resolve => {
    const child = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', code => {
      if (logFile) writeFileSync(logFile, out);
      resolve({ code, out });
    });
  });
}

export async function runInSandbox({ bench, job, runDir, isolation, agent }) {
  const work = join(runDir, 'work');
  const out = join(runDir, 'out');
  mkdirSync(out, { recursive: true });
  const jobFile = join(runDir, 'job.json');
  const hardTimeoutMs = (bench.timeouts.run_minutes + bench.timeouts.install_minutes + 5) * 60_000;

  if (isolation === 'docker') {
    const d = bench.docker;
    const name = `tpt-${job.run_id}`.replace(/[^a-zA-Z0-9_.-]/g, '-').slice(0, 120);
    const containerJob = { ...job, mock: job.mock && { fixtures: job.mock.fixtures.map(f => f.replace(p('fixtures'), '/bench/fixtures')) } };
    writeFileSync(jobFile, JSON.stringify(containerJob, null, 2));
    const args = ['run', '--rm', '--name', name,
      '--network', d.network || 'bridge',
      '--cpus', String(d.cpus || 2), '--memory', d.memory || '6g',
      '--security-opt', 'no-new-privileges',
      '-v', `${work}:/work`, '-v', `${out}:/out`,
      '-v', `${jobFile}:/bench/job.json:ro`,
      '-v', `${p('runner')}:/bench/runner:ro`,
      '-v', `${p('fixtures')}:/bench/fixtures:ro`,
      '-w', '/work'];
    const env = { ...authEnv(bench) };
    for (const k of d.pass_env || []) if (process.env[k]) env[k] = process.env[k];
    for (const k of Object.keys(env)) args.push('-e', k);    // value comes from our env, never the command line
    args.push(d.image, 'node', '/bench/runner/driver.mjs', '/bench/job.json', '/work', '/out');
    const timer = setTimeout(() => spawn('docker', ['kill', name]), hardTimeoutMs);
    const r = await run('docker', args, { env: { ...process.env, ...env } }, join(runDir, 'sandbox.log'));
    clearTimeout(timer);
    return r.code;
  }

  // local: a fresh HOME per run. Weaker than Docker (the setup's install runs on this
  // machine), so it's for harness development and the mock dry run only.
  if (agent !== 'mock') throw new Error('isolation "local" is only allowed with --agent mock. Use docker for real runs.');
  writeFileSync(jobFile, JSON.stringify(job, null, 2));
  const home = join(runDir, 'home');
  mkdirSync(home, { recursive: true });
  const env = { PATH: process.env.PATH, HOME: home, LANG: 'C.UTF-8', NPM_CONFIG_PREFIX: join(home, '.npm-global') };
  for (const k of ['HTTPS_PROXY', 'https_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'NODE_OPTIONS']) if (process.env[k]) env[k] = process.env[k];
  const r = await run('node', [p('runner', 'driver.mjs'), jobFile, work, out], { env, cwd: work }, join(runDir, 'sandbox.log'));
  rmSync(home, { recursive: true, force: true });
  return r.code;
}
