// Turns exported votes into a per-setup ranking with a Bradley-Terry model
// (the maximum-likelihood version of Elo for a fixed set of comparisons).
// "Can't tell" counts as half a win each way.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { p, parseRunId } from '../lib/config.mjs';

export function tally(batch, files) {
  if (!batch || !files?.length) throw new Error('usage: tally --batch NAME --votes a.json,b.json');
  const key = JSON.parse(readFileSync(p('results', batch, 'vote-key.json'), 'utf8'));
  const setupOf = anon => { if (!key[anon]) return undefined; const r = parseRunId(key[anon]); return `${r.agent}__${r.setup}`; }; // agent + setup
  const votes = files.flatMap(f => JSON.parse(readFileSync(f, 'utf8')));
  const wins = {}; const games = {};
  const add = (a, b, w) => { wins[a] ||= {}; wins[a][b] = (wins[a][b] || 0) + w; games[a] = (games[a] || 0) + w; };
  for (const v of votes) {
    const A = setupOf(v.a), B = setupOf(v.b);
    if (!A || !B || A === B) continue;
    if (v.tie) { add(A, B, 0.5); add(B, A, 0.5); }
    else if (v.winner === v.a) add(A, B, 1);
    else if (v.winner === v.b) add(B, A, 1);
  }
  const setups = [...new Set(Object.keys(key).map(setupOf))];
  let s = Object.fromEntries(setups.map(x => [x, 1]));
  const n = (i, j) => (wins[i]?.[j] || 0) + (wins[j]?.[i] || 0);
  for (let it = 0; it < 500; it++) {
    const next = {};
    for (const i of setups) {
      const W = Object.values(wins[i] || {}).reduce((a, b) => a + b, 0) + 0.5; // small prior keeps 0-win setups finite
      let den = 0;
      for (const j of setups) if (j !== i && n(i, j)) den += n(i, j) / (s[i] + s[j]);
      next[i] = den ? W / den : s[i];
    }
    const g = Math.exp(Object.values(next).reduce((a, v) => a + Math.log(v), 0) / setups.length);
    for (const i of setups) next[i] /= g;
    s = next;
  }
  const rows = setups.map(x => ({ setup: x, rating: Math.round(1500 + 400 * Math.log10(s[x])), comparisons: Math.round(Object.values(wins).reduce((a, w) => a + (w[x] || 0), 0) + (games[x] || 0)) }))
    .sort((a, b) => b.rating - a.rating);
  writeFileSync(p('results', batch, 'report', 'votes.json'), JSON.stringify({ votes: votes.length, ratings: rows }, null, 2));
  console.log(`${votes.length} votes`);
  for (const r of rows) console.log(`  ${r.setup}: ${r.rating} (${r.comparisons} comparisons)`);
}
