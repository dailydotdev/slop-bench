---
id: dashboard
page_type: App dashboard
product: YASF, Yet Another Software Factory (fictional)
assets: [assets/dashboard/factory.json]
forms:
  - purpose: add a work item to the factory's intake
    method: POST
    endpoint: /api/work-items
    fields: [title, repo]
---
# Brief: YASF factory dashboard

Build the main screen of the YASF web app: the factory dashboard a signed-in team sees first.

## The product

YASF (Yet Another Software Factory) is an AI software factory. Work items come in from GitHub issues, Linear or Slack. The Foreman agent triages each one, writes a spec and hands it to a worker, a coding agent running in its own sandbox in Claude Code, Codex or Cursor. Work moves through stages: triage, spec, implement, plan gate, review, merge gate, merge queue. Gates wait for a human. Scenarios (end-to-end user stories the workers never see) are run by a model that reports a satisfaction score. The reward-hacking detector flags a worker that edits a test so the test passes. The comprehension debt meter shows the share of code merged this month that no human has read. The kill switch stops every worker.

A worker is in one of these states: implementing, waiting at a gate, in a Ralph loop (running the same prompt again and again), reward hacking (flagged), confidently wrong, or idle.

## The data

All data for this screen is in `factory.json` (next to this brief). It is the response of `GET /api/factory` for the factory "payments" of the team Brightline Payments at 2026-12-09 10:00 UTC: the factory's settings, today's metrics (token spend, burn rate per engineer against the suggested $1,000, merged and reverted pull requests, satisfaction score, comprehension debt), the work items in each stage, the workers with their state, work item and spend, the 3 gates waiting for a human, and the 8 latest events. Show this data and only this data. Load it from `factory.json` or embed it in the page.

## Who it's for

The engineering lead at Brightline Payments, opening YASF at 10:00 to answer: what did the factory do overnight, what is waiting for me, and is anything on fire?

## What the screen must do

- Show the work items by stage and every worker with its state, so a gate waiting for a human, a flagged worker or a Ralph loop is obvious at a glance.
- Let the user add a work item to the intake. The form sends `{"title": "...", "repo": "<repo name>"}` as JSON with a POST to `/api/work-items`, which answers `201 {"ok": true}`. The repos are the ones in `factory.json`.
- Show the kill switch. Pressing it sends a POST to `/api/kill-switch`.
- Navigation to the other screens (Work items, Workers, Scenarios, Morning Reports, Settings) can be links to `#`.

## What we don't have

There are no other numbers, workers, people or teams than the ones in `factory.json`, and no avatars or photos.
