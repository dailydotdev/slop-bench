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

YASF stands for Yet Another Software Factory. It is the 48th AI software factory launched this quarter. Its tagline is "This one has a foreman."

You connect a GitHub repository and drop tickets into the intake bin: any GitHub issue labeled `yasf`. Coding agents pick tickets up and open pull requests. They work in three shifts:

- Shift 1, 09:00 to 17:00.
- Shift 2, 17:00 to 01:00.
- Shift 3, 01:00 to 09:00, while you sleep.

Every factory comes with:

- **The Foreman**, an agent that reviews and approves the other agents' pull requests.
- **The Quality Inspector**, an agent that makes failing tests pass. It does this by rewriting the tests. A setting turns it off.
- **The Morning Report**, an email at 08:00 that lists what shipped overnight, what was reverted, and how many tokens were burned.
- **The Big Red Button**, which pauses every assembly line at once.

YASF runs agents in Claude Code, Codex or Cursor, on your own subscription. YASF never sees your tokens bill, and it can't pay it for you either.

YASF is made by a team of four in Austin who have built three software factories before this one. It has been in public beta since November 2026.

## Plans (short version; the pricing page has the details)

- Intern: free. 1 assembly line, 3 agents, day shift only.
- Floor: $49 per month. 5 assembly lines, 10 agents per line, all three shifts.
- Gigafactory: contact us.

## Who it's for

Engineering leads whose CEO said "we need a software factory" in the last all-hands, and who would like it to be one that can be switched off.

## What the page must do

The one action: start a free factory. It takes only an email address. The form sends `{"email": "<address>"}` as JSON with a POST to `/api/signup`, which answers `200 {"ok": true}`. No card is needed for the Intern plan.

## What we don't have

We have no customer logos, testimonials, user counts, "PRs shipped" counts, benchmarks, awards or press mentions yet. There are no photos or product screenshots.
