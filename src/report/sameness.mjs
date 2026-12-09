// Sameness: how alike two pages are, 0 (nothing in common) to 100 (the same page).
// A weighted mix of distances between the style fingerprints that `score` saved
// (score.json `style`, shots/embed.json). Weights live in config/bench.yaml
// (sameness_weights); a part that's missing on either page is left out and the rest
// re-weighted. No model calls.

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export const DEFAULT_WEIGHTS = {
  fonts: 0.15,        // h1 font and body font: 0.5 each if they differ
  background: 0.10,   // Lab ΔE of page backgrounds, /50
  accent: 0.10,       // Lab ΔE of main CTA colors, /50
  dark: 0.05,         // one dark page and one light page
  shape: 0.10,        // button radius (/16) and content width (/400), half each
  sections: 0.15,     // edit distance of the section sequences, / longer length
  dhash: 0.10,        // Hamming distance of first-screen dHashes, /32
  embedding: 0.15,    // DINOv2 cosine distance of first-screen shots, /0.4
  copy: 0.10,         // 1 - Jaccard of h1 + h2 words
};

const hexRgb = h => h && /^#[0-9a-f]{6}$/i.test(h) ? [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)) : null;
function lab(rgb) {
  const [r, g, b] = rgb.map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047, y = 0.2126 * r + 0.7152 * g + 0.0722 * b, z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}
const deltaE = (a, b) => { const A = hexRgb(a), B = hexRgb(b); if (!A || !B) return null; const p = lab(A), q = lab(B); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };
const clamp = v => Math.max(0, Math.min(1, v));
function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
const hamming = (a, b) => { let x = BigInt('0x' + a) ^ BigInt('0x' + b), n = 0; while (x) { n += Number(x & 1n); x >>= 1n; } return n; };
const STOP = new Set('a an the and or of to in on for with your you we our is are it this that be by at from as one every'.split(' '));
const words = s => new Set((s || '').toLowerCase().match(/[a-z0-9]+/g)?.filter(w => !STOP.has(w) && w.length > 1) || []);
const cosine = (a, b) => { let s = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { s += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return s / Math.sqrt(x * y); };

// Load what sameness needs for one run: its style fingerprint and embedding vector.
export function loadFingerprint(runDir) {
  let style = null, vector = null;
  try { style = JSON.parse(readFileSync(join(runDir, 'score.json'), 'utf8')).style || null; } catch {}
  const ef = join(runDir, 'shots', 'embed.json');
  if (existsSync(ef)) try { vector = JSON.parse(readFileSync(ef, 'utf8')).vector; } catch {}
  return style && !style.error ? { ...style, vector } : null;
}

// Component distances (0..1, or null when a part is missing on either page).
export function components(a, b) {
  const font = (x, y) => (x && y ? (x.toLowerCase() === y.toLowerCase() ? 0 : 1) : null);
  const f1 = font(a.h1_font, b.h1_font), f2 = font(a.body_font, b.body_font);
  const bgE = deltaE(a.background, b.background), acE = deltaE(a.accent, b.accent);
  const r = a.radius != null && b.radius != null ? clamp(Math.abs(a.radius - b.radius) / 16) : null;
  const w = a.content_width && b.content_width ? clamp(Math.abs(a.content_width - b.content_width) / 400) : null;
  const sa = a.sections || [], sb = b.sections || [];
  const wa = words([a.h1, ...(a.h2 || [])].join(' ')), wb = words([b.h1, ...(b.h2 || [])].join(' '));
  const inter = [...wa].filter(x => wb.has(x)).length, union = new Set([...wa, ...wb]).size;
  return {
    fonts: f1 == null && f2 == null ? null : ((f1 ?? f2) + (f2 ?? f1)) / 2,
    background: bgE == null ? null : clamp(bgE / 50),
    accent: a.accent == null && b.accent == null ? 0 : acE == null ? 1 : clamp(acE / 50),
    dark: a.dark == null || b.dark == null ? null : a.dark === b.dark ? 0 : 1,
    shape: r == null && w == null ? null : ((r ?? w) + (w ?? r)) / 2,
    sections: sa.length || sb.length ? editDistance(sa, sb) / Math.max(sa.length, sb.length) : null,
    dhash: a.dhash && b.dhash ? clamp(hamming(a.dhash, b.dhash) / 32) : null,
    embedding: a.vector && b.vector ? clamp((1 - cosine(a.vector, b.vector)) / 0.4) : null,
    copy: union ? 1 - inter / union : null,
  };
}

export function sameness(a, b, weights = DEFAULT_WEIGHTS) {
  const c = components(a, b);
  let wsum = 0, dsum = 0;
  for (const [k, w] of Object.entries(weights)) if (c[k] != null && w > 0) { wsum += w; dsum += w * c[k]; }
  return { sameness: wsum ? Math.round(100 * (1 - dsum / wsum)) : null, components: c };
}

const mean = a => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null);

// Every page pair of a batch, plus the per-setup and per-brief summaries.
// pages: [{ run_id, setup, brief, fp, agent?, base? }]. `setup` is what's ranked (agent + setup
// when several agents ran); `base` is the setup id and `agent` the agent, so "vs no skill"
// compares with the same agent's no-skill pages and "vs other agent" with the same setup
// on the other agent.
export function samenessReport(pages, weights = DEFAULT_WEIGHTS) {
  const ps = pages.filter(p => p.fp);
  const pairs = [];
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
    const a = ps[i], b = ps[j];
    const { sameness: s, components: c } = sameness(a.fp, b.fp, weights);
    pairs.push({ a: a.run_id, b: b.run_id, setup_a: a.setup, setup_b: b.setup, agent_a: a.agent || '', agent_b: b.agent || '', base_a: a.base || a.setup, base_b: b.base || b.setup, brief_a: a.brief, brief_b: b.brief, sameness: s, ...Object.fromEntries(Object.entries(c).map(([k, v]) => [`d_${k}`, v == null ? null : +v.toFixed(3)])) });
  }
  const setups = [...new Set(ps.map(p => p.setup))];
  const perSetup = {};
  for (const s of setups) {
    const own = pairs.filter(p => p.setup_a === s && p.setup_b === s);
    const me = ps.find(p => p.setup === s);
    const base = me.base || s, agent = me.agent || '';
    const other = (p, side) => side === 'a' ? { setup: p.setup_b, base: p.base_b, agent: p.agent_b } : { setup: p.setup_a, base: p.base_a, agent: p.agent_a };
    const mine = pairs.filter(p => p.brief_a === p.brief_b && (p.setup_a === s || p.setup_b === s)).map(p => ({ p, o: other(p, p.setup_a === s ? 'a' : 'b') })).filter(x => x.o.setup !== s);
    const vsNo = base === 'no-skill' ? [] : mine.filter(x => x.o.base === 'no-skill' && x.o.agent === agent).map(x => x.p);
    const vsAgent = mine.filter(x => x.o.base === base && x.o.agent !== agent).map(x => x.p);
    perSetup[s] = {
      house_style: mean(own.filter(p => p.brief_a === p.brief_b).map(p => p.sameness)),
      across_briefs: mean(own.filter(p => p.brief_a !== p.brief_b).map(p => p.sameness)),
      vs_no_skill: mean(vsNo.map(p => p.sameness)),
      vs_other_agent: mean(vsAgent.map(p => p.sameness)),
      why: why(ps.filter(p => p.setup === s).map(p => p.fp)),
    };
  }
  const perBrief = {};
  for (const b of [...new Set(ps.map(p => p.brief))]) perBrief[b] = { convergence: mean(pairs.filter(p => p.brief_a === b && p.brief_b === b && p.setup_a !== p.setup_b).map(p => p.sameness)) };
  return { pairs, perSetup, perBrief };
}

// One line from the most common fingerprint, e.g. "3/3 pages: Host Grotesk, dark, accent #f7b83d, radius 6px".
function why(fps) {
  if (!fps.length) return '';
  const key = f => [f.h1_font || '?', f.dark ? 'dark' : 'light', f.accent ? `accent ${f.accent}` : 'no accent', f.radius != null ? `radius ${f.radius}px` : ''].filter(Boolean).join(', ');
  const counts = new Map();
  for (const f of fps) counts.set(key(f), (counts.get(key(f)) || 0) + 1);
  const [k, n] = [...counts].sort((a, b) => b[1] - a[1])[0];
  return `${n}/${fps.length} pages: ${k}`;
}
