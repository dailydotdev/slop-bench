import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const p = (...parts) => join(ROOT, ...parts);

// config/local.yaml (git-ignored) overrides bench.yaml for one machine, e.g. a proxy.
function merge(a, b) {
  for (const [k, v] of Object.entries(b || {})) a[k] = v && typeof v === 'object' && !Array.isArray(v) ? merge(a[k] || {}, v) : v;
  return a;
}
export function loadBench() {
  const base = YAML.parse(readFileSync(p('config', 'bench.yaml'), 'utf8'), { merge: true });
  const local = p('config', 'local.yaml');
  return existsSync(local) ? merge(base, YAML.parse(readFileSync(local, 'utf8'))) : base;
}

export function loadSetups() {
  const doc = YAML.parse(readFileSync(p('config', 'setups.yaml'), 'utf8'));
  const followup = readFileSync(p(doc.defaults.followup), 'utf8');
  return doc.setups.map(s => ({ ...s, followup: s.followup ? readFileSync(p(s.followup), 'utf8') : followup }));
}

// A brief is Markdown with YAML front matter. Its facts (every number in it and in its
// assets) are what the invented-content check compares the page against.
export function parseBrief(raw, dir, file) {
  const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) throw new Error(`brief ${file}: missing front matter`);
  const meta = YAML.parse(m[1]);
  const assets = (meta.assets || []).map(a => ({ rel: a, abs: join(dir, a) }));
  for (const a of assets) if (!existsSync(a.abs)) throw new Error(`brief ${file}: asset ${a.rel} not found`);
  const factsText = [m[2], ...assets.map(a => readFileSync(a.abs, 'utf8'))].join('\n');
  return { ...meta, file: join(dir, file), body: m[2], raw, assets, factsText };
}

export function loadBriefs() {
  const dir = p('briefs');
  return readdirSync(dir).filter(f => f.endsWith('.md')).sort().map(f => parseBrief(readFileSync(join(dir, f), 'utf8'), dir, f));
}

// The brief a run was actually built from, so a later edit to briefs/ can't change an old
// run's score. Order: the snapshot taken when the run was prepared (<run>/brief/, outside
// the agent's folder); for runs made before snapshots existed, the run's own work/BRIEF.md
// and data files with the current front matter; the current brief only if neither exists.
export function loadRunBrief(runDir, current) {
  const snap = join(runDir, 'brief');
  const snapFile = current ? `${current.id}.md` : null;
  if (snapFile && existsSync(join(snap, snapFile))) return { ...parseBrief(readFileSync(join(snap, snapFile), 'utf8'), snap, snapFile), source: 'snapshot' };
  const work = join(runDir, 'work');
  if (current && existsSync(join(work, 'BRIEF.md'))) {
    const body = readFileSync(join(work, 'BRIEF.md'), 'utf8');
    const assets = current.assets.map(a => { const w = join(work, a.rel.split('/').pop()); return existsSync(w) ? { rel: a.rel, abs: w } : a; });
    const factsText = [body, ...assets.map(a => readFileSync(a.abs, 'utf8'))].join('\n');
    return { ...current, body, assets, factsText, source: 'run-copy' };
  }
  return current && { ...current, source: 'current' };
}

export function select(all, ids, what) {
  if (!ids) return all;
  const out = ids.map(id => all.find(x => x.id === id) || (() => { throw new Error(`unknown ${what}: ${id}`); })());
  return out;
}

export function taskText() {
  return readFileSync(p('prompts', 'task.md'), 'utf8');
}

// ---------- agents ----------

// The setup as one agent runs it. Claude Code: the setup as written. Codex: the setup's
// `codex:` block on top of it (same / install / verify / files / files_rename / replace /
// script), or null with a reason when the setup has no Codex path.
export function agentVariant(setup, agent) {
  if (agent === 'claude-code') return { setup, reason: null };
  const c = setup[agent];
  if (!c) return { setup: null, reason: `no ${agent} path declared` };
  if (c.unavailable) return { setup: null, reason: c.unavailable };
  if (c.same) return { setup, reason: null };
  const replace = s => Object.entries(c.replace || {}).reduce((t, [a, b]) => t.replaceAll(a, b), s);
  const files = c.files || Object.fromEntries(Object.entries(setup.files || {}).map(([k, v]) => [c.files_rename?.[k] || k, v]));
  const script = c.script || (setup.script || []).map(t => ({ ...t, say: replace(t.say), answers: t.answers }));
  return { setup: { ...setup, install: c.install ?? setup.install, verify: c.verify ?? setup.verify, files, script }, reason: null };
}

// Run ids: <agent>__<setup>__<brief>__r<k>. Batches from before agents existed use
// <setup>__<brief>__r<k> and were all Claude Code.
export function parseRunId(id) {
  const parts = id.split('__');
  if (parts.length >= 4) { const [agent, setup, brief, run] = parts; return { agent, setup, brief, run }; }
  const [setup, brief, run] = parts;
  return { agent: 'claude-code', setup, brief, run };
}
