// node --test test/  (no browser needed)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAt, ratingsIn, briefNumbers } from '../src/score/invented.mjs';

test('"12m" after an hours figure is minutes (e2e-codex-1 landing/pricing)', () => {
  const text = 'Median time from intake to merge 3h 12m Kill switch presses 412';
  const i = text.indexOf('12m');
  assert.equal(normalizeAt('12m', text.slice(i - 12, i), text.slice(i + 3)), 12);
  assert.ok(briefNumbers('- Median time from work item to merged pull request: 3 hours 12 minutes.').has(12));
  assert.equal(normalizeAt('12 m', 'took 3 hrs ', ''), 12);
  assert.equal(normalizeAt('45m', 'about ', ' min'), 45);
});

test('"12m" on its own is still 12 million', () => {
  assert.equal(normalizeAt('12m', 'we raised $', ' in seed'), 12e6);
  assert.equal(normalizeAt('1.8M', 'over ', ' developers'), 1.8e6);
});

test('"Level 3 / 5" on a dial is not a rating (e2e-codex-1 pricing)', () => {
  const text = 'Autonomy dial acme-checkout\nLevel\n3\n/ 5\n0\n1\n2\n3\n4\n5\nRead every diff';
  assert.deepEqual(ratingsIn('Level 3 / 5 Read every diff'), []);
  assert.deepEqual(ratingsIn(text, ['Level\n3\n/ 5\n0\n1\n2']), []);
  assert.deepEqual(ratingsIn('autonomy LEVEL 4/5'), []);
});

test('real ratings still count', () => {
  assert.equal(ratingsIn('Rated 4.9 / 5 by teams').length, 1);
  assert.equal(ratingsIn('Customers give us 4.8/5 on G2').length, 1);
  assert.equal(ratingsIn('★★★★★ "Best tool ever"').length, 1);
  assert.equal(ratingsIn('4.7 stars on the App Store').length, 1);
});

import { readFileSync } from 'node:fs';
import { scanNumbers } from '../src/score/invented.mjs';
const landing = readFileSync(new URL('../briefs/landing.md', import.meta.url), 'utf8');
const claims = (text, code) => scanNumbers(text, landing, code).filter(u => u.claim).map(u => u.value);

test('smoke-1 Claude false positives are not claims', () => {
  // $1,000 suggested − $212 burn rate (both in the brief)
  assert.deepEqual(claims('$212 per engineer per day $1,000 suggested $788 a day behind the industry\'s suggestion.'), []);
  // a ticket id and a diff count in a demo panel
  assert.deepEqual(claims('OUT OFF SHIFT NO. 06 CHK-229 Merged: drop the legacy coupon endpoint'), []);
  assert.deepEqual(claims('Merged W4 Worker 4 Remove unused tax helper · −140 Merged W1 Worker 1 Cart badge off by one · +3 −2'), []);
  // a code sample
  const code = 'it("takes 10% off with SAVE10", () => {';
  assert.deepEqual(claims(`so it passes. ${code} const cart`, [code]), []);
});

test('real invented claims still count', () => {
  assert.deepEqual(claims('Teams ship 3x faster with YASF.'), ['3x']);
  assert.deepEqual(claims('Saves $4,500 per engineer every month.'), ['$4,500']);
  assert.deepEqual(claims('Cut review time by 45%.'), ['45%']);
  assert.deepEqual(claims('$1,000 suggested. Our customers save $350 a day.'), ['$350']);
});

test('e2e-2 Hallmark landing: invented sample-panel figures are still caught', () => {
  assert.deepEqual(claims('82 satisfied, probably Comprehension debt 41% of example-repo The share no human has read. The burn rate $180 $0 $1,000 suggested Per engineer per day.'), ['41%', '$180']);
});
