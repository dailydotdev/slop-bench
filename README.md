# Slop Bench

**We had AI build 1,100 websites to find out what actually stops AI slop.**

| 1,100 | 2.0B | 1,956 | $1,336 |
|---|---|---|---|
| websites built | tokens used | AI tells caught | in API costs |

Most AI-built sites look the same: purple gradients, pill badges over the headline, made-up stats. Plenty of skills promise to fix that. We tested 18 of them in Claude Code and OpenAI's Codex, plus a run with no skill and a run with a single line of text. Every setup built the same 5 pages, 5 times each, and every page went through the same checks.

All the pages, scores and code are here. You can browse every page at **[daily.dev/slop-bench](https://daily.dev/slop-bench)**.

## The short answer

No skill wins everywhere. Impeccable ranks #2 on Codex, but on Claude it does worse than installing nothing. The two things that helped most were not skills at all: a newer model, and one line of text in the file your agent reads first (CLAUDE.md or AGENTS.md).

## What we found

1. Impeccable is the #2 setup on GPT-6.2 Sol, with a score of 8.1. On Opus 5.5 it scores 14.1, which is worse than no skill at all (12.5), and its 25 pages cost $150.
2. Six of the 18 skills made Claude worse. On Opus 5.5 they left more AI tells than installing nothing. Five did the same on GPT-6.2 Sol, so a popular skill is not a safe bet.
3. The worst pages in the test were also the priciest. Taste Skill on Opus 5.5 cost $176 for 25 pages and took about 40 minutes per page. It came last (19.0), and 44% of its pages included a claim that wasn't in the brief.
4. One line of text beat 11 skills: "Let the layout do the explaining." With that line in CLAUDE.md, Opus 5.5 went from 12.5 to 8.5, at $0.47 a page. Fable 5.2 with the same line scored 5.3, the best result in the whole test, and didn't make up a single claim. On GPT-6.2 Sol the line made no difference (18.8).
5. A newer model beat 13 of the 18 skills. Fable 5.2 with nothing installed scores 7.8, better than 13 skills do on Opus 5.5. GPT-6.3 Astra cut Codex's score from 19.0 to 9.3 and used half the tokens.
6. Claude makes things up more often than Codex. Fake stats, fake user counts and testimonials nobody gave showed up on 23% of Claude Code's pages and 13% of Codex's. With tastemaker on Opus 5.5 it was 44%.

## What the score means

[Design Slop Cop](https://github.com/AdrianKrebs/design-slop-cop) is a free checker that looks for 14 things that make a site look AI-made, like a pill badge above the headline, a row of giant stats or a purple gradient. The score is the share of those 14 it found, out of 100. Two patterns found is 14, none is 0. **Lower is better.** The numbers below are averages over each setup's 25 pages.

## Pick a setup for your AI

| Your AI | Best result | Then | Nothing installed |
|---|---|---|---|
| Claude Code, Opus 5.5 | [unslop (heydamir)](https://github.com/heydamir/unslop), 5.4 | [anti-ui-slop](https://github.com/github/awesome-copilot), 5.9 | 12.5 |
| Claude Code, Fable 5.2 | One-line prompt, 5.3 | | 7.8 |
| Codex, GPT-6.2 Sol | [Google DESIGN.md](https://github.com/google-labs-code/design.md), 7.3 | [Impeccable](https://github.com/pbakaus/impeccable), 8.1 | 19.0 |
| Codex, GPT-6.3 Astra | Nothing installed, 9.3 | One-line prompt, 9.8 | 9.3 |

The one-line prompt, from [@luinlee](https://x.com/luinlee/status/2113085361836744764). Put it in CLAUDE.md for Claude Code or AGENTS.md for Codex:

```
Avoid unnecessary secondary labels and descriptions. Let the layout do the explaining.
```

<details>
<summary><b>All 20 setups on Opus 5.5 and GPT-6.2 Sol</b></summary>

Sorted by the Opus 5.5 score. Rank on each model is in brackets. Claude Code reports what each page would cost at API prices. Codex only reports tokens, so its cost is our estimate from those tokens at OpenAI's API list prices for GPT-6.2 Sol ($2 per million input tokens, $0.10 cached, $10 output). We ran Codex on a ChatGPT plan, so nothing was billed per token. "Made-up claims" is the share of pages with a claim, number or testimonial that wasn't in the brief.

| Setup | Opus 5.5 score | GPT-6.2 Sol score | Cost for 25 pages (Opus / Sol) | Made-up claims (Opus / Sol) |
|---|---:|---:|---:|---:|
| [unslop (heydamir)](https://github.com/heydamir/unslop) | 5.4 (#1) | 9.6 (#3) | $66 / $20 | 16% / 16% |
| [anti-ui-slop (UIZZE)](https://github.com/github/awesome-copilot) | 5.9 (#2) | 17.8 (#13) | $18 / $7 | 24% / 8% |
| [Emil Kowalski's skills](https://github.com/emilkowalski/skills) | 7.0 (#3) | 20.0 (#18) | $26 / $8 | 20% / 16% |
| [Refero skill](https://github.com/referodesign/refero_skill) | 7.0 (#4) | 15.4 (#11) | $24 / $9 | 28% / 16% |
| [frontend-design-deslop (samber)](https://github.com/samber/cc-skills) | 7.3 (#5) | 9.6 (#4) | $36 / $10 | 20% / 8% |
| [ui-skills (ibelick)](https://github.com/ibelick/ui-skills) | 8.4 (#6) | 19.1 (#16) | $18 / $9 | 12% / 12% |
| [Unslop UI playbook](https://github.com/JCarterJohnson/vibecoded-design-tells) | 8.4 (#7) | 11.8 (#7) | $20 / $7 | 24% / 12% |
| [One-line prompt](https://x.com/luinlee/status/2113085361836744764) | 8.5 (#8) | 18.8 (#14) | $12 / $7 | 12% / 12% |
| [Google Modern Web Guidance](https://developer.chrome.com/docs/modern-web-guidance/get-started) | 9.8 (#9) | 20.8 (#19) | $28 / $10 | 12% / 16% |
| [Hallmark](https://github.com/Nutlope/hallmark) | 10.1 (#10) | 11.0 (#6) | $54 / $14 | 12% / 16% |
| [huashu-design](https://github.com/alchaincyf/huashu-design) | 10.4 (#11) | 17.0 (#12) | $34 / $28 | 16% / 12% |
| [Anthropic frontend-design](https://github.com/anthropics/claude-plugins-official) | 10.7 (#12) | 14.6 (#9) | $21 / $7 | 20% / 8% |
| [Google DESIGN.md spec](https://github.com/google-labs-code/design.md) | 11.6 (#13) | 7.3 (#1) | $44 / $11 | 16% / 12% |
| **No skill** (baseline) | 12.5 (#14) | 19.0 (#15) | $15 / $7 | 20% / 12% |
| [tastemaker](https://github.com/codeswithroh/tastemaker) | 13.6 (#15) | 15.0 (#10) | $59 / $14 | 44% / 16% |
| [Impeccable](https://github.com/pbakaus/impeccable) | 14.1 (#16) | 8.1 (#2) | $150 / $24 | 24% / 12% |
| [Borrowed brand DESIGN.md (Linear)](https://github.com/VoltAgent/awesome-design-md) | 15.5 (#17) | 19.6 (#17) | $22 / $7 | 20% / 12% |
| [ux-skill (Laith0003)](https://github.com/Laith0003/ux-skill) | 16.8 (#18) | 10.7 (#5) | $107 / $10 | 48% / 16% |
| [UI UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | 17.6 (#19) | 21.7 (#20) | $30 / $8 | 20% / 16% |
| [Taste Skill](https://github.com/Leonxlnx/taste-skill) | 19.0 (#20) | 14.4 (#8) | $176 / $51 | 44% / 20% |

</details>

## How the test works

- The briefs describe five pages for a made-up product: a landing page, pricing, a dashboard, a sign-up page and a docs home. Each brief ([`briefs/`](briefs)) lists the facts, the forms and what doesn't exist, such as customers or testimonials. None of them says anything about design.
- Each setup is installed the way its README says, in a fresh Docker container. Then it gets the same task, model and effort. When a skill asks questions, it gets scripted answers taken from its own getting-started guide. All the scripts are in [`config/setups.yaml`](config/setups.yaml).
- Claude Code ran Opus 5.5 and Fable 5.2. Codex ran GPT-6.2 Sol and GPT-6.3 Astra. All four ran at medium effort. Opus and Sol tried all 20 setups. Fable and Astra tried the two that cost nothing to set up: no skill and the one-line prompt. Every setup built every page 5 times.
- Every page went through the same checks: Design Slop Cop at a pinned version, a search for claims that aren't in the brief, a real submit of every form, [axe-core](https://github.com/dequelabs/axe-core) for accessibility, and the layout on a phone-sized screen.

The full method, including the fairness rules and how runs are scheduled and retried, is in [METHODOLOGY.md](METHODOLOGY.md).

## Look at the results yourself

- [`reports/prod-1/`](reports/prod-1): 1,000 pages, Opus 5.5 and GPT-6.2 Sol across all 20 setups. Open `index.html` for the ranking and a wall of every page. `pages.csv` has one row per page, `setups.csv` a ranking by median score, and `tells.csv` the AI tells each setup leaves behind.
- [`reports/models-1/`](reports/models-1): 100 pages, Fable 5.2 and GPT-6.3 Astra, compared with the older models in `compare.html`.
- [The raw data on Hugging Face](https://huggingface.co/datasets/dailydotdev/slop-bench) has all 1,100 pages: the HTML, the full agent conversation, screenshots at three widths and every score. You can browse the first screens and scores in the dataset viewer, or download any page's archive.

## Run it yourself

You need Docker, Node 20+, and a Claude Code and/or Codex login. A full run is expensive. Our 1,000 pages took about 3 days, $959 of Claude usage and 1 billion Codex tokens (about $270 at API prices), so start with one setup.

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
- One page out of 1,100 hit the 90-minute limit.

## More from daily.dev

- [Dev Headline Bench](https://github.com/dailydotdev/dev-headline-bench): which AI is best at developer copywriting? 15 models from 8 labs on 600 real daily.dev headline pairs, graded by what developers actually clicked. Dataset on [Hugging Face](https://huggingface.co/datasets/dailydotdev/dev-headline-bench), results at [business.daily.dev/dev-headline-bench](https://business.daily.dev/dev-headline-bench/).

## Credits

Built by [daily.dev](https://daily.dev). Scored with [Design Slop Cop](https://github.com/AdrianKrebs/design-slop-cop) by Adrian Krebs. The one-line prompt is from [@luinlee](https://x.com/luinlee/status/2113085361836744764). Thanks to the authors of every skill we tested. They are linked in the table above. This repo doesn't contain their code. Each skill is downloaded from its own repo during a run.

## License

- The code (everything except `reports/`) is under the [MIT license](LICENSE).
- The results (`reports/`, the screenshots and the raw data) are under [CC BY 4.0](LICENSE-DATA). You can use them for anything, including commercial work, as long as you credit "Slop Bench by daily.dev" with a link to this repo.

If you use Slop Bench in a paper or post, [CITATION.cff](CITATION.cff) has the citation.
