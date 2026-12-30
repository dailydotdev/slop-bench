import { test } from 'node:test';
import assert from 'node:assert/strict';
import { costFromTokens, perTurn, sumResults, tokensFromModelUsage, totalsOf } from '../runner/usage.mjs';
import { loadBench } from '../src/lib/config.mjs';
import { authEnv } from '../src/lib/sandbox.mjs';

const price = { input: 2, output: 10, cache_read: 0.2, cache_write: 2 };
const usage = n => ({ m: { inputTokens: 100_000 * n, outputTokens: 50_000 * n, cacheReadInputTokens: 1_000_000 * n, cacheCreationInputTokens: 0 } });

test('cost from tokens, and each resumed turn keeps its own share', () => {
  assert.equal(costFromTokens(usage(1), price), 0.9);
  const turns = [{ resumed: false, cost_usd: costFromTokens(usage(1), price) }, { resumed: true, cost_usd: costFromTokens(usage(3), price) }];
  assert.deepEqual(perTurn(turns, 'claude-code').map(t => t.cost_usd), [0.9, 1.8]);
});

test('tokens from modelUsage cover the whole session, and each resumed turn keeps its own share', () => {
  // Claude Code can wake up after its first result (a background command ends) and send a second one:
  // `usage` then holds only the wake-up message, modelUsage the whole session (numbers of a real page).
  const turn = (resumed, u) => ({ resumed, cost_usd: costFromTokens(u, price), ...tokensFromModelUsage(u) });
  const first = { m: { inputTokens: 121_894, outputTokens: 28_098, cacheReadInputTokens: 986_624, cacheCreationInputTokens: 0 } };
  const then = { m: { inputTokens: 130_000, outputTokens: 30_000, cacheReadInputTokens: 1_100_000, cacheCreationInputTokens: 0 }, sub: { inputTokens: 5, outputTokens: 7, cacheReadInputTokens: 0, cacheCreationInputTokens: 3 } };
  const raw = [turn(false, first), turn(true, then)];
  assert.equal(raw[0].input_tokens, 121_894);
  const turns = perTurn(raw, 'claude-code');
  assert.deepEqual(turns.map(t => [t.input_tokens, t.output_tokens, t.cache_read_tokens, t.cache_write_tokens]), [[121_894, 28_098, 986_624, 0], [8_111, 1_909, 113_376, 3]]);
  assert.equal(turns[1].reported.input_tokens, 130_005);
  assert.deepEqual(perTurn(turns, 'claude-code'), turns); // converting again changes nothing
  const T = totalsOf(turns);
  assert.equal(T.output_tokens, 30_007);
  assert.equal(T.cost_usd, costFromTokens(then, price));
});

test('turns and working time add up over every result of one turn', () => {
  assert.deepEqual(sumResults([{ num_turns: 37, duration_ms: 643_149 }, { num_turns: 1, duration_ms: 8_134 }]), { num_turns: 38, duration_ms: 651_283 });
  assert.deepEqual(sumResults([{ num_turns: 4, duration_ms: 10 }]), { num_turns: 4, duration_ms: 10 });
});

test('turns recorded before modelUsage keep their own usage tokens', () => {
  const turns = perTurn([{ resumed: false, cost_usd: 1, input_tokens: 10, output_tokens: 5 }, { resumed: true, cost_usd: 3, input_tokens: 40, output_tokens: 20 }], 'claude-code');
  assert.deepEqual(turns.map(t => [t.cost_usd, t.input_tokens, t.output_tokens]), [[1, 10, 5], [2, 40, 20]]);
  assert.deepEqual(turns[1].reported, { cost_usd: 3 });
});

test('open-model variants get only the OpenRouter key, a pinned host and a price', () => {
  const bench = loadBench(), cc = bench.agents['claude-code'];
  process.env.OPENROUTER_API_KEY = 'or-key';
  process.env.CLAUDE_CODE_OAUTH_TOKEN = 'claude-token';
  for (const v of ['deepseek', 'glm', 'kimi']) {
    const agent = { ...cc, ...cc.variants[v] };
    assert.deepEqual(authEnv({ agents: { 'claude-code': agent } }, 'claude-code'), { ANTHROPIC_AUTH_TOKEN: 'or-key' });
    assert.equal(agent.env.ANTHROPIC_BASE_URL, 'https://openrouter.ai/api');
    assert.equal(JSON.parse(agent.env.CLAUDE_CODE_EXTRA_BODY).provider.allow_fallbacks, false);
    assert.ok(bench.pricing[agent.model].cost_from_tokens);
  }
  assert.deepEqual(authEnv(bench, 'claude-code').CLAUDE_CODE_OAUTH_TOKEN, 'claude-token');
});
