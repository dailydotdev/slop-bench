// Standalone copy of a batch report: report/standalone/index.html plus thumbs/<page-id>.webp
// (the wall's fold screenshots, ~480 px wide), so it opens and can be shared without
// results/<batch>/runs next to it. Full-page screenshot links are dropped (~400 MB).
//   node scripts/standalone-report.mjs <batch> [width=480] [quality=70]
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const [batch, width = '480', quality = '70'] = process.argv.slice(2);
if (!batch) { console.error('usage: node scripts/standalone-report.mjs <batch> [width] [quality]'); process.exit(2); }
const base = join('results', batch);
const reportDir = join(base, 'report');
const outDir = join(reportDir, 'standalone');
const thumbDir = join(outDir, 'thumbs');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(thumbDir, { recursive: true });

let html = readFileSync(join(reportDir, 'index.html'), 'utf8');
const ids = new Set();
html = html.replace(/src="\.\.\/runs\/([^"/]+)\/shots\/1440-fold\.png"/g, (m, id) => { ids.add(id); return `src="thumbs/${id}.webp"`; });
let missing = 0, bytes = 0, max = 0;
for (const id of ids) {
  const src = join(base, 'runs', id, 'shots', '1440-fold.png');
  if (!existsSync(src)) { missing++; continue; }
  const dst = join(thumbDir, `${id}.webp`);
  await sharp(src).resize({ width: Number(width) }).webp({ quality: Number(quality) }).toFile(dst);
  const n = statSync(dst).size; bytes += n; max = Math.max(max, n);
}
// Links to the full-page shots (and anything else under ../runs) cannot work standalone.
html = html.replace(/ href="\.\.\/runs\/[^"]*"/g, '');
html = html.replace('</body>', `<p class="muted" style="margin:2em 0">Standalone copy: fold thumbnails only; full-page screenshots are in results/${batch}/runs.</p></body>`);
const left = (html.match(/\.\.\/runs\//g) || []).length;
writeFileSync(join(outDir, 'index.html'), html);
// The CSVs travel with it, so the numbers can be checked.
for (const f of readdirSync(reportDir)) if (/\.(csv|json)$/.test(f) && f !== 'sameness.csv') writeFileSync(join(outDir, f), readFileSync(join(reportDir, f)));
const htmlMB = Buffer.byteLength(html) / 1e6;
console.log(`${outDir}: index.html ${htmlMB.toFixed(1)} MB, ${ids.size - missing} thumbs (${(bytes / 1e6).toFixed(1)} MB, avg ${Math.round(bytes / Math.max(1, ids.size - missing) / 1024)} KB, max ${Math.round(max / 1024)} KB), ${missing} missing, ${left} ../runs references left`);
