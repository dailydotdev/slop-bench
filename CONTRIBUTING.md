# Contributing to Slop Bench

There are three ways to help: add a setup, fix the harness or the checks, or report a problem with a result.

## Add a setup

A setup is anything that changes how an agent designs a page: a skill, a plugin, a prompt line, or a design file. To put one in the next round:

1. Add an entry to [`config/setups.yaml`](config/setups.yaml). Copy an existing entry of the same kind and change it. The file's header explains every field. You'll need:
   - `id`, `name`, `kind` (`skill`, `plugin` or `design-file`) and `source` (the repo, or `source_url` for a page).
   - `install`: the exact install commands from your README, run in a fresh container. Pin a version or tag if you have one.
   - `verify`: a shell check that passes only if the install worked.
   - `script`: the turns your getting-started guide tells a user to type, with `{{TASK}}` where the page task goes. If your setup asks questions, add the fixed `answers` a user would give.
   - A `codex:` block if the setup also runs on Codex, or `unavailable: <reason>` if it doesn't.
2. Check that it installs. This costs nothing: `node src/cli.mjs install --setups <your-id>`
3. Check the whole pipeline with a fake agent: `node src/cli.mjs run --batch dry-<your-id> --setups <your-id> --runs 1 --mock`
4. Open a pull request. Say what the setup is for and link its README.

A few rules keep the test fair:

- Install it the way your README says. The setup has to work the way a real user would install and invoke it, without extra instructions written for this benchmark.
- Every setup gets the same task text and briefs. A setup can bring its own instructions, but it can't change the shared ones.
- We build the pages ourselves. Results from your own machine won't go into the ranking. Accepted setups are built in the same harness as everything else, with the same model, effort and number of runs. Paid runs happen in rounds, so a merged setup shows up in the next published batch, not right away.

## Fix the harness or the checks

Bug fixes and new checks are welcome. Run `npm test` before you open a pull request. If a change alters scores, say which ones and why. A scoring change is applied to every page with `node src/cli.mjs score --force`, never only to new ones.

## Report a problem with a result

If a page was scored wrong, or a setup was installed or driven differently from its README, open an issue with the run id (for example `claude-code__impeccable__landing__r3`) and what you expected. Each run id matches a row in `reports/<batch>/pages.csv` and a page in the raw data.
