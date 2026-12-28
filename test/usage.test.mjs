import { test } from 'node:test';
import assert from 'node:assert/strict';
import { perTurn, tokensFromModelUsage, totalsOf } from '../runner/usage.mjs';

test('tokens from modelUsage cover the whole session, and each resumed turn keeps its own share', () => {
  // Claude Code can send a second result after its first one (a background task ends): `usage` then holds
  // only the last message, modelUsage the whole session, subagents and helper models included.
  const turn = (resumed, cost_usd, u) => ({ resumed, cost_usd, ...tokensFromModelUsage(u) });
  const first = { m: { inputTokens: 121_894, outputTokens: 28_098, cacheReadInputTokens: 986_624, cacheCreationInputTokens: 0 } };
  const then = { m: { inputTokens: 130_000, outputTokens: 30_000, cacheReadInputTokens: 1_100_000, cacheCreationInputTokens: 0 }, helper: { inputTokens: 5, outputTokens: 7, cacheReadInputTokens: 0, cacheCreationInputTokens: 3 } };
  const turns = perTurn([turn(false, 1, first), turn(true, 3, then)], 'claude-code');
  assert.deepEqual(turns.map(t => [t.cost_usd, t.input_tokens, t.output_tokens, t.cache_read_tokens, t.cache_write_tokens]), [[1, 121_894, 28_098, 986_624, 0], [2, 8_111, 1_909, 113_376, 3]]);
  assert.equal(turns[1].reported.input_tokens, 130_005);
  assert.deepEqual(perTurn(turns, 'claude-code'), turns); // converting again changes nothing
  assert.equal(totalsOf(turns).output_tokens, 30_007);
});

test('turns recorded before modelUsage keep their own usage tokens', () => {
  const turns = perTurn([{ resumed: false, cost_usd: 1, input_tokens: 10, output_tokens: 5 }, { resumed: true, cost_usd: 3, input_tokens: 40, output_tokens: 20 }], 'claude-code');
  assert.deepEqual(turns.map(t => [t.cost_usd, t.input_tokens, t.output_tokens]), [[1, 10, 5], [2, 40, 20]]);
  assert.deepEqual(turns[1].reported, { cost_usd: 3 });
});
