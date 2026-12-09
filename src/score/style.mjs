// Style fingerprint of one page, for the sameness score. Read from computed styles at
// desktop width, so it says *why* two pages look alike: same fonts, same colors, same
// radius, same section order. Plus a 64-bit dHash of the first-screen screenshot and,
// when available, a local image embedding (DINOv2, CPU). No model calls to Claude.

import { readFileSync, writeFileSync } from 'node:fs';

export async function styleFingerprint(page) {
  return page.evaluate(() => {
    const vis = el => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity !== 0; };
    const firstFamily = f => (f || '').split(',')[0].trim().replace(/^["']|["']$/g, '');
    // Any CSS color (rgb, oklch, lab, color(), named) -> sRGB via a 1x1 canvas.
    const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
    const parse = c => {
      if (!c || c === 'transparent') return null;
      cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = cx.getImageData(0, 0, 1, 1).data;
      return { r, g, b, a: a / 255 };
    };
    const hex = c => c && '#' + [c.r, c.g, c.b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
    const lum = c => { if (!c) return null; const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
    const opaqueBg = el => { for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0.5) return c; } return { r: 255, g: 255, b: 255, a: 1 }; };
    const mode = arr => { const m = new Map(); for (const v of arr) m.set(v, (m.get(v) || 0) + 1); let best = null, n = 0; for (const [k, c] of m) if (c > n) { best = k; n = c; } return best; };

    // fonts
    const h1 = [...document.querySelectorAll('h1')].find(vis) || null;
    const textEls = [...document.querySelectorAll('p, li')].filter(e => vis(e) && e.textContent.trim().length > 30);
    const bodyEl = textEls[0] || document.body;
    const h1cs = h1 && getComputedStyle(h1), bcs = getComputedStyle(bodyEl);

    // page background: the most common opaque background behind a grid of first-screen points
    const bgs = [];
    for (let x = 0.1; x < 1; x += 0.2) for (let y = 0.1; y < 1; y += 0.2) {
      const el = document.elementFromPoint(innerWidth * x, innerHeight * y);
      if (el) bgs.push(hex(opaqueBg(el)));
    }
    const bgHex = mode(bgs) || '#ffffff';
    const bg = parse(`rgb(${parseInt(bgHex.slice(1, 3), 16)},${parseInt(bgHex.slice(3, 5), 16)},${parseInt(bgHex.slice(5, 7), 16)})`);
    const text = parse(bcs.color);

    // accent: background of the main call to action (largest visible button-like element
    // whose background differs from the page; first screen preferred)
    const btns = [...document.querySelectorAll('button, a, input[type=submit], [role=button]')].filter(vis).map(el => {
      const c = parse(getComputedStyle(el).backgroundColor); const r = el.getBoundingClientRect();
      return { el, c, area: r.width * r.height, top: r.top };
    }).filter(b => b.c && b.c.a > 0.5 && hex(b.c) !== bgHex && b.area > 600 && b.area < 60000);
    // prefer a saturated color (the brand accent), then the first screen, then size
    const chroma = c => (Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b)) / 255;
    const rank = b => (chroma(b.c) > 0.15 ? 2 : 0) + (b.top < innerHeight ? 1 : 0);
    btns.sort((a, b) => rank(b) - rank(a) || b.area - a.area);
    const accent = btns[0]?.c || null;

    // radius: most common top-left radius of filled buttons, and of card-like boxes
    const btnRadii = btns.map(b => Math.min(48, Math.round(parseFloat(getComputedStyle(b.el).borderTopLeftRadius) || 0)));
    const radii = [];
    for (const el of document.querySelectorAll('div, section, article, aside')) {
      const r = el.getBoundingClientRect(); if (r.width < 150 || r.height < 80 || r.width > innerWidth * 0.95) continue;
      const cs = getComputedStyle(el); const c = parse(cs.backgroundColor);
      const boxed = parseFloat(cs.borderTopWidth) > 0 || cs.boxShadow !== 'none' || (c && c.a > 0.5 && hex(c) !== bgHex);
      if (boxed) radii.push(Math.min(48, Math.round(parseFloat(cs.borderTopLeftRadius) || 0)));
    }
    const radius = btnRadii.length ? mode(btnRadii) : null;
    const cardRadius = radii.length ? mode(radii) : null;

    // content width: median width of the nearest narrower-than-viewport container of headings and text
    const widths = [];
    for (const el of [h1, ...document.querySelectorAll('h2, p')].filter(e => e && vis(e)).slice(0, 60)) {
      for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) { const w = e.getBoundingClientRect().width; if (w < innerWidth - 2) { widths.push(Math.round(w)); break; } }
    }
    widths.sort((a, b) => a - b);
    const contentWidth = widths.length ? widths[widths.length >> 1] : innerWidth;

    // sections: top-level blocks in order, labeled from their heading and contents
    let root = document.querySelector('main') || document.body;
    while (root.children.length === 1 && root.firstElementChild.children.length) root = root.firstElementChild;
    const blocks = [];
    const collect = el => {
      for (const c of el.children) {
        if (!vis(c) || c.getBoundingClientRect().height < 40 || ['SCRIPT', 'STYLE', 'TEMPLATE'].includes(c.tagName)) continue;
        if (c.tagName === 'MAIN') { collect(c); continue; }
        blocks.push(c);
      }
    };
    collect(root);
    if (root !== document.body) for (const c of document.body.children) if (['HEADER', 'FOOTER', 'NAV'].includes(c.tagName) && vis(c) && !blocks.includes(c)) blocks[c.tagName === 'FOOTER' ? 'push' : 'unshift'](c);
    const label = (el, i) => {
      const tag = el.tagName;
      const head = (el.querySelector('h1, h2, h3')?.textContent || '').toLowerCase();
      const all = (el.textContent || '').toLowerCase().slice(0, 2000);
      if (tag === 'FOOTER' || /©|copyright/.test(all) && i >= blocks.length - 2) return 'footer';
      if (tag === 'NAV' || (tag === 'HEADER' && !el.querySelector('h1'))) return 'nav';
      if (el.querySelector('h1') || (i <= 1 && !head && el.querySelector('form'))) return 'hero';
      if (/faq|frequently|question/.test(head) || el.querySelectorAll('details').length >= 3) return 'faq';
      if (/pric|plan|cost/.test(head) || /\$\d+\s*(\/|per)\s*(mo|month|year)/.test(all)) return 'pricing';
      if (/how it works|steps?\b|in \d+ steps|getting started/.test(head)) return 'steps';
      if (el.querySelector('table')) return 'table';
      if (el.querySelector('form')) return 'form';
      if (/feature|what you get|everything|why |capabilit|built for/.test(head)) return 'features';
      if (/get started|start|sign up|ready|try /.test(head)) return 'cta';
      return 'other';
    };
    const sections = blocks.map(label);

    return {
      h1_font: h1cs ? firstFamily(h1cs.fontFamily) : null,
      h1_size: h1cs ? Math.round(parseFloat(h1cs.fontSize)) : null,
      body_font: firstFamily(bcs.fontFamily),
      body_size: Math.round(parseFloat(bcs.fontSize)),
      background: bgHex, background_luminance: +lum(bg).toFixed(3),
      text: hex(text), text_luminance: text ? +lum(text).toFixed(3) : null,
      dark: lum(bg) < 0.2,
      accent: accent ? hex(accent) : null,
      radius, card_radius: cardRadius, content_width: contentWidth,
      sections,
      h1: h1 ? h1.textContent.trim().replace(/\s+/g, ' ').slice(0, 200) : null,
      h2: [...document.querySelectorAll('h2')].filter(vis).map(e => e.textContent.trim().replace(/\s+/g, ' ').slice(0, 120)).slice(0, 20),
    };
  });
}

// 64-bit difference hash of a PNG, computed in the browser on a 9x8 canvas.
export async function dhash(page, pngPath) {
  const b64 = readFileSync(pngPath).toString('base64');
  return page.evaluate(async src => {
    const img = new Image(); img.src = src; await img.decode();
    const c = document.createElement('canvas'); c.width = 9; c.height = 8;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0, 9, 8);
    const d = g.getImageData(0, 0, 9, 8).data;
    const gray = (x, y) => { const i = (y * 9 + x) * 4; return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; };
    let bits = '';
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += gray(x, y) > gray(x + 1, y) ? '1' : '0';
    return BigInt('0b' + bits).toString(16).padStart(16, '0');
  }, `data:image/png;base64,${b64}`);
}

// Share of the screenshot covered by its single most common color (coarse buckets).
// Near 1 = a blank or near-blank first screen.
export async function uniformity(page, pngPath) {
  const b64 = readFileSync(pngPath).toString('base64');
  return page.evaluate(async src => {
    const img = new Image(); img.src = src; await img.decode();
    const c = document.createElement('canvas'); c.width = 96; c.height = 60;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0, 96, 60);
    const d = g.getImageData(0, 0, 96, 60).data, n = {};
    for (let i = 0; i < d.length; i += 4) { const k = (d[i] >> 4) + '.' + (d[i + 1] >> 4) + '.' + (d[i + 2] >> 4); n[k] = (n[k] || 0) + 1; }
    return +(Math.max(...Object.values(n)) / (96 * 60)).toFixed(3);
  }, `data:image/png;base64,${b64}`);
}

// Local image embedding (DINOv2-small CLS vector). Optional: if the package or model is
// missing, returns null and the sameness score uses the other parts.
let extractor;
export async function embedImage(pngPath, outFile) {
  try {
    if (extractor === undefined) {
      const { pipeline } = await import('@huggingface/transformers');
      extractor = await pipeline('image-feature-extraction', 'Xenova/dinov2-small', { dtype: 'fp32' });
    }
    if (!extractor) return null;
    const { RawImage } = await import('@huggingface/transformers');
    const out = await extractor(await RawImage.read(pngPath));
    const d = out.dims[out.dims.length - 1];
    const vec = Array.from(out.data.slice(0, d), v => +v.toFixed(5));
    writeFileSync(outFile, JSON.stringify({ model: 'Xenova/dinov2-small', vector: vec }));
    return { model: 'Xenova/dinov2-small', dims: d, file: 'shots/embed.json' };
  } catch (e) {
    extractor = extractor || null;
    return { error: String(e.message || e).slice(0, 200) };
  }
}
