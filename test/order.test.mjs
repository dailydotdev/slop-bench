import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orderQueue } from '../src/lib/order.mjs';

const cells = agent => ['no-skill', 'hallmark', 'impeccable'].flatMap(s => ['landing', 'pricing'].flatMap(b => [1, 2, 3].map(k => ({ agent, k, run_id: `${agent}__${s}__${b}__r${k}` }))));

test('queue goes run by run, shuffled with a seed, separately per agent', () => {
  const a = orderQueue(cells('claude-code'), 'claude-code', 42).map(c => c.run_id);
  assert.equal(a.length, 18);
  assert.deepEqual([...a].sort(), cells('claude-code').map(c => c.run_id).sort());
  assert.deepEqual(a.map(id => id.slice(-1)), [...'111111222222333333']);  // run-major
  assert.deepEqual(orderQueue(cells('claude-code'), 'claude-code', 42).map(c => c.run_id), a); // same seed, same order
  assert.notDeepEqual(orderQueue(cells('claude-code'), 'claude-code', 43).map(c => c.run_id), a);
  const codex = orderQueue(cells('codex'), 'codex', 42).map(c => c.run_id.replace('codex', 'claude-code'));
  assert.notDeepEqual(codex, a);                                              // its own shuffle per agent
  // input order doesn't matter (a resume rebuilds the queue from the same pages)
  assert.deepEqual(orderQueue(cells('claude-code').reverse(), 'claude-code', 42).map(c => c.run_id), a);
});
