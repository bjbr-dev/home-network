# Working in this repo

Config and docs for a home lab: Docker services on a NAS behind Caddy, plus a small finance dashboard written here. [README.md](README.md) has the detail; this file is how to work here. [INSTALL.md](INSTALL.md) sets up a new NAS.

If `CLAUDE.local.md` exists, read it: it holds private context about the owner's setup. Never commit it, or copy anything from it into a tracked file, a commit message or an outside service.

## Layout

- `docker/<service>/`: one folder per service, each with its own compose file.
- `docker/caddy/Caddyfile`: every service's address. DNS is a wildcard, so a new address only needs a block here.
- `docker/finance/`: the dashboard, the only real code in the repo.
- `pull.sh`, `update.sh`: run on the NAS. `update.sh` deploys every folder under `docker/`, so don't leave an empty or half-removed one there.

On the NAS, data that can't be rebuilt lives in `/volume1/app-data/<service>/`, which is all backed up. Anything that can be rebuilt, such as caches and live Postgres files, goes in `/volume1/apps/local/`, which isn't. Neither goes in the repo. See [Where files go](README.md#where-files-go).

## This repo is public

Never commit:
- passwords or tokens, or any `.env` file (Immich's is tracked on purpose, with only default values)
- `docker/finance/categories.json`, which names real accounts
- real balances, payees, employers, account names, references or addresses, including in tests, examples, comments and commit messages. Make names up.

`.githooks/pre-commit` blocks the obvious cases. Turn it on once per clone:

```sh
git config core.hooksPath .githooks
```

It also blocks any phrase listed in `.private-words` (gitignored, one per line). Don't skip it with `--no-verify`. Stage files by name rather than with `git add -A`, and check `git status` before committing.

## Committing

One developer: commit and push straight to `main`, no PRs. Use a summary line, then a body saying why. After changing a service, update the README and give the owner the commands to run on the NAS.

## The finance app

Node 22+, plain JavaScript, HTML and SVG. The only dependency is `@actual-app/api`. Don't add libraries or a build step.

- `src/actual.js` is the only file that talks to Actual. The rest of `src/` is pure calculation, in pence, with tests in `test/`.
- `src/returns.js` decides what each investment transaction is. The Income tab uses the same code, so the two can't disagree.
- `public/` is the page: `app.js` plus a file per tab. `returns.js` also holds the chart and table helpers the Income tab uses.
- Anything personal comes from `categories.json`. Keep account and payee names out of the code, and document new settings in the README and `categories.example.json`.

Rules:
- **The app never writes to Actual.** For a one-off fix to the budget, ask the owner first, take a backup, rehearse on an offline copy, apply it, then compare a fresh download.
- Too many failed logins lock Actual for a while, so don't retry in a loop. Work from a downloaded copy where you can.
- Keep the chart design: colours by a category's position in the config (`--s1` to `--s8`), grey for Other, and the existing tooltip and button styles.
- If something can't be classified, list it on the page. Never guess.

Before committing:

```sh
cd docker/finance && node --test
```

For page changes, also look at it in a browser: light, dark and phone width, with no console errors. [Running locally](README.md#setting-up-finance) is at the end of that README section.
