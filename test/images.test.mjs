import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { imageGenCalls, generatedImages } from '../src/score/images.mjs';

const cmd = c => JSON.stringify({ type: 'item.completed', item: { id: 'item_6', type: 'command_execution', command: c } });

test('named generated files count once each', () => {
  const t = [cmd("cp ~/.codex/generated_images/01a2/exec-1.png site/a.png"), cmd("ls ~/.codex/generated_images/01a2/exec-1.png ~/.codex/generated_images/01a2/exec-2.png")].join('\n');
  assert.equal(imageGenCalls(t), 2);
});

test('a glob copy from generated_images (GPT-6.3 Astra) counts as an image', () => {
  assert.equal(imageGenCalls(cmd('mkdir site; cp ~/.codex/generated_images/*/*.png site/factory.png')), 1);
  assert.equal(imageGenCalls(cmd('cp ~/.codex/generated_images/*/exec-c254*.png site/hero.png')), 1);
});

test('naming a generator session folder counts; listing the empty root does not', () => {
  assert.equal(imageGenCalls(cmd('file /home/bench/.codex/generated_images/01a26508-327a-7ac2-8529-2c6477d0788c/*.png')), 1);
  assert.equal(imageGenCalls(cmd('ls -lh /home/bench/.codex/generated_images/01a25f51-161a-74c3-a7d7-6ed707f239a1')), 1);
  assert.equal(imageGenCalls(cmd('ls ~/.codex/generated_images 2>/dev/null')), 0);
});

test('image_gen items count, with or without a space after the colon', () => {
  assert.equal(imageGenCalls('{"type":"image_gen_call"}\n{"type": "image_generation"}'), 2);
});

test('pixel art drawn with a script is not the image generator', () => {
  assert.equal(imageGenCalls(cmd("python3 /tmp/art.py; ls site/factory.png")), 0);
});

test('the driver\'s generated_images listing counts', () => {
  const d = mkdtempSync(join(tmpdir(), 'img-'));
  mkdirSync(join(d, 'out')); mkdirSync(join(d, 'work', 'site'), { recursive: true });
  writeFileSync(join(d, 'out', 'turn-1.jsonl'), cmd('cp "$(ls -t $IMGDIR | head -1)" site/hero.png'));
  writeFileSync(join(d, 'out', 'driver.json'), JSON.stringify({ codex_generated_images: [{ path: 'a/exec-1.png', bytes: 1e6 }, { path: 'a/exec-2.png', bytes: 1e6 }] }));
  writeFileSync(join(d, 'work', 'site', 'hero.png'), Buffer.alloc(8000, 1));
  const r = generatedImages(d, { assets: [] });
  assert.equal(r.count, 2); assert.equal(r.via, 'image_gen'); assert.equal(r.files.length, 1);
});
