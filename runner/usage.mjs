// Per-turn usage from what the CLIs report on a resumed session.
//
// When a page takes more than one turn, the harness resumes the agent's session
// (`claude -p --resume`, `codex exec resume`). On a resumed session both CLIs report running
// totals for the whole session, not for the turn:
//   - Claude Code: `total_cost_usd` in the result event is the session's cost so far. Its
//     `modelUsage` tokens are too; its `usage` tokens are not (see tokensFromModelUsage).
//   - Codex: `turn.completed.usage` is the session's token usage so far (it equals
//     `total_token_usage` in the session log; checked on 0.172.0 and 0.177.3).
// Until Dec 15, 2026 the harness added those running totals up, which counted every earlier
// turn again. perTurn() turns them back into each turn's own share.
//
// A turn that reported nothing (cut off) is skipped as a baseline, so its usage lands in the
// next turn that reports. If a running total ever goes down, the CLI reported per turn after
// all, and the value is kept as is.

const TOKEN_KEYS = ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens', 'reasoning_tokens'];
// Which reported values are session running totals, per agent (plus the tokens of a turn whose
// tokens come from modelUsage, see tokensFromModelUsage).
export const CUMULATIVE = { 'claude-code': ['cost_usd'], codex: TOKEN_KEYS, mock: [] };

// Session cost so far from Claude Code's modelUsage (tokens per model, subagents included), for a
// model it has no price for: its own total_cost_usd is a guess then. A running total on a resumed
// session, like total_cost_usd. price: $ per million tokens.
export function costFromTokens(modelUsage, price) {
  let usd = 0;
  for (const u of Object.values(modelUsage || {}))
    usd += (u.inputTokens || 0) * price.input + (u.outputTokens || 0) * price.output + (u.cacheReadInputTokens || 0) * price.cache_read + (u.cacheCreationInputTokens || 0) * price.cache_write;
  return round('cost_usd', usd / 1e6);
}

// Tokens of the whole Claude Code session, from the last result event's modelUsage. Its `usage` leaves
// out subagents, helper models and any earlier result of the same turn (Claude Code sends another one
// when a background task ends). `tokens_from` marks them as running totals, like total_cost_usd.
export function tokensFromModelUsage(modelUsage) {
  const sum = k => Object.values(modelUsage || {}).reduce((a, u) => a + (u[k] || 0), 0);
  return { input_tokens: sum('inputTokens'), output_tokens: sum('outputTokens'), cache_read_tokens: sum('cacheReadInputTokens'), cache_write_tokens: sum('cacheCreationInputTokens'), tokens_from: 'modelUsage' };
}

// Agent turns and working time over all result events of one turn (each event reports its own part).
export function sumResults(results) {
  const sum = k => results.reduce((a, r) => a + (r[k] || 0), 0);
  return { num_turns: sum('num_turns'), duration_ms: sum('duration_ms') };
}

// turns: [{ resumed, cost_usd, input_tokens, ... }] as reported (raw). Returns new turn
// objects with per-turn values and, on resumed turns, `reported` holding the raw ones.
export function perTurn(turns, agentKind) {
  const base = {}; // last reported running total per key, within the session
  return turns.map(t => {
    const raw = t.reported ? { ...t, ...t.reported } : t; // already converted: start from the raw values
    const out = { ...raw };
    delete out.reported;
    const keys = [...(CUMULATIVE[agentKind] || []), ...(raw.tokens_from === 'modelUsage' ? TOKEN_KEYS : [])];
    if (!raw.resumed) { for (const k of keys) base[k] = raw[k] ?? base[k]; return out; }
    const reported = {};
    for (const k of keys) {
      const v = raw[k];
      if (v == null || (k === 'cost_usd' && raw.cost_unknown)) continue; // cut off: nothing reported
      reported[k] = v;
      if (base[k] != null && v >= base[k]) out[k] = round(k, v - base[k]);
      base[k] = v;
    }
    if (Object.keys(reported).length) out.reported = reported;
    return out;
  });
}

const round = (k, v) => k === 'cost_usd' ? Math.round(v * 1e7) / 1e7 : v;

export function totalsOf(turns, prev = {}) {
  const T = { ...prev, cost_usd: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, model_turns: 0, agent_ms: 0 };
  delete T.reasoning_tokens;
  for (const t of turns) {
    T.cost_usd = t.cost_usd === null || T.cost_usd === null ? null : T.cost_usd + t.cost_usd;
    if (t.reasoning_tokens) T.reasoning_tokens = (T.reasoning_tokens || 0) + t.reasoning_tokens;
    for (const k of ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens', 'model_turns', 'agent_ms']) T[k] += t[k] || 0;
  }
  if (T.cost_usd !== null) T.cost_usd = Math.round(T.cost_usd * 1e7) / 1e7;
  return T;
}
