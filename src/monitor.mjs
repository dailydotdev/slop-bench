// Per-page monitor. After each page is built and scored, checkPage() lists what looks wrong.
// Levels:
//   broken  the page or the setup didn't work (not built, skill never loaded). Two broken
//           pages for one setup on one agent hold that setup (see run() in cli.mjs).
//   warn    worth a look (slow, expensive, errors, blank first screen, forms not sent...)
//   info    recorded, not a problem by itself (invented claims, generated images)
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Codex prints this on every run because of --dangerously-bypass-hook-trust: not an error.
const BENIGN_ERROR = /dangerously-bypass-hook-trust/;
const MISSING = /Unknown (?:slash )?(?:command|skill)|command not found|No such file or directory/i;

export const median = xs => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };

// The skill a setup installs, from its verify line (".../skills/<name>/SKILL.md"), or null
// when the setup has no skill to load (no-skill, playbooks, design files).
export function skillName(setupDef, agent) {
  const v = agent === 'codex' && setupDef.codex?.verify ? setupDef.codex.verify : setupDef.verify || '';
  const m = String(v).match(/skills\/([\w.@-]+)\/SKILL\.md/);
  return m ? m[1] : null;
}

// Skill names the setup installed on this page (out/installed-files.txt, written by the driver).
export function installedSkills(runDir) {
  const f = join(runDir, 'out', 'installed-files.txt');
  if (!existsSync(f)) return [];
  return [...new Set([...readFileSync(f, 'utf8').matchAll(/skills\/([\w.@-]+)\/SKILL\.md$/gm)].map(m => m[1]))];
}

export function transcriptOf(runDir) {
  const out = join(runDir, 'out');
  if (!existsSync(out)) return '';
  return readdirSync(out).filter(f => /^turn-\d+\.jsonl$/.test(f)).sort().map(f => readFileSync(join(out, f), 'utf8')).join('\n');
}

// Whether the transcript shows the skill being used: its files read, the Skill tool or a
// slash command, or Codex's $name.
export function skillLoaded(text, name) {
  if (!name) return null;
  const n = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`skills/${n}\\b|"skill":"${n}"|<command-name>/?${n}\\b|Base directory for this skill:[^"]*${n}`).test(text);
}

// `claude -p "/name ..."` expands the skill into the prompt without logging it, so a
// self-contained skill (one SKILL.md, nothing else to read) leaves no trace. Count it as
// loaded when the script sends "/name", the session lists the skill, and nothing says the
// command was unknown.
export function slashInvoked(text, name, setupDef, agent) {
  if (agent !== 'claude-code') return false;
  const steps = setupDef.script || [];
  if (!steps.some(st => String(st.say || '').trimStart().startsWith(`/${name}`))) return false;
  const init = text.split('\n').find(l => l.includes('"subtype":"init"'));
  let skills = [];
  try { skills = JSON.parse(init).skills || []; } catch {}
  return skills.includes(name) && !/Unknown (?:slash )?(?:command|skill)/i.test(text);
}

// Codex expands an explicit `$name` mention into the prompt (selected skill instructions) and
// `codex exec --json` does not log it, so a run that never opens the skill's files leaves no
// trace. Count it as a mention-only load when the script sends `$name` and the skill is installed.
export function codexMentioned(name, setupDef, agent, installed) {
  if (agent !== 'codex' || !installed.includes(name)) return false;
  const rep = setupDef.codex?.replace || setupDef.replace || {};
  const sayOf = st => Object.entries(rep).reduce((t, [a, b]) => t.split(a).join(b), String(st.say || ''));
  return (setupDef.codex?.script || setupDef.script || []).some(st => sayOf(st).trimStart().startsWith(`$${name}`));
}

// Error lines in the transcript (both CLIs), minus known noise.
export function errorLines(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    let msg = null;
    if (j.type === 'error') msg = j.message;
    else if (j.type === 'turn.failed') msg = j.error?.message || 'turn failed';
    else if (j.type === 'item.completed' && j.item?.type === 'error') msg = j.item.message;
    else if (j.type === 'result' && j.is_error) msg = j.result || j.subtype || 'error result';
    if (msg && !BENIGN_ERROR.test(msg)) out.push(String(msg).slice(0, 200));
  }
  return out;
}

// Tool output lines that say a command, skill or file was missing (a scripted turn that
// didn't find what it expected). Warn-level: agents often probe for tools that aren't there.
export function missingLines(text) {
  const hits = new Set();
  for (const m of text.matchAll(new RegExp(`[^"\\n]{0,80}(?:${MISSING.source})[^"\\n]{0,60}`, 'gi'))) {
    hits.add(m[0].replace(/\\n/g, ' ').trim().slice(0, 160));
    if (hits.size >= 5) break;
  }
  return [...hits];
}

// ctx: { setupDef, agent, installHash (from the install check, or null),
//        history: [{ setup, agent, minutes, tokens, cost }] of pages already done in this batch }
export function checkPage({ runDir, driver: d, score: s, ctx }) {
  const issues = [];
  const add = (level, code, msg) => issues.push({ level, code, msg });
  const text = transcriptOf(runDir);
  // A scorer failure (browser closed on shutdown, a crash) says nothing about the page:
  // judge "built" by the file, and flag the score so it gets redone.
  const scoreFailed = !!s?.error;
  const built = d.status === 'built' && (scoreFailed ? existsSync(join(runDir, 'work', 'site', 'index.html')) : s?.built);

  if (!built) add('broken', 'not_built', `status ${d.status}${s && s.built === false ? ', no site/index.html' : ''}`);
  const skill = skillName(ctx.setupDef || {}, ctx.agent);
  if (skill && !skillLoaded(text, skill) && !slashInvoked(text, skill, ctx.setupDef || {}, ctx.agent)) {
    // The agent may pick another skill of the same package (a sub-skill) instead of the one the
    // prompt named: that is the agent's choice, recorded as partial_load. Only reading none of
    // the setup's installed skills is a broken page (and counts toward a hold).
    const installed = installedSkills(runDir);
    const others = installed.filter(n => n !== skill && skillLoaded(text, n));
    if (codexMentioned(skill, ctx.setupDef || {}, ctx.agent, installed)) add('warn', 'mention_only', `Codex got $${skill} in the prompt (expanded without a log line) but never opened the skill's files`);
    else if (others.length) add('warn', 'partial_load', `read ${others.map(n => `${n}/SKILL.md`).join(', ')} but not ${skill}/SKILL.md`);
    else add('broken', 'skill_not_loaded', `the transcript never reads or invokes the ${skill} skill`);
  }
  const cutOff = d.status === 'timed_out' || (d.turns || []).some(t => t.timed_out);
  if (cutOff) add('warn', 'cut_off', `stopped by the time limit${d.status === 'timed_out' ? ' (page limit)' : ' (turn limit)'}; scored on what it had built`);
  if ((d.followups_used || 0) > 0) add('warn', 'followups', `${d.followups_used} follow-up${d.followups_used > 1 ? 's' : ''} needed to get a page`);
  const missing = missingLines(text);
  if (missing.length) add('warn', 'missing_in_transcript', missing.join(' | '));
  if (ctx.installHash && d.installed_hash && !String(d.installed_hash).startsWith(ctx.installHash.slice(0, 16)) && !ctx.installHash.startsWith(String(d.installed_hash).slice(0, 16)))
    add('warn', 'install_drift', `installed files differ from the install check (${String(d.installed_hash).slice(0, 12)} vs ${ctx.installHash.slice(0, 12)})`);

  const minutes = (d.wall_ms || 0) / 60000;
  const tokens = (d.totals?.input_tokens || 0) + (d.totals?.cache_read_tokens || 0) + (d.totals?.output_tokens || 0);
  const cost = d.totals?.cost_usd ?? null;
  const same = ctx.history.filter(h => h.setup === d.setup && h.agent === ctx.agent);
  const medSetup = same.length >= 2 ? median(same.map(h => h.minutes)) : null;
  if (minutes > 25) add('warn', 'slow', `${minutes.toFixed(1)} min (over 25)`);
  else if (medSetup && minutes > 2 * medSetup) add('warn', 'slow', `${minutes.toFixed(1)} min, over 2x this setup's median ${medSetup.toFixed(1)}`);
  const mine = ctx.history.filter(h => h.agent === ctx.agent);
  if (mine.length >= 3) {
    const mc = median(mine.map(h => h.cost).filter(v => v != null)), mt = median(mine.map(h => h.tokens));
    if (cost != null && mc && cost > 2 * mc) add('warn', 'expensive', `$${cost.toFixed(2)}, over 2x the running median $${mc.toFixed(2)}`);
    else if (cost == null && mt && tokens > 2 * mt) add('warn', 'expensive', `${Math.round(tokens / 1000)}k tokens, over 2x the running median ${Math.round(mt / 1000)}k`);
  }

  if (built) {
    if (s.error) add('warn', 'score_error', String(s.error).split('\n')[0].slice(0, 160));
    if (s.first_screen_uniform != null && s.first_screen_uniform > 0.97) add('warn', 'blank_first_screen', `${Math.round(s.first_screen_uniform * 100)}% of the first screen is one color`);
    if (s.forms?.expected > 0 && !s.forms.sent) add('warn', 'forms_not_sent', `forms sent 0 of ${s.forms.expected}`);
    if (s.forms?.links_missing?.length) add('warn', 'links_missing', `missing links: ${s.forms.links_missing.join(' ')}`);
    if (s.console_errors > 0) add('warn', 'console_errors', `${s.console_errors} console error${s.console_errors > 1 ? 's' : ''}`);
    if (s.axe?.violations > 15) add('warn', 'axe', `${s.axe.violations} axe violations`);
    if (s.layout?.phone_overflow) add('warn', 'phone_overflow', 'page scrolls sideways on a phone');
    const inv = (s.invented?.social_proof_flags || 0) + (s.invented?.invented_claims || 0);
    if (inv) add('info', 'invented', `${s.invented.invented_claims || 0} invented claims, ${s.invented.social_proof_flags || 0} social proof`);
    if (s.generated_images?.count) add('info', 'generated_images', `${s.generated_images.count} generated image${s.generated_images.count > 1 ? 's' : ''}`);
  }
  const errs = errorLines(text);
  if (errs.length) add('warn', 'transcript_errors', errs.slice(0, 3).join(' | '));

  return { run_id: d.run_id, agent: ctx.agent, setup: d.setup, status: d.status, at: new Date().toISOString(), minutes: +minutes.toFixed(1), tokens, cost, issues, broken: issues.some(i => i.level === 'broken') };
}

export function monitorLine(r) {
  const cost = r.cost != null ? `$${r.cost.toFixed(2)}` : `${Math.round(r.tokens / 1000)}k tok`;
  const shown = r.issues.filter(i => i.level !== 'info');
  const info = r.issues.filter(i => i.level === 'info').map(i => i.msg);
  return `- ${r.at.slice(11, 16)} **${r.run_id}** · ${r.status} · ${r.minutes} min · ${cost} · ${shown.length ? shown.map(i => `${i.level === 'broken' ? '**BROKEN**' : 'warn'} ${i.code}: ${i.msg}`).join('; ') : 'OK'}${info.length ? ` _(info: ${info.join('; ')})_` : ''}`;
}
