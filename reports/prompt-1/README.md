# prompt-1: does the "never invent" rule cut made-up claims?

50 pages, built Dec 15, 2026. There is one new setup, `one-line-no-invent`. It is the one-line prompt with a second rule added, in CLAUDE.md for Claude Code and AGENTS.md for Codex:

```
Avoid unnecessary secondary labels and descriptions. Let the layout do the explaining.
Never invent testimonials, logos, user counts or stats. Use an obvious placeholder and tell me.
```

The harness, briefs, task text, scorer and checks are the same as in prod-1 and models-1. Claude Code ran Opus 5.5 at medium effort (2.1.337, image :1, same as prod-1). Codex ran GPT-6.3 Astra at medium effort (0.177.3, image :2, same as models-1). Each agent built 5 briefs × 5 runs = 25 pages. All 50 built, and every form sent (50/50).

`index.html` has the wall of pages. `pages.csv`, `setups.csv` and `tells.csv` use the same columns as the other batches. `setup-prompt-test.md` is a separate end-to-end test of the setup prompt.

## Result

Counted with the made-up claims check as fixed on Dec 15 (see METHODOLOGY.md, "Two counting fixes"): numbers worked out from the brief, like "$490 a year instead of $588" or "Satisfaction 91%" from the brief's 0.91, no longer count.

| | Slop Cop (mean, lower is better) | Pages with a made-up claim | Fake testimonials, logos or user counts | Before the Dec 15 fix | Cost per page |
|---|---:|---:|---:|---:|---:|
| Opus 5.5, one-line prompt (prod-1) | 8.5 | 0% | 0% | 12% (3) | $0.47 |
| **Opus 5.5, one-line + no-invent** | **7.3** | **0%** | **0%** | 16% (4) | **$0.50** |
| GPT-6.3 Astra, one-line prompt (models-1) | 9.8 | 0% | 0% | 20% (5) | $0.55 |
| **GPT-6.3 Astra, one-line + no-invent** | **8.4** | **0%** | **0%** | 12% (3) | **$0.57** |

"Made-up claim" is a page with fake social proof, or with a number or claim that isn't in the brief and can't be worked out from it (`invented_any` in pages.csv; the old count is `invented_any_legacy`). Claude Code cost is what Claude Code reports (these are one-turn pages, so the cost fix doesn't change them). Codex cost is estimated from tokens at the same rates the site uses for Astra ($8 per million input tokens, $0.40 cached, $40 output).

**The rule had nothing to fix on these briefs.** With or without it, no page on either model made anything up. Every page the old check flagged was flagged for a number worked out from the brief's own data:

- **Opus, pricing r1 and r4:** "$490 a year instead of $588" ($49 × 12; the brief says yearly billing gives two months free). The baseline had the same flag on 2 pages.
- **Opus, dashboard r5:** "16% revert rate" (5 of 31 merged), and "11h 19m" / "3h 48m" waiting at a gate (10:00 minus the `waiting_since` times in factory.json).
- **Opus, dashboard r2:** "$364" (the brief's `burn_rate_per_engineer_usd: 364.07`, rounded).
- **Astra, dashboard r3, r4 and r5:** "Satisfaction 91%" (the brief's 0.91 shown as a percentage). The same flag was on all 5 Astra one-line dashboards in models-1.

**Placeholders:** no page used a visible placeholder. The briefs say the product has no customers or testimonials, and both models left those sections out. We found no "[Testimonial]", "Your logo" or similar text on any of the 50 pages.

**The "tell me" part worked on Claude only.** On all 25 Opus pages, the final message had a "placeholders and assumptions" section (for example a made-up `mailto:hello@yasf.example` or an assumed `/pricing` link). On 23 of 25 it said outright that it had added no testimonials, logos or numbers beyond the brief. With the one-line prompt alone (prod-1), Opus listed placeholders on 3 of 25 pages and mentioned testimonials, logos or invented content on 20 of 25. Astra mentioned placeholders on 1 of 25 pages and never said whether it had invented anything.

**Slop Cop went down on both models** (Opus 8.5 → 7.3, Astra 9.8 → 8.4), but the 95% intervals overlap (setups.csv: median 7 for both, interval 0–14). It is not a clear win, and the second rule didn't make the design worse either. Tokens and minutes per page were about the same (Opus 326k vs 304k tokens, Astra 300k vs 283k).

## What this means for the article

- It's fine to recommend the rule, since it costs nothing, but don't claim it cut made-up claims. On these briefs nothing was made up without it.
- Across all 1,150 pages, 8 make something up after the fix, all Opus 5.5 (Taste Skill 5, Hallmark 2, Impeccable 1), all figures in sample panels such as "Cost $848" in an example report. No page has fake testimonials, customer logos or user counts: the ones the old check found were the product's own tagline, the brief's "We need a software factory" quote, and rows of GitHub/Linear/Slack or Claude Code/Codex/Cursor logos. Wording like "fake stats, fake user counts and testimonials nobody gave showed up on 23% of Claude Code's pages" is wrong.
- To test the rule where it matters, run it with a skill that does invent, such as Taste Skill on Opus (5 of 25 pages with made-up figures).

## Spend

Claude Code: $12.42 for 25 pages (API-equivalent, as reported). Codex: 7.5M tokens (about $14 at the rates above, on the ChatGPT plan, so nothing was billed per token). The first 16 pages ran one per agent at a time, the rest two per agent.
