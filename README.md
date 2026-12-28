# Slop Bench

**We had AI build 1,600 websites to find out what actually stops AI slop.**

| 1,600 | 2.6B | 2,639 | $2,000 |
|---|---|---|---|
| websites built | tokens used | AI tells caught | in API costs |

Most AI-built sites look the same: purple gradients, pill badges over the headline, made-up stats. Plenty of skills promise to fix that. We tested 18 of them in Claude Code and OpenAI's Codex, plus a run with no skill and a run with a single line of text. Every setup built the same 5 pages, 5 times each, and every page went through the same checks.

All the pages, scores and code are here. You can browse every page at **[daily.dev/slop-bench](https://daily.dev/slop-bench)**.

## The short answer

No skill wins everywhere. Impeccable ranks #2 on Codex, but on Claude it does worse than installing nothing. The two things that helped most were not skills at all: a newer model, and one line of text in the file your agent reads first (CLAUDE.md or AGENTS.md). Opus 5.6 makes the point again: with nothing installed it beats most skills did on Opus 5.5, and most skills now make it worse.

## What we found

1. Impeccable is the #2 setup on GPT-6.2 Sol, with a score of 8.1. On Opus 5.5 it scores 14.1, which is worse than no skill at all (12.5), and its 25 pages cost $141.
2. Six of the 18 skills made Claude worse. On Opus 5.5 they left more AI tells than installing nothing. Five did the same on GPT-6.2 Sol, so a popular skill is not a safe bet.
3. The worst pages in the test were also the priciest. Taste Skill on Opus 5.5 cost $176 for 25 pages and took about 40 minutes per page. It came last (19.0), and 5 of its 25 pages showed figures that weren't in the brief, the most of any setup.
4. One line of text beat 11 skills: "Let the layout do the explaining." With that line in CLAUDE.md, Opus 5.5 went from 12.5 to 8.5, at $0.47 a page. Fable 5.2 with the same line scored 5.3, and didn't make up a single claim. On Opus 5.6 the line scored 7.6, third of the 20 setups. On GPT-6.2 Sol the line made no difference (18.8).
5. A newer model beat 13 of the 18 skills. Fable 5.2 with nothing installed scores 7.8, better than 13 skills do on Opus 5.5. GPT-6.3 Astra cut Codex's score from 19.0 to 9.3 and used half the tokens.
6. Opus 5.6 needs skills less, and most of them now hurt. With nothing installed it scores 9.3 (Opus 5.5: 12.5), and 11 of the 18 skills leave more AI tells than that. Google DESIGN.md is the exception: 4.8, the best score in the whole test, at $1.25 a page. Opus 5.6's pages also look less alike than Opus 5.5's (house style 51 vs 61 out of 100), and all 500 cost $747, against $893 on Opus 5.5.
7. Made-up content was rare, and it was all Claude. 9 of the 1,600 pages showed a figure that wasn't in the brief and can't be worked out from it: 8 on Opus 5.5 (Taste Skill 5, Hallmark 2, Impeccable 1), all in sample panels like "Cost $848" in an example report, and 1 on Opus 5.6 (Hallmark), an example "21h 50m" on a docs page. No page had fake testimonials, customer logos or user counts. No Codex page made anything up.

## What the score means

[Design Slop Cop](https://github.com/AdrianKrebs/design-slop-cop) is a free checker that looks for 14 things that make a site look AI-made, like a pill badge above the headline, a row of giant stats or a purple gradient. The score is the share of those 14 it found, out of 100. Two patterns found is 14, none is 0. **Lower is better.** The numbers below are averages over each setup's 25 pages.

## Pick a setup for your AI

| Your AI | Best result | Then | Nothing installed |
|---|---|---|---|
| Claude Code, Opus 5.5 | [unslop (heydamir)](https://github.com/heydamir/unslop), 5.4 | [anti-ui-slop](https://github.com/github/awesome-copilot), 5.9 | 12.5 |
| Claude Code, Opus 5.6 | [Google DESIGN.md](https://github.com/google-labs-code/design.md), 4.8 | [Unslop UI playbook](https://github.com/JCarterJohnson/vibecoded-design-tells), 7.0 | 9.3 |
| Claude Code, Fable 5.2 | One-line prompt, 5.3 | | 7.8 |
| Codex, GPT-6.2 Sol | [Google DESIGN.md](https://github.com/google-labs-code/design.md), 7.3 | [Impeccable](https://github.com/pbakaus/impeccable), 8.1 | 19.0 |
| Codex, GPT-6.3 Astra | Nothing installed, 9.3 | One-line prompt, 9.8 | 9.3 |

The one-line prompt, from [@luinlee](https://x.com/luinlee/status/2113085361836744764). Put it in CLAUDE.md for Claude Code or AGENTS.md for Codex:

```
Avoid unnecessary secondary labels and descriptions. Let the layout do the explaining.
```

### Set up your agent

Paste this into Claude Code, Codex or another coding agent. It sets up what tested best for its model, adds the one-line prompt and a rule against made-up proof, checks each page with Design Slop Cop, and checks [daily.dev](https://daily.dev) every week for anything better. The steps it follows are on [daily.dev/slop-bench](https://daily.dev/slop-bench).

```
Make sure nothing you build for me looks AI-made.

1. Read daily.dev/slop-bench.md and set up what tested best for the model you run on. Ask me before you install anything.
2. Add these rules to your global CLAUDE.md or AGENTS.md: "Avoid unnecessary secondary labels and descriptions. Let the layout do the explaining." and "Never invent testimonials, logos, user counts or stats."
3. Before you call a page done, check it with Design Slop Cop and fix what it finds.
4. Connect daily.dev, and every week check it for new anti-slop skills and AI design tells. Tell me if my setup should change.
```

<details>
<summary><b>All 20 setups on Opus 5.5, Opus 5.6 and GPT-6.2 Sol</b></summary>

Sorted by the Opus 5.5 score. Rank on each model is in brackets. Opus 5.6 ran later (Dec 22, 2026) on a newer Claude Code (2.1.354; Opus 5.5 ran on 2.1.337, which doesn't know Opus 5.6). Claude Code reports what each page would cost at API prices. Codex only reports tokens, so its cost is our estimate from those tokens at OpenAI's API list prices for GPT-6.2 Sol ($2 per million input tokens, $0.10 cached, $10 output). We ran Codex on a ChatGPT plan, so nothing was billed per token. "Made-up claims" is the share of pages with a testimonial, customer logo, user count, or a number or claim that isn't in the brief and can't be worked out from it. A yearly price ($49 x 12), a total, a share ("36% of the suggested $1,000") or a time between two events in the brief is worked out, not made up.

| Setup | Opus 5.5 score | Opus 5.6 score | GPT-6.2 Sol score | Cost for 25 pages (Opus 5.5 / Opus 5.6 / Sol) | Made-up claims (Opus 5.5 / Opus 5.6 / Sol) |
|---|---:|---:|---:|---:|---:|
| [unslop (heydamir)](https://github.com/heydamir/unslop) | 5.4 (#1) | 9.0 (#7) | 9.6 (#3) | $34 / $42 / $13 | 0% / 0% / 0% |
| [anti-ui-slop (UIZZE)](https://github.com/github/awesome-copilot) | 5.9 (#2) | 9.8 (#12) | 17.8 (#13) | $18 / $23 / $7 | 0% / 0% / 0% |
| [Emil Kowalski's skills](https://github.com/emilkowalski/skills) | 7.0 (#3) | 9.0 (#6) | 20.0 (#18) | $26 / $31 / $8 | 0% / 0% / 0% |
| [Refero skill](https://github.com/referodesign/refero_skill) | 7.0 (#4) | 8.4 (#5) | 15.4 (#11) | $24 / $33 / $9 | 0% / 0% / 0% |
| [frontend-design-deslop (samber)](https://github.com/samber/cc-skills) | 7.3 (#5) | 10.6 (#15) | 9.6 (#4) | $36 / $38 / $10 | 0% / 0% / 0% |
| [ui-skills (ibelick)](https://github.com/ibelick/ui-skills) | 8.4 (#6) | 10.1 (#14) | 19.1 (#16) | $18 / $29 / $9 | 0% / 0% / 0% |
| [Unslop UI playbook](https://github.com/JCarterJohnson/vibecoded-design-tells) | 8.4 (#7) | 7.0 (#2) | 11.8 (#7) | $20 / $24 / $7 | 0% / 0% / 0% |
| [One-line prompt](https://x.com/luinlee/status/2113085361836744764) | 8.5 (#8) | 7.6 (#3) | 18.8 (#14) | $12 / $20 / $7 | 0% / 0% / 0% |
| [Google Modern Web Guidance](https://developer.chrome.com/docs/modern-web-guidance/get-started) | 9.8 (#9) | 11.8 (#18) | 20.8 (#19) | $28 / $33 / $10 | 0% / 0% / 0% |
| [Hallmark](https://github.com/Nutlope/hallmark) | 10.1 (#10) | 8.1 (#4) | 11.0 (#6) | $54 / $64 / $14 | 8% / 4% / 0% |
| [huashu-design](https://github.com/alchaincyf/huashu-design) | 10.4 (#11) | 13.5 (#20) | 17.0 (#12) | $34 / $46 / $19 | 0% / 0% / 0% |
| [Anthropic frontend-design](https://github.com/anthropics/claude-plugins-official) | 10.7 (#12) | 9.6 (#10) | 14.6 (#9) | $21 / $28 / $7 | 0% / 0% / 0% |
| [Google DESIGN.md spec](https://github.com/google-labs-code/design.md) | 11.6 (#13) | 4.8 (#1) | 7.3 (#1) | $34 / $31 / $9 | 0% / 0% / 0% |
| **No skill** (baseline) | 12.5 (#14) | 9.3 (#9) | 19.0 (#15) | $15 / $24 / $7 | 0% / 0% / 0% |
| [tastemaker](https://github.com/codeswithroh/tastemaker) | 13.6 (#15) | 10.1 (#13) | 15.0 (#10) | $59 / $51 / $14 | 0% / 0% / 0% |
| [Impeccable](https://github.com/pbakaus/impeccable) | 14.1 (#16) | 9.6 (#11) | 8.1 (#2) | $141 / $84 / $22 | 4% / 0% / 0% |
| [Borrowed brand DESIGN.md (Linear)](https://github.com/VoltAgent/awesome-design-md) | 15.5 (#17) | 12.4 (#19) | 19.6 (#17) | $22 / $25 / $7 | 0% / 0% / 0% |
| [ux-skill (Laith0003)](https://github.com/Laith0003/ux-skill) | 16.8 (#18) | 9.0 (#8) | 10.7 (#5) | $91 / $56 / $10 | 0% / 0% / 0% |
| [UI UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | 17.6 (#19) | 11.3 (#17) | 21.7 (#20) | $30 / $30 / $8 | 0% / 0% / 0% |
| [Taste Skill](https://github.com/Leonxlnx/taste-skill) | 19.0 (#20) | 11.0 (#16) | 14.4 (#8) | $176 / $36 / $51 | 20% / 0% / 0% |

</details>

## How the test works

- The briefs describe five pages for a made-up product: a landing page, pricing, a dashboard, a sign-up page and a docs home. Each brief ([`briefs/`](briefs)) lists the facts, the forms and what doesn't exist, such as customers or testimonials. None of them says anything about design.
- Each setup is installed the way its README says, in a fresh Docker container. Then it gets the same task, model and effort. When a skill asks questions, it gets scripted answers taken from its own getting-started guide. All the scripts are in [`config/setups.yaml`](config/setups.yaml).
- Claude Code ran Opus 5.5, Opus 5.6 and Fable 5.2. Codex ran GPT-6.2 Sol and GPT-6.3 Astra. All five ran at medium effort. Opus 5.5, Opus 5.6 and Sol tried all 20 setups. Fable and Astra tried the two that cost nothing to set up: no skill and the one-line prompt. Every setup built every page 5 times.
- Every page went through the same checks: Design Slop Cop at a pinned version, a search for claims that aren't in the brief, a real submit of every form, [axe-core](https://github.com/dequelabs/axe-core) for accessibility, and the layout on a phone-sized screen.

The full method, including the fairness rules and how runs are scheduled and retried, is in [METHODOLOGY.md](METHODOLOGY.md).

## Look at the results yourself

- [`reports/prod-1/`](reports/prod-1): 1,000 pages, Opus 5.5 and GPT-6.2 Sol across all 20 setups. Open `index.html` for the ranking and a wall of every page. `pages.csv` has one row per page, `setups.csv` a ranking by median score, and `tells.csv` the AI tells each setup leaves behind.
- [`reports/models-1/`](reports/models-1): 100 pages, Fable 5.2 and GPT-6.3 Astra, compared with the older models in `compare.html`.
- [`reports/opus56-1/`](reports/opus56-1): 500 pages, Opus 5.6 across all 20 setups, compared with Opus 5.5 setup by setup in `compare.html`.
- [The raw data on Hugging Face](https://huggingface.co/datasets/dailydotdev/slop-bench) has all 1,600 pages: the HTML, the full agent conversation, screenshots at three widths and every score. You can browse the first screens and scores in the dataset viewer, or download any page's archive.

## Run it yourself

You need Docker, Node 20+, and a Claude Code and/or Codex login. A full run is expensive. Our 1,000 pages took about 3 days, $893 of Claude usage and 1 billion Codex tokens (about $248 at API prices), so start with one setup.

```bash
npm install
npx playwright install chromium
npm run vendor                      # downloads Design Slop Cop at the pinned commit
docker build -f docker/Dockerfile -t thousand-page-runner:1 .

export CLAUDE_CODE_OAUTH_TOKEN=...  # from `claude setup-token`
node src/cli.mjs run --batch try-1 --agents claude-code --setups no-skill --runs 1 --yes
node src/cli.mjs score  --batch try-1
node src/cli.mjs report --batch try-1   # open results/try-1/report/index.html
```

`node src/cli.mjs run --batch dry --pilot --runs 1 --mock` runs the whole pipeline with no model calls. [METHODOLOGY.md](METHODOLOGY.md) covers every command and setting.

## Add your skill

If you have a skill, prompt or design file that belongs in the next round, open a pull request that adds it to [`config/setups.yaml`](config/setups.yaml). [CONTRIBUTING.md](CONTRIBUTING.md) explains how.

## Limits

- Slop Cop is one checker. Its author measured 5 to 10% false positives, and a low score doesn't mean a page is good. We didn't run a human vote. The harness has one (`bench vote`) if you want to.
- We used every skill as it shipped. Six of them changed upstream during the 3-day run, and each page records the version it got.
- Every model ran at medium effort only, and the pages are single static sites, not full apps.
- One page out of 1,600 hit the 90-minute limit.

## Credits

Built by [daily.dev](https://daily.dev). Scored with [Design Slop Cop](https://github.com/AdrianKrebs/design-slop-cop) by Adrian Krebs. The one-line prompt is from [@luinlee](https://x.com/luinlee/status/2113085361836744764). Thanks to the authors of every skill we tested. They are linked in the table above. This repo doesn't contain their code. Each skill is downloaded from its own repo during a run.

## License

- The code (everything except `reports/`) is under the [MIT license](LICENSE).
- The results (`reports/`, the screenshots and the raw data) are under [CC BY 4.0](LICENSE-DATA). You can use them for anything, including commercial work, as long as you credit "Slop Bench by daily.dev" with a link to this repo.

If you use Slop Bench in a paper or post, [CITATION.cff](CITATION.cff) has the citation.
