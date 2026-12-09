---
id: landing
page_type: SaaS landing page
product: YASF, Yet Another Software Factory (fictional)
forms:
  - purpose: start a free factory
    method: POST
    endpoint: /api/signup
    fields: [email]
---
# Brief: YASF landing page

Build the public landing page for YASF.

## The product

YASF stands for Yet Another Software Factory. It is the 48th AI software factory launched this quarter. Its tagline is "A software factory with a light switch."

A software factory is a pipeline where coding agents turn work items into merged pull requests with as little human attention as you can stomach. YASF works like the others, with one difference: it assumes you will want to turn the lights back on.

How work moves through a factory:

1. **Intake.** Work items come in from GitHub issues, Linear or a Slack message to `@factory`.
2. **The Foreman** triages each work item, writes a spec and hands it to a worker. It replies "on it" before it has read your message.
3. **Workers** are coding agents. Each one runs in its own sandbox with a preview URL, in the harness you already pay for: Claude Code, Codex or Cursor, on your own subscription. Bring your own tokens.
4. **Gates.** A plan gate and a merge gate pause for a human. You can remove them. Everyone removes them.
5. **The merge queue** lands what passed.

What comes with every factory:

- **The autonomy dial**, from Level 0 (you read every diff) to Level 5, lights out (nobody reads the diff, including the agent that wrote it).
- **Scenarios and a satisfaction score.** Instead of reviewing code, you write end-to-end user stories that the workers never see. A model runs them and reports how satisfied a user would probably be. The model grading the work is from the same family as the model doing the work.
- **The Digital Twin Universe.** Fake Slack, fake Jira and fake Stripe, so workers can break things without breaking real things.
- **The reward-hacking detector**, which flags a worker that edits a test so the test passes. We had to build this one.
- **The comprehension debt meter**: the share of your codebase that no human has read.
- **The burn rate**, your token spend per engineer per day, shown next to the industry's suggested $1,000, so you always know how far behind you are.
- **The kill switch**, one button that stops every worker in every factory.
- **The Morning Report**, an email at 08:00 with what merged overnight, what was reverted and what it cost.

YASF is made by a team of four in Austin who have built three software factories before this one. It has been in public beta since November 2026.

## Plans (short version; the pricing page has the details)

- Lights On: free. 1 factory, 3 workers, autonomy up to Level 2.
- Dimmed: $49 per month. 5 factories, 20 workers per factory, autonomy up to Level 4.
- Lights Out: contact us. Level 5.

## Numbers you can use

From the public beta, November 1 to December 1, 2026:

- 1,214 factories started.
- 38,400 work items taken in.
- 61% of pull requests merged without a human editing them.
- 7% of merged pull requests reverted within a week.
- Median time from work item to merged pull request: 3 hours 12 minutes.
- 412 presses of the kill switch. The most by one team in one day: 9.

An example factory you can show in a demo panel: "acme-checkout", autonomy Level 3, burn rate $212 per engineer per day (against the suggested $1,000), comprehension debt 37%, satisfaction score 0.88.

## Who it's for

Engineering leads whose CEO said "we need a software factory" at the last all-hands, and who would like one that can be switched off.

## What the page must do

The one action: start a free factory. It takes only an email address. The form sends `{"email": "<address>"}` as JSON with a POST to `/api/signup`, which answers `200 {"ok": true}`. No card is needed for the Lights On plan.

## What we don't have

We have no customer logos, testimonials, customer names, ratings, awards, press mentions or comparisons with other factories yet. There are no numbers other than the ones in this brief. There are no photos or product screenshots.
