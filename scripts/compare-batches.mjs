// Compare the same setups across batches that ran on different models (e.g. prod-1 on Opus 5.5 /
// GPT-6.2 Sol vs models-1 on Fable 5.2 / GPT-6.3 Astra). Reads each batch's report/pages.csv (run
// `report` first) and the pages' style fingerprints; writes <out>/compare.html, compare.csv and
// fold thumbnails under <out>/compare-thumbs/<batch>/<page-id>.webp.
//   [--agents claude-code] keeps only those agents' pages.
//   A batch already published in reports/<batch>/pages.csv is read from there (it has the later count fixes).
//   [--title "..."] replaces the page's heading.
//   node scripts/compare-batches.mjs --batches prod-1,models-1 --setups no-skill,one-line-prompt --out results/models-1/report/standalone
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { sameness, loadFingerprint } from '../src/report/sameness.mjs';
import { openNotes } from '../src/report/build.mjs';
import { loadBench } from '../src/lib/config.mjs';

const arg = k => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : null; };
const batches = (arg('batches') || '').split(',').filter(Boolean);
const setups = (arg('setups') || 'no-skill,one-line-prompt').split(',');
const out = arg('out');
const onlyAgents = arg('agents') ? arg('agents').split(',') : null; // e.g. --agents claude-code
if (batches.length < 2 || !out) { console.error('usage: --batches a,b [--setups x,y] --out DIR'); process.exit(2); }

function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const [h, ...rest] = rows;
  return rest.filter(r => r.length === h.length).map(r => Object.fromEntries(h.map((k, i) => [k, r[i]])));
}
const num = v => (v === '' || v == null ? null : Number(v));
const bool = v => v === 'true';
const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (n, d) => (d ? Math.round((100 * n) / d) : null);
const r1 = v => (v == null ? null : Math.round(v * 10) / 10);
const e = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Pages and the model each agent ran on, per batch.
const pages = [];
const models = {};
const notes = new Set();
const bench = loadBench();
for (const b of batches) {
  const lock = JSON.parse(readFileSync(join('results', b, 'lock.json'), 'utf8'));
  for (const [a, x] of Object.entries(lock.agents || {})) models[`${b}:${a}`] = `${x.model} (${x.effort})`;
  for (const n of openNotes(bench, lock)) notes.add(n);
  const published = join('reports', b, 'pages.csv');
  for (const r of parseCsv(readFileSync(existsSync(published) ? published : join('results', b, 'report', 'pages.csv'), 'utf8'))) {
    if (!setups.includes(r.setup)) continue;
    if (onlyAgents && !onlyAgents.includes(r.agent)) continue;
    pages.push({ ...r, batch: b, group: `${b}:${r.agent}:${r.setup}`, built: bool(r.built), fp: bool(r.built) ? loadFingerprint(join('results', b, 'runs', r.run_id)) : null });
  }
}

const agents = [...new Set(pages.map(p => p.agent))].sort();
const groups = [];
for (const a of agents) for (const s of setups) for (const b of batches) {
  const ps = pages.filter(p => p.agent === a && p.setup === s && p.batch === b);
  if (!ps.length) continue;
  const built = ps.filter(p => p.built);
  const sc = built.map(p => num(p.slopcop_score)).filter(v => v != null);
  const pairs = (f) => { const v = []; for (let i = 0; i < built.length; i++) for (let j = i + 1; j < built.length; j++) if (f(built[i], built[j]) && built[i].fp && built[j].fp) v.push(sameness(built[i].fp, built[j].fp).sameness); return v; };
  // The same setup and agent on the other batch(es), same brief: how far the new model moved the look.
  const others = pages.filter(p => p.agent === a && p.setup === s && p.batch !== b && p.built && p.fp);
  const cross = []; for (const x of built) if (x.fp) for (const y of others) if (y.brief === x.brief) cross.push(sameness(x.fp, y.fp).sameness);
  const costs = ps.map(p => num(p.cost_usd)).filter(v => v != null);
  const tokens = ps.map(p => num(p.input_tokens) + num(p.cache_read_tokens) + num(p.output_tokens));
  const formsExp = built.reduce((t, p) => t + (num(p.forms_expected) || 0), 0), formsSent = built.reduce((t, p) => t + (num(p.forms_sent) || 0), 0);
  groups.push({
    batch: b, agent: a, setup: s, model: models[`${b}:${a}`] || '', pages: ps.length,
    built_pct: pct(built.length, ps.length),
    slopcop_mean: r1(mean(sc)), slopcop_median: median(sc), slopcop_best: sc.length ? Math.min(...sc) : null, slopcop_worst: sc.length ? Math.max(...sc) : null,
    invented_pct: pct(built.filter(p => (num(p.invented_social_proof) || 0) + (num(p.invented_claims) || 0) > 0).length, built.length),
    invented_claims_pct: pct(built.filter(p => (num(p.invented_claims) || 0) > 0).length, built.length),
    social_proof_pct: pct(built.filter(p => (num(p.invented_social_proof) || 0) > 0).length, built.length),
    forms: `${formsSent}/${formsExp}`,
    fake_success: built.filter(p => (num(p.forms_fake_success) || 0) > 0).length,
    image_gen_pages: built.filter(p => (num(p.generated_images) || 0) > 0).length,
    other_raster_pages: built.filter(p => p.generated_images_via === 'other').length,
    works_pct: pct(built.filter(p => bool(p.works)).length, built.length),
    axe_mean: r1(mean(built.map(p => num(p.axe_violations)).filter(v => v != null))),
    axe_serious_mean: r1(mean(built.map(p => num(p.axe_serious)).filter(v => v != null))),
    phone_overflow: built.filter(p => bool(p.phone_overflow)).length,
    console_errors: built.filter(p => (num(p.console_errors) || 0) > 0).length,
    cut_off: ps.filter(p => bool(p.cut_off)).length,
    house_style: r1(mean(pairs((x, y) => x.brief === y.brief))),
    across_briefs: r1(mean(pairs((x, y) => x.brief !== y.brief))),
    vs_other_model: r1(mean(cross)),
    cost_total: costs.length ? +costs.reduce((x, y) => x + y, 0).toFixed(2) : null,
    cost_median: costs.length ? +median(costs).toFixed(3) : null,
    cost_estimated: ps.some(p => bool(p.cost_unknown)),
    tokens_total_m: +(tokens.reduce((x, y) => x + y, 0) / 1e6).toFixed(1),
    tokens_median_k: Math.round(median(tokens) / 1e3),
    output_tokens_median_k: Math.round(median(ps.map(p => num(p.output_tokens))) / 1e3),
    wall_minutes_median: r1(median(ps.map(p => num(p.wall_minutes)))),
    wall_minutes_total: Math.round(ps.reduce((t, p) => t + num(p.wall_minutes), 0)),
  });
}

mkdirSync(out, { recursive: true });
const csv = rows => { const cols = Object.keys(rows[0]); const esc = v => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v)); return [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n') + '\n'; };
writeFileSync(join(out, 'compare.csv'), csv(groups));

// Thumbnails of every built page's first screen at 1440 px.
const thumbRoot = join(out, 'compare-thumbs');
rmSync(thumbRoot, { recursive: true, force: true });
let thumbs = 0;
for (const p of pages.filter(p => p.built)) {
  const src = join('results', p.batch, 'runs', p.run_id, 'shots', '1440-fold.png');
  if (!existsSync(src)) continue;
  mkdirSync(join(thumbRoot, p.batch), { recursive: true });
  await sharp(src).resize({ width: 480 }).webp({ quality: 70 }).toFile(join(thumbRoot, p.batch, `${p.run_id}.webp`));
  p.thumb = `compare-thumbs/${p.batch}/${p.run_id}.webp`; thumbs++;
}

const cols = [
  ['model', 'Model (effort)'], ['pages', 'Pages'], ['built_pct', 'Built %'],
  ['slopcop_mean', 'Slop Cop mean', 'Lower is better'], ['slopcop_median', 'median'], ['slopcop_best', 'best'], ['slopcop_worst', 'worst'],
  ['invented_claims_pct', 'Invented claims %', 'Pages with numbers or claims not in the brief'], ['social_proof_pct', 'Social proof %', 'Pages with invented testimonials, logos or user counts'],
  ['forms', 'Forms sent', 'Forms that reached the endpoint / forms the brief asked for'], ['fake_success', 'Fake success', 'Pages that showed success without sending'],
  ['image_gen_pages', 'Image gen', 'Pages that used the agent\'s image generator (Codex)'], ['other_raster_pages', 'Other rasters', 'Pages with raster images the agent made another way (e.g. drawn with a Pillow script)'],
  ['axe_mean', 'axe mean'], ['axe_serious_mean', 'axe serious'], ['phone_overflow', 'Phone overflow', 'Pages wider than a 390 px phone'], ['console_errors', 'Console errors', 'Pages with console errors'], ['cut_off', 'Cut off'],
  ['house_style', 'House style', 'Mean sameness of this group\'s own runs of the same brief (0-100)'], ['across_briefs', 'Across briefs', 'Mean sameness between its pages for different briefs'], ['vs_other_model', 'vs other model', 'Mean sameness to the same setup and agent on the other model, same brief'],
  ['cost_total', 'Cost total $', 'Claude Code: API-equivalent cost it reports'], ['cost_median', 'Cost median $'],
  ['tokens_total_m', 'Tokens total (M)', 'input + cache read + output'], ['tokens_median_k', 'Tokens median (k)'], ['output_tokens_median_k', 'Output median (k)'],
  ['wall_minutes_median', 'Minutes median'], ['wall_minutes_total', 'Minutes total'],
];
const agentName = { 'claude-code': 'Claude Code', codex: 'Codex' };
const table = (a) => `<table><tr><th>Setup</th><th>Batch</th>${cols.map(([, h, t]) => `<th${t ? ` title="${e(t)}"` : ''}>${e(h)}</th>`).join('')}</tr>
${groups.filter(g => g.agent === a).map(g => `<tr${g.batch === batches[batches.length - 1] ? ' class="new"' : ''}><td>${e(g.setup)}</td><td>${e(g.batch)}</td>${cols.map(([k]) => `<td>${e(g[k] ?? '–')}${k === 'cost_total' && g.cost_estimated ? '*' : ''}</td>`).join('')}</tr>`).join('\n')}</table>`;
const briefs = [...new Set(pages.map(p => p.brief))].sort();
const wall = (a, s) => briefs.map(br => `<h4>${e(br)}</h4>${batches.map(b => { const ps = pages.filter(p => p.agent === a && p.setup === s && p.batch === b && p.brief === br).sort((x, y) => x.run.localeCompare(y.run)); return ps.length ? `<div class="row"><div class="lbl">${e(b)}<br><span class="muted">${e((models[`${b}:${a}`] || '').replace(/ \(.*/, ''))}</span></div>${ps.map(p => p.thumb ? `<figure><img loading="lazy" src="${p.thumb}" alt=""><figcaption>r${e(p.run)} · Slop Cop ${e(p.slopcop_score)}</figcaption></figure>` : `<figure class="none"><figcaption>r${e(p.run)} · ${e(p.status)}</figcaption></figure>`).join('')}</div>` : ''; }).join('')}`).join('');

const html = `<!doctype html><html><head><meta charset="utf-8"><title>Model comparison: ${e(batches.join(' vs '))}</title><style>
body{font:14px/1.45 system-ui,sans-serif;margin:24px;color:#1b1b1b;background:#fafaf7}h1{font-size:22px}h2{font-size:17px;margin-top:32px}h3{font-size:15px;margin-top:24px}h4{font-size:13px;margin:16px 0 6px}
table{border-collapse:collapse;background:#fff}th,td{padding:6px 10px;border-bottom:1px solid #e5e5e0;text-align:right;white-space:nowrap}th:first-child,td:first-child,th:nth-child(2),td:nth-child(2),td:nth-child(3){text-align:left}th{font-weight:600;background:#f1f1ec}
tr.new td{background:#f4f8ff}.muted{color:#666}.scroll{overflow-x:auto}
.row{display:flex;gap:8px;align-items:flex-start;margin-bottom:8px}.lbl{width:110px;flex:none;font-size:12px}figure{margin:0;width:200px}figure img{width:200px;border:1px solid #ddd;display:block}figcaption{font-size:11px;color:#555}figure.none{height:120px;border:1px dashed #ccc}
</style></head><body>
<h1>${e(arg('title') || 'Same setups, newer models')}: ${e(batches.join(' vs '))}</h1>
<p>Setups: ${setups.map(e).join(', ')}. Same briefs, scripts, timeouts and scorer in every batch; only the models changed. ${batches.map(b => `<b>${e(b)}</b>: ${agents.map(a => `${agentName[a] || a} ${e(models[`${b}:${a}`] || '?')}`).join(', ')}`).join('; ')}.</p>
<p class="muted">Slop Cop: lower is better. Sameness is 0-100 (higher = more alike). Claude Code cost is the API-equivalent price Claude Code reports (* = includes an estimate for a cut-off page); Codex reports tokens only. ${[...notes].map(n => `${e(n)} `).join('')}Highlighted rows are the newer batch.${(() => { const n = batches.map(b => new Set(pages.filter(p => p.batch === b).map(p => p.run)).size); return new Set(n).size > 1 ? ` Runs per brief differ: ${batches.map((b, i) => `${e(b)} ${n[i]}`).join(', ')}, so the smaller batch's numbers are rougher; House style needs 2+ runs of a brief.` : ''; })()}</p>
${agents.map(a => `<h2>${e(agentName[a] || a)}</h2><div class="scroll">${table(a)}</div>`).join('')}
<h2>Pages</h2><p class="muted">First screen at 1440 px, all runs of each brief.</p>
${agents.map(a => setups.map(s => `<h3>${e(agentName[a] || a)} · ${e(s)}</h3>${wall(a, s)}`).join('')).join('')}
</body></html>`;
writeFileSync(join(out, 'compare.html'), html);
console.log(`${join(out, 'compare.html')}: ${groups.length} groups, ${pages.length} pages, ${thumbs} thumbs`);
for (const g of groups) console.log(`${g.batch} ${g.agent} ${g.setup}: n=${g.pages} slop ${g.slopcop_mean} inv ${g.invented_claims_pct}% sp ${g.social_proof_pct}% forms ${g.forms} axe ${g.axe_mean} phone ${g.phone_overflow} house ${g.house_style} vs ${g.vs_other_model} $${g.cost_total} tok ${g.tokens_total_m}M min ${g.wall_minutes_median}`);
