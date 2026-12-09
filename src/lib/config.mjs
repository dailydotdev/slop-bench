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
  const base = YAML.parse(readFileSync(p('config', 'bench.yaml'), 'utf8'));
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
export function loadBriefs() {
  const dir = p('briefs');
  return readdirSync(dir).filter(f => f.endsWith('.md')).sort().map(f => {
    const raw = readFileSync(join(dir, f), 'utf8');
    const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
    if (!m) throw new Error(`brief ${f}: missing front matter`);
    const meta = YAML.parse(m[1]);
    const assets = (meta.assets || []).map(a => ({ rel: a, abs: join(dir, a) }));
    for (const a of assets) if (!existsSync(a.abs)) throw new Error(`brief ${f}: asset ${a.rel} not found`);
    const factsText = [m[2], ...assets.map(a => readFileSync(a.abs, 'utf8'))].join('\n');
    return { ...meta, file: join(dir, f), body: m[2], raw, assets, factsText };
  });
}

export function select(all, ids, what) {
  if (!ids) return all;
  const out = ids.map(id => all.find(x => x.id === id) || (() => { throw new Error(`unknown ${what}: ${id}`); })());
  return out;
}

export function taskText() {
  return readFileSync(p('prompts', 'task.md'), 'utf8');
}
