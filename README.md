# home-network

Documentation for my home lab: NAS-hosted Docker services and Home Assistant.

## Architecture

```
UGREEN DXP4800 Pro (NAS) — UGOS Pro, storage + Docker
├── Caddy         — reverse proxy
├── Tinyauth      — login page for services without their own
├── ActualBudget  — personal finance
├── Finance       — dashboard over ActualBudget
├── Immich        — photo/video backup
├── Backrest      — nightly encrypted backup to Backblaze B2
├── Wealthfolio   — investment holdings and prices (on trial)
├── Homepage      — start page with links and live figures
└── ...

Raspberry Pi — Home Assistant OS (HAOS)
├── Home Assistant
└── AdGuard Home  — local DNS server (add-on)
```

DNS for `*.home.bjbr.me` is handled by AdGuard Home. New devices/services should get an entry added there once their IP is fixed.

## Workflow

Docker services are defined in `docker/<service>/compose.yml`. To deploy or update a single service, pull the latest repo and run:

```sh
cd docker/<service> && docker compose up -d
```

To update everything at once, see [Updating](#updating).

## Where files go

On the NAS, folders are sorted by whether you'd need them back:

| Folder | What goes in it | Backed up |
|--------|-----------------|-----------|
| `/volume1/apps/home-network` | This repo | No, it's on GitHub |
| `/volume1/apps/local` | Anything that can be rebuilt: caches, Immich's live Postgres files | No |
| `/volume1/app-data` | Service data that can't be rebuilt | All of it |
| `/volume1/photos` | Immich's files, including its nightly database copies | All except thumbnails and converted videos |
| `/volume1/homeassistant` | Home Assistant's own nightly backups | All of it |
| `/home` | Personal folders | All of it |

The `.env` files with real passwords are inside the repo folder but not in Git, so they aren't backed up. Keep a copy of each in the password manager.

## Setting Up Caddy

Caddy gets a real, publicly-trusted wildcard certificate for `*.home.bjbr.me` via Let's Encrypt's DNS-01 challenge through Cloudflare (which manages `bjbr.me`'s DNS) — even though these domains only resolve internally. This means no self-signed cert to manually trust on every device.

DNS-01 requires a Caddy build with the Cloudflare DNS plugin, which the stock `caddy` image doesn't include — `docker/caddy/Dockerfile` builds one via `xcaddy`. `update.sh`/`docker compose up -d --build` rebuilds it automatically when the Dockerfile changes.

**1. Create a scoped Cloudflare API token**

Cloudflare dashboard → **My Profile → API Tokens → Create Token** → use the **Edit zone DNS** template, restricted to just the `bjbr.me` zone.

**2. Add the token as a local secret**

Create `docker/caddy/cloudflare.env` (gitignored — never committed, since unlike the other services' throwaway config, this is a real credential):
```
CF_API_TOKEN=your-cloudflare-api-token-here
```

**3. Deploy**

```sh
cd docker/caddy && docker compose up -d --build
```

Caddy requests the wildcard cert on first start (the `*.home.bjbr.me` block in the Caddyfile), and every other site block automatically reuses it — no per-service TLS config needed.

## Setting Up Tinyauth

[Tinyauth](https://tinyauth.app) is the login page, at `https://auth.home.bjbr.me`, for pages with no login of their own: Homepage and Finance. Caddy checks with it before showing anything behind `import login` in the Caddyfile. One sign-in covers them all and lasts 30 days per browser.

Immich, Actual, Backrest and Wealthfolio keep their own logins: a second one can break their apps and anything else that connects to them. Homepage has a login built in too, but it would cover only Homepage and doesn't limit password guesses, so it's left off.

**1. Create the user**

Use your own username. It asks for the password, then prints the result in a few formats:

```sh
docker run --rm -it ghcr.io/tinyauthapp/tinyauth:v5 user create --interactive
```

Create `docker/tinyauth/tinyauth.env` (gitignored) from the `TINYAUTH_AUTH_USERS` line. Put single quotes round the value, because the hash contains `$`, and use the version with single `$` signs, not `$$`:
```
TINYAUTH_AUTH_USERS='your-username:the-hash'
```

Save the username and password in the password manager.

**2. Deploy**

```sh
cd docker/tinyauth && docker compose up -d
```

If Tinyauth is down or has no user, the pages show an error. They don't open up.

**Using it**

- To sign out of a browser, open `https://auth.home.bjbr.me`.
- To sign out every browser, after losing a phone say, run `docker compose down` in `docker/tinyauth`, delete `/volume1/apps/local/tinyauth/tinyauth.db` and run `docker compose up -d`.
- To change the password, edit `tinyauth.env` and run `docker compose up -d`. Then sign out every browser as above.
- Three wrong passwords block new sign-ins for that username for 5 minutes. Browsers already signed in carry on.
- If the 30 days run out while Finance is open, it says it couldn't load. Reload the page to sign in.

## Setting Up AdGuard Home

AdGuard Home runs as a Home Assistant add-on on the Raspberry Pi, alongside Home Assistant itself — so DNS keeps working even if the NAS goes down.

**1. Install the add-on**

The AdGuard Home add-on isn't in the default Home Assistant add-on store — add the community add-ons repository first: **Settings → Add-ons → Add-on Store → ⋮ → Repositories**, add `https://github.com/hassio-addons/repository`. Then search for **AdGuard Home** and install it.

**2. Complete initial setup**

Open the add-on's web UI (or `http://192.168.0.6:3000` directly) and follow the setup wizard. When asked which interface to listen on, select **All interfaces**. Set a username and password.

**3. Add DNS rewrites**

In the AdGuard UI go to **Filters → DNS rewrites** and add the following:

| Domain | Answer |
|--------|--------|
| `adguard.home.bjbr.me` | `192.168.0.6` |
| `*.home.bjbr.me` | `192.168.0.5` |

The wildcard `*.home.bjbr.me` catches all services on the NAS, reverse-proxied through Caddy. The specific `adguard.home.bjbr.me` entry takes priority over the wildcard. Anything outside `home.bjbr.me` (e.g. `www.bjbr.me`) resolves normally via public DNS.

**4. Point your Windows machine at AdGuard**

Open **Settings → Network & Internet → Advanced network settings → [your adapter] → DNS server** and set the preferred DNS to `192.168.0.6`.

To verify it's working:
```sh
nslookup budget.home.bjbr.me
```

It should return `192.168.0.5`.

## Setting Up Finance

`docker/finance` is a small read-only dashboard over ActualBudget. Its **Net worth** tab groups account balances into categories (Property, Pension, ISA, Cash, …) and shows them month by month: a stacked chart, a sortable monthly table with monthly and annual change, and a FIRE number (the sum of the categories marked `"fire": true`). It reads the budget through the official `@actual-app/api` package and never writes to it.

The chart can show stacked bars or stacked lines, in pounds or as a percentage of the total (useful for the investment mix), for all accounts or just the FIRE categories. Life events from `categories.json` and every £100k milestone are marked on the chart, and listed in the table.

**1. Add the Actual credentials as a local secret**

Create `docker/finance/finance.env` (gitignored, like Caddy's `cloudflare.env`):
```
ACTUAL_PASSWORD=your-actual-server-password
ACTUAL_SYNC_ID=your-sync-id
# Only if end-to-end encryption is turned on in Actual:
# ACTUAL_ENCRYPTION_PASSWORD=...
```
The Sync ID is in Actual under **Settings → Show advanced settings**.

**2. Map accounts to categories**

```sh
mkdir -p /volume1/app-data/finance/config /volume1/app-data/finance/plans
```
Then create `/volume1/app-data/finance/config/categories.json`, using [`docker/finance/categories.example.json`](docker/finance/categories.example.json) as the template. It lives outside the repo because it names real accounts. Account names must match Actual's exactly (case doesn't matter). Colours follow the order categories are listed in, so keep the order stable. Life events go in an `events` list (`{ "date": "2022-05", "label": "Bought house" }`); milestones are worked out automatically every `milestoneStep` pounds (default 100000). Accounts in `exclude` are left out entirely. A category marked `"counted": false` (unvested shares, say) is shown as a dashed line on top of the chart, and in the table and account list, but isn't part of any total, change, percentage or milestone. Any account that holds money but isn't listed shows up as **Other**, with a warning at the top of the page. The file is re-read on every refresh, so edits apply without a restart.

An optional `premiumBonds` block adds a **Premium Bonds** tab, which compares the prizes won in each draw with what average luck would give (Bonds in the draw × prize rate ÷ 12):
- `accounts`: the Actual accounts holding the Bonds.
- `prizePayees`: the payees used for prizes, in any account, so prizes paid to a bank count too. Prizes in a Bonds account are treated as reinvested.
- `from`: the first draw to show (optional).
- `receivedDates`: for deposits that reached NS&I after a month end, the date in Actual mapped to the date NS&I got it (optional).

Deposits enter the draw after a whole calendar month and reinvested prizes enter the next one, as NS&I's rules say. Prize rates are in [`docker/finance/data/premium-bond-rates.json`](docker/finance/data/premium-bond-rates.json), from [NS&I's rate history](https://www.nsandi.com/historical-interest-rates). When NS&I changes the rate, add a line and rebuild.

An optional `returns` block adds a **Returns** tab, which splits each investment's value into money put in and returns, by account, category and tax year:
- `categories`: the categories that count as investments.
- `sharedAllowance`: categories that share a tax allowance, such as cash and stocks and shares ISAs. Transfers between them are shown as moved. A transfer between any other two categories is money out of one and paid in to the other, so moving money from a general account into an ISA counts towards what you paid in that tax year.
- `allowance`: the yearly limit in pounds on paying in to the `sharedAllowance` categories, as `{ "name": "ISA", "limit": 20000 }`. Adds a table of how much was used each tax year, up to today. One limit applies to every year shown, and withdrawals don't give any allowance back, so it doesn't suit a flexible ISA.
- `merge`: accounts that are really one, as `{ "Name to show": ["Account", "Account (old)"] }`.
- `payrollPayees` and `taxReliefPayees`: payees whose contributions are shown separately from your own.
- `transferPayees`: for moves between investments that aren't linked transfers in Actual, the payee mapped to the account the money went to. A payee named after another investment account is already treated as a move.
- `poundsOnly`: accounts to show without percentages, such as vested shares sold soon after they arrive.
- `estimatedUntil`: for accounts whose early values were worked back from later ones, the last estimated month. Those years are marked "est.".
- `notes`: text to show under the account table, by account.
- `property`: the `home` and `mortgage` accounts and the mortgage's `interestPayees`. The home counts in **All investments** as its equity: the deposit and mortgage payments are money put in, and the returns are its growth less the mortgage interest. **All except property** gives the total without it. Leave its category out of `categories` above. This doesn't affect the FIRE number, which only follows `"fire": true`.
- `cash`: the `interestPayees` and `prizePayees` to total for every other account. Shown separately from the investment totals.

Each transaction is sorted by the first of these that applies:
1. The payee `Starting Balance` is the starting value, never new money.
2. A transfer is a move if the other account is an investment. Otherwise it's money in or out, whatever its tag, because Actual copies a transfer's notes to both sides. Shares from an account in a `"counted": false` category are shown as vested.
3. Tags in the notes: `#contribution` (with `#bonus` for bonuses), `#returns`, and `#charge` for charges, which are negative returns.
4. The payees `Investment Returns`, `Interest` and `Revaluation` are returns. `Tax` is share tax, which is neither a return nor a contribution.

Anything else is listed at the top of the tab to be tagged. Moves between two investments cancel out in their category or the total; if the amounts differ, the difference is a return.

Years are tax years, 6 April to 5 April. Money in and out is split exactly, but values are entered at month end, so growth from 1 to 5 April counts in the next year. A year's percentage is its returns ÷ the average balance, weighted by how long each payment was there (Modified Dietz over the whole year, not chained by month, because one valuation just after a big withdrawal can distort a chained figure). It's left out when it would mislead: under 3 months held, an average balance under 40% of the year's peak, or less than half of the money in accounts valued that year. The return per year since the start is an XIRR, worked out as Excel does, and is left out under a year held. Figures stop at the last month end with a valuation, so they can differ slightly from the Net worth tab.

An optional `mortgage` block adds a **Mortgage** tab: what's been paid so far, and a month-by-month plan to edit. It reads the accounts named in `returns.property`, so it needs that too. Past months come from Actual, and later ones are worked out from the balance:
- `startRate`: the interest rate at the start, as a yearly percentage.
- `fixedUntil`: the first month after the fixed rate ends.
- `termYears`: the full term from the first payment.
- `freeOverpayment`: how much can be overpaid each calendar year of the fix without a charge, as a percentage of the balance at the start of that year (optional). Check it against the mortgage offer.
- `plan`: expected `rates` and `overpayments` by month, in pounds, to start from (optional). It's only used until something is changed on the page.

On the page you can set the rate from any month, an overpayment for any month or every month, and a rough plan for moving home: the sale pays off the mortgage, and the new one covers the new price, stamp duty (England, main home) and fees less what's left. Interest is the balance × the rate ÷ 12, and the payment is worked out again only when the rate changes. Changes save to `/volume1/app-data/finance/plans/mortgage-plan.json`, so every device sees them. That's the only thing the app saves. Anyone who can sign in to the page can change the plan. To start again from the config, delete that file and press **Refresh**.

An optional `income` block adds an **Income** tab: earned income before tax, by type, source and tax year. It needs the `returns` block too, as it reads investments the same way. Gifts, refunds, tax relief and growth that hasn't been sold aren't income. Names map to lists of payees, as `{ "Name to show": ["PAYEE"] }`:
- `pay`: employers. Put the payslip's gross pay in the salary payment's note in Actual, like `#gross3000.00`, and the rest is counted as tax. Without it, the payment counts after tax. Once a job has one note, later payments without it are listed at the top of the tab.
- `payMinimum`: smaller payments from an employer, in pounds, are treated as expenses.
- `payUntil`: the last day of a job. Later payments from that payee count as side work if it's listed there too.
- `sideWork`, `dividends` and `gains`: other payees. A dividend must also be in one of `categories`, as the same company may send you bills.
- `shares`: the `vested` and `unvested` accounts for company shares. Shares count when sold, as the cash received plus the tax withheld (payee `Tax`). If they were taxed on vesting and kept, tag the transfer between the two accounts `#contribution`: they count then, and any change by the time they're sold is a gain.
- `interestCategories`: investment categories whose growth is interest, such as cash ISAs. Interest and prizes elsewhere come from `cash` in the `returns` block.
- `gainsCategories`: investment categories where taking money out makes a gain or loss. The cost is shared out in proportion to the value at the last month end, so it's close to the provider's figure rather than exact.
- `labels`: other names to show for sources.
- `categories`: Actual's income categories. Anything in them from an unknown payee is listed at the top of the tab, not counted, unless it's in `ignorePayees`.

Pension payments through work come from the `payrollPayees` in the `returns` block. They're added to pay, so the note should be the gross pay after any salary sacrifice.

**3. Deploy**

```sh
cd docker/finance && docker compose up -d --build
```

The page is at `https://finance.home.bjbr.me`. Figures are cached for 10 minutes (`CACHE_MINUTES` in `finance.env` changes this); the **Refresh** button forces a sync with Actual. `@actual-app/api` is pinned in `package.json` and `package-lock.json`. Keep it close to the Actual server's version: when `actual-server:latest` moves to a new release, bump it with `npm install @actual-app/api@<version>` and commit the lockfile. A sync error after an Actual update usually means it's due.

If Actual rejects the login, the page shows the error and doesn't try again for 5 minutes (**Refresh** included), because too many failed logins make Actual return `too-many-requests`. After correcting the password in `finance.env`, run `docker compose up -d --force-recreate` to apply it and retry straight away.

The page has no login of its own, so it uses [Tinyauth](#setting-up-tinyauth). It's only reachable on the LAN.

To run the tests: `cd docker/finance && node --test` (Node 22+, no dependencies needed).

**Running locally**

To work on the page against real data from another machine on the LAN:

```sh
cd docker/finance
npm install
```

Create `finance.env` there (gitignored) and copy in your `categories.json` (also gitignored):
```
ACTUAL_SERVER_URL=https://budget.home.bjbr.me
ACTUAL_PASSWORD='your-password'
ACTUAL_SYNC_ID=your-sync-id
DATA_DIR=.cache
CONFIG_FILE=categories.json
CACHE_MINUTES=60
```

Then `npm run dev` and open http://localhost:3000. Changes under `public/` show on refresh; changes under `src/` restart the server. The long cache avoids logging in to Actual on every restart — use the page's Refresh button to pull new data.

## Setting Up Wealthfolio

[Wealthfolio](https://wealthfolio.app) tracks the funds and shares inside each investment account, at `https://investments.home.bjbr.me`. It's on trial alongside Finance, which still gets its figures from Actual. The free version is enough: the paid Connect plan mainly adds broker and device syncing.

**1. Create the data folder**

The container runs as user 1000, so that user must own it:

```sh
sudo mkdir -p /volume1/app-data/wealthfolio
sudo chown 1000:1000 /volume1/app-data/wealthfolio
```

**2. Create the key and password**

This asks for a new password, which doesn't show as you type, then prints two lines:

```sh
docker run --rm -it alpine sh -c 'apk add -q argon2 openssl; printf "Password: "; read -rs p; echo; printf "WF_SECRET_KEY=\047%s\047\n" "$(openssl rand -base64 32)"; printf "WF_AUTH_PASSWORD_HASH=\047%s\047\n" "$(printf %s "$p" | argon2 "$(openssl rand -hex 16)" -id -m 16 -e)"'
```

Put both lines, with their quotes, in `docker/wealthfolio/wealthfolio.env` (gitignored). Save the password and a copy of the file in the password manager. Keep the same key for good: saved price provider keys can't be read without it.

**3. Deploy**

```sh
cd docker/wealthfolio && docker compose up -d
cd ../backrest && docker compose up -d --build
docker restart caddy homepage
```

Backrest needs the rebuild to copy Wealthfolio's databases before each backup.

**Prices**

- Shares, ETFs and crypto come from Yahoo Finance.
- UK funds need a [custom provider](https://wealthfolio.app/docs/guide/custom-providers/): the guide has an FT.com recipe that looks them up by ISIN. It only gets the latest price.
- Prices update when the app is opened, not overnight. Days it isn't opened will be missing for anything that only gets the latest price.

**Connecting Claude**

Claude can read Wealthfolio through its [MCP server](https://wealthfolio.app/docs/guide/mcp-server/), at `https://investments.home.bjbr.me/mcp`. In **Settings → AI agent access**, create a token and run the setup it shows for Claude Code. Keep the token read-only unless Claude is helping to enter data, and revoke it there if it's ever exposed.

## Setting Up Backrest

[Backrest](https://github.com/garethgeorge/backrest) is a web page for [restic](https://restic.net). Every night it encrypts the folders marked as backed up in [Where files go](#where-files-go) and sends them to Backblaze B2. It can only read those folders. `docker/backrest/Dockerfile` adds SQLite to the stock image, for copying Actual's and Wealthfolio's databases safely.

**1. Deploy it and set a login**

```sh
cd docker/backrest && docker compose up -d --build
docker restart caddy
```

Open `https://backrest.home.bjbr.me` straight away. Set the instance ID to `nas`, and a username and password: until then, anyone on the LAN can open it.

**2. Create the Backblaze bucket**

When creating the account, choose the region: it can't be changed later. Then:
- Create a **private** bucket. Leave Backblaze's own encryption and Object Lock off.
- In its lifecycle settings, choose custom rules and keep old versions for 30 days. Deleted backups can then be recovered for a month.
- Create an application key limited to that bucket, with read and write access. Save the key ID and key in the password manager.

**3. Add the repository in Backrest**

| Setting | Value |
|---------|-------|
| Name | `b2` |
| URI | `s3:https://<endpoint>/<bucket>`, with the endpoint shown on the bucket's page |
| Password | Generate one, and save it in the password manager **before** going further |
| Environment variables | `AWS_ACCESS_KEY_ID=<key ID>` and `AWS_SECRET_ACCESS_KEY=<key>` |
| Prune and check | Monthly |

Without that password the backup can't be opened by anyone. restic [recommends](https://restic.readthedocs.io/en/stable/030_preparing_a_new_repo.html#backblaze-b2) the `s3:` address over its own `b2:` one.

**4. Add the plan**

| Setting | Value |
|---------|-------|
| Name | `nightly` |
| Paths | `/volume1/app-data`, `/volume1/photos`, `/volume1/homeassistant`, `/home` |
| Excludes | `/volume1/photos/thumbs/*-*`, `/volume1/photos/encoded-video/*-*` |
| Schedule | `0 3 * * *`, local time |
| Retention | 7 daily, 4 weekly, 12 monthly |
| Hook | Command `copy-actual`, on `CONDITION_SNAPSHOT_START`, on error `ON_ERROR_FATAL` |

The excludes skip Immich's thumbnails and converted videos, which it can make again. `*-*` matches the per-user folders, whose names are long IDs, but keeps the `.immich` marker files that Immich looks for when it starts.

3am is after Immich and Home Assistant save their own copies at 2am. The hook copies Actual's databases to `app-data/backrest/actual-copies/latest` and Wealthfolio's to `wealthfolio-copies/latest` beside it, and stops the backup if either fails.

Press **Backup Now** for the first one, which can take days on a slow upload.

**5. Get an email when a backup is missed**

Backrest can't report a problem if the NAS is off, so an outside service watches for it. [Healthchecks.io](https://healthchecks.io) expects to hear from Backrest every day, and sends an email if it doesn't. Set this up after the first backup has finished, or it will raise false alarms.

1. In Healthchecks.io, add a check with a period of 1 day and a grace time of 6 hours, and make sure email alerts are on.
2. In Backrest, add a hook to the `b2` repository rather than the plan, so it also covers the monthly prune and check:

   | Setting | Value |
   |---------|-------|
   | Type | Healthchecks |
   | URL | The check's ping URL. Keep it out of this repo, as anyone with it can report a false success |
   | Conditions | `CONDITION_SNAPSHOT_SUCCESS` and `CONDITION_ANY_ERROR` |

   Backrest reports the first as a success and the second as a failure, which sends the email straight away instead of waiting for the missed-backup deadline.

3. Press **Backup Now** and check that Healthchecks.io shows a success. Then pause the plan for a night to make sure the email arrives.

A failed backup sends an email straight away, and one that never ran sends it by about 9am. This doesn't prove the backup can be restored, so still test that as below.

**Restoring**

Pick a backup in Backrest, browse to the file or folder, and restore it to `/restore`, which is `/volume1/app-data/backrest/restore` on the NAS. Delete it from there afterwards. Try this with a few files after the first backup, and every few months.

- **Actual**: stop it, then put the files from `actual-copies/latest` over the ones in `app-data/actualbudget/data`.
- **Wealthfolio**: stop it and delete any `app.db-wal` and `app.db-shm` files in `app-data/wealthfolio/profiles`. Then put the files from `wealthfolio-copies/latest` over the ones in `app-data/wealthfolio`, owned by user 1000.
- **Immich**: put `photos` back, then restore the newest file in `photos/backups` by following [Immich's guide](https://docs.immich.app/administration/backup-and-restore). Afterwards, run the thumbnail and video conversion jobs for everything in **Administration → Job Queues**.
- **A few files without the NAS**: install restic on any computer. The URI, the Backblaze key and the password are all it needs.

**Restoring everything**

For a dead disk or a new NAS. These steps haven't been tried in full yet. Put the files back before starting any services, so nothing starts up empty. From the password manager you need the repository URI, the restic password, the Backblaze key and the contents of the `.env` files.

1. Recreate your user and the shared folders: `apps`, `app-data`, `photos` and `homeassistant`. Follow steps 1 to 5 of [INSTALL.md](INSTALL.md), then recreate `docker/caddy/cloudflare.env`, `docker/tinyauth/tinyauth.env`, `docker/finance/finance.env`, `docker/homepage/homepage.env` and `docker/wealthfolio/wealthfolio.env`.
2. Create a temporary `~/restic.env` on the NAS:

   ```
   RESTIC_REPOSITORY=s3:https://<endpoint>/<bucket>
   AWS_ACCESS_KEY_ID=<key ID>
   AWS_SECRET_ACCESS_KEY=<key>
   ```

3. Download everything from the latest backup. It asks for the restic password for each folder:

   ```sh
   for d in /volume1/app-data /volume1/photos /volume1/homeassistant /home; do
     docker run --rm -it --env-file ~/restic.env -v "$d:$d" restic/restic restore "latest:$d" --target "$d" || break
   done
   ```

   Files keep the owner's ID number from the old NAS. If your new user has a different one (`id -u`), change the owner of your folder in `/home` with `chown`.
4. Put Actual's clean copies in place:

   ```sh
   sudo cp -r /volume1/app-data/backrest/actual-copies/latest/. /volume1/app-data/actualbudget/data/
   ```

5. Start Caddy, then Actual and finance, and check the budget looks right. Restore Wealthfolio's clean copies as above, then start it.
6. Start Immich and restore its database as above.
7. Start Backrest last. Its settings come back with `app-data`, so check the plan is there and the next nightly backup works. Delete `~/restic.env`.

## Setting Up Homepage

[Homepage](https://gethomepage.dev) is a start page at `https://home.home.bjbr.me`, with a link, a status dot and live figures for each service. Its settings are in `docker/homepage/config/`, mounted read-only. It uses the login from [Tinyauth](#setting-up-tinyauth).

**1. Create the keys**

| For | Where | Notes |
|-----|-------|-------|
| Immich | **Account Settings → API Keys**, as an admin | Only the `server.statistics` permission |
| Home Assistant | Your profile → **Security → Long-lived access tokens** | Must be an admin's, as the figures use templates. It gives full access, so treat it like a password |
| Backrest | **Settings → Users** | Add a separate user for Homepage, so it can be removed on its own. Backrest has no read-only users |

**2. Save them**

Create `docker/homepage/homepage.env` (gitignored), and keep a copy in the password manager:
```
HOMEPAGE_VAR_IMMICH_KEY='...'
HOMEPAGE_VAR_HOME_ASSISTANT_TOKEN='...'
HOMEPAGE_VAR_BACKREST_USERNAME='homepage'
HOMEPAGE_VAR_BACKREST_PASSWORD='...'
```

**3. Deploy**

```sh
cd docker/homepage && docker compose up -d
```

`update.sh` stops at Homepage if this file is missing, at Tinyauth if `tinyauth.env` is, and at Wealthfolio if `wealthfolio.env` is.

To add a service, add it to `config/services.yaml`. The [widget list](https://gethomepage.dev/widgets/) shows what each one can display, and Home Assistant can show [up to four sensors](https://gethomepage.dev/widgets/services/homeassistant/) of your choice instead. Put keys in `homepage.env` and never in the config, as this repo is public. After a change, run `docker restart homepage`.

The weather uses the browser's location once you click it, so no location is stored here.

## NAS — UGREEN DXP4800 Pro

Runs **UGOS Pro** (UGREEN's NAS OS).

**Storage**
| Drive | Size | Role |
|-------|------|------|
| WD Red | 4TB | Main volume |

- Filesystem: **btrfs** (chosen over ext4 for checksumming/bit-rot detection and snapshot support)
- RAID: currently **Basic** (single disk, no redundancy). Planned migration path once a second drive is added: **Basic → RAID 1** (UGOS supports this in-place without data loss — back up first regardless).
- Old drives pulled from previous PCs are connected via a USB-to-SATA adapter to copy data off before repurposing — never plugged directly into an empty bay (UGOS would prompt to initialize/format them).

**Docker**
- Installed via App Center → **Container Manager** (native Docker + Docker Compose support, no manual install needed).
- Portainer also installed from App Center for a friendlier multi-container/compose management UI.
- Shared folders for container persistent data are created *before* deploying a container and mounted in — UGOS exposes shared folders under `/media/<sharename>` inside containers.

**Network access**
- **Windows (SMB)**: Control Panel → File Services → SMB enabled. Accessed via `\\<nas-ip>\<sharename>` in File Explorer, or mapped as a persistent network drive.
- **Bonjour/mDNS**: enabled in Control Panel so the NAS is reachable as `<nas-name>.local` without needing to remember the IP (Windows 10/11 resolves `.local` natively — no Bonjour install needed, but the Windows network profile must be set to **Private** or the firewall blocks mDNS).
- **Initial discovery**: `find.ugreen.com` or the UGREEN NAS mobile app, if the NAS's IP isn't already known.
- DHCP reservation set on the router: **192.168.0.5** (SMB paths and any Caddy reverse-proxy config depend on this staying fixed).

**Remote access**
- Skipped binding a UGREEN account / UGREENlink relay — remote access, if needed, will go through the existing self-hosted Caddy reverse proxy instead of UGREEN's cloud relay service.

## Home Assistant

Runs as **Home Assistant OS (HAOS)** on a dedicated **Raspberry Pi** — not on the NAS.

- IP / hostname: DHCP reservation set on the router: **192.168.0.6**
- Access: _TBD — currently accessed directly, not yet decided whether to put it behind the Caddy reverse proxy at a `home.bjbr.me` subdomain like the other services_

**Backups**

Home Assistant saves its own backup to the NAS each night, and Backrest sends it on to Backblaze.

1. On the NAS, create a user that can only open the `homeassistant` shared folder.
2. In Home Assistant, go to **Settings → System → Storage → Add network storage**. Set the usage to **Backup**, the server to `192.168.0.5`, the protocol to Samba and the share to `homeassistant`, with that user's login.
3. In **Settings → System → Backups**, turn on automatic backups: daily at 02:00, saved to the NAS, keeping 3, with add-ons included so AdGuard Home is covered.
4. Save the encryption key in the password manager. The backups can't be restored without it.
5. To get an email if these backups stop, add a second check in Healthchecks.io with a period of 1 day and a grace time of 6 hours. Then add a hook to Backrest's `nightly` plan: type Command, condition `CONDITION_SNAPSHOT_SUCCESS`, on error `ON_ERROR_IGNORE`, with the check's own ping URL in this command:

   ```sh
   if [ -n "$(find /volume1/homeassistant -name '*.tar' -mmin -1440)" ]; then
     curl -fsS -m 10 --retry 3 "https://hc-ping.com/<check-id>"
   fi
   ```

   It reports a success only if a backup from the last 24 hours reached the NAS, so it catches the Pi being off or the NAS login failing. It runs after Backrest's own backup succeeds, so if that fails, expect an email about both.

## Adding Services

1. Create `docker/<service>/compose.yml`
2. If the service needs persistent data, bind-mount it to `/volume1/app-data/<service>/`, or `/volume1/apps/local/` if it can be rebuilt (see [Where files go](#where-files-go)) — **not** a Docker named volume, and **not** anywhere under the repo's own directory. This repo is public and gets `git pull`ed in place; data living inside the working tree risks eventually being committed.
3. If it has a database, don't rely on the backup copying the live files. Use the service's own export, or copy it first as `docker/backrest/copy-actual.sh` does.
4. Add its address to `docker/caddy/Caddyfile`, with `import login` if it has no login of its own
5. Add it to `docker/homepage/config/services.yaml`
6. Run `docker compose up -d` from its directory, then `docker restart caddy homepage`

## Updating

To just pull the latest changes from git without touching any containers:

```sh
./pull.sh
```

To pull and redeploy every service in one shot:

```sh
./update.sh
```

Both use the `alpine/git` image to pull (so git doesn't need to be installed on the host) — no authentication needed since this repo is public. `update.sh` calls `pull.sh` first, then runs `docker compose pull && docker compose up -d --build` for each service directory (`--build` picks up Caddyfile/Dockerfile changes for Caddy's custom image; it's a no-op for services without a build config), and prunes dangling images afterward.

`caddy` is always updated first — it creates the shared `caddy` Docker network that every other service joins, so it must exist before the rest come up.

## Network

| Device/Service | IP | Port | Domain |
|-----------------|--------------|------|--------|
| UGREEN NAS | 192.168.0.5 | — | — |
| Tinyauth | 192.168.0.5 | 3000 | `auth.home.bjbr.me` |
| Backrest | 192.168.0.5 | 9898 | `backrest.home.bjbr.me` |
| ActualBudget | 192.168.0.5 | 5006 | `budget.home.bjbr.me` |
| Finance | 192.168.0.5 | 3000 | `finance.home.bjbr.me` |
| Homepage | 192.168.0.5 | 3000 | `home.home.bjbr.me` |
| Immich | 192.168.0.5 | 2283 | `photos.home.bjbr.me` |
| Home Assistant (Pi) | 192.168.0.6 | 8123 | — |
| AdGuard (on HA Pi) | 192.168.0.6 | 3000 | `adguard.home.bjbr.me` |
</content>
