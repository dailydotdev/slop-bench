import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkPage, skillName, skillLoaded, errorLines, missingLines } from '../src/monitor.mjs';

const run = lines => { const d = mkdtempSync(join(tmpdir(), 'mon-')); mkdirSync(join(d, 'out')); writeFileSync(join(d, 'out', 'turn-1.jsonl'), lines.map(l => JSON.stringify(l)).join('\n')); return d; };
const okScore = { built: true, forms: { expected: 1, sent: 1, links_missing: [] }, console_errors: 0, axe: { violations: 2 }, layout: {}, invented: {}, first_screen_uniform: 0.4 };
const hallmark = { id: 'hallmark', verify: 'test -f "$HOME/.claude/skills/hallmark/SKILL.md"', codex: { verify: 'test -f "$HOME/.agents/skills/hallmark/SKILL.md"' } };
const ctx = (extra = {}) => ({ setupDef: hallmark, agent: 'codex', installHash: null, history: [], ...extra });

test('skill name and loading', () => {
  assert.equal(skillName(hallmark, 'codex'), 'hallmark');
  assert.equal(skillName({ id: 'no-skill' }, 'codex'), null);
  assert.ok(skillLoaded('{"command":"cat /home/bench/.agents/skills/hallmark/SKILL.md"}', 'hallmark'));
  assert.ok(skillLoaded('{"name":"Skill","input":{"skill":"hallmark"}}', 'hallmark'));
  assert.ok(!skillLoaded('{"command":"ls"}', 'hallmark'));
});

test('a clean page is OK', () => {
  const d = run([{ type: 'item.completed', item: { type: 'command_execution', command: 'cat ~/.agents/skills/hallmark/SKILL.md' } },
    { type: 'error', message: '`--dangerously-bypass-hook-trust` is enabled.' }]);
  const r = checkPage({ runDir: d, driver: { run_id: 'x', setup: 'hallmark', status: 'built', wall_ms: 6e5, totals: { input_tokens: 1e5 } }, score: okScore, ctx: ctx() });
  assert.deepEqual(r.issues, []);
  assert.equal(r.broken, false);
});

test('broken and warn cases', () => {
  const d = run([{ type: 'item.completed', item: { type: 'command_execution', aggregated_output: 'bash: line 1: python: command not found' } },
    { type: 'turn.failed', error: { message: 'stream disconnected' } }]);
  const score = { ...okScore, forms: { expected: 1, sent: 0, links_missing: ['/login'] }, console_errors: 2, axe: { violations: 22 }, first_screen_uniform: 0.99, invented: { invented_claims: 1, social_proof_flags: 0 }, generated_images: { count: 1 } };
  const history = [1, 2, 3].map(() => ({ setup: 'hallmark', agent: 'codex', minutes: 5, tokens: 1e6, cost: null }));
  const r = checkPage({ runDir: d, driver: { run_id: 'x', setup: 'hallmark', status: 'built', wall_ms: 12 * 6e4, followups_used: 1, installed_hash: 'aaaa', totals: { input_tokens: 3e6 } }, score, ctx: ctx({ installHash: 'bbbb', history }) });
  const codes = r.issues.map(i => i.code).sort();
  assert.deepEqual(codes, ['axe', 'blank_first_screen', 'console_errors', 'expensive', 'followups', 'forms_not_sent', 'generated_images', 'install_drift', 'invented', 'links_missing', 'missing_in_transcript', 'skill_not_loaded', 'slow', 'transcript_errors'].sort());
  assert.equal(r.broken, true);
  assert.equal(r.issues.find(i => i.code === 'invented').level, 'info');
});

test('not built is broken; over 25 min is slow', () => {
  const d = run([{ type: 'result', is_error: false, result: 'read /home/bench/.claude/skills/hallmark/SKILL.md' }]);
  const r = checkPage({ runDir: d, driver: { run_id: 'x', setup: 'hallmark', status: 'no_page', wall_ms: 26 * 6e4 }, score: { built: false }, ctx: ctx({ agent: 'claude-code' }) });
  assert.deepEqual(r.issues.map(i => i.code), ['not_built', 'slow']);
  assert.equal(errorLines('{"type":"result","is_error":true,"result":"API Error: 500"}').length, 1);
  assert.equal(missingLines('{"x":"Unknown skill: hallmark"}').length, 1);
});

test('a Claude slash-command skill with nothing else to read counts as loaded', async () => {
  const { slashInvoked } = await import('../src/monitor.mjs');
  const fd = { id: 'frontend-design', verify: 'test -f "$HOME/.claude/skills/frontend-design/SKILL.md"', script: [{ say: '/frontend-design {{TASK}}' }] };
  const init = JSON.stringify({ type: 'system', subtype: 'init', skills: ['frontend-design', 'debug'] });
  assert.ok(slashInvoked(init, 'frontend-design', fd, 'claude-code'));
  assert.ok(!slashInvoked(init + '\n{"result":"Unknown skill: frontend-design"}', 'frontend-design', fd, 'claude-code'));
  assert.ok(!slashInvoked(JSON.stringify({ type: 'system', subtype: 'init', skills: ['debug'] }), 'frontend-design', fd, 'claude-code'));
  assert.ok(!slashInvoked(init, 'frontend-design', fd, 'codex'));
  const d = run([JSON.parse(init), { type: 'result', is_error: false, result: 'done' }]);
  const r = checkPage({ runDir: d, driver: { run_id: 'x', setup: 'frontend-design', status: 'built', wall_ms: 3e5 }, score: okScore, ctx: { setupDef: fd, agent: 'claude-code', installHash: null, history: [] } });
  assert.deepEqual(r.issues, []);
});

test('a scorer failure is a warning, not a broken page, when the page exists', async () => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const d = run([{ type: 'result', is_error: false, result: 'done' }]);
  mkdirSync(d + '/work/site', { recursive: true }); writeFileSync(d + '/work/site/index.html', '<h1>x</h1>');
  const r = checkPage({ runDir: d, driver: { run_id: 'x', setup: 'no-skill', status: 'built', wall_ms: 1e5 }, score: { error: 'browser.newContext: Target page, context or browser has been closed' }, ctx: { setupDef: { id: 'no-skill' }, agent: 'claude-code', installHash: null, history: [] } });
  assert.equal(r.broken, false);
  assert.deepEqual(r.issues.map(i => i.code), ['score_error']);
});

test('reading another skill of the same package is partial_load (warn), reading none is broken', async () => {
  const { writeFileSync } = await import('node:fs');
  const ui = { id: 'ui-skills', verify: 'test -f "$HOME/.claude/skills/ui-skills-root/SKILL.md"', script: [{ say: '/ui-skills-root {{TASK}}' }] };
  const files = 'aaa  home/bench/.agents/skills/ui-skills-root/SKILL.md\nbbb  home/bench/.agents/skills/fixing-accessibility/SKILL.md\n';
  const page = lines => { const d = run(lines); writeFileSync(d + '/out/installed-files.txt', files); return d; };
  const drv = { run_id: 'x', setup: 'ui-skills', status: 'built', wall_ms: 3e5 };
  const sub = page([{ type: 'item.completed', item: { type: 'command_execution', command: 'cat /home/bench/.agents/skills/fixing-accessibility/SKILL.md' } }]);
  const r1 = checkPage({ runDir: sub, driver: drv, score: okScore, ctx: { setupDef: ui, agent: 'codex', installHash: null, history: [] } });
  assert.equal(r1.broken, false);
  assert.deepEqual(r1.issues.filter(i => i.level !== 'info').map(i => i.code), ['partial_load']);
  const none = page([{ type: 'item.completed', item: { type: 'command_execution', command: 'ls /work' } }]);
  const r2 = checkPage({ runDir: none, driver: drv, score: okScore, ctx: { setupDef: ui, agent: 'codex', installHash: null, history: [] } });
  assert.equal(r2.broken, true);
  assert.ok(r2.issues.some(i => i.code === 'skill_not_loaded'));
});

test('Codex $name mention with the skill installed and no reads is mention_only (warn), not broken', async () => {
  const { writeFileSync } = await import('node:fs');
  const emil = { id: 'emil-kowalski', verify: 'test -f "$HOME/.claude/skills/emil-design-eng/SKILL.md"', script: [{ say: '/emil-design-eng {{TASK}}' }],
    codex: { verify: 'test -f "$HOME/.agents/skills/emil-design-eng/SKILL.md"', replace: { '/emil-design-eng ': '$emil-design-eng ' } } };
  const drv = { run_id: 'x', setup: 'emil-kowalski', status: 'built', wall_ms: 3e5 };
  const page = files => { const d = run([{ type: 'item.completed', item: { type: 'command_execution', command: 'ls /work' } }]); writeFileSync(d + '/out/installed-files.txt', files); return d; };
  const ok = checkPage({ runDir: page('aaa  home/bench/.agents/skills/emil-design-eng/SKILL.md\n'), driver: drv, score: okScore, ctx: { setupDef: emil, agent: 'codex', installHash: null, history: [] } });
  assert.equal(ok.broken, false);
  assert.deepEqual(ok.issues.filter(i => i.level !== 'info').map(i => i.code), ['mention_only']);
  const gone = checkPage({ runDir: page('aaa  home/bench/.agents/skills/other/SKILL.md\n'), driver: drv, score: okScore, ctx: { setupDef: emil, agent: 'codex', installHash: null, history: [] } });
  assert.equal(gone.broken, true);
});
