// Upload every page's screenshots to Cloudinary for the public Slop Bench page
// (daily.dev/slop-bench/, served through media.daily.dev). Per page, three
// ready-made WebP files, so the site links the originals and needs no signed
// transformation URLs:
//   slop-bench/thumb/<page>  720 px wide first screen (the gallery grid)
//   slop-bench/fold/<page>   1440 px first screen, as captured (the page dialog)
//   slop-bench/full/<page>   1440 px full page, capped at 9,000 px tall
// <page> is the site's page id: <model>__<setup>__<brief>__r<run>, where the model
// comes from the batch and agent (prod-1: opus / sol, models-1: fable / astra, opus56-1: opus56,
// open-glm-1: glm, open-deepseek-2: deepseek).
//
//   CLOUDINARY_URL=cloudinary://KEY:SECRET@NAME node scripts/publish-site-shots.mjs [--dry-run] [--only=<page>] [--replace]
//
// Resumable: uploaded pages are recorded in results/site-shots-state.json and skipped.
// Files that are already online stay as they are unless --replace is given.
// Writes reports/site-shots.json: { base, pages: { <page>: { fullH } } }, which the
// site reads to size the full-page view.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import sharp from 'sharp';

const BATCHES = { 'prod-1': { 'claude-code': 'opus', codex: 'sol' }, 'models-1': { 'claude-code': 'fable', codex: 'astra' }, 'opus56-1': { 'claude-code': 'opus56' }, 'open-glm-1': { 'claude-code': 'glm' }, 'open-deepseek-2': { 'claude-code': 'deepseek' } };
const FOLDER = 'slop-bench';
const FULL_MAX_H = 9000;
const CONCURRENCY = 6;
const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const replace = args.includes('--replace');
const only = args.find((a) => a.startsWith('--only='))?.slice(7);

const m = (process.env.CLOUDINARY_URL || '').match(/^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/);
if (!m && !dry) { console.error('CLOUDINARY_URL is not set (cloudinary://KEY:SECRET@NAME)'); process.exit(2); }
const [, apiKey, apiSecret, cloud] = m || [];

function csv(file) {
  const [head, ...rows] = readFileSync(file, 'utf8').trim().split('\n').map(parseLine);
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}
function parseLine(line) {
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur); return out;
}

const jobs = [];
const missing = [];
for (const [batch, models] of Object.entries(BATCHES)) {
  for (const x of csv(join('reports', batch, 'pages.csv'))) {
    const page = `${models[x.agent]}__${x.setup}__${x.brief}__r${x.run}`;
    if (only && page !== only) continue;
    const shots = join('results', batch, 'runs', x.run_id, 'shots');
    const fold = join(shots, '1440-fold.png');
    const full = join(shots, '1440.png');
    if (!existsSync(fold) || !existsSync(full)) { missing.push(`${page} (${shots})`); continue; }
    jobs.push({ page, fold, full });
  }
}
console.log(`${jobs.length} pages with screenshots, ${missing.length} missing`);
if (missing.length) console.log('missing:\n  ' + missing.slice(0, 20).join('\n  '));

const stateFile = join('results', 'site-shots-state.json');
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {};
const saveState = () => writeFileSync(stateFile, JSON.stringify(state, null, 1));

async function upload(publicId, buf) {
  const timestamp = Math.floor(Date.now() / 1000);
  const params = { invalidate: 'true', overwrite: String(replace), public_id: publicId, timestamp: String(timestamp) };
  const toSign = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&');
  const signature = createHash('sha1').update(toSign + apiSecret).digest('hex');
  const form = new FormData();
  for (const [k, v] of Object.entries(params)) form.append(k, v);
  form.append('api_key', apiKey);
  form.append('signature', signature);
  form.append('file', new Blob([buf], { type: 'image/webp' }), `${publicId.split('/').pop()}.webp`);
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/image/upload`, { method: 'POST', body: form });
    if (res.ok) return res.json();
    const text = await res.text();
    if (attempt >= 4 || (res.status < 500 && res.status !== 429)) throw new Error(`${publicId}: HTTP ${res.status} ${text.slice(0, 200)}`);
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
}

async function one({ page, fold, full }) {
  if (state[page]?.done) return;
  const foldWebp = await sharp(fold).webp({ quality: 82 }).toBuffer();
  const thumbWebp = await sharp(fold).resize({ width: 720 }).webp({ quality: 78 }).toBuffer();
  const meta = await sharp(full).metadata();
  const fullH = Math.min(meta.height, FULL_MAX_H);
  const fullWebp = await sharp(full).extract({ left: 0, top: 0, width: meta.width, height: fullH }).webp({ quality: 74 }).toBuffer();
  const bytes = foldWebp.length + thumbWebp.length + fullWebp.length;
  if (dry) { state[page] = { fullH, bytes, dry: true }; return; }
  await upload(`${FOLDER}/thumb/${page}`, thumbWebp);
  await upload(`${FOLDER}/fold/${page}`, foldWebp);
  await upload(`${FOLDER}/full/${page}`, fullWebp);
  state[page] = { done: true, fullH, bytes };
}

let next = 0; let doneCount = 0; const errors = [];
async function worker() {
  while (next < jobs.length) {
    const job = jobs[next++];
    try { await one(job); } catch (e) { errors.push(String(e.message || e)); }
    if (++doneCount % 50 === 0) { console.log(`${doneCount}/${jobs.length}`); if (!dry) saveState(); }
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
if (!dry) saveState();

const pages = Object.fromEntries(Object.entries(state).filter(([, v]) => v.done || dry).map(([k, v]) => [k, { fullH: v.fullH }]));
const totalMB = Object.values(state).reduce((a, v) => a + (v.bytes || 0), 0) / 1e6;
if (!dry) writeFileSync(join('reports', 'site-shots.json'), JSON.stringify({ base: `https://media.daily.dev/image/upload/${FOLDER}`, pages }, null, 1));
console.log(`${dry ? 'dry run: ' : ''}${Object.keys(pages).length} pages ready, ${totalMB.toFixed(0)} MB of WebP, ${errors.length} errors`);
if (errors.length) { console.log(errors.slice(0, 10).join('\n')); process.exit(1); }
