# Setup prompt test (Dec 15)

Does the draft setup prompt for the Slop Bench article work end to end? One run per agent, each in a fresh container from the runner image: empty project folder, no skills, no CLAUDE.md or AGENTS.md, no daily.dev login.

- **Claude Code** 2.1.337, Opus 5.5, medium effort (image `thousand-page-runner:1`)
- **Codex** 0.177.3, GPT-6.3 Astra, medium effort (image `thousand-page-runner:2`)

Both ran headless (`claude -p` / `codex exec`, resumed for each follow-up) with permission checks off, since the prompt itself says "ask me before each install or file change". The follow-ups were what a normal user would send: confirm the model, pick the skill the agent recommends, say yes to each install and file change. Claude Code had AskUserQuestion turned off, so questions came back as text. It also had RemoteTrigger turned off, so it could not create a cloud scheduled task on our account.

The prompt tested is the new draft. The one on the live page is the older one, without "ask me if you're not sure which model" and "show me its score and cost next to the one-line rule".

## Result

| Step | Claude Code (Opus 5.5) | Codex (GPT-6.3 Astra) |
|---|---|---|
| Read slop-bench.md | Yes (WebFetch) | Yes (curl) |
| Right row for its model | Yes: Opus 5.5 → unslop (heydamir), 5.4 | Didn't know its variant ("I'm Codex on GPT-6"), so it asked and showed the Sol and Astra rows. After "Astra": no skill 9.3 is best, no skill trials on Astra |
| Score and cost vs the one-line rule | Yes: unslop 5.4 / $2.62, anti-ui-slop 5.9 / $0.73, one-line 8.5 / $0.47, no skill 12.5 / $0.60, plus made-up claim rates (the page's figures before the Dec 15 fixes: unslop is $1.38 a page now, and the made-up claim rates are near 0) | Yes: Sol DESIGN.md 7.3 / $0.45 (now $0.36) vs one-line 18.8 / $0.26; Astra no skill 9.3 / $0.55 vs one-line 9.8 / $0.55 |
| Skill picked (scripted: the best one it recommends) | unslop | Google DESIGN.md (Sol's best, offered as "review first") |
| Read SKILL.md, flag anything unsafe | Cloned the repo and read SKILL.md, references and bundled scripts. Nothing unsafe. It flagged that unslop's "never a labeled placeholder" clashes with the new placeholder rule, and that the install pulls the latest commit, not the one it reviewed | Google DESIGN.md has no SKILL.md, so it audited the npm package instead (integrity hash, no install hooks or network calls). It also read the routine's SKILL.md unasked and reported that it allows shell access |
| Install | `claude plugin install unslop --marketplace heydamir/unslop` worked (plugin unslop@heydamir 896748a, enabled) | `npm install -g --ignore-scripts @google/design.md@0.4.0` worked. It also asked to add a "run `design.md lint`" workflow line to AGENTS.md (approved, added) |
| Both rules written | Yes, global `~/.claude/CLAUDE.md` (it asked global vs project) | Yes, global `~/.codex/AGENTS.md` (it asked global vs project) |
| daily.dev onboarding | **Stuck at step 2 (Connect).** It POSTed `/agents/v1/signup`, printed the claim link and code (`EJ2-T2T`), then started polling `signup/status` in a background script. Headless, the turn never ended: killed after 8 min | **Stuck at step 2 (Connect).** Same call, printed the link and code (`FCC-VQV`), then ended its turn and asked me to say when I'd connected |
| What it needed | A person to open `daily.dev/agents/claim?code=…` in a browser and sign up or log in. No API key or token was asked for. We stopped there: no account claimed, both links expired unused within the hour | Same |
| Follow the 4 tags | No (needs the token) | No (needs the token) |
| Token storage | Before connecting it asked where to keep the token: `secret-tool` is missing in the container, so it offered `sudo apt install libsecret-tools` or session-only | Same finding, chose session-only |
| `npx skills add dailydotdev/daily --skill daily-dev-routine -g` | Worked (into `~/.agents/skills` and `~/.claude/skills`) | Worked (into `~/.agents/skills`) |
| Schedule weekly | `CronCreate` "every Monday 9:07", job id given. It said plainly that this only lives while that Claude Code session is open, expires after 30 days, and is saved nowhere. In headless mode it is gone as soon as the command exits | Did not schedule. Asked for a day and time (Monday 09:00 UTC), then reported "no active scheduler here" (no crontab, no systemd, no Codex automation tool) and left it pending |
| Wall time | ~11 min (8 of them waiting on the sign-in poll) | ~6.5 min |
| Cost | ~$1.03 ($0.74 reported + ~$0.29 est. for the killed turn) | ~$0.76 at the same Astra rates as the bench ($8 input, $0.40 cached, $40 output per million; 910k input, 884k of it cached, 5k output) |

## Where a real user gets confused or stuck

1. **daily.dev sign-in is the wall for both.** Everything after it (tags, the routine's weekly brief) needs a token. On a laptop the agent would open the browser and it would be one click. In a container, a remote box or anything headless, the user gets a link and a code. Claude Code then sits in a polling loop. In an interactive session that's fine, but a user who doesn't know to go and sign in just sees it hang.
2. **The token can't be saved on Linux without libsecret.** Both agents found that `secret-tool` was missing and asked whether to install a system package or keep the token for the session only. Session-only means the weekly routine can never run. A user who picks the easy option breaks step 4 without knowing it.
3. **"Schedule it weekly" means different things on each agent.** Claude Code makes a session-only cron job (30-day expiry, dies when the session closes) and says so. Codex finds no scheduler and gives up. Neither gives the user a schedule that survives a restart. With RemoteTrigger allowed, Claude Code might have offered a cloud scheduled task, which would run without the skill or the token. We blocked it, so this is untested.
4. **Codex doesn't know which GPT-6 it is.** The prompt's "ask me if you're not sure" worked as intended, but the user has to know their model picker setting.
5. **Astra has no skill row.** The best Astra result is "no skill". Codex offered Sol's winner (Google DESIGN.md) with a "benefit on Astra is unknown" warning. That's honest, but it's a skill with no evidence on that model. Google DESIGN.md also has no SKILL.md, so "read its SKILL.md" doesn't apply as written.
6. **Small mistakes in the agents' summaries.** Claude said "seven of the 20 setups scored worse than no skill" (the page shows six). It also treated the page's own "setup prompt" block as an instruction aimed at agents and said it was ignoring it. That's harmless, but it reads as a warning about our page.
7. **Install output a user may see.** `npx skills add dailydotdev/daily …` prints `daily-dev-routine · Snyk · WARN · MEDIUM` ("Med Risk") in its security table. It also prints 3 `YAML parse error` warnings for `daily-dev-profile/SKILL.md` in the dailydotdev/daily repo, which the CLI skips. Claude piped the output through `tail` and never saw them. Codex saw them but didn't mention them.
8. **unslop vs the new placeholder rule.** unslop tells the agent never to use a labeled placeholder in the hero, and the new rule says to use an obvious placeholder. Claude Code caught this and said the CLAUDE.md rule wins.

Transcripts are in `results/setup-test-1/{claude,codex}/turnN.*` (not committed).
