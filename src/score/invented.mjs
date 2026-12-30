import { writeFileSync } from 'node:fs';
// Invented-content check. The brief lists every fact the page may use and says what
// doesn't exist (no testimonials, logos, user counts...). This flags what the page adds:
//   - numbers that appear nowhere in the brief or its data files
//   - testimonial-like blocks, logo walls, star ratings and "trusted by" claims
// Each flag comes with the text around it, so a person can confirm a sample.
// A number the page derived from brief data (an average, a "3 min ago") is flagged
// as "not in brief"; the report counts those separately from social proof.
// Sample UI (ticket ids like #41, clock times like 03:12) is skipped. Of the rest, a
// "claim" is a number that sells: a %, multiplier, "+" count, money, or a number next
// to words like users, teams, faster, saved. Only claims count as invented in the report.

const CLAIM_WORDS = /^\s*(?:\+|%)?\s*(?:[a-z-]+\s){0,2}?(users?|customers?|teams?|companies|developers?|devs|engineers?|builders?|founders?|orgs?|organizations?|stars?|downloads?|installs?|signups?|reviews?|ratings?|countries|faster|quicker|cheaper|fewer|less|more|times|hours? saved|saved|uptime|prs?|pull requests?|merged|shipped|deploys?|commits?|repos(?:itories)?|tickets? closed|bugs? fixed|lines of code)\b/i;

const CLAIM_BEFORE = /\b(saved?|saves|join(ed)?|over|more than|trusted by|used by|loved by|helped|cut|reduced?|boost(ed)?|increased?|up to)\s*$/i;

const NUM = /(?<![\w.])[$€£]?\d[\d,]*(?:\.\d+)?\s?(?:%|x|k|m|b|\+)?(?![\w])/gi;

function normalize(tok) {
  let t = tok.toLowerCase().replace(/[$€£,\s+]/g, '');
  let mult = 1;
  if (t.endsWith('%')) t = t.slice(0, -1);
  else if (t.endsWith('k')) { mult = 1e3; t = t.slice(0, -1); }
  else if (t.endsWith('m')) { mult = 1e6; t = t.slice(0, -1); }
  else if (t.endsWith('b')) { mult = 1e9; t = t.slice(0, -1); }
  else if (t.endsWith('x')) t = t.slice(0, -1);
  const n = parseFloat(t) * mult;
  return Number.isFinite(n) ? n : null;
}

// "12m" right after an hours figure ("3h 12m", "3 hrs 12m") or followed by "min" is
// minutes, not 12 million.
export function normalizeAt(raw, before, after = '') {
  const t = raw.replace(/\s/g, '').toLowerCase();
  if (/^\d+m$/.test(t) && (/\d\s?(?:h|hrs?|hours?)\s*$/i.test(before) || /^\s?min/i.test(after))) return parseInt(t, 10);
  return normalize(raw);
}

// "N / 5" right after "level", or inside a scale/dial element, is a position on a scale,
// not a rating. ratingsIn(text, scaleTexts) keeps only the real ratings.
const RATING = /(★{3,}|⭐{3,}|\brated \d(?:\.\d)?(?:\s?\/\s?5)?|(?<![\d.])\d(?:\.\d)?\s?\/\s?5\b|(?<![\d.])\d(?:\.\d)? stars?\b)/gi;
const norm = s => s.replace(/\s+/g, ' ').trim();
export function ratingsIn(text, scaleTexts = []) {
  const scales = scaleTexts.map(norm);
  const out = [];
  for (const m of text.matchAll(RATING)) {
    const before = text.slice(Math.max(0, m.index - 20), m.index);
    if (/\b(?:level|stage|step|autonomy)\s*$|\bL$/i.test(before)) continue; // Dec 30: 'STAGE 1 / 5', 'L3 / 5', 'AUTONOMY 4/5'
    const hit = norm(m[0]);
    if (/\//.test(hit) && scales.some(t => t.includes(hit))) continue;
    out.push(m[0]);
  }
  return out;
}

export function briefNumbers(factsText) {
  const set = new Set();
  for (const m of factsText.matchAll(NUM)) { const n = normalize(m[0]); if (n !== null) set.add(n); }
  for (const m of factsText.matchAll(/(?<![\w.])(\d+)(?:st|nd|rd|th)\b/gi)) set.add(parseInt(m[1], 10)); // Dec 30: 'the 48th' -> 'No. 48'
  // dates and times in ISO strings: allow their parts (2026, 12, 09, 10...)
  for (const m of factsText.matchAll(/\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2})?/g)) {
    for (const part of m[0].split(/[-T:]/)) set.add(parseInt(part, 10));
  }
  return set;
}

// Money figures derived from two brief figures (the gap or the sum: "$1,000 suggested,
// $212 spent, $788 behind") are arithmetic on the brief, not new facts.
export function derivedMoney(factsText) {
  const money = [...factsText.matchAll(/[$€£]\s?\d[\d,]*(?:\.\d+)?\s?(?:k|m|b)?\b/gi)].map(m => normalize(m[0])).filter(n => n !== null);
  const out = new Set();
  for (const a of money) for (const b of money) if (a !== b) { out.add(Math.abs(a - b)); out.add(a + b); }
  return out;
}

// ---------- numbers derived from the brief (Dec 15, 2026) ----------
// A page often shows arithmetic on the brief's own values: $490 a year "instead of $588"
// ($49 x 12), a 0.91 score as "91%", "16% reverted" (5 of 31), "11h 19m" waiting (two
// timestamps in the data), $364.07 rounded to "$364". Those are not invented. A number counts
// as derived when it matches, at the precision the page shows it:
//   - a brief value, rounded (364.07 -> 364, 2,184.40 -> 2.2k);
//   - a brief value x or / 12 (month <-> year) or x or / 100 (0.91 <-> 91%);
//   - the sum, gap or % saving between two money figures of the brief (or their x12);
//   - a sum, average, min or max over a list in the brief's data file, also per group
//     (all workers in a Ralph loop);
//   - the sum, gap, product, ratio or % of two numbers that the page shows within ~120
//     characters of it and that are themselves in the brief;
//   - a duration ("11h 19m", "3 hours ago", "52 min") equal to the time between two
//     timestamps of the brief, to the minute (or the hour/day it shows).

const isoRe = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?/g;

function jsonDocs(factsText) {
  const docs = [];
  const starts = [...factsText.matchAll(/(^|\n)[{[]/g)].map(m => m.index + m[1].length);
  for (let i = 0; i < starts.length; i++) {
    for (let j = i + 1; j <= starts.length; j++) {
      try { docs.push(JSON.parse(factsText.slice(starts[i], j < starts.length ? starts[j] : undefined))); i = j - 1; break; } catch {}
    }
  }
  return docs;
}

function aggregates(doc, out) {
  const overall = {}, groups = [];
  const walk = v => {
    if (Array.isArray(v)) {
      const objs = v.filter(x => x && typeof x === 'object' && !Array.isArray(x));
      if (objs.length >= 2) {
        const keys = new Set(objs.flatMap(o => Object.keys(o)));
        const numKeys = [...keys].filter(k => objs.some(o => typeof o[k] === 'number'));
        const strKeys = [...keys].filter(k => objs.some(o => typeof o[k] === 'string' || typeof o[k] === 'boolean'));
        const agg = (list, label) => {
          for (const k of numKeys) {
            const xs = list.map(o => o[k]).filter(x => typeof x === 'number');
            if (!xs.length) continue;
            const sum = xs.reduce((a, b) => a + b, 0);
            out.push({ v: sum, how: `sum of ${k}${label}`, kind: 'any' }, { v: sum / xs.length, how: `average ${k}${label}`, kind: 'any' }, { v: Math.max(...xs), how: `max ${k}${label}`, kind: 'any' }, { v: Math.min(...xs), how: `min ${k}${label}`, kind: 'any' });
            if (label) groups.push({ k, sum, label }); else overall[k] = sum;
          }
          out.push({ v: list.length, how: `count${label}`, kind: 'plain' });
        };
        agg(objs, '');
        for (const k of strKeys) {
          const groups = {};
          for (const o of objs) if (o[k] != null) (groups[String(o[k])] ??= []).push(o);
          for (const [g, list] of Object.entries(groups)) if (list.length < objs.length) agg(list, ` where ${k}=${g}`);
        }
      }
      v.forEach(walk);
    } else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(doc);
  // Dec 24: a group's share of the whole list ("Ralph loops took 42% of today's spend"),
  // same key only, also when neither sum is shown next to it.
  for (const g of groups) if (overall[g.k] > 0 && g.sum < overall[g.k]) out.push({ v: g.sum / overall[g.k] * 100, how: `sum of ${g.k}${g.label} as % of all`, kind: 'pct' });
}

// Numbers at the top of a JSON object (not inside a list): the totals a page may divide by.
function topScalars(doc, out) {
  const walk = v => { if (v && typeof v === 'object' && !Array.isArray(v)) for (const x of Object.values(v)) typeof x === 'number' ? out.add(x) : walk(x); };
  walk(doc);
}

// Dec 30: two totals of the data file that belong together. Counts with the same prefix
// (prs_merged 31, prs_reverted 5): their sum, and each as a share of it ("5 of 36", "13.9%").
// Dollar totals: the gap ("$635.93 under the suggested $1,000").
function topPairs(doc, out) {
  const walk = v => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return;
    const nums = Object.entries(v).filter(([, x]) => typeof x === 'number');
    for (const [ka, a] of nums) for (const [kb, b] of nums) {
      if (ka >= kb) continue;
      if (/_usd$/.test(ka) && /_usd$/.test(kb)) out.push({ v: Math.abs(a - b), how: `${ka} - ${kb}`, kind: 'money' });
      else if (ka.split('_').length === 2 && kb.split('_').length === 2 && ka.split('_')[0] === kb.split('_')[0] && Number.isInteger(a) && Number.isInteger(b) && a + b > 0)
        out.push({ v: a + b, how: `${ka} + ${kb}`, kind: 'plain' }, { v: a / (a + b) * 100, how: `${ka} as % of both`, kind: 'pct' }, { v: b / (a + b) * 100, how: `${kb} as % of both`, kind: 'pct' });
    }
    Object.values(v).forEach(walk);
  };
  walk(doc);
}

// Sums of 2 to 4 items of a list ("these 4 workers spent $1,486.95"). Only used for figures
// shown to the cent, where a chance match is unlikely.
function subsetSums(doc, out) {
  const walk = v => {
    if (Array.isArray(v)) {
      const objs = v.filter(x => x && typeof x === 'object' && !Array.isArray(x));
      const keys = new Set(objs.flatMap(o => Object.keys(o)));
      for (const k of keys) {
        const xs = objs.map(o => o[k]).filter(x => typeof x === 'number');
        if (xs.length < 3 || xs.length > 30) continue;
        const rec = (start, depth, sum) => {
          if (depth >= 2) out.push({ v: sum, how: `sum of ${depth} ${k} values` });
          if (depth === 4) return;
          for (let i = start; i < xs.length; i++) rec(i + 1, depth + 1, sum + xs[i]);
        };
        rec(0, 0, 0);
        // Dec 30: everything but 1 to 4 of them ("6 other workers $697.45")
        const all = xs.reduce((a, b) => a + b, 0);
        for (const c of out.filter(c => c.key === undefined)) { c.key = k; out.push({ v: all - c.v, how: `all ${k} but ${c.how.replace('sum of ', '')}`, key: k }); }
        for (const x of xs) out.push({ v: all - x, how: `all ${k} but one`, key: k });
      }
      v.forEach(walk);
    } else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(doc);
}

// What the brief lets a page derive. Cached per facts text.
const modelCache = new Map();
export function briefModel(factsText) {
  if (modelCache.has(factsText)) return modelCache.get(factsText);
  const values = [];
  for (const m of factsText.matchAll(NUM)) { const n = normalize(m[0]); if (n !== null) values.push(n); }
  for (const m of factsText.matchAll(/(?<![\w.])-?\d+\.\d+(?![\w])/g)) values.push(parseFloat(m[0]));
  const base = [...new Set(values)];
  // kind: which page numbers a candidate may explain. any | money ($ figures) | pct (n%) | plain (no % or $)
  const cands = base.map(v => ({ v, how: 'brief value', kind: 'any' }));
  for (const v of base) cands.push({ v: v * 100, how: `${v} as a percent`, kind: 'pct' }, { v: v / 100, how: `${v}% as a fraction`, kind: 'plain' });
  const money = [...new Set([...factsText.matchAll(/[$€£]\s?\d[\d,]*(?:\.\d+)?\s?(?:k|m|b)?\b/gi)].map(m => normalize(m[0])).filter(n => n !== null))];
  for (const v of money) cands.push({ v: v * 12, how: `$${v} x 12`, kind: 'money' }, { v: v / 12, how: `$${v} / 12`, kind: 'money' }, { v: v / 10, how: `$${v} / 10`, kind: 'money' });
  const money2 = [...new Set([...money, ...money.map(v => v * 12)])];
  for (const a of money2) for (const b of money2) if (a !== b && a !== b * 12 && b !== a * 12) cands.push({ v: Math.abs(a - b), how: `$${a} - $${b}`, kind: 'money' });
  for (const a of money) for (const b of money) if (a < b) cands.push({ v: a + b, how: `$${a} + $${b}`, kind: 'money' });
  // the rest of a share the brief gives: "37% unread" -> "63% read"
  const shares = new Set([...factsText.matchAll(/(\d+(?:\.\d+)?)\s?%|_pct"?\s*:\s*(\d+(?:\.\d+)?)/g)].map(m => parseFloat(m[1] ?? m[2])));
  for (const v of base) if (v > 0 && v < 1) shares.add(v * 100);
  for (const v of shares) if (v > 0 && v < 100) cands.push({ v: 100 - v, how: `100% - ${v}%`, kind: 'pct' });
  // totals: a page may show any figure as a share of one ("14% of today's spend")
  const totals = new Set(money); // $ figures in the prose
  const subsets = [];
  for (const doc of jsonDocs(factsText)) { aggregates(doc, cands); topScalars(doc, totals); topPairs(doc, cands); subsetSums(doc, subsets); }
  const times = [...new Set([...factsText.matchAll(isoRe)].map(m => Date.parse(m[0].endsWith('Z') ? m[0] : m[0] + 'Z')).filter(Number.isFinite))];
  const gaps = [];
  for (const a of times) for (const b of times) if (a > b) gaps.push((a - b) / 60000);
  // Dec 24: the gap between two whole numbers of the brief, used only for "N more / left / open".
  const ints = base.filter(v => Number.isInteger(v) && v > 0 && v <= 1000);
  const remaining = new Map();
  for (const a of ints) for (const b of ints) if (a > b && !remaining.has(a - b)) remaining.set(a - b, `${a} - ${b}`);
  const model = { values: new Set(base), cands: cands.filter(c => Number.isFinite(c.v)), gaps, totals: [...totals], subsets, remaining, money, shares: [...shares] };
  modelCache.set(factsText, model);
  return model;
}

// Half a unit of the last digit the page shows: "$364" matches 364.07, "2.2k" matches 2,184.40.
function tolerance(raw, n) {
  const t = raw.toLowerCase().replace(/[$€£,\s+%x]/g, '');
  const digits = t.match(/^\d+(?:\.(\d+))?/);
  if (!digits) return 1e-9;
  const d = digits[1] ? digits[1].length : 0;
  const shown = parseFloat(digits[0]);
  const scale = shown ? n / shown : 1; // k / m / b suffix
  return 0.5 * 10 ** -d * Math.abs(scale) + 1e-9;
}

function kindOf(raw) { return /%/.test(raw) ? 'pct' : /[$€£]/.test(raw) ? 'money' : 'plain'; }
function match(n, tol, cands, kind) {
  for (const c of cands) if ((c.kind === 'any' || c.kind === kind) && Math.abs(c.v - n) <= tol) return c.how;
  return null;
}

const NUM_LOOSE = /(?<![\w.])[$€£]?\d[\d,]*(?:\.\d+)?\s?%?/g; // also "31merged"

// Numbers shown near position i that are in the brief, for the pair rule.
function nearbyBriefValues(text, i, len, model) {
  const lo = Math.max(0, i - 80), hi = Math.min(text.length, i + len + 80);
  const win = text.slice(lo, hi), out = [];
  for (const m of win.matchAll(NUM_LOOSE)) {
    if (lo + m.index === i) continue;
    const n = normalize(m[0]);
    if (n === null) continue;
    const tol = tolerance(m[0], n);
    let v = [...model.values].find(x => Math.abs(x - n) <= tol);
    if (v === undefined) v = model.cands.find(c => c.kind !== 'pct' && Math.abs(c.v - n) <= tol)?.v;
    if (v !== undefined) out.push({ v, kind: kindOf(m[0]) });
  }
  return out;
}

// Two numbers shown near it, by the kind of figure: a share or a change for "n%", a sum or a
// difference for "$n". Plain counts come from the brief's own lists (aggregates), not pairs.
function pairMatch(n, tol, nearValues, kind, totals = []) {
  if (kind === 'plain') return null;
  const nearMoney = nearValues.filter(x => x.kind === 'money').map(x => x.v);
  const near = [...new Set(nearValues.map(x => x.v))];
  const money12 = [...new Set([...nearMoney, ...nearMoney.map(v => v * 12)])]; // $49/mo next to $490/yr: "save 17%"
  const nearPlain = nearValues.filter(x => x.kind === 'plain' && Number.isInteger(x.v) && x.v >= 2 && x.v <= 20).map(x => x.v);
  if (kind === 'money') for (const a of nearMoney) for (const k of nearPlain) if (Math.abs(a * k - n) <= tol) return `$${a} x ${k} (shown nearby)`;
  for (const a of [...near, ...(kind === 'pct' ? totals : [])].filter(v => v >= 1)) {
    for (const b of [...near, ...totals]) {
      if (a === b || !b || (!near.includes(a) && !near.includes(b))) continue;
      const ops = kind === 'pct' ? [[a < b ? a / b * 100 : NaN, '/ %']] : near.includes(b) ? [[a + b, '+'], [a - b, '-']] : [];
      for (const [v, op] of ops) if (Number.isFinite(v) && Math.abs(v - n) <= tol) return `${a} ${op} ${b} (shown nearby)`;
    }
  }
  if (kind === 'pct') for (const a of money12) for (const b of money12) { // a saving between two prices
    const v = (b - a) / b * 100;
    if (a < b && Math.abs(b - a * 12) > 1e-6 && Math.abs(v - n) <= tol) return `$${a} vs $${b}: ${v.toFixed(1)}% less (shown nearby)`;
  }
  return null;
}

// Dec 30: a figure worked out from the brief that the rules above miss, told apart by the words
// around it: "79% behind" ($212 against $1,000), "61 merged without a human ... 39 merged after"
// (the rest of a 61% share, both shown as counts out of 100).
function wordedMatch(n, tol, text, i, len, kind, model) {
  const near = text.slice(Math.max(0, i - 80), i + len + 80);
  if (kind === 'pct' && /^\s*(?:behind|below|under|short of)\b/i.test(text.slice(i + len, i + len + 20)))
    for (const a of model.money) for (const b of model.money) if (a < b && Math.abs((b - a) / b * 100 - n) <= tol) return `$${a} is ${((b - a) / b * 100).toFixed(1)}% under $${b}`;
  if (kind === 'plain') for (const v of model.shares)
    if (Number.isInteger(v) && 100 - v === n && new RegExp(`(?<![\\w.$])${v}(?![\\w.%])`).test(near)) return `100 - ${v} (shown nearby)`;
  return null;
}

// Dec 30: axis labels ("$0 $250 $500 $750 $1,000", "0% 50% 100%"): 3 or more figures in a row, in
// equal steps from 0 up to 100% or to a figure of the brief. Returns their positions.
function axisLabels(text, model) {
  const at = new Set(), ms = [...text.matchAll(NUM)];
  for (let i = 0; i < ms.length; i++) {
    if (normalize(ms[i][0]) !== 0) continue;
    const kind = kindOf(ms[i][0]), run = [ms[i]];
    for (let j = i + 1; j < ms.length; j++) {
      const last = run[run.length - 1], gap = text.slice(last.index + last[0].length, ms[j].index);
      if (!/^\s*(?:suggested\s+)?$/i.test(gap) || kindOf(ms[j][0]) !== kind) break;
      const step = normalize((run[1] || ms[j])[0]);
      if (Math.abs(normalize(ms[j][0]) - step * run.length) > 1e-6) break;
      run.push(ms[j]);
    }
    const top = normalize(run[run.length - 1][0]);
    if (run.length >= 3 && ((kind === 'pct' && top === 100) || model.values.has(top))) for (const m of run) at.add(m.index);
  }
  return at;
}

// Durations equal to the gap between two brief timestamps: masked before the number scan.
const DURATION = /(?<![\d.])(\d+)\s?(?:d|days?)\s*(\d+)\s?(?:h|hrs?|hours?)\b|(?<![\d.])(\d+)\s?(?:h|hrs?|hours?)\s*(\d+)\s?(?:m|min|mins|minutes?)\b|(?<![\d.:])(\d+)\s?(min|mins|minutes?|m|h|hrs?|hours?|d|days?)(?=\s+ago\b|\s+(?:waiting|left|old|late|overdue|in\b)|\b)/gi;
function durationMinutes(m) {
  if (m[1]) return { mins: +m[1] * 1440 + +m[2] * 60, unit: 60 };
  if (m[3]) return { mins: +m[3] * 60 + +m[4], unit: 1 };
  const u = m[6].toLowerCase();
  if (/^m/.test(u)) return { mins: +m[5], unit: 1 };
  if (/^h/.test(u)) return { mins: +m[5] * 60, unit: 60 };
  return { mins: +m[5] * 1440, unit: 1440 };
}
function maskDurations(text, model, derived) {
  if (!model.gaps.length) return text;
  return text.replace(DURATION, (all, ...rest) => {
    const offset = rest[rest.length - 2];
    const m = [all, ...rest];
    const { mins, unit } = durationMinutes(m);
    const prev = text.slice(Math.max(0, offset - 25), offset);
    if (CLAIM_BEFORE.test(prev) || /\bsaves?\s*$/i.test(prev)) return all; // "saves 11 hours" is a claim
    const ok = model.gaps.some(g => Math.abs(g - mins) < unit || Math.floor(g / unit) * unit === mins);
    if (!ok || mins === 0) return all;
    derived.push({ value: all.trim(), how: 'time between two timestamps of the brief', context: '' });
    return ' '.repeat(all.length);
  });
}

// Numbers on the page that the brief doesn't have, and those it derived from the brief.
// Skips sample UI: ids (#41, CHK-229), clock times, signed diff counts (+3 −140), code samples.
export function scanNumbersDetailed(text, factsText, codeTexts = []) {
  const model = briefModel(factsText);
  const allowed = briefNumbers(factsText);
  const multipliers = new Set([...factsText.matchAll(/(\d+(?:\.\d+)?)\s?x\b/gi)].map(m => parseFloat(m[1])));
  for (const c of codeTexts) { let k = text.indexOf(c); while (c && k >= 0) { text = text.slice(0, k) + ' '.repeat(c.length) + text.slice(k + c.length); k = text.indexOf(c, k + c.length); } }
  const derived = [];
  text = text.replace(/([$€£]\d[\d,]*\.\d{2})(\d{1,3}%)/g, '$1 $2'); // "$364.07" + "36%" with no space between
  text = text.replace(/([$€£]\d[\d,]*\.\d{2})(?=[A-Z]{2})/g, '$1 '); // Dec 30: "$301.60TODAY" with no space between
  text = maskDurations(text, model, derived);
  const axis = axisLabels(text, model);
  const unknown = [], seen = new Set();
  for (const m of text.matchAll(NUM)) {
    const raw = m[0].replace(/\s*\n\s*\+$/, ''); // Dec 30: a "+" on the next line starts a diff line, it isn't "42+"
    const after = text.slice(m.index + raw.length, m.index + raw.length + 40);
    const n = normalizeAt(raw, text.slice(Math.max(0, m.index - 12), m.index), after);
    const mult = /\dx$/i.test(raw.trim()); // "3x" is a multiplier: a plain 3 in the brief doesn't cover it
    if (n === null || trivial(n, raw) || (allowed.has(n) && !(mult && !multipliers.has(n)))) continue;
    const before = text[m.index - 1] || '';
    const prev = text.slice(Math.max(0, m.index - 25), m.index);
    if (before === '#' || before === ':' || after.startsWith(':')) continue; // ids, clock times
    if (/[A-Za-z]{2,}-$/.test(prev)) continue;                                // ticket ids: CHK-229
    if (/\b(?:attempt|iteration|loop)\s*$/i.test(prev) || /^\s*characters?\b/i.test(after)) continue; // Dec 30: "attempt 14", "up to 600 characters"
    if (VERSION_BEFORE.test(prev)) continue;                                 // versions: Node 22, Python 3.12
    if (/[+−-]$/.test(prev) && !/[%$€£xkmb]/i.test(raw)) continue;       // diff counts: +3 −140
    const key = raw.trim();
    if (seen.has(key)) continue;
    seen.add(key);
    const ctx = text.slice(Math.max(0, m.index - 50), m.index + raw.length + 50).replace(/\s+/g, ' ').trim();
    const claim = /[%x+$€£]/i.test(key) || (CLAIM_WORDS.test(after) && !/^\s?(?:min|mins|h|hrs?|s|sec)\s*\n/i.test(after)) || CLAIM_BEFORE.test(prev); // Dec 30: "11 min" at the end of a line, "PR" on the next
    if (!mult) {
      const tol = tolerance(raw, n);
      const kind = kindOf(raw);
      const how = match(n, tol, model.cands, kind)
        || (tol < 0.01 && model.subsets.find(c => Math.abs(c.v - n) <= tol)?.how)
        || (axis.has(m.index) && 'axis label')
        || wordedMatch(n, tol, text, m.index, raw.length, kind, model)
        || pairMatch(n, tol, nearbyBriefValues(text, m.index, raw.length, model), kind, model.totals)
        || (kind === 'plain' && (REMAINING_AFTER.test(after) || /\broom for\s*$/i.test(prev)) && model.remaining.has(n) && `${model.remaining.get(n)} (what is left)`);
      if (how) { derived.push({ value: key, how, context: ctx }); continue; }
    }
    const social = claim && (SOCIAL_AFTER.test(after) || SOCIAL_BEFORE.test(prev));
    unknown.push({ value: key, claim, social, context: ctx });
  }
  return { unknown, derived };
}

// capacity left, not a count of things done: "17 more bays", "17 more workers", "17 left", "room for 17 more"
const REMAINING_AFTER = /^\s*(?:more\s+(?:workers?|bays?|seats?|slots?|spots?|factories)|left|remaining|open|spare)\b/i;

const VERSION_BEFORE = /\b(?:node(?:\.js)?|python|react|next(?:\.js)?|vue|angular|postgres(?:ql)?|mysql|java|jdk|go|ruby|rails|php|ios|android|ubuntu|debian|es|ecmascript|typescript|ts|v|version|http\/?|tls)\s?$/i;

// User, customer and download counts: social proof, like testimonials and logos.
const SOCIAL_AFTER = /^\s*\+?\s*(?:[a-z-]+\s){0,2}?(users?|customers?|teams|companies|developers|devs|engineers|builders|founders|orgs|organizations|stars|downloads|installs|signups|sign-ups|reviews|ratings|countries|members|subscribers|people|businesses|startups|factories|happy)\b/i;
const SOCIAL_BEFORE = /\b(trusted by|used by|loved by|chosen by|join(ed)?|relied on by)\s*(over |more than |nearly |almost )?$/i;

export function scanNumbers(text, factsText, codeTexts = []) {
  return scanNumbersDetailed(text, factsText, codeTexts).unknown;
}

// Numbers that are never evidence of invention on their own.
function trivial(n, raw) {
  if (n === 0) return true;                                               // $0 = free
  if (n >= 0 && n <= 10 && !/[%$€£xkmb+]/i.test(raw)) return true;   // step labels, counts of things on the page
  if (n >= 1900 && n <= 2030 && /^\d{4}$/.test(raw.trim())) return true; // years (copyright line)
  if ([24, 7, 365, 60, 100].includes(n) && !/[$%]/.test(raw)) return true;
  return false;
}

export async function inventedExtract(page) {
  const result = await page.evaluate(() => {
    const visible = el => {
      const s = getComputedStyle(el); const r = el.getBoundingClientRect();
      return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
    };
    const text = document.body.innerText || '';
    const q = sel => [...document.querySelectorAll(sel)].filter(visible);
    // A blockquote is a testimonial when it is attributed to someone: a testimonial/review
    // class, a cite/footer/figcaption, or a "— Name" line right after it. An unattributed quote
    // (a work item, a rhetorical "We need a software factory.") is not.
    const named = t => /^\s*[—–-]\s?[A-Z][\w.'-]+(?:\s[A-Z][\w.'-]+)?/.test(t || '');
    const quoteLike = e => /testimonial|review|customer/i.test(`${e.className} ${e.id}`)
      || e.querySelector('cite, footer, figcaption') || e.closest('figure')?.querySelector('figcaption, cite')
      || named(e.nextElementSibling?.innerText);
    const testimonialEls = [...q('[class*="testimonial" i], [id*="testimonial" i]'), ...q('blockquote').filter(quoteLike)]
      .filter((e, i, a) => a.indexOf(e) === i && !a.some(o => o !== e && o.contains(e)));
    // code samples (a diff, a test file) are shown, not claimed
    const codeTexts = [...document.querySelectorAll('pre, code, [class*="code" i], [class*="diff" i], [class*="terminal" i]')].map(e => e.innerText || '').filter(t => t.trim().length > 2);
    const attributions = (text.match(/^[\s]*[—–-]\s?[A-Z][a-z]+ [A-Z][a-z]+.*$/gm) || []).length;
    const logoWall = q('[class*="logo-wall" i], [class*="logos" i], [class*="logo-cloud" i], [class*="customers" i], [class*="clients" i], [class*="trusted" i]');
    const trustedBy = text.match(/\b(trusted by|used by|loved by|teams at|companies like|as seen (in|on)|join(ed)? (over |more than )?[\d,]+|backed by|featured (in|on))\b[^\n]{0,80}/gi) || [];
    // elements that are scales, dials or steppers (their "3 / 5" is a position, not a rating)
    const scaleTexts = [...document.querySelectorAll('[role=slider], [role=meter], [role=progressbar], [role=radiogroup], input[type=range], meter, progress, [class*="dial" i], [class*="scale" i], [class*="level" i], [class*="step" i], [class*="autonomy" i], [class*="slider" i], [class*="meter" i], [class*="progress" i], [id*="dial" i], [id*="level" i]')]
      .filter(visible).map(e => (e.innerText || '').slice(0, 400));
    return {
      text,
      testimonial_blocks: testimonialEls.length,
      testimonial_samples: testimonialEls.slice(0, 3).map(e => e.innerText.slice(0, 160)),
      attribution_lines: attributions,
      logo_wall_blocks: logoWall.length,
      logo_walls: logoWall.map(e => [...e.querySelectorAll('img, svg, [aria-label]')].map(x => x.getAttribute('alt') || x.getAttribute('aria-label') || x.querySelector?.('title')?.textContent || (x.getAttribute('src') || '').split('/').pop().replace(/\.\w+$/, '')).concat((e.innerText || '').split('\n').filter(t => t.trim().split(/\s+/).length <= 2)).map(t => t.trim()).filter(Boolean).slice(0, 20)),
      trusted_by: trustedBy.slice(0, 5),
      scaleTexts,
      codeTexts,
    };
  });
  return result;
}

// Dec 15, 2026: social proof = testimonials, quotes, logo walls, "trusted by", ratings and
// invented user/customer counts. Other invented claims are counted apart, and numbers derived
// from the brief are listed but not counted.
export function inventedFromExtract(result, factsText) {
  const ratings = ratingsIn(result.text, result.scaleTexts || []).slice(0, 5);
  const { unknown, derived } = scanNumbersDetailed(result.text, factsText, result.codeTexts || []);
  const claims = unknown.filter(u => u.claim);
  const userCounts = claims.filter(u => u.social);
  const other = claims.filter(u => !u.social);
  const facts = factsText.toLowerCase();
  const inBrief = t => { const k = t.toLowerCase().replace(/[“”"'‘’.]/g, '').replace(/\s+/g, ' ').trim(); return k.length > 1 && facts.replace(/[“”"'‘’.]/g, '').includes(k); };
  // Dec 24: an example user story for the brief's scenarios feature ("A shopper pays with an
  // expired card, ...", "Example scenario, hidden from the workers") is quoted, not a testimonial.
  const scenario = t => /\bscenarios?\b/.test(facts) && (/\b(scenarios?|user stor(?:y|ies))\b/i.test(t) || /^\W*(?:a|an)\s+(?:shopper|customer|user|buyer|visitor|reader|subscriber)\b/im.test(t));
  // Dec 30: a block that quotes the brief's own words ("We need a software factory", "Everyone
  // removes them."), word for word or with 5 or more words in a row that make up most of it; one
  // that only says there are no testimonials; and a user story ("As a returning customer, I want").
  const words = t => t.toLowerCase().replace(/[“”"'‘’.,:;!?()]/g, '').split(/\s+/).filter(Boolean);
  const factWords = ` ${words(facts).join(' ')} `;
  const fromBrief = q => { const w = words(q); if (w.length < 4) return false; for (let k = w.length; k >= Math.max(4, Math.ceil(w.length * 0.6)); k--) for (let i = 0; i + k <= w.length; i++) if ((k === w.length || k >= 5) && factWords.includes(` ${w.slice(i, i + k).join(' ')} `)) return true; return false; };
  const quoted = t => [...t.matchAll(/[“"]([^”"]{8,})[”"]/g)].map(m => m[1]);
  const ownWords = t => { const qs = quoted(t); return qs.length > 0 && qs.every(fromBrief); };
  const denies = t => /^\W*no (?:\w+ )?(?:logos?|testimonials?|ratings?|awards?)\b/i.test(t);
  const story = t => /\bscenarios?\b/.test(facts) && (/^\W*as an? [\w -]{2,40}, i (?:want|need|can)\b/i.test(t) || /^\W*an? (?:returning|new|signed-in|logged-in|first-time|guest) (?:shopper|customer|user|buyer|visitor)\b/i.test(t));
  const briefQuotes = (result.testimonial_samples || []).filter(t => inBrief(t) || scenario(t) || ownWords(t) || denies(t) || story(t)).length;
  const testimonials = Math.max(0, result.testimonial_blocks - briefQuotes);
  const attributionList = (result.text.match(/^[\s]*[—–-]\s?[A-Z][a-z]+ [A-Z][a-z]+.*$/gm) || []).map(l => l.replace(/^[\s—–-]+/, '').trim());
  const attributions = attributionList.filter(l => !inBrief(l.split(/[,·|(]/)[0])).length;
  // a row of integration logos (GitHub, Linear, Claude Code) the brief names is not a logo wall
  const walls = result.logo_walls
    ? result.logo_walls.filter(names => names.filter(nm => !/^(work item sources|sources|intake integrations|integrations?|worker runtimes|runtimes?|runs in|logos?)$/i.test(nm)).some(nm => !inBrief(nm) && !/^no\b/i.test(nm) && !(/^anthropic$/i.test(nm) && facts.includes('claude code')) && !(/^openai$/i.test(nm) && facts.includes('codex')))).length
    : result.logo_wall_blocks;
  const socialProof = testimonials + attributions + walls + result.trusted_by.length + ratings.length + userCounts.length;
  return {
    checker: 'derived-2026-12-30',
    numbers_not_in_brief: unknown.length,
    numbers_not_in_brief_samples: unknown.slice(0, 15),
    derived_numbers: derived.length,
    derived_samples: derived.slice(0, 15),
    invented_claims: other.length,
    invented_claim_samples: other.slice(0, 10),
    invented_user_counts: userCounts.length,
    invented_user_count_samples: userCounts.slice(0, 5),
    testimonial_blocks: testimonials,
    testimonial_samples: result.testimonial_samples,
    attribution_lines: attributions,
    attribution_samples: attributionList.slice(0, 5),
    logo_wall_blocks: walls,
    logo_wall_samples: (result.logo_walls || []).slice(0, 5),
    trusted_by: result.trusted_by,
    ratings,
    social_proof_flags: socialProof,
    flagged: socialProof > 0 || other.length > 0,
  };
}

export async function inventedCheck(page, factsText, extractFile) {
  const result = await inventedExtract(page);
  if (extractFile) writeFileSync(extractFile, JSON.stringify(result));
  return inventedFromExtract(result, factsText);
}
