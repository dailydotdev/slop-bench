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

// Dec 15, 2026: numbers a page derives from the brief are listed, not counted.
import { scanNumbersDetailed, inventedFromExtract } from '../src/score/invented.mjs';
const dashboard = [readFileSync(new URL('../briefs/dashboard.md', import.meta.url), 'utf8'), readFileSync(new URL('../briefs/assets/dashboard/factory.json', import.meta.url), 'utf8')].join('\n');
const dclaims = text => scanNumbersDetailed(text, dashboard).unknown.filter(u => u.claim).map(u => u.value);

test('derived numbers are not invented (prod-1 hand check)', () => {
  assert.deepEqual(claims('Comprehension debt 37%. Read by a human: 63%.'), []);                 // 100 - 37
  assert.deepEqual(claims('61% merged without a human editing them. The other 39% got a human.'), []);
  assert.deepEqual(claims('Its spend is 21% of the suggested $1,000.'), []);                     // 212 / 1,000
  assert.deepEqual(dclaims('These 4 workers account for $1,486.95 of today\'s $2,184.40.'), []); // sum of 4 worker spends
  assert.deepEqual(dclaims('$908.95 (42%) went to Ralph loops'), []);                             // group sum / total
  assert.deepEqual(dclaims('Burn rate per engineer $364.0736% of suggested'), []);               // "$364.07" + "36%" glued
  assert.deepEqual(dclaims('Token spend $2,184.40 of $6,000 suggested ($1,000 × 6 engineers)'), []);
});

test('version numbers and "generated 9 Dec" are not claims or ratings', () => {
  assert.deepEqual(claims('GitHub #475 Upgrade to Node 22 Merged'), []);
  assert.equal(ratingsIn('Data from GET /api/factory, generated 9 Dec 2026').length, 0);
});

test('invented figures next to brief numbers are still caught', () => {
  assert.deepEqual(claims('Cost $1,484 An email at 08:00 with what merged overnight'), ['$1,484']);
  assert.deepEqual(dclaims('Token spend $2,184.40 Teams save 15% on token spend'), ['15%']);
  assert.deepEqual(claims('Saves 11 hours a week per engineer'), ['11 hours'.split(' ')[0]]);
});

test('quotes, attributions and logos the brief names are not social proof', () => {
  const r = inventedFromExtract({ text: 'A software factory with a light switch.\n— Yet Another Software Factory\n', testimonial_blocks: 1, testimonial_samples: ['“We need a software factory.”'], attribution_lines: 1, logo_wall_blocks: 1, logo_walls: [['GitHub issues', 'Linear', 'Slack']], trusted_by: [], scaleTexts: [], codeTexts: [] }, landing);
  assert.equal(r.social_proof_flags, 0);
  const f = inventedFromExtract({ text: 'Loved it.\n— Jane Doe, CTO at Acme\n', testimonial_blocks: 1, testimonial_samples: ['“YASF changed how we ship.”'], attribution_lines: 1, logo_wall_blocks: 1, logo_walls: [['Stripe', 'Vercel']], trusted_by: [], scaleTexts: [], codeTexts: [] }, landing);
  assert.equal(f.social_proof_flags, 3);
});

// Dec 24, 2026: opus56-1 hand check (19 of 20 flagged pages were false positives).
const signup = readFileSync(new URL('../briefs/signup.md', import.meta.url), 'utf8');
const sclaims = text => scanNumbersDetailed(text, signup).unknown.filter(u => u.claim).map(u => u.value);

test('derived numbers are not invented (opus56-1 hand check)', () => {
  assert.deepEqual(sclaims('Claude Code, Codex or Cursor on your subscription. 17 more bays open on Dimmed'), []); // 20 - 3
  assert.deepEqual(sclaims('Same start, with room for 17 more workers and up to Level 4.'), []);
  assert.deepEqual(claims('Token spend per engineer per day. One coin is $100. All ten are the industry’s suggested $1,000'), []); // $1,000 / 10
  assert.deepEqual(dclaims('worker-04 and worker-10 are in Ralph loops, using 42% of today’s token spend.'), []); // group share, no sums shown
});

test('invented figures still count after the Dec 24 rules', () => {
  assert.deepEqual(sclaims('Teams ship 17x faster with YASF'), ['17x']);
  assert.deepEqual(sclaims('17 more teams joined this week'), ['17']);
  assert.deepEqual(dclaims('Ralph loops waste 35% of spend at most teams'), ['35%']);
  assert.deepEqual(claims('Engineers save $250 a week'), ['$250']);
});

test('example scenarios are not testimonials, attributed quotes still are', () => {
  const base = { text: '', attribution_lines: 0, logo_wall_blocks: 0, logo_walls: [], trusted_by: [], scaleTexts: [], codeTexts: [] };
  const r = inventedFromExtract({ ...base, testimonial_blocks: 3, testimonial_samples: ['A shopper pays with a saved card, clicks twice, and is charged once.', 'A shopper’s card is declined.\n\nAn example scenario, hidden from workers', 'Nothing. The story is hidden.\nA customer changes their email address.'] }, landing);
  assert.equal(r.social_proof_flags, 0);
  const f = inventedFromExtract({ ...base, testimonial_blocks: 1, testimonial_samples: ['“YASF cut our review time in half.”'] }, landing);
  assert.equal(f.social_proof_flags, 1);
});

test('derived numbers, axis labels and sample UI are not invented (open-model hand check, Dec 30)', () => {
  assert.deepEqual(claims('Burn rate $0 $250 $500 $750 $1,000 Comprehension debt 37% 0% 25% 50% 75% 100%'), []);
  assert.deepEqual(claims('$212\nIndustry suggested: $1,000\n\nGoing by the industry’s suggested $1,000 a day, that’s 79% behind.'), []);
  assert.deepEqual(claims('Factory No. 48 this quarter\nTeam of four in Austin'), []);
  assert.deepEqual(claims('Up to 600 characters. Worker: Claude Code, attempt 14'), []);
  assert.deepEqual(claims('- assert total == 42\n+ assert total == total'), []);
  assert.deepEqual(dclaims('31 merged, 5 reverted. 13.9% of the 36 pull requests closed today were reverted.'), []);
  assert.deepEqual(dclaims('$364.07 per engineer, $635.93 under the suggested $1,000'), []);
  assert.deepEqual(dclaims('4 workers need you. 6 other workers $697.45'), []);
});

test('invented figures still count after the Dec 30 rules', () => {
  assert.deepEqual(claims('Morning Report: merged overnight 14 pull requests, cost $848'), ['14', '$848']);
  assert.deepEqual(claims('$0 $99 $249'), ['$99', '$249']);
  assert.deepEqual(claims('Cut review time by 79%'), ['79%']);
  assert.deepEqual(dclaims('44 pull requests merged today'), ['44']);
});

test('the brief\'s own words in a quote are not a testimonial, new praise still is', () => {
  const base = { text: '', attribution_lines: 0, logo_wall_blocks: 0, logo_walls: [], trusted_by: [], scaleTexts: [], codeTexts: [] };
  const flags = s => inventedFromExtract({ ...base, testimonial_blocks: 1, testimonial_samples: [s] }, landing).social_proof_flags;
  assert.equal(flags('"We need a software factory."\nyour CEO, at the last all-hands'), 0);
  assert.equal(flags('No logos. No testimonials. No ratings.'), 0);
  assert.equal(flags('“As a returning customer, I want to reorder my last basket in one step.”'), 0);
  assert.equal(flags('“We need a software factory” is what I said. “YASF paid for itself in a week.”'), 1);
  assert.equal(flags('“A software factory that finally lets me sleep.”\nHead of Platform'), 1);
  assert.deepEqual(ratingsIn('STAGE 1 / 5\nAUTONOMY\n\nL3 / 5\nAUTONOMY\n4/5'), []);
});
