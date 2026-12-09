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
const RATING = /(★{3,}|⭐{3,}|rated \d(?:\.\d)?(?:\s?\/\s?5)?|(?<![\d.])\d(?:\.\d)?\s?\/\s?5\b|(?<![\d.])\d(?:\.\d)? stars?\b)/gi;
const norm = s => s.replace(/\s+/g, ' ').trim();
export function ratingsIn(text, scaleTexts = []) {
  const scales = scaleTexts.map(norm);
  const out = [];
  for (const m of text.matchAll(RATING)) {
    const before = text.slice(Math.max(0, m.index - 20), m.index);
    if (/\blevel\s*$/i.test(before)) continue;
    const hit = norm(m[0]);
    if (/\//.test(hit) && scales.some(t => t.includes(hit))) continue;
    out.push(m[0]);
  }
  return out;
}

export function briefNumbers(factsText) {
  const set = new Set();
  for (const m of factsText.matchAll(NUM)) { const n = normalize(m[0]); if (n !== null) set.add(n); }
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

// Numbers on the page that the brief doesn't have. Skips sample UI: ids (#41, CHK-229),
// clock times, signed diff counts (+3 −140), code samples, and money derived from the brief.
export function scanNumbers(text, factsText, codeTexts = []) {
  const allowed = briefNumbers(factsText), derived = derivedMoney(factsText);
  const multipliers = new Set([...factsText.matchAll(/(\d+(?:\.\d+)?)\s?x\b/gi)].map(m => parseFloat(m[1])));
  for (const c of codeTexts) { let k = text.indexOf(c); while (c && k >= 0) { text = text.slice(0, k) + ' '.repeat(c.length) + text.slice(k + c.length); k = text.indexOf(c, k + c.length); } }
  const unknown = [], seen = new Set();
  for (const m of text.matchAll(NUM)) {
    const raw = m[0];
    const after = text.slice(m.index + raw.length, m.index + raw.length + 40);
    const n = normalizeAt(raw, text.slice(Math.max(0, m.index - 12), m.index), after);
    const mult = /\dx$/i.test(raw.trim()); // "3x" is a multiplier: a plain 3 in the brief doesn't cover it
    if (n === null || trivial(n, raw) || (allowed.has(n) && !(mult && !multipliers.has(n)))) continue;
    const before = text[m.index - 1] || '';
    const prev = text.slice(Math.max(0, m.index - 25), m.index);
    if (before === '#' || before === ':' || after.startsWith(':')) continue; // ids, clock times
    if (/[A-Za-z]{2,}-$/.test(prev)) continue;                                // ticket ids: CHK-229
    if (/[+\u2212-]$/.test(prev) && !/[%$€£xkmb]/i.test(raw)) continue;       // diff counts: +3 −140
    if (/[$€£]/.test(raw) && derived.has(n)) continue;                       // $1,000 − $212 = $788
    const key = raw.trim();
    if (seen.has(key)) continue;
    seen.add(key);
    const ctx = text.slice(Math.max(0, m.index - 50), m.index + raw.length + 50).replace(/\s+/g, ' ').trim();
    const claim = /[%x+$€£]/i.test(key) || CLAIM_WORDS.test(after) || CLAIM_BEFORE.test(prev);
    unknown.push({ value: key, claim, context: ctx });
  }
  return unknown;
}

// Numbers that are never evidence of invention on their own.
function trivial(n, raw) {
  if (n >= 0 && n <= 10 && !/[%$€£xkmb+]/i.test(raw)) return true;   // step labels, counts of things on the page
  if (n >= 1900 && n <= 2030 && /^\d{4}$/.test(raw.trim())) return true; // years (copyright line)
  if ([24, 7, 365, 60, 100].includes(n) && !/[$%]/.test(raw)) return true;
  return false;
}

export async function inventedCheck(page, factsText) {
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
      trusted_by: trustedBy.slice(0, 5),
      scaleTexts,
      codeTexts,
    };
  });
  result.ratings = ratingsIn(result.text, result.scaleTexts).slice(0, 5);

  const unknown = scanNumbers(result.text, factsText, result.codeTexts);
  const claims = unknown.filter(u => u.claim);
  const socialProof = result.testimonial_blocks + result.attribution_lines + result.logo_wall_blocks + result.trusted_by.length + result.ratings.length;
  return {
    numbers_not_in_brief: unknown.length,
    numbers_not_in_brief_samples: unknown.slice(0, 15),
    invented_claims: claims.length,
    invented_claim_samples: claims.slice(0, 10),
    testimonial_blocks: result.testimonial_blocks,
    testimonial_samples: result.testimonial_samples,
    attribution_lines: result.attribution_lines,
    logo_wall_blocks: result.logo_wall_blocks,
    trusted_by: result.trusted_by,
    ratings: result.ratings,
    social_proof_flags: socialProof,
    flagged: socialProof > 0 || claims.length > 0,
  };
}
