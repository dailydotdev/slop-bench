# Slop Bench: methodology and harness

This is the detailed write-up of how Slop Bench builds and scores pages. For the results, start with the [README](README.md).

The same page briefs go to every anti-slop setup, and each page is built several times. Every page then gets the same neutral checks. 2 agents (Claude Code with Opus 5.5, Codex with GPT-6.2 Sol) × 20 setups × 5 briefs (landing, pricing, dashboard, sign-up, docs home) × 5 runs = 1,000 pages. The pilot is Claude Code × 4 setups × 5 briefs × 5 runs = 100 pages.

Six batches are published in `reports/`: **prod-1**, the 1,000 pages above, and **models-1**, 100 pages with the newer Fable 5.2 (Claude Code) and GPT-6.3 Astra (Codex) on the two control setups (no skill and the one-line prompt), built with `run --variant claude-code=fable` and `run --variant codex=astra`. A third, **prompt-1** (Dec 15), is 50 pages with one extra control, `one-line-no-invent` (the one-line prompt plus a rule against invented testimonials, logos, user counts and stats), on Opus 5.5 and GPT-6.3 Astra (`run --variant codex=astra --setups one-line-no-invent`). Its pages ran 2 per agent at a time after the first 16, not 1. A fourth, **opus56-1** (Dec 22–24), is 500 pages: Claude Code with Opus 5.6 at medium effort on all 20 setups, the same matrix as Opus 5.5 in prod-1 (`run --batch opus56-1 --agents claude-code --variant claude-code=opus56 --setups <the 20 prod-1 setups>`), one page at a time. It ran on Claude Code 2.1.354 (image `thousand-page-runner:3`), not 2.1.337: older versions answer with Opus 5.6 but don't know it, so they cap its output at 32k tokens and report no cost. `compare.html` in `reports/opus56-1` puts it next to Opus 5.5 setup by setup.

The last two, **open-glm-1** and **open-deepseek-2** (Dec 28 to 30), are 500 pages each: Claude Code with GLM 5.4 and with DeepSeek V4.1 Flash on the same 20 setups (`run --batch open-glm-1 --agents claude-code --variant claude-code=glm --setups <the 20 prod-1 setups>`, and `=deepseek`). Both models run through OpenRouter's Anthropic-compatible API, on the same Claude Code 2.1.354 image as opus56-1. A few things differ from the other batches:

- Effort: Claude Code asked every model for medium effort, but GLM 5.4 and DeepSeek V4.1 Flash list no medium level on OpenRouter, so we can't say which level they ran at.
- Host: each model is pinned to one host at 8-bit precision, GLM on Z.AI's own servers and DeepSeek on CoreWeave. OpenRouter's default is the cheapest host, which can be a smaller version of the model.
- Cost: Claude Code has no price for these models, so cost is the page's tokens at OpenRouter's prices (`pricing` in `config/bench.yaml`, with `cost_from_tokens`). It matches what OpenRouter charged.
- Pace: GLM built one page at a time and DeepSeek two, so minutes per page aren't comparable with the other batches.
- Skill versions: skills are installed at their newest version when a page is built. 8 of the 18 changed between prod-1 and these batches, 3 of them clearly since opus56-1 too (Emil Kowalski's skills, huashu-design and Impeccable).

`config/bench.yaml` also has a `kimi` variant. We only used it for a few test pages, and they aren't in any result.

## How one page is made

1. A fresh Docker container starts from one runner image: Claude Code at a pinned version, Node, Chromium, and a non-root user. The only secret it receives is the auth token (for GLM and DeepSeek, an OpenRouter key and no Claude login). It gets no SSH keys, no git credentials and no other env.
2. The setup is installed inside the container with the command from its README (`config/setups.yaml`), then checked (`verify`). A hash of everything the install wrote is recorded.
3. Claude Code runs headless (`claude -p`) with the same model, effort and task text for every setup (`config/bench.yaml`, `prompts/task.md`). Each setup has a short **script** of turns taken from its getting-started steps, such as `/impeccable init` followed by the build. When a turn ends with a question, the harness answers with that setup's fixed reply by resuming the same session. The `AskUserQuestion` tool is off for every setup, so questions arrive as text.
4. Output: `site/` with `index.html` as its entry point, usually one HTML file. Also recorded: every turn's transcript, plus cost, tokens, minutes and turns as reported by Claude Code. A resumed turn reports the session's running total (Claude Code's `total_cost_usd`, Codex's token usage), so the driver stores each turn's own share (`runner/usage.mjs`).

## How a page is scored (`bench score`)

The page is served from its folder on the host. A sink records every request the page sends.

| Check | What it measures |
|---|---|
| Screenshots | Full page and first screen at 390, 768 and 1440 px |
| Design Slop Cop (pinned commit, MIT) | 14 deterministic AI-design patterns, 0 to 100 (lower is better), plus which patterns fired |
| Invented content | Two counts. **Fake social proof:** testimonials, customer logo walls, ratings, "trusted by" lines and user or customer counts (the briefs say none exist); a quote, name or logo row the brief itself gives (the product's tagline, GitHub/Linear/Slack, Claude Code/Codex/Cursor) does not count. **Other made-up claims:** a %, multiplier, "+" count, money figure, or a number next to words like users, teams, faster, saved, that is not in the brief or its data files and can't be worked out from them. Worked-out numbers are listed as *derived* and not counted: a yearly price ($49 x 12), a sum, average, count, max or min over the data (also per group, such as the spend of the workers in a Ralph loop), the sum of 2 to 4 items for a figure shown to the cent, the rest of a share (37% unread, 63% read), a share or a difference of two numbers shown nearby ("36% of the suggested $1,000"), a time between two timestamps of the brief, and rounding to the digits shown. Sample UI numbers (ticket ids, clock times, version numbers) are skipped; other unknown numbers are listed but not counted |
| Page works | Each form the brief asks for is filled and submitted, and must reach the endpoint the brief names. Also catches "thanks!" shown with no request sent. Required links are checked too |
| axe-core | WCAG 2.2 AA violations |
| Layout | Horizontal overflow at phone width; console errors |
| Style fingerprint | For the sameness score: h1 and body fonts, page background, text and accent colors (any CSS color, via canvas), button and card radius, content width, the section sequence (hero, features, steps, pricing, faq, table, form, cta, footer), h1/h2 text, a 64-bit dHash of the first screen, and a local DINOv2-small image embedding of it (`@huggingface/transformers`, CPU; skipped if unavailable) |

### Two counting fixes (Dec 15, 2026)

Both were found after the first reports went out. The pages were not rebuilt; only the numbers were recounted.

- **Cost on resumed turns.** When the harness resumes a session for a follow-up turn, Claude Code's `total_cost_usd` and Codex's token usage are the session's running total, not that turn's. The old driver added them up, so a page with a follow-up counted its first turn twice or more. 193 multi-turn pages in prod-1 were recomputed from the recorded turns (`scripts/fix-cumulative-usage.mjs`; the old sums stay in `driver.json` as `totals_reported_sum`). Claude Code's prod-1 + models-1 cost went from $1,040 to $975, Codex's estimate from $296 to $275, tokens from 2.03B to 1.97B. One-turn pages, models-1 and prompt-1 did not change.
- **Token counts (Dec 28, 2026).** Claude Code's last result event leaves out subagents, helper models and any earlier result from the same turn. We used its token count, so 123 Claude pages showed too few tokens, most of them Impeccable, Hallmark and Tastemaker pages. The numbers now come from Claude Code's total for the whole session, which matches the cost it reported to the cent. Total tokens went from 2.33B to 2.65B. Costs, scores and rankings are the same.
- **Made-up claims.** The old check counted any claim-like number not written in the brief, so "36% of the suggested $1,000" or "$588 a year" on a page counted as made up. Pages were re-checked from the same extracted text (`score --only invented`, which saves `page-extract.json` and keeps the old result as `invented_legacy`; `pages.csv` keeps it as `invented_any_legacy`). Pages flagged went from 202 of 1,150 to 8. We checked the new rule by hand on a random 90 pages (60 flagged by the old rule, 30 not, both agents, 21 setups) and on all 8 pages it still flags, which all show made-up figures. On the sample it found all 5 pages that make something up and flagged nothing else; the old rule was right on 5 of its 60. To check it doesn't let real claims through, we put 30 typical made-up claims ("Cut review time by 42%", "Join 12,000 developers") into 120 real pages: it caught 99.7% of them (the old rule 99.9%). Slop Cop, axe, forms and every other score are unchanged.

### Made-up claims, second fix (Dec 24, 2026)

The made-up claims check flagged 20 of the 500 opus56-1 pages. We read all 20: one shows a figure that isn't in the brief (an example "21h 50m since midnight" on a docs page), and 19 were the check's mistakes, in patterns earlier batches didn't produce. Three more kinds of worked-out numbers are now listed as derived, not counted: what is left of a limit ("room for 17 more workers": 20 per factory minus 3 on the free plan; only before words like more workers, bays, seats, left or open), a money figure split into tenths ("one coin is $100" of the suggested $1,000), and a group's share of a list total in the data file ("Ralph loops took 42% of today's spend") with neither sum shown next to it. And when the brief has a scenarios feature, a quoted example user story ("A shopper pays with an expired card, ...", "Example scenario, hidden from the workers") is not a testimonial. All 1,650 pages of the four batches were re-checked from their saved text (`score --only invented --offline`; the earlier score.json files are in `results/_backup-2026-12-24/`). opus56-1 went from 20 flagged pages to 1, and prod-1, models-1 and prompt-1 did not change (8, 0 and 0). On the same planted-claim test as before (8 kinds of made-up claim in all 1,500 prod-1 and opus56-1 pages, 12,000 in all, including "17 more teams joined this week" and "Ralph loops waste 35% of spend at most teams"), the check caught 98.3%, the same as before the fix.

### Made-up claims, third fix (Dec 30, 2026)

The check flagged 16 GLM and 52 DeepSeek pages. We read all 68, and most were the check's mistakes: marks on a gauge ("$0 $250 $500 $750 $1,000"), a sum of two totals ("36 pull requests" from 31 merged and 5 reverted), "79% behind" for $212 against the suggested $1,000, an autonomy dial at "4/5", a form's "600 characters", or a line quoted from the brief that looked like a testimonial. Those are now derived or not claims. The check flags 6 GLM and 16 DeepSeek pages after the fix, nearly all for example figures in a sample panel. Two of the 22 are still mistakes: a chart scale that ends at $1,200, and a split of 100 pull requests that can be worked out from the brief. We left them in the count. None of the 22 has a fake customer, testimonial or logo.

prod-1, models-1, opus56-1 and prompt-1 were checked again from their saved text and did not change (8, 0, 1 and 0). To see whether the new rules let real claims through, we put 30 typical made-up claims into 120 real pages from four batches, one at a time. The check caught 92.8% of the 3,600, the same as before the fix.

### Broken pages

The layout, form, link and console checks can be wrong, so we opened every page they flagged. `reports/broken-pages.csv` lists all 80, with `broken` set to false for the 6 false alarms: forms that do send, but sit behind a button the check missed, have a hidden spam-trap field, or only accept lowercase names. That leaves 59 GLM, 6 DeepSeek and 9 Opus 5.5 pages. `scripts/broken-pages.py` builds the file from each batch's `pages.csv`. On `taste-skill` pricing runs 1 and 3 of GLM the form check itself crashed. We sent both forms by hand and they work.

Fable, Astra, Opus 5.6 and Sol have no flagged pages. To make sure that isn't a change in the checks, we scored 600 pages again with today's version (run 1 of every setup and brief for the five full models, and all Fable and Astra pages). Every result matched the stored one.

## Outputs

- `bench report` writes `results/<batch>/report/`:
  - `pages.csv`, one row per page;
  - `setups.csv`, the ranking: median Slop Cop score with a bootstrap 95% interval (overlapping intervals are marked as ties), invented-content rate, page-works rate, cost and minutes, and the daily.dev hype columns from `config/hype.csv`;
  - `tells.csv`, which patterns each setup leaves behind;
  - `sameness.csv`, every page pair with its sameness (0 = nothing in common, 100 = the same page) and each part's distance. Sameness is a weighted mix of font, color, dark/light, shape, section-order, dHash, embedding and headline-word distances; the weights are `sameness_weights` in `config/bench.yaml`, and a part missing on either page is left out. The report shows per setup its **house style** (own runs, same brief), **across briefs**, **vs no skill** (same brief) and its most common look, and per brief the **convergence** across setups;
  - `index.html`, the ranking plus the screenshot wall.
- `bench vote` writes `results/<batch>/vote/`, a static blind pairwise voting page: same brief, two setups, anonymous ids, keyboard 1/2/3. Votes are exported as JSON. `bench tally` turns them into Bradley-Terry ratings per setup. The key that maps ids back to setups stays outside `vote/`.

## Running it (on a Mac with Docker Desktop)

```bash
npm install
npx playwright install chromium            # browser used for scoring on the host
npm run vendor                             # Design Slop Cop at the pinned commit
docker build -f docker/Dockerfile -t thousand-page-runner:1 .
# Only for `run --variant codex=astra` (GPT-6.3 Astra needs Codex CLI >= 0.177.1).
docker build -f docker/Dockerfile --build-arg CODEX_VERSION=0.177.3 -t thousand-page-runner:2 .
# Only for `run --variant claude-code=opus56` (Opus 5.6 needs Claude Code >= 2.1.354).
docker build -f docker/Dockerfile --build-arg CLAUDE_CODE_VERSION=2.1.354 -t thousand-page-runner:3 .

export CLAUDE_CODE_OAUTH_TOKEN=...         # `claude setup-token` on the account used for the test
export CODEX_AUTH_FILE=~/.codex/auth.json   # after `codex login` (ChatGPT plan); re-read for every page. Or CODEX_AUTH_JSON (base64) / OPENAI_API_KEY

node src/cli.mjs plan --pilot              # matrix, scripts not yet reviewed, cost estimate
node src/cli.mjs install --setups hallmark,impeccable   # install-check in clean containers (free)
node src/cli.mjs run --batch dry --pilot --runs 1 --mock                # whole pipeline, no model calls
node src/cli.mjs run --batch pilot-1 --pilot --yes                      # the real pilot, both agents
node src/cli.mjs run --batch x --agents codex --setups hallmark --yes   # one agent, one setup
node src/cli.mjs score  --batch pilot-1
node src/cli.mjs report --batch pilot-1
node src/cli.mjs vote   --batch pilot-1
```

A real run refuses to start without `--yes` and without a login for each agent, and only runs in Docker. Caps are in `config/bench.yaml`: `per_page_usd` is passed to Claude Code as `--max-budget-usd`, and `total_usd` stops scheduling new pages. Codex reports tokens, not dollars, so its pages have tokens and no cost.

### Two agents

`bench.yaml` `agents` holds each agent's model, effort and pinned CLI version: Claude Code (`claude -p`, stream-json) and Codex (`codex exec --json`, resumed with `codex exec resume <thread id>`, `-c model_reasoning_effort=...`, `--dangerously-bypass-approvals-and-sandbox` because the container is the sandbox, `--dangerously-bypass-hook-trust` so hooks a setup installs run as they do in Claude Code). Run ids are `<agent>__<setup>__<brief>__r<k>`. A setup's `codex:` block in `setups.yaml` says how it runs on Codex: the skills CLI with `--agent codex` (skills land in `~/.agents/skills`), `$name` instead of `/name`, AGENTS.md instead of CLAUDE.md, the Codex plugin commands where a README gives them, or `unavailable` with the reason. Each container gets only its own agent's login. A ChatGPT-plan login is passed as `CODEX_AUTH_JSON` and written to `~/.codex/auth.json` inside the container, after the install hash, and never logged.

### One page per agent, and the monitor

`concurrency_per_agent` (bench.yaml) runs at most one Claude page and one Codex page at a time. `--per-agent N` overrides it.

Every finished page is scored right away and checked (`src/monitor.mjs`). Results go to `results/<batch>/monitor.jsonl` and `MONITOR.md`, one line per page. A page with a problem sends a notification. Each issue has a level:
- **broken:** the page wasn't built, or the transcript never reads or invokes the setup's skill.
- **warn:** follow-ups needed; "Unknown skill", "command not found" or "No such file" in tool output; installed files differ from the install check; over 25 min, or over 2x the setup's median; cost or tokens over 2x the running median; a near-blank first screen; forms not sent; links missing; console errors; more than 15 axe violations; sideways scrolling on a phone; error lines in the transcript.
- **info:** invented claims or social proof, and generated images.

If one setup is broken on 2 pages for one agent, that setup is **held** for that agent. Its remaining pages are skipped and listed in `held.json` and STATUS.md, and the rest of the batch keeps going. Resume with `--unhold agent__setup` (or `--unhold all`) to build them. `--no-monitor` turns the monitor off.

### Reusing pages (smoke → production)

Production continues the smoke batch, so the 40 smoke pages count as landing run 1. Every page records a `fingerprint` in driver.json: a hash of the brief (text and data files), the setup's agent variant (install, verify, files, script, follow-up, task text) and the runner image. When a batch resumes, the fingerprint of each kept page is checked against the current one. A mismatch is listed in the log and STATUS.md, and the page is not rebuilt unless someone asks. Pages built before fingerprints existed get one recorded when they are first kept, and say so.

### Page order

Pages run run by run: every setup × brief page of run 1, then run 2, through run 5. Within a run the order is a seeded shuffle, separately per agent; the seed is in `lock.json` (`queue_order`), so a resume builds the same order. That keeps any setup from being tied to a time of day: drift (service load, a model or skill update) spreads over all setups, and a batch stopped early still has data for every setup. `queue_order: listed` (or `--queue-order listed`) keeps the old setup, brief, run order. prod-1 switched from listed to run-shuffled at 75 of 1,000 pages; the time is in `lock.json` `queue_order_changes`.

To pick up a code change without redoing a page, send the run SIGUSR2 (`pkill -USR2 -f "batch <name>"`): it finishes the pages in flight, starts no new ones and exits; then run the resume command.

### Usage limits, crashes and resuming

Each agent pauses on its own, for one of three reasons. The other agent keeps building.
- **Usage limit:** one page is retried every `limit_wait_minutes` (15). The queue resumes once that page goes through.
- **Outage** (5xx, overloaded, a dropped stream): status `transient`. The page is retried after 2, 4, 8, then every 15 minutes (`transient_wait_minutes`).
- **Failed login** (expired or revoked token): status `auth_failed`. The agent waits for a new login. With `CODEX_AUTH_FILE` it picks up a new `codex login` by itself; otherwise log in again and run the resume command.

None of these counts as a failed page: each one is redone from scratch. A Codex batch only starts with a login refreshed in the last 7 days, so no container refreshes it mid-batch (a refresh, or a new login, revokes the copy the other containers hold).

- A page that hits a usage limit is marked `limited`, is never counted as failed, and is not scored. That agent stops starting pages; the other agent keeps going. `results/<batch>/STATUS.md` says which agent, when, how many pages are done and left, and the resume command, and the Mac shows a notification. Every `limit_wait_minutes` (15) one page is retried; once it goes through, the queue resumes by itself. `--no-wait` stops instead.
- Running the same `run` command again resumes: built pages are kept; limited, interrupted and harness-error pages are redone from scratch in a fresh container and session. The earlier attempt is moved to `results/<batch>/attempts/<run_id>/aN` and listed in the page's `driver.json` `attempts`, so spend stays honest.
- Ctrl-C or SIGTERM stops the containers and marks in-flight pages `interrupted`. After a kill -9 or a crash, the next run takes over the stale batch lock, removes leftover containers (labels `tpt=1`, `tpt.batch=<batch>`) and redoes the pages that were in flight. One run per batch at a time. The run keeps the Mac awake (`caffeinate -i`). `driver.json`, the lock and STATUS.md are written atomically.
- Test the limit path without a model: `run --mock --mock-limit codex:3:1 --limit-wait 0.25` (Codex's 3rd page hits a fake limit, the first retry is still limited, the second goes through).

`config/local.yaml` (git-ignored) overrides settings for one machine, for example `docker.network: host` and proxy variables behind a corporate proxy.

## Fairness rules

- Same model, effort, Claude Code version, brief, task text and default follow-up answer for every setup.
- Each skill is installed and invoked the way its README says. Scripts follow each skill's getting-started steps, and every script is published with the results.
- The briefs carry the facts and say what doesn't exist. They give no design direction.
- No setup of our own is entered.
- Vendor linters (Impeccable detect, Hallmark sloplint) are not used for the ranking.
- Unslop UI has no Codex installer; its CLAUDE.md playbook is moved to AGENTS.md, the file Codex reads. Every other Codex variant uses the setup's own Codex instructions or the same agent-neutral install.
- Both agents run as shipped, with their built-in tools. Claude Code keeps its bundled design skill. Codex keeps its built-in image generator (its ImageGen skill and `image_gen` tool); Claude Code has none. Each page records the images the generator made (`score.generated_images`: count, via, and the raster files in ./site that the brief didn't supply), and the report shows the share of pages that used it in a "Generated images" column.
- The image has `pip3` (Ubuntu `python3-pip`) for skills with a Python part, such as ux-skill's engine; same image for every setup.
- The browser in the container (`/usr/local/bin/chromium`, also `CHROME_PATH` and `PUPPETEER_EXECUTABLE_PATH`) runs with `--no-sandbox` for every setup, because Chrome's sandbox can't start inside the container.
- Claude Code itself ships with bundled skills, including one called `design`. The "no skill" control is Claude Code as installed, and every setup runs on top of the same defaults.

## Files

```
config/bench.yaml      model, effort, caps, timeouts, widths, pilot selection
config/setups.yaml     the 20 setups: install, verify, files, scripted turns, status
config/hype.csv        daily.dev attention per setup (posts and upvotes, last 90 days)
briefs/*.md            page briefs (front matter: forms, required links, data files)
prompts/               the shared task text and the default follow-up answer
runner/driver.mjs      runs inside the container: install, scripted turns, transcript, costs
docker/Dockerfile      the runner image
src/cli.mjs            plan | install | run | score | report | vote | tally
src/score/             Slop Cop, invented content, forms, axe, screenshots
fixtures/mock-pages/   pages the mock agent copies during a dry run
```
