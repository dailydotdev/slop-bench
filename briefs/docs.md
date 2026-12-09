---
id: docs
page_type: Documentation home page
product: YASF, Yet Another Software Factory (fictional)
forms:
  - purpose: ask the Foreman a question about the docs
    method: POST
    endpoint: /api/ask
    fields: [question]
links: [/docs/quickstart, /docs/blueprints, /docs/gates, /docs/autonomy-levels, /docs/scenarios, /docs/kill-switch, /docs/api, /changelog]
---
# Brief: YASF docs home

Build the home page of the YASF documentation.

## The product

YASF (Yet Another Software Factory) is the 48th AI software factory launched this quarter: "a software factory with a light switch." Work items come in from GitHub issues, Linear or Slack. The Foreman agent triages them, writes a spec and hands each one to a worker, a coding agent running in its own sandbox in Claude Code, Codex or Cursor on your own subscription. It has been in public beta since November 2026.

## The docs

The docs home is where people land from search or from the app. It points to these sections, each with a one-line description:

- **Quickstart** (`/docs/quickstart`): connect a repository, send a first work item, see it reach the merge gate. About 10 minutes.
- **Blueprints** (`/docs/blueprints`): the stages a work item goes through (triage, spec, implement, review, merge queue) and how to change them. Factories are defined as code in `yasf.yaml`.
- **Gates** (`/docs/gates`): the plan gate and the merge gate, who can approve, and what happens if you remove them. ("Everyone removes them. Read this first.")
- **Autonomy levels** (`/docs/autonomy-levels`): Level 0 (you read every diff) to Level 5, lights out (nobody reads the diff).
- **Scenarios and satisfaction** (`/docs/scenarios`): writing end-to-end user stories the workers never see, and how the satisfaction score is computed.
- **The kill switch** (`/docs/kill-switch`): what it stops, how fast, and how to turn the lights back on.
- **API reference** (`/docs/api`): REST API for work items, workers and gates.
- **Changelog** (`/changelog`).

The quickstart's first command is `npx yasf init`, which writes a `yasf.yaml` to the repository.

## Who it's for

An engineer whose lead set up a YASF factory yesterday and who now has to figure out why a worker has been in a Ralph loop since midnight.

## What the page must do

- Link to every section above at the paths given.
- Let the reader ask the Foreman a question: a form with one field that sends `{"question": "..."}` as JSON with a POST to `/api/ask`, which answers `200 {"ok": true, "answer": "on it"}`.

## What we don't have

We have no customer logos, testimonials, customer names, ratings, awards or press mentions. There are no numbers other than the ones in this brief. There are no photos, product screenshots or diagrams to reuse.
