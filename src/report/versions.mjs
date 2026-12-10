// Which version of a setup's skill each page got, and which setups changed upstream during a
// batch. A page's version is the hash of its main SKILL.md (out/installed-files.txt) plus the
// commit the installer recorded (driver.json install_sources, recorded since Dec 10). For
// pages built before that, the commit is found by matching the hash against the upstream repo.

import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { p } from '../lib/config.mjs';
import { skillName } from '../monitor.mjs';

export function pageSkillVersion(runDir, driver, setupDef, agent) {
  const name = skillName(setupDef || {}, agent);
  if (!name) return { skill: null, skill_md: '', skill_tree: '', commit: '' };
  const f = join(runDir, 'out', 'installed-files.txt');
  const lines = existsSync(f) ? readFileSync(f, 'utf8').split('\n') : [];
  const line = lines.find(l => l.endsWith(`skills/${name}/SKILL.md`));
  // the whole skill folder (references, scripts), so a change outside SKILL.md is seen too
  const tree = lines.filter(l => l.includes(`skills/${name}/`)).sort();
  const src = (driver?.install_sources || []);
  const commit = (src.find(x => x.at.split('.').includes(name)) || (new Set(src.map(x => x.commit)).size === 1 ? src[0] : null))?.commit || '';
  return { skill: name, skill_md: line ? line.slice(0, 12) : '', skill_tree: tree.length ? createHash('sha256').update(tree.join('\n')).digest('hex').slice(0, 12) : '', commit };
}

// hash (first 12 of sha256 of SKILL.md) -> commits of the upstream repo that have that content
export function commitsForHashes(source, name, hashes) {
  const out = {};
  if (!source || !/^https:\/\/github\.com\//.test(source) || !hashes.length) return out;
  const dir = p('results', '.cache', 'repos', source.replace(/^https:\/\/github\.com\//, '').replace(/\W+/g, '_'));
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', maxBuffer: 64 << 20, timeout: 120000 });
  try {
    if (!existsSync(dir)) { mkdirSync(dir, { recursive: true }); execFileSync('git', ['clone', '--quiet', '--bare', source, dir], { timeout: 300000 }); }
    else git('fetch', '--quiet', 'origin', '+refs/heads/*:refs/heads/*');
    const commits = git('rev-list', '--max-count=400', 'HEAD').trim().split('\n');
    for (const c of commits) {
      const path = git('ls-tree', '-r', '--name-only', c).split('\n').find(x => x === `${name}/SKILL.md` || x.endsWith(`/${name}/SKILL.md`));
      if (!path) continue;
      const h = createHash('sha256').update(execFileSync('git', ['-C', dir, 'cat-file', 'blob', `${c}:${path}`])).digest('hex').slice(0, 12);
      if (hashes.includes(h)) (out[h] ||= []).push(c);
    }
  } catch { /* offline or not a git repo: commits stay unknown */ }
  return out;
}
