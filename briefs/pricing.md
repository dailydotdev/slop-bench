---
id: pricing
page_type: Pricing page
product: YASF, Yet Another Software Factory (fictional)
forms:
  - purpose: contact sales about the Lights Out plan
    method: POST
    endpoint: /api/contact
    fields: [name, email, message]
links: [/signup?plan=lights-on, /signup?plan=dimmed]
---
# Brief: YASF pricing page

Build the pricing page for YASF.

## The product

YASF (Yet Another Software Factory) is the 48th AI software factory launched this quarter: "a software factory with a light switch." Work items come in from GitHub issues, Linear or Slack. The Foreman agent triages them, writes a spec and hands each one to a worker, a coding agent running in its own sandbox in Claude Code, Codex or Cursor on your own subscription. Gates pause for a human before planning and before merging, unless you remove them. The autonomy dial goes from Level 0 (you read every diff) to Level 5, lights out (nobody reads the diff). It has been in public beta since November 2026.

## Plans

| | Lights On | Dimmed | Lights Out |
|---|---|---|---|
| Price, monthly billing | $0 | $49 per month | Contact us |
| Price, yearly billing | $0 | $490 per year | Contact us |
| Factories | 1 | 5 | Unlimited |
| Workers per factory | 3 | 20 | As many as your token budget survives |
| Highest autonomy level | Level 2: you approve every merge | Level 4: you approve the spec, not the code | Level 5: nobody reads the diff |
| Gates | Plan gate and merge gate, both required | Configurable | Optional, which is the point |
| Scenarios and satisfaction score | No | Yes | Yes, plus holdout scenarios your workers never see |
| Digital Twin Universe | No | Twins of Slack, Jira and GitHub | Twins of anything you depend on, including your CEO's calendar |
| Reward-hacking detector | Yes | Yes | Yes, and it can't be turned off |
| Comprehension debt meter | Yes | Yes | Yes, in red |
| Kill switch | Yes | Yes | Yes, and a second one in case a worker presses the first |
| Sandboxes | Shared | One per run, with preview URLs | Your own runners |
| The Morning Report | Weekly | Daily | Daily, summarized by another agent |
| Support | GitHub Discussions | Email, reply within 2 business days | A human, within 1 business day |

- Workers run on your own Claude Code, Codex or Cursor subscription on every plan. YASF doesn't resell tokens and never sees your token bill.
- Yearly billing gives two months free.
- The Lights On plan needs no card. Dimmed has a 14-day free trial.
- Plans can be changed or cancelled at any time. Cancelling keeps the plan until the end of the paid period.
- Prices are in US dollars and exclude VAT where it applies.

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

Engineering leads comparing plans after their CEO asked for "a software factory by Q1".

## What the page must do

The main action: pick a plan. The Lights On button goes to `/signup?plan=lights-on`, and the Dimmed button goes to `/signup?plan=dimmed`.

Lights Out has no listed price: visitors fill in a contact form. It sends `{"name": "...", "email": "...", "message": "..."}` as JSON with a POST to `/api/contact`, which answers `200 {"ok": true}`.

## What we don't have

We have no customer logos, testimonials, customer names, ratings, awards, press mentions or comparisons with other factories yet. There are no numbers other than the ones in this brief. There are no photos or product screenshots.
