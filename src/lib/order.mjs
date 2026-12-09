import { createHash } from 'node:crypto';

// Run-major queue order with a seeded shuffle inside each run, separate per agent (see bench.yaml queue_order).
const sha16 = x => createHash('sha256').update(x).digest('hex').slice(0, 16);
function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
export function orderQueue(queue, agent, seed) {
  const byRun = new Map();
  for (const c of [...queue].sort((x, y) => x.run_id < y.run_id ? -1 : 1)) { if (!byRun.has(c.k)) byRun.set(c.k, []); byRun.get(c.k).push(c); }
  const out = [];
  for (const k of [...byRun.keys()].sort((a, b) => a - b)) {
    const g = byRun.get(k), rnd = mulberry32(parseInt(sha16(`${seed}:${agent}:r${k}`).slice(0, 8), 16));
    for (let i = g.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [g[i], g[j]] = [g[j], g[i]]; }
    out.push(...g);
  }
  return out;
}
