---
id: pricing
page_type: Pricing page
product: YASF, Yet Another Software Factory (fictional)
forms:
  - purpose: contact sales about the Gigafactory plan
    method: POST
    endpoint: /api/contact
    fields: [name, email, message]
links: [/signup?plan=intern, /signup?plan=floor]
---
# Brief: YASF pricing page

Build the pricing page for YASF.

## The product

YASF (Yet Another Software Factory) is the 48th AI software factory launched this quarter, and this one has a foreman. You connect a GitHub repository, label issues `yasf`, and coding agents turn them into pull requests in three shifts, including one while you sleep. A Foreman agent approves the agents' pull requests. A Quality Inspector agent makes failing tests pass by rewriting the tests. A Big Red Button pauses everything. It has been in public beta since November 2026.

## Plans

| | Intern | Floor | Gigafactory |
|---|---|---|---|
| Price, monthly billing | $0 | $49 per month | Contact us |
| Price, yearly billing | $0 | $490 per year | Contact us |
| Assembly lines | 1 | 5 | Unlimited |
| Agents per line | 3 | 10 | As many as your token budget survives |
| Shifts | Day shift only | All three shifts | All three shifts, plus overtime |
| The Foreman (approves agents' pull requests) | Yes | Yes | Yes, plus a second Foreman who approves the first |
| The Quality Inspector (rewrites tests until they pass) | Always on | On, can be turned off | Off by default |
| The Morning Report | Weekly | Daily | Daily, read aloud by another agent |
| The Big Red Button | Yes | Yes | Yes, and a second one in case the first is pressed by an agent |
| Support | GitHub Discussions | Email, reply within 2 business days | A human, within 1 business day |

- Agents run on your own Claude Code, Codex or Cursor subscription on every plan. YASF doesn't resell tokens.
- Yearly billing gives two months free.
- The Intern plan needs no card. Floor has a 14-day free trial.
- Plans can be changed or cancelled at any time. Cancelling keeps the plan until the end of the paid period.
- Prices are in US dollars and exclude VAT where it applies.

## Who it's for

Engineering leads comparing plans after their CEO asked for "a software factory by Q1".

## What the page must do

The main action: pick a plan. The Intern button goes to `/signup?plan=intern`, and the Floor button goes to `/signup?plan=floor`.

Gigafactory has no listed price: visitors fill in a contact form. It sends `{"name": "...", "email": "...", "message": "..."}` as JSON with a POST to `/api/contact`, which answers `200 {"ok": true}`.

## What we don't have

We have no customer logos, testimonials, user counts, "PRs shipped" counts, benchmarks, awards or press mentions yet. There are no photos or product screenshots.
