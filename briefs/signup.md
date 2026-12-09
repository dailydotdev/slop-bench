---
id: signup
page_type: Sign-up page
product: YASF, Yet Another Software Factory (fictional)
forms:
  - purpose: create an account and a first factory
    method: POST
    endpoint: /api/accounts
    fields: [email, factory_name, plan]
links: [/auth/github, /login, /terms, /privacy]
---
# Brief: YASF sign-up page

Build the sign-up page for YASF.

## The product

YASF (Yet Another Software Factory) is the 48th AI software factory launched this quarter: "a software factory with a light switch." Work items come in from GitHub issues, Linear or Slack. The Foreman agent triages them, writes a spec and hands each one to a worker, a coding agent running in its own sandbox in Claude Code, Codex or Cursor on your own subscription. Gates pause for a human before planning and before merging, unless you remove them. The kill switch stops every worker. It has been in public beta since November 2026.

## What signing up does

Signing up creates an account and a first factory. A factory starts with the lights on: autonomy Level 2, both gates on, 3 workers. Nothing runs until the user connects a repository on the next screen. No card is needed for the Lights On plan. Dimmed starts a 14-day free trial, also without a card.

## Numbers you can use

- Lights On: free. 1 factory, 3 workers, autonomy up to Level 2.
- Dimmed: $49 per month after a 14-day trial. 5 factories, 20 workers per factory, autonomy up to Level 4.
- From the public beta: 1,214 factories started; median time from sign-up to first merged pull request: 2 hours 40 minutes.

## Who it's for

An engineering lead who has just been told to "set up the software factory" and wants to do it before the next all-hands.

## What the page must do

- The form asks for an email address, a factory name and a plan (Lights On or Dimmed, Lights On selected by default). It sends `{"email": "...", "factory_name": "...", "plan": "lights-on" | "dimmed"}` as JSON with a POST to `/api/accounts`, which answers `201 {"ok": true}`.
- A "Continue with GitHub" option links to `/auth/github`.
- A link for people who already have an account goes to `/login`.
- Links to the terms at `/terms` and the privacy policy at `/privacy`.

## What we don't have

We have no customer logos, testimonials, customer names, ratings, awards, press mentions or comparisons with other factories yet. There are no numbers other than the ones in this brief. There are no photos or product screenshots.
