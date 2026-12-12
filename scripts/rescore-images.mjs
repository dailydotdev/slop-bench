// Recompute only the generated-image check (score.json generated_images) for a batch's Codex pages,
// without a browser: the rest of the score is left as it is.
//   node scripts/rescore-images.mjs <batch>
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadBriefs, loadRunBrief, parseRunId } from '../src/lib/config.mjs';
import { generatedImages } from '../src/score/images.mjs';

const batch = process.argv[2];
if (!batch) { console.error('usage: node scripts/rescore-images.mjs <batch>'); process.exit(2); }
const runs = join('results', batch, 'runs'), briefs = loadBriefs();
let n = 0; const changed = [];
for (const id of readdirSync(runs).filter(d => !d.startsWith('.'))) {
  const runDir = join(runs, id), f = join(runDir, 'score.json');
  if (!existsSync(f)) continue;
  const s = JSON.parse(readFileSync(f, 'utf8'));
  if (!s.built) continue;
  const brief = loadRunBrief(runDir, briefs.find(b => b.id === parseRunId(id).brief));
  const g = generatedImages(runDir, brief);
  const before = s.generated_images?.count ?? 0;
  if (before !== g.count || s.generated_images?.via !== g.via) changed.push(`${id}: ${before} -> ${g.count} (${g.via})`);
  s.generated_images = g; writeFileSync(f, JSON.stringify(s, null, 2)); n++;
}
console.log(`${batch}: ${n} pages, ${changed.length} changed`); for (const c of changed) console.log('  ' + c);
