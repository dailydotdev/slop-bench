// Generated-image check. Both agents run as shipped: Codex has a built-in image generator
// (its ImageGen skill and image_gen tool, which save to ~/.codex/generated_images/), Claude
// Code has none. Each page records:
//   count          images the agent's image generator made in this run (from its transcript)
//   via            'image_gen' when that happened, 'other' when the page only has raster
//                  images the agent made some other way (a script, a download), else null
//   files          raster images in ./site that the brief didn't supply (path, bytes)
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { createHash } from 'node:crypto';

const RASTER = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif']);
const sha = b => createHash('sha256').update(b).digest('hex');

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const f = join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') walk(f, out); }
    else out.push(f);
  }
  return out;
}

// Image-generator outputs named in a transcript (Codex JSONL; any agent's text works). Codex
// emits no item for an image_gen call in `codex exec --json`, so this counts the generated files
// the agent names. GPT-6.3 Astra copies them with a glob (`cp ~/.codex/generated_images/*/*.png
// site/factory.png`) or names only the session folder: that counts as at least one image.
export function imageGenCalls(text) {
  const files = new Set(text.match(/\.codex\/generated_images\/[\w./-]+?\.(?:png|jpe?g|webp)/g) || []);
  const items = (text.match(/"type":\s*"image_gen(?:eration)?(?:_call)?"/g) || []).length;
  // A glob or a generator session folder (generated_images/<id>/) also shows a run of the generator.
  const glob = /\.codex\/generated_images\/(?:[\w./-]*\*|[0-9a-f]{8}-[0-9a-f-]{8,})/.test(text);
  return Math.max(files.size, items, glob ? 1 : 0);
}

export function generatedImages(runDir, brief) {
  const site = join(runDir, 'work', 'site');
  const supplied = new Set((brief.assets || []).filter(a => existsSync(a.abs)).map(a => sha(readFileSync(a.abs))));
  const files = existsSync(site) ? walk(site)
    .filter(f => RASTER.has(extname(f).toLowerCase()))
    .map(f => ({ f, bytes: statSync(f).size }))
    .filter(({ f, bytes }) => bytes >= 4096 && !supplied.has(sha(readFileSync(f)))) // icons and favicons aside
    .map(({ f, bytes }) => ({ path: relative(site, f), bytes })) : [];
  const out = join(runDir, 'out');
  const transcript = existsSync(out) ? readdirSync(out).filter(f => /^turn-\d+\.jsonl$/.test(f)).map(f => readFileSync(join(out, f), 'utf8')).join('\n') : '';
  // The driver lists ~/.codex/generated_images at the end of a run (pages built from Dec 13 on).
  let listed = 0; try { listed = (JSON.parse(readFileSync(join(out, 'driver.json'), 'utf8')).codex_generated_images || []).length; } catch {}
  const count = Math.max(imageGenCalls(transcript), listed);
  return { count, via: count ? 'image_gen' : files.length ? 'other' : null, files };
}
