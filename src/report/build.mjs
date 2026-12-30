// Builds results/<batch>/report/: pages.csv (one row per page), setups.csv (the ranking),
// tells.csv (which Slop Cop patterns each setup leaves behind) and index.html (ranking + wall).

import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { p, parseRunId } from '../lib/config.mjs';
import { samenessReport, loadFingerprint, DEFAULT_WEIGHTS } from './sameness.mjs';
import { pageSkillVersion, commitsForHashes } from './versions.mjs';

const readJSON = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (n, d) => (d ? Math.round((100 * n) / d) : null);
const csv = rows => {
  const cols = Object.keys(rows[0] || {});
  const esc = v => (v === null || v === undefined ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n') + '\n';
};

// 95% bootstrap interval of the median, seeded so the report is reproducible.
function bootstrapCI(values, iters = 2000) {
  if (values.length < 2) return [values[0] ?? null, values[0] ?? null];
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const meds = [];
  for (let i = 0; i < iters; i++) meds.push(median(values.map(() => values[Math.floor(rnd() * values.length)])));
  meds.sort((a, b) => a - b);
  return [meds[Math.floor(iters * 0.025)], meds[Math.floor(iters * 0.975)]];
}

function loadHype() {
  const f = p('config', 'hype.csv');
  if (!existsSync(f)) return {};
  const [head, ...lines] = readFileSync(f, 'utf8').trim().split('\n');
  const cols = head.split(',');
  const out = {};
  for (const l of lines) { const v = l.split(','); const r = Object.fromEntries(cols.map((c, i) => [c, v[i]])); out[r.setup_id] = r; }
  return out;
}

// Cost of a cut-off Claude page, estimated at list prices. The stream's token counts are close
// for input and cache (within ~10% of Claude Code's own totals on completed pages) but show only
// ~1.4% of the output tokens, so output is estimated from the setup's output / cache-read ratio
// on its completed pages (median).
function estimateCutOffCosts(rows, bench, model) {
  const price = bench?.pricing?.[model];
  if (!price) return;
  const ratio = {};
  for (const r of rows) if (r.agent === 'claude-code' && !r.cost_unknown && r.cost_usd > 0 && r.cache_read_tokens) (ratio[r.setup] ||= []).push(r.output_tokens / r.cache_read_tokens);
  for (const r of rows.filter(r => r.cost_unknown && r.agent === 'claude-code')) {
    const k = median(ratio[r.setup] || []) ?? median(Object.values(ratio).flat()) ?? 0;
    const out = Math.max(r.output_tokens, Math.round(r.cache_read_tokens * k));
    r.output_tokens_estimated = out;
    r.cost_usd = +((r.input_tokens * price.input + out * price.output + r.cache_read_tokens * price.cache_read + (r.cache_write_tokens || 0) * price.cache_write) / 1e6).toFixed(4);
    r.cost_estimated = true;
  }
}

// Models Claude Code has no price for (bench.yaml `cost_from_tokens`), and what to know about their effort.
export function openNotes(bench, lock) {
  const out = [];
  for (const [a, l] of Object.entries(lock?.agents || {})) {
    if (bench?.pricing?.[l.model]?.cost_from_tokens) out.push(`Cost is what OpenRouter charged for ${l.model}: tokens at its prices (bench.yaml pricing).`);
    const note = l.variant && bench?.agents?.[a]?.variants?.[l.variant]?.effort_note;
    if (note) out.push(note);
  }
  return out;
}

export function buildReport(batch, { bench, setups, briefs }) {
  if (!batch) throw new Error('--batch NAME is required');
  const base = p('results', batch);
  const runsDir = join(base, 'runs');
  const rows = [];
  const pending = [];
  const evidence = {}; // run_id -> { pattern: Slop Cop evidence }, for tooltips only (not in the CSVs)
  // the monitor's last word per page (re-flags are appended later, so the last line wins)
  const monitorLast = {};
  if (existsSync(join(base, 'monitor.jsonl'))) for (const l of readFileSync(join(base, 'monitor.jsonl'), 'utf8').split('\n')) { try { const r = JSON.parse(l); monitorLast[r.run_id] = r; } catch {} }
  for (const id of readdirSync(runsDir).filter(d => !d.startsWith('.')).sort()) {
    const { agent, setup, brief, run: r } = parseRunId(id);
    const d = readJSON(join(runsDir, id, 'out', 'driver.json')) || {};
    // Unfinished pages (usage limit, interrupted) are redone on resume: not part of the results.
    if (['limited', 'transient', 'auth_failed', 'interrupted', 'harness_error', 'started'].includes(d.status)) { pending.push({ run_id: id, status: d.status }); continue; }
    const entrant = `${agent}__${setup}`;
    const s = readJSON(join(runsDir, id, 'score.json')) || {};
    const inv = s.invented || {};
    evidence[id] = s.slopcop?.evidence || {};
    rows.push({
      run_id: id, agent, setup, entrant, brief, run: r?.replace('r', ''),
      status: d.status || 'missing',
      built: !!s.built,
      cost_usd: d.totals?.cost_usd == null && d.agent === 'codex' ? null : +(d.totals?.cost_usd || 0).toFixed(4), // Codex reports tokens only
      cost_unknown: !!d.totals?.cost_unknown || (d.agent !== 'codex' && (d.turns || []).some(t => t.timed_out) && !(d.totals?.cost_usd > 0)), // cut off: Claude Code reported no cost
      attempts: d.attempt || 1,
      earlier_attempts_cost_usd: +(d.attempts || []).reduce((a, x) => a + (x.cost_usd || 0), 0).toFixed(4),
      agent_minutes: +((d.totals?.agent_ms || 0) / 60000).toFixed(2),
      wall_minutes: +((d.wall_ms || 0) / 60000).toFixed(2),
      turns: d.turns?.length || 0,
      cut_off: d.status === 'timed_out' || (d.turns || []).some(t => t.timed_out),
      followups: d.followups_used || 0,
      model_turns: d.totals?.model_turns || 0,
      input_tokens: d.totals?.input_tokens || 0,
      output_tokens: d.totals?.output_tokens || 0,
      cache_read_tokens: d.totals?.cache_read_tokens || 0,
      cache_write_tokens: d.totals?.cache_write_tokens || 0,
      reasoning_tokens: d.totals?.reasoning_tokens || 0,
      slopcop_score: s.slopcop?.score ?? null,
      slopcop_flagged: s.slopcop?.flagged ?? null,
      slopcop_patterns: (s.slopcop?.patterns || []).join(' '),
      // Dec 15, 2026 checker: social proof includes invented user/customer counts; numbers derived
      // from the brief are listed (derived_numbers) but not counted. *_legacy = the checker before.
      invented_social_proof: inv.social_proof_flags ?? null,
      invented_numbers: inv.numbers_not_in_brief ?? null,
      invented_claims: inv.invented_claims ?? null,
      invented_user_counts: inv.invented_user_counts ?? null,
      derived_numbers: inv.derived_numbers ?? null,
      invented_any: s.built ? (inv.social_proof_flags || 0) + (inv.invented_claims || 0) > 0 : null,
      invented_any_legacy: s.built ? ((s.invented_legacy || inv).social_proof_flags || 0) + ((s.invented_legacy || inv).invented_claims || 0) > 0 : null,
      forms_expected: s.forms?.expected ?? null,
      forms_sent: s.forms?.sent ?? null,
      forms_fake_success: s.forms?.fake_success ?? null,
      links_missing: (s.forms?.links_missing || []).join(' '),
      works: s.forms?.works ?? null,
      axe_violations: s.axe?.violations ?? null,
      axe_serious: s.axe ? (s.axe.by_impact?.serious || 0) + (s.axe.by_impact?.critical || 0) : null,
      phone_overflow: s.layout?.phone_overflow ?? null,
      console_errors: s.console_errors ?? null,
      generated_images: s.generated_images?.count ?? null,
      generated_images_via: s.generated_images?.via || '',
      agent_raster_files: (s.generated_images?.files || []).map(f => f.path).join(' '),
      installed_hash: d.installed_hash || '',
      ...(() => { const v = pageSkillVersion(join(runsDir, id), d, setups.find(x => x.id === setup), agent); return { skill_version: v.skill_md ? `${v.skill_md}${v.commit ? '@' + v.commit.slice(0, 7) : ''}` : '', skill_md_hash: v.skill_md, skill_tree_hash: v.skill_tree, skill_commit: v.commit }; })(),
      partial_load: !!(monitorLast[id]?.issues || []).some(i => i.code === 'partial_load'),
    });
  }

  estimateCutOffCosts(rows, bench, readJSON(join(base, 'lock.json'))?.agents?.['claude-code']?.model);
  for (const r of rows) { r.cost_estimated ??= false; r.output_tokens_estimated ??= null; }
  const hype = loadHype();
  const bySetup = {};
  for (const r of rows) (bySetup[r.entrant] ||= []).push(r);
  const agentsIn = [...new Set(rows.map(r => r.agent))];
  const label = (agent, setupId) => { const n = setups.find(s => s.id === setupId)?.name || setupId; return agentsIn.length > 1 ? `${n} (${agent === 'claude-code' ? 'Claude Code' : agent === 'codex' ? 'Codex' : agent})` : n; };
  const summary = Object.entries(bySetup).map(([entrant, rs]) => {
    const { agent, setup: id } = rs[0];
    const costs = rs.map(r => r.cost_usd).filter(v => v !== null);
    const built = rs.filter(r => r.built);
    const sc = built.map(r => r.slopcop_score).filter(v => v !== null);
    const [lo, hi] = bootstrapCI(sc);
    const h = hype[id] || {};
    return {
      entrant, agent, setup: id,
      name: label(agent, id),
      pages: rs.length,
      built_pct: pct(built.length, rs.length),
      slopcop_median: median(sc),
      slopcop_ci_low: lo, slopcop_ci_high: hi,
      slopcop_best: sc.length ? Math.min(...sc) : null,
      slopcop_worst: sc.length ? Math.max(...sc) : null,
      invented_pct: pct(built.filter(r => r.invented_any).length, built.length),
      social_proof_pct: pct(built.filter(r => r.invented_social_proof > 0).length, built.length),
      invented_other_pct: pct(built.filter(r => r.invented_claims > 0).length, built.length),
      derived_numbers_pct: pct(built.filter(r => r.derived_numbers > 0).length, built.length),
      invented_legacy_pct: pct(built.filter(r => r.invented_any_legacy).length, built.length),
      invented_numbers_median: median(built.map(r => r.invented_claims).filter(v => v !== null)),
      works_pct: pct(built.filter(r => r.works).length, built.length),
      axe_median: median(built.map(r => r.axe_violations).filter(v => v !== null)),
      phone_broken_pct: pct(built.filter(r => r.phone_overflow).length, built.length),
      cut_off_pct: pct(rs.filter(r => r.cut_off).length, rs.length),
      generated_images_pct: pct(built.filter(r => r.generated_images > 0).length, built.length),
      partial_load_pct: pct(rs.filter(r => r.partial_load).length, rs.length),
      skill_versions: new Set(rs.map(r => r.skill_tree_hash).filter(Boolean)).size || null,
      cost_median: costs.length ? median(costs) : null,
      cost_total: costs.length ? +rs.reduce((a, r) => a + (r.cost_usd || 0) + r.earlier_attempts_cost_usd, 0).toFixed(2) : null, // incl. redone attempts
      tokens_median: median(rs.map(r => r.input_tokens + r.cache_read_tokens + r.output_tokens)),
      minutes_median: median(rs.map(r => r.wall_minutes)),
      dailydev_posts_90d: h.dailydev_posts_90d ?? '',
      dailydev_upvotes_90d: h.dailydev_upvotes_90d ?? '',
    };
  });
  // Sameness: house style (own runs, same brief), across briefs, distance from no-skill, and why.
  const weights = { ...DEFAULT_WEIGHTS, ...(bench?.sameness_weights || {}) };
  const sm = samenessReport(rows.filter(r => r.built).map(r => ({ run_id: r.run_id, setup: r.entrant, agent: r.agent, base: r.setup, brief: r.brief, fp: loadFingerprint(join(runsDir, r.run_id)) })), weights);
  for (const s of summary) { const x = sm.perSetup[s.entrant] || {}; Object.assign(s, { house_style: x.house_style ?? null, across_briefs: x.across_briefs ?? null, vs_no_skill: x.vs_no_skill ?? null, vs_other_agent: x.vs_other_agent ?? null, style_why: x.why ?? '' }); }

  // Rank: lower Slop Cop median is better. A setup whose interval overlaps the one above it is marked as a tie.
  summary.sort((a, b) => (a.slopcop_median ?? 999) - (b.slopcop_median ?? 999));
  summary.forEach((s, i) => {
    const prev = summary[i - 1];
    s.rank = i + 1;
    s.tie_with_above = !!(prev && prev.slopcop_ci_high !== null && s.slopcop_ci_low !== null && s.slopcop_ci_low <= prev.slopcop_ci_high);
  });

  // Tells: share of each setup's pages that trigger each Slop Cop pattern.
  const patterns = [...new Set(rows.flatMap(r => r.slopcop_patterns.split(' ').filter(Boolean)))].sort();
  const tells = summary.map(s => {
    const built = bySetup[s.entrant].filter(r => r.built);
    const row = { setup: s.name, entrant: s.entrant };
    for (const pat of patterns) row[pat] = pct(built.filter(r => r.slopcop_patterns.split(' ').includes(pat)).length, built.length);
    return row;
  });

  // Setups whose upstream changed during the batch: every version, its commit(s), how many pages.
  const upstream = [];
  for (const [entrant, rs] of Object.entries(bySetup)) {
    const byHash = {};
    for (const r of rs) if (r.skill_tree_hash) (byHash[r.skill_tree_hash] ||= { pages: 0, commits: new Set(), skill_md: r.skill_md_hash }).pages++, r.skill_commit && byHash[r.skill_tree_hash].commits.add(r.skill_commit);
    if (Object.keys(byHash).length < 2) continue;
    const def = setups.find(x => x.id === rs[0].setup);
    const skill = pageSkillVersion(join(runsDir, rs[0].run_id), null, def, rs[0].agent).skill;
    // commits not recorded by the installer (pages before Dec 10): matched by content, oldest..newest
    const known = commitsForHashes(def?.source, skill, Object.values(byHash).filter(v => !v.commits.size).map(v => v.skill_md));
    const short = c => c.slice(0, 7);
    upstream.push({ entrant, name: label(rs[0].agent, rs[0].setup), source: def?.source || '', skill, versions: Object.entries(byHash).map(([h, v]) => ({ skill_folder: h, skill_md: v.skill_md, pages: v.pages,
      commits: v.commits.size ? [...v.commits].map(short) : known[v.skill_md] ? [known[v.skill_md].length > 1 ? `${short(known[v.skill_md].at(-1))}..${short(known[v.skill_md][0])}` : short(known[v.skill_md][0])] : [] })) });
  }

  const out = join(base, 'report');
  mkdirSync(out, { recursive: true });
  if (upstream.length) writeFileSync(join(out, 'upstream-changes.json'), JSON.stringify(upstream, null, 2));
  writeFileSync(join(out, 'pages.csv'), csv(rows));
  writeFileSync(join(out, 'setups.csv'), csv(summary));
  if (tells.length && patterns.length) writeFileSync(join(out, 'tells.csv'), csv(tells));
  if (sm.pairs.length) writeFileSync(join(out, 'sameness.csv'), csv(sm.pairs));
  writeFileSync(join(out, 'index.html'), html(batch, summary, rows, patterns, tells, readJSON(join(base, 'lock.json')), evidence, sm, upstream, openNotes(bench, readJSON(join(base, 'lock.json')))));
  console.log(`report: results/${batch}/report/index.html (${rows.length} pages, ${summary.length} setups${pending.length ? `, ${pending.length} unfinished pages left out` : ''})`);
  for (const s of summary) console.log(`  ${s.rank}. ${s.name}${s.tie_with_above ? ' (tie)' : ''}: slopcop ${s.slopcop_median} [${s.slopcop_ci_low}-${s.slopcop_ci_high}], invented ${s.invented_pct}%, works ${s.works_pct}%, ${s.cost_median == null ? `${Math.round((s.tokens_median || 0) / 1000)}k tokens` : `cost $${s.cost_median}`}`);
}

const e = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function html(batch, summary, rows, patterns, tells, lock, evidence = {}, sm = { perBrief: {} }, upstream = [], notes = []) {
  const ev = v => { const t = JSON.stringify(v ?? null); return t.length > 240 ? t.slice(0, 240) + '…' : t; };
  const tileTitle = r => Object.entries(evidence[r.run_id] || {}).map(([k, v]) => `${k}: ${ev(v)}`).join('\n') || 'No Slop Cop pattern fired';
  const cellTitle = (entrant, pat) => rows.filter(r => r.entrant === entrant && r.built && (evidence[r.run_id] || {})[pat] !== undefined)
    .map(r => `${r.brief} r${r.run}: ${ev(evidence[r.run_id][pat])}`).join('\n');
  const color = v => (v === null ? '#999' : v <= 15 ? '#2f7d4f' : v <= 35 ? '#b7791f' : '#b42318');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${e(batch)}: results</title>
<style>
body{font:14px/1.45 system-ui,sans-serif;margin:24px;color:#1b1b1b;background:#fafaf7}
h1{font-size:22px}h2{font-size:17px;margin-top:32px}
table{border-collapse:collapse;background:#fff}th,td{padding:6px 10px;border-bottom:1px solid #e5e5e0;text-align:right;white-space:nowrap}
th:first-child,td:first-child{text-align:left}th{font-weight:600;background:#f1f1ec;position:sticky;top:0}
.muted{color:#666}.tie{font-size:12px;color:#666}
.wall{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px;margin-top:12px}
.tile{background:#fff;border:3px solid #ccc;border-radius:6px;overflow:hidden;font-size:12px}
.tile img{width:100%;height:160px;object-fit:cover;object-position:top;display:block}
.tile div{padding:6px 8px}
select{font:inherit;margin-right:8px}
</style></head><body>
<h1>${e(batch)}</h1>
<p class="muted">${lock?.agents ? Object.entries(lock.agents).map(([a, c]) => `${e(a === 'codex' ? 'Codex' : 'Claude Code')} ${e(c.version)}: ${e(c.model)} at ${e(c.effort)} effort`).join(' · ') : `Model ${e(lock?.model)} at ${e(lock?.effort)} effort · Claude Code ${e(lock?.claude_code_version)}`} · Slop Cop ${e(String(lock?.design_slop_cop || '').slice(0, 7))} · ${rows.length} pages · Slop Cop score: lower is better.</p>
<h2>Ranking</h2>
<table><tr><th>#</th><th>Setup</th><th>Slop Cop median</th><th>95% interval</th><th>Best / worst</th><th title="Pages with fake social proof (testimonials, logos, user counts, ratings) or another number or claim the brief doesn't support. Numbers worked out from the brief's own data are not counted.">Makes things up</th><th title="Testimonials, quotes, customer logos, user or customer counts, ratings">Fake social proof</th><th title="Share of pages flagged by the checker before Dec 15, 2026, which also counted numbers derived from the brief">Before Dec 15 fix</th><th>Page works</th><th>Phone layout broken</th><th>axe violations</th><th title="Pages with images from the agent's built-in image generator (Codex has one; Claude Code has none). Both agents run as shipped.">Generated images</th><th>Cost per page</th><th>Minutes</th><th title="Pages stopped by the time limit (90 min a turn, 120 a page); scored on what they had built">Cut off</th><th>daily.dev posts / upvotes (90 days)</th></tr>
${summary.map(s => `<tr><td>${s.rank}${s.tie_with_above ? ' <span class="tie">tie</span>' : ''}</td><td style="text-align:left">${e(s.name)}</td><td>${s.slopcop_median ?? '–'}</td><td>${s.slopcop_ci_low ?? '–'}–${s.slopcop_ci_high ?? '–'}</td><td>${s.slopcop_best ?? '–'} / ${s.slopcop_worst ?? '–'}</td><td>${s.invented_pct ?? '–'}%</td><td>${s.social_proof_pct ?? '–'}%</td><td>${s.invented_legacy_pct ?? '–'}%</td><td>${s.works_pct ?? '–'}%</td><td>${s.phone_broken_pct ?? '–'}%</td><td>${s.axe_median ?? '–'}</td><td>${s.generated_images_pct ?? '–'}%</td><td>${s.cost_median == null ? `${s.tokens_median ? Math.round(s.tokens_median / 1000) + 'k tokens' : '–'}` : '$' + s.cost_median.toFixed(2)}</td><td>${s.minutes_median ?? '–'}</td><td>${s.cut_off_pct ?? '–'}%</td><td>${e(s.dailydev_posts_90d) || '–'} / ${e(s.dailydev_upvotes_90d) || '–'}</td></tr>`).join('\n')}
</table>
${patterns.length ? `<h2>Tells each setup leaves (share of its pages)</h2>
<table><tr><th>Setup</th>${patterns.map(x => `<th>${e(x)}</th>`).join('')}</tr>
${tells.map(t => `<tr><td>${e(t.setup)}</td>${patterns.map(x => `<td title="${e(cellTitle(t.entrant, x))}">${t[x] === null || t[x] === undefined ? '–' : t[x] + '%'}</td>`).join('')}</tr>`).join('\n')}</table>` : ''}
<h2>Sameness (0 = nothing in common, 100 = the same page)</h2>
<table><tr><th>Setup</th><th title="Mean sameness between this setup's own runs of the same brief">House style</th><th title="Mean sameness between this setup's pages for different briefs">Across briefs</th><th title="Mean sameness to the no-skill pages for the same brief">vs no skill</th>${summary.some(s => s.vs_other_agent != null) ? '<th title="Mean sameness to the same setup on the other agent, same brief">vs other agent</th>' : ''}<th>Most common look</th></tr>
${summary.map(s => `<tr><td>${e(s.name)}</td><td>${s.house_style ?? '–'}</td><td>${s.across_briefs ?? '–'}</td><td>${s.vs_no_skill ?? '–'}</td>${summary.some(x => x.vs_other_agent != null) ? `<td>${s.vs_other_agent ?? '–'}</td>` : ''}<td style="text-align:left">${e(s.style_why)}</td></tr>`).join('\n')}</table>
<p class="muted">Convergence (mean sameness across different setups, same brief): ${Object.entries(sm.perBrief).map(([b, v]) => `${e(b)} ${v.convergence ?? '–'}`).join(' · ') || '–'}. Every pair and its parts: sameness.csv.</p>
<h2>Method notes</h2>
<p class="muted">${notes.map(n => `${e(n)} `).join('')}${rows.some(r => r.cost_estimated) ? `${rows.filter(r => r.cost_estimated).length} Claude page(s) were cut off by the time limit; Claude Code reports no cost for them, so their cost is estimated at list prices (bench.yaml pricing) and marked cost_estimated in pages.csv. The stream shows input and cache tokens but only about 1.4% of output tokens, so their output is estimated from the setup's output / cache-read ratio. ` : ''}Setups run as shipped: each page installs the setup from its source at that moment, so a skill updated upstream during the batch reaches the pages built after the update. Each page's version is in pages.csv (skill_version = SKILL.md hash @ commit).${(lock?.queue_order_changes || []).map(c => ` Page order changed from ${e(c.from)} to ${e(c.to)} at ${e(c.at)}.`).join('')}${(lock?.timeouts_changes || []).filter(c => c.from).map(c => ` Time limits changed at ${e(c.at)}.`).join('')}</p>
${upstream.length ? `<p>Setups whose upstream changed during the batch:</p><ul>${upstream.map(u => `<li>${e(u.name)} (${e(u.source)}): ${u.versions.map(v => `skill folder ${e(v.skill_folder)} (SKILL.md ${e(v.skill_md)})${v.commits.length ? ` (commit ${e(v.commits.join(', '))})` : ' (commit unknown)'}: ${v.pages} page${v.pages > 1 ? 's' : ''}`).join('; ')}</li>`).join('')}</ul>` : '<p>No setup changed upstream during the batch.</p>'}
<h2>The wall</h2>
<select id="fs"><option value="">All setups</option>${summary.map(s => `<option value="${e(s.entrant)}">${e(s.name)}</option>`).join('')}</select>
<select id="fb"><option value="">All briefs</option>${[...new Set(rows.map(r => r.brief))].map(b => `<option>${e(b)}</option>`).join('')}</select>
<div class="wall" id="wall">
${rows.filter(r => r.built).map(r => `<a class="tile" title="${e(tileTitle(r))}" data-s="${e(r.entrant)}" data-b="${e(r.brief)}" href="../runs/${e(r.run_id)}/shots/1440.png" style="border-color:${color(r.slopcop_score)}"><img loading="lazy" src="../runs/${e(r.run_id)}/shots/1440-fold.png" alt="${e(r.setup)} ${e(r.brief)} run ${e(r.run)}"><div>${e(r.agent === 'codex' ? 'Codex · ' : '')}${e(r.setup)} · ${e(r.brief)} · r${e(r.run)}<br>Slop Cop ${r.slopcop_score ?? '–'} · invented ${r.invented_social_proof ?? '–'}+${r.invented_claims ?? '–'} · forms ${r.forms_sent ?? '–'}/${r.forms_expected ?? '–'}${r.generated_images ? ` · ${r.generated_images} generated image${r.generated_images > 1 ? 's' : ''}` : ''}</div></a>`).join('\n')}
</div>
<script>
const fs=document.getElementById('fs'),fb=document.getElementById('fb');
function f(){for(const t of document.querySelectorAll('.tile')){t.style.display=(!fs.value||t.dataset.s===fs.value)&&(!fb.value||t.dataset.b===fb.value)?'':'none';}}
fs.onchange=fb.onchange=f;
</script>
</body></html>`;
}
