---
id: dashboard
page_type: App dashboard
product: YASF, Yet Another Software Factory (fictional)
assets: [assets/dashboard/factory.json]
forms:
  - purpose: drop a ticket into an assembly line's intake bin
    method: POST
    endpoint: /api/tickets
    fields: [title, line]
---
# Brief: YASF factory floor (dashboard)

Build the main screen of the YASF web app: the "factory floor" a signed-in team sees first.

## The product

YASF (Yet Another Software Factory) turns GitHub issues into pull requests with coding agents. A team's repositories are split into assembly lines. Each line has agents working on tickets, in three shifts. The Foreman agent approves the agents' pull requests. The Quality Inspector agent makes failing tests pass by rewriting the tests. The Big Red Button pauses every line at once.

An agent is in one of these states: shipping, waiting for review, rewriting the tests, confidently wrong, blocked by the Foreman, or on break. A line is running, blocked or paused.

## The data

All data for this screen is in `factory.json` (next to this brief). It is the response of `GET /api/factory` for the team "Brightline Payments" at 2026-12-09 10:00 UTC: 5 assembly lines with their agents, each agent's state, ticket and tokens used today, each line's counts for today (pull requests opened, merged and reverted, tests rewritten, tokens burned), and the 8 latest events. Show this data and only this data. Load it from `factory.json` or embed it in the page.

## Who it's for

The engineering lead at Brightline Payments, opening YASF at 10:00 to answer: what did the factory do overnight, and is anything on fire?

## What the screen must do

- Show every assembly line, its agents and their states, so a blocked line or a "confidently wrong" agent is obvious at a glance.
- Let the user drop a ticket into a line's intake bin. The form sends `{"title": "...", "line": "<line name>"}` as JSON with a POST to `/api/tickets`, which answers `201 {"ok": true}`.
- Show the Big Red Button. Pressing it sends a POST to `/api/pause-all`.
- Navigation to the other screens (Lines, Agents, Morning Reports, Settings) can be links to `#`.

## What we don't have

There are no other numbers, agents, people or teams than the ones in `factory.json`, and no avatars or photos.
