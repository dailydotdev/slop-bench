// One-off (Dec 15, 2026): pages built before the per-turn fix in runner/usage.mjs added up the
// running totals a resumed session reports (Claude Code cost, Codex tokens), so every
// multi-turn page counted its earlier turns again. This rewrites each driver.json (pages and
// earlier attempts) with per-turn values, keeps the raw numbers in turns[].reported and
// totals_reported_sum, and marks it usage_basis: per-turn. Safe to run again.
//   node scripts/fix-cumulative-usage.mjs prod-1 models-1 prompt-1 [--dry]
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { perTurn, totalsOf } from '../runner/usage.mjs';

const dry = process.argv.includes('--dry');
for (const batch of process.argv.slice(2).filter(a => !a.startsWith('--'))) {
  const base = join('results', batch);
  const files = [];
  for (const d of readdirSync(join(base, 'runs'))) files.push(join(base, 'runs', d, 'out', 'driver.json'));
  if (existsSync(join(base, 'attempts'))) for (const d of readdirSync(join(base, 'attempts'))) for (const a of readdirSync(join(base, 'attempts', d))) files.push(join(base, 'attempts', d, a, 'out', 'driver.json'));
  let pages = 0, fixed = 0, already = 0;
  const before = { cost: 0, tok: 0 }, after = { cost: 0, tok: 0 };
  const tok = T => (T.input_tokens || 0) + (T.output_tokens || 0) + (T.cache_read_tokens || 0) + (T.cache_write_tokens || 0);
  for (const f of files) {
    if (!existsSync(f)) continue;
    const d = JSON.parse(readFileSync(f, 'utf8'));
    if (!d.turns?.length) continue;
    pages++;
    if (d.usage_basis === 'per-turn') { already++; continue; }
    const agent = d.agent || (f.includes('codex__') ? 'codex' : 'claude-code');
    if (d.turns.length > 1) {
      before.cost += d.totals.cost_usd || 0; before.tok += tok(d.totals);
      d.totals_reported_sum = { ...d.totals };
      d.turns = perTurn(d.turns, agent);
      const unknown = d.totals.cost_unknown;
      d.totals = totalsOf(d.turns, d.totals);
      if (unknown) d.totals.cost_unknown = true;
      after.cost += d.totals.cost_usd || 0; after.tok += tok(d.totals);
      fixed++;
    }
    d.usage_basis = 'per-turn';
    d.usage_basis_note = 'converted 2026-12-15 by scripts/fix-cumulative-usage.mjs';
    if (!dry) writeFileSync(f, JSON.stringify(d, null, 2));
  }
  console.log(`${batch}: ${pages} driver.json, ${fixed} multi-turn converted, ${already} already per-turn; multi-turn pages: cost $${before.cost.toFixed(2)} -> $${after.cost.toFixed(2)}, tokens ${(before.tok / 1e6).toFixed(1)}M -> ${(after.tok / 1e6).toFixed(1)}M${dry ? ' (dry run)' : ''}`);
}
