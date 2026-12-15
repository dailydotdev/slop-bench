// Scores one built page. Runs on the host, after the sandbox is gone, against the
// page served from its ./site folder. Writes <run>/score.json and <run>/shots/*.png.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { AxeBuilder } from '@axe-core/playwright';
import { serveSite } from '../lib/serve.mjs';
import { inventedCheck, inventedExtract, inventedFromExtract } from './invented.mjs';
import { formsCheck } from './forms.mjs';
import { generatedImages } from './images.mjs';
import { styleFingerprint, dhash, embedImage, uniformity } from './style.mjs';
import { p } from '../lib/config.mjs';

let slopcop;
async function loadSlopCop() {
  if (slopcop) return slopcop;
  const base = p('vendor', 'design-slop-cop', 'src');
  if (!existsSync(base)) throw new Error('Slop Cop missing: run `npm run vendor` first');
  const { analyzePage } = await import(join(base, 'run.js'));
  const { buildDetectorSource } = await import(join(base, 'detector.js'));
  slopcop = { analyzePage, source: buildDetectorSource() };
  return slopcop;
}

export async function scoreRun({ runDir, brief, browser, bench }) {
  const site = join(runDir, 'work', 'site');
  const outFile = join(runDir, 'score.json');
  if (!existsSync(join(site, 'index.html'))) {
    const s = { built: false };
    writeFileSync(outFile, JSON.stringify(s, null, 2));
    return s;
  }
  const extra = {};
  for (const a of brief.assets || []) {
    const body = readFileSync(a.abs, 'utf8');
    extra['/' + basename(a.rel)] = body;
    if (basename(a.rel) === 'factory.json') extra['/api/factory'] = body;
  }
  const server = await serveSite(site, extra);
  const shotsDir = join(runDir, 'shots');
  mkdirSync(shotsDir, { recursive: true });
  const score = { built: true, url_note: 'served locally from work/site', brief_source: brief.source || 'current', shots: {}, layout: {}, console_errors: 0 };
  score.generated_images = generatedImages(runDir, brief);

  try {
    // 1. screenshots at each width + layout sanity (horizontal overflow = broken phone layout)
    for (const w of bench.capture.widths) {
      const ctx = await browser.newContext({ viewport: { width: w, height: bench.capture.height }, deviceScaleFactor: 1, colorScheme: 'light', locale: 'en-US' });
      const page = await ctx.newPage();
      page.on('console', m => { if (m.type() === 'error' && !/favicon\.ico$/.test(m.location()?.url || '')) score.console_errors++; });
      page.on('pageerror', () => { score.console_errors++; });
      await page.goto(server.url, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
      await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
      await page.evaluate(() => document.fonts?.ready).catch(() => {});
      // scroll through once so lazy content and scroll animations settle, then back to top
      await page.evaluate(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 700) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 40)); } window.scrollTo(0, 0); }).catch(() => {});
      await page.waitForTimeout(400);
      const m = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, height: document.documentElement.scrollHeight })).catch(() => ({}));
      score.layout[w] = { overflow_px: Math.max(0, (m.scrollWidth || 0) - (m.innerWidth || w)), height: m.height };
      const file = join(shotsDir, `${w}.png`);
      const h = Math.min(m.height || bench.capture.height, 12000);
      await page.screenshot({ path: file, fullPage: h <= 12000, clip: h > 12000 ? { x: 0, y: 0, width: w, height: 12000 } : undefined }).catch(() => {});
      await page.screenshot({ path: join(shotsDir, `${w}-fold.png`) }).catch(() => {});
      score.shots[w] = `shots/${w}.png`;
      await ctx.close();
    }
    score.layout.phone_overflow = score.layout[bench.capture.widths[0]]?.overflow_px > 4;

    // 2. Design Slop Cop (neutral, 14 patterns, 0-100; higher = more slop)
    const sc = await loadSlopCop();
    const r = await sc.analyzePage(browser, server.url, sc.source, { screenshotDir: join(tmpdir(), 'tpt-slopcop', basename(runDir)) });
    score.slopcop = r.error ? { error: r.error } : {
      score: r.score, tier: r.tierLabel || r.tier, flagged: r.patternsFlagged, total: r.patternsTotal,
      patterns: (r.patterns || []).filter(x => x.triggered).map(x => x.id),
      // Why each pattern fired, as Slop Cop reports it, so a person can audit a tell.
      evidence: Object.fromEntries((r.patterns || []).filter(x => x.triggered).map(x => [x.id, x.evidence ?? null])),
    };

    // 3. axe-core accessibility + 4. invented content, at desktop width
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(server.url, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
    try {
      const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
      const by = { critical: 0, serious: 0, moderate: 0, minor: 0 };
      for (const v of axe.violations) by[v.impact] = (by[v.impact] || 0) + 1;
      score.axe = { violations: axe.violations.length, nodes: axe.violations.reduce((n, v) => n + v.nodes.length, 0), by_impact: by, rules: axe.violations.map(v => v.id) };
    } catch (e) { score.axe = { error: String(e.message || e) }; }
    score.invented = await inventedCheck(page, brief.factsText, join(runDir, 'page-extract.json')).catch(e => ({ error: String(e.message || e) }));

    // 5. style fingerprint for the sameness score (before the form check changes the page)
    score.style = await styleFingerprint(page).catch(e => ({ error: String(e.message || e) }));
    const fold = join(shotsDir, '1440-fold.png');
    if (existsSync(fold) && !score.style.error) {
      score.style.dhash = await dhash(page, fold).catch(() => null);
      score.first_screen_uniform = await uniformity(page, fold).catch(() => null);
      score.style.embedding = await embedImage(fold, join(shotsDir, 'embed.json'));
    }

    // 6. forms and required links
    score.forms = await formsCheck(page, server.url, server.received, brief).catch(e => ({ error: String(e.message || e) }));
    await ctx.close();
  } finally {
    await server.close();
  }
  writeFileSync(outFile, JSON.stringify(score, null, 2));
  return score;
}

// Claims-only rescore (Dec 15, 2026): reloads the page at desktop width like scoreRun does for
// the invented check, saves what it reads to page-extract.json, and replaces score.invented.
// Everything else in score.json is kept. The first time, the earlier result is kept as
// score.invented_legacy. With offline: true it reuses page-extract.json and opens no browser.
export async function rescoreInvented({ runDir, brief, browser, offline }) {
  const outFile = join(runDir, 'score.json');
  const score = JSON.parse(readFileSync(outFile, 'utf8'));
  if (!score.built) return score;
  const extractFile = join(runDir, 'page-extract.json');
  let extract;
  if (offline && existsSync(extractFile)) extract = JSON.parse(readFileSync(extractFile, 'utf8'));
  else {
    const extra = {};
    for (const a of brief.assets || []) {
      const body = readFileSync(a.abs, 'utf8');
      extra['/' + basename(a.rel)] = body;
      if (basename(a.rel) === 'factory.json') extra['/api/factory'] = body;
    }
    const server = await serveSite(join(runDir, 'work', 'site'), extra);
    try {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      await page.goto(server.url, { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
      await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
      extract = await inventedExtract(page);
      writeFileSync(extractFile, JSON.stringify(extract));
      await ctx.close();
    } finally { await server.close(); }
  }
  if (!score.invented_legacy && score.invented && score.invented.checker !== 'derived-2026-12-15') score.invented_legacy = score.invented;
  score.invented = inventedFromExtract(extract, brief.factsText);
  writeFileSync(outFile, JSON.stringify(score, null, 2));
  return score;
}
