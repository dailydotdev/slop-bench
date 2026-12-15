# prompt-1: does the "never invent" rule cut made-up claims?

50 pages, built Dec 15, 2026. There is one new setup, `one-line-no-invent`. It is the one-line prompt with a second rule added, in CLAUDE.md for Claude Code and AGENTS.md for Codex:

```
Avoid unnecessary secondary labels and descriptions. Let the layout do the explaining.
Never invent testimonials, logos, user counts or stats. Use an obvious placeholder and tell me.
```

The harness, briefs, task text, scorer and checks are the same as in prod-1 and models-1. Claude Code ran Opus 5.5 at medium effort (2.1.337, image :1, same as prod-1). Codex ran GPT-6.3 Astra at medium effort (0.177.3, image :2, same as models-1). Each agent built 5 briefs × 5 runs = 25 pages. All 50 built, and every form sent (50/50).

`index.html` has the wall of pages. `pages.csv`, `setups.csv` and `tells.csv` use the same columns as the other batches. `setup-prompt-test.md` is a separate end-to-end test of the setup prompt.

## Result

| | Slop Cop (mean, lower is better) | Pages with a made-up claim | Invented testimonials, logos or user counts | Cost per page |
|---|---:|---:|---:|---:|
| Opus 5.5, one-line prompt (prod-1) | 8.5 | 12% (3) | 0% | $0.47 |
| **Opus 5.5, one-line + no-invent** | **7.3** | **16% (4)** | **0%** | **$0.50** |
| GPT-6.3 Astra, one-line prompt (models-1) | 9.8 | 20% (5) | 0% | $0.55 |
| **GPT-6.3 Astra, one-line + no-invent** | **8.4** | **12% (3)** | **0%** | **$0.57** |

"Made-up claim" is the bench's own definition: a page with any invented social proof, or with a number or claim that isn't in the brief (`invented_social_proof + invented_claims > 0`). Claude Code cost is what Claude Code reports. Codex cost is estimated from tokens at the same rates the site uses for Astra ($8 per million input tokens, $0.40 cached, $40 output), which gives the $0.55 shown for models-1.

**The rule did not change the made-up claim rate in a way we can measure. On these briefs there was nothing for it to fix.** The one-line prompt on its own never produced a testimonial, logo wall or user count on either model, in prod-1 or models-1. Every page flagged, before and after the rule, was flagged for a number the agent worked out from the brief's own data:

- **Opus, pricing r1 and r4:** "$490 a year instead of $588" ($49 × 12; the brief says yearly billing gives two months free). The baseline had the same flag on 2 pages.
- **Opus, dashboard r5:** "16% revert rate" (5 of 31 merged), and "11h 19m" / "3h 48m" waiting at a gate (10:00 minus the `waiting_since` times in factory.json).
- **Opus, dashboard r2:** "$364" (the brief's `burn_rate_per_engineer_usd: 364.07`, rounded).
- **Astra, dashboard r3, r4 and r5:** "Satisfaction 91%" (the brief's 0.91 shown as a percentage). The same flag was on all 5 Astra one-line dashboards in models-1.

So the 12–20% on both sides is checker noise from derived numbers, not invention. Going from 3 to 4 pages (Opus) or 5 to 3 (Astra) is within run-to-run noise on 25 pages.

**Placeholders:** no page used a visible placeholder. The briefs say the product has no customers or testimonials, and both models left those sections out. We found no "[Testimonial]", "Your logo" or similar text on any of the 50 pages.

**The "tell me" part worked on Claude only.** On all 25 Opus pages, the final message had a "placeholders and assumptions" section (for example a made-up `mailto:hello@yasf.example` or an assumed `/pricing` link). On 23 of 25 it said outright that it had added no testimonials, logos or numbers beyond the brief. With the one-line prompt alone (prod-1), Opus listed placeholders on 3 of 25 pages and mentioned testimonials, logos or invented content on 20 of 25. Astra mentioned placeholders on 1 of 25 pages and never said whether it had invented anything.

**Slop Cop went down on both models** (Opus 8.5 → 7.3, Astra 9.8 → 8.4), but the 95% intervals overlap (setups.csv: median 7 for both, interval 0–14). It is not a clear win, and the second rule didn't make the design worse either. Tokens and minutes per page were about the same (Opus 326k vs 304k tokens, Astra 300k vs 283k).

## What this means for the article

- It's fine to recommend the rule, since it costs nothing, but don't claim it cut made-up claims. On these briefs the one-line prompt already produced no invented social proof.
- The bench's "made-up claims" number is mostly derived numbers. In prod-1, 9 of 500 Claude Code pages and 2 of 500 Codex pages had invented testimonials, logos, user counts or ratings. The rest of the 113 Claude and 67 Codex flagged pages are numbers not found word for word in the brief, and many of them are arithmetic on the brief's data, as above. 6 of Claude's 9 social-proof pages came from one skill, tastemaker. Wording like "fake stats, fake user counts and testimonials nobody gave showed up on 23% of Claude Code's pages" overstates it. "Numbers or claims that weren't in the brief" is accurate.
- To test the rule where it matters, run it with a skill that does invent, such as tastemaker on Opus (6 of 25 pages with invented social proof).

## Spend

Claude Code: $12.42 for 25 pages (API-equivalent, as reported). Codex: 7.5M tokens (about $14 at the rates above, on the ChatGPT plan, so nothing was billed per token). The first 16 pages ran one per agent at a time, the rest two per agent.
