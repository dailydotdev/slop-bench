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
