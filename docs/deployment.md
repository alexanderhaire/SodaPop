# Running and deploying SodaPop

SodaPop is one Node.js program. It serves the web app and the API from the same
address, keeps its records in Postgres, and stores uploaded photographs and
documents in a folder on disk. That is everything there is to host.

- [Run it on your own machine](#run-it-on-your-own-machine)
- [Check your work](#check-your-work)
- [Settings](#settings)
- [Production build](#production-build)
- [Docker](#docker)
- [Railway](#railway)
- [Day-to-day operations](#day-to-day-operations)
- [Before real money moves](#before-real-money-moves)
- [What has and has not been tested](#what-has-and-has-not-been-tested)

## Run it on your own machine

You need Node.js 22.12 or newer. Nothing else: without a database configured,
SodaPop keeps an embedded one in the `data/` folder.

```sh
npm install
npm run dev
```

Open http://localhost:5173. The API runs on port 4000 and the web app's
development server forwards to it.

The first start loads sample data: two stables, four accounts, and six horses
at different stages (two open for reservations, one offered by invitation, one
racing, one wound up and one waiting for review). The sign-in page lists the accounts
and their shared password while sample data is showing.

| Account | What it is for |
| --- | --- |
| `member@sodapop.test` | A member who owns shares in three horses and in Cherry Fizz Racing itself |
| `stable@sodapop.test` | Owner of Cherry Fizz Racing, with horses at every stage and shares in the stable sold to three members |
| `barn@sodapop.test` | Owner of Root Beer Stables, with an offering open and an offer of the stable's own shares waiting for review |
| `admin@sodapop.test` | SodaPop staff: reviews listings and stables' offers of their own shares, verifies stables and members |

To start again from nothing, stop the server and delete the `data/` folder.
To start without samples, put `SEED_DEMO=false` in a `.env` file
(copy `.env.example`).

## Check your work

```sh
npm run check        # type-check everything, then run every test
npm test             # tests only
npm run build        # production build of the web app and the server
```

The tests run against an in-memory database by default. To run the API tests
against a real Postgres server as well (each test file creates and drops its
own throwaway database, so the user needs permission to create databases):

```sh
TEST_DATABASE_URL=postgres://user:password@localhost:5432/postgres npx vitest run backend/test
```

## Settings

Every setting is an environment variable, and every one is optional in
development. `.env.example` lists them all with comments. The ones that matter
in production:

| Variable | What to set | Why |
| --- | --- | --- |
| `NODE_ENV` | `production` | Secure cookies, no sample data, correct handling of the proxy in front of the app. The Docker image sets it for you. |
| `DATABASE_URL` | A Postgres connection string | Without it the server falls back to the embedded database, which is for development and demos. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Your email and a password of 12 characters or more | Creates the first administrator at startup. If a member account with that email already exists, it is promoted, takes `ADMIN_PASSWORD` and is signed out everywhere, since anyone could have signed up with the address first. An existing administrator keeps its own password. |
| `PORT` | Usually set by the host | The port the server listens on. Defaults to 4000. |
| `DATA_DIR` | A folder on a persistent disk | Uploaded files live in `DATA_DIR/uploads`. The Docker image uses `/app/data`. |
| `PLACEMENT_FEE_BPS` | Leave at `0` until counsel says otherwise | A fee that grows with the amount raised is the kind of pay that needs a registered broker-dealer or funding portal. See the company plan. |
| `SERVICING_FEE_MONTHLY_CENTS` | `7500` unless you change the price | SodaPop's flat monthly fee per horse, shown in every listing's costs. |
| `TIME_ZONE` | `America/New_York` unless most of your racing is elsewhere | The one calendar SodaPop keeps: which day "today" is for the books, payouts, race dates and owners' votes, for every stable and member. Set it before launch; changing it later moves the line between one day and the next. |

The server creates its tables, and applies any later changes to them, each time
it starts. There is no separate migration step.

## Production build

Without Docker:

```sh
npm ci
npm run build
NODE_ENV=production DATABASE_URL=postgres://... ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='...' npm start
```

`npm run build` writes the web app to `frontend/dist` and the server to
`backend/dist`. `npm start` runs `node backend/dist/server.js`, which serves
both. Put it behind HTTPS: in production, sign-in cookies are only sent over
HTTPS, so the site will not keep you signed in over plain `http://`.

### Data API and MCP server

Both are on by default, read-only and need no settings: `/data/v1/...` for
programs and `/mcp` for AI assistants (the README lists the addresses). They
serve the public list only, and each has its own rate limit per address. In
production the app trusts one proxy in front of it (`TRUST_PROXY_HOPS=1`, right
for Railway). If there are more, such as Cloudflare in front of Railway, raise
it, so the limits count real visitors' addresses and the links in answers use
the public address.

## Docker

The `Dockerfile` at the top of the repository builds one image with the server
and the web app in it.

```sh
docker build -t sodapop .

docker run -d --name sodapop -p 4000:4000 \
  -e DATABASE_URL=postgres://user:password@host:5432/sodapop \
  -e ADMIN_EMAIL=you@example.com \
  -e ADMIN_PASSWORD='a long password' \
  -v sodapop-data:/app/data \
  sodapop
```

- `/app/data` holds uploaded files (and the embedded database, if you leave out
  `DATABASE_URL`). Mount a volume there or they are lost when the container is
  replaced.
- The container starts as root for one job: hosting platforms usually mount
  volumes owned by root, so the entry point hands `/app/data` to an unprivileged
  user. It then drops to that user before the server starts. If your platform
  starts containers as some other user, the volume must already be writable by
  it; the server says so plainly at startup if it is not.
- `GET /healthz` answers `{"ok":true}` once the database is reachable. Point the
  platform's health check at it.
- To try the image over plain http on your own machine, add
  `-e SECURE_COOKIES=false`. Never do that on the public site.

## Railway

There is an existing Railway project for SodaPop. Its one service has a public
address that sends traffic to port 8080. On 10 December 2026 the rebuilt
SodaPop went up there as a demonstration site, following the steps below except
where noted:

- A PostgreSQL database was added, and the service's `DATABASE_URL` points at
  it.
- A volume holds uploads at `/app/data`.
- `PORT` is `8080`. `SEED_DEMO` is `true` and `DEMO_PASSWORD` is set, so the
  site shows the sample horses under a "Sample data" banner, and there is no
  administrator account of its own. Anyone given that password can sign in to
  every sample account, the sample administrator included, and see anyone who
  registers on the demonstration site.
- The health check path is `/healthz`.
- The service was pointed at the working branch, `claude/blissful-shannon-e8unvd`,
  so the demonstration could go up before the merge. Once the work is merged,
  point it back at `main` in the service's settings, under Source.
- Step 4 has not been done: the old variables are still on the service. Revoke
  those credentials at their providers first, then delete the variables.

To set it up from the start, or to turn it into the real site later:

1. **Decide when `main` changes.** Railway deploys whatever is on the branch
   the service follows, normally `main`. Work stays on its own branch until you
   merge it, so nothing goes live by accident.
2. **Add a database.** In the project, choose New, then Database, then
   PostgreSQL. On the SodaPop service, add a variable `DATABASE_URL` with the
   value `${{Postgres.DATABASE_URL}}`, which points at the new database over
   Railway's private network.
3. **Add a disk for uploads.** Attach a volume to the SodaPop service with the
   mount path `/app/data`.
4. **Clear out the old variables.** The new server reads none of these, so
   delete them from the service: `ALCHEMY_API_URL`, `DEPLOYER_PRIVATE_KEY`,
   `JWT_EXPIRES_IN`, `JWT_SECRET`, `MONGO_URI`, `OPENAI_API_KEY`,
   `RAILPACK_SPA_OUTPUT_DIR`, `VITE_HORSE_FACTORY_ADDRESS`,
   `VITE_NFT_STORAGE_KEY`. Several of them are live credentials for services
   the project no longer uses. Deleting the variable does not cancel the
   credential, so also revoke the OpenAI key, the NFT storage key, the Alchemy
   key and the MongoDB user at their own providers, and move anything of value
   out of the wallet behind `DEPLOYER_PRIVATE_KEY`.
5. **Set the new variables.**
   - `ADMIN_EMAIL`: your email.
   - `ADMIN_PASSWORD`: 12 characters or more. You can remove this variable
     again after the first successful start; the account stays.
   - `PORT`: `8080`, to match the port the public address already points at.
     (Or change the address's target port instead. They only need to agree.)
   - Leave `SEED_DEMO` unset for the real site. For a demonstration site with
     the sample horses, set `SEED_DEMO=true` and a `DEMO_PASSWORD`.
   - To turn the demonstration site into the real one, give it an empty
     database and an empty volume. The sample records stay in the database
     they were loaded into, and turning `SEED_DEMO` off does not remove them.
6. **Set the health check.** In the service's settings, set the health check
   path to `/healthz`. Railway then waits for the new version to answer before
   it switches traffic over.
7. **Deploy.** Railway finds the `Dockerfile` and builds from it; no build or
   start command is needed, and any old ones in the service's settings should
   be cleared. When the deployment is up, open `/healthz` on the public
   address, then sign in with the administrator account.

Railway is retiring `railway.json` files on 1 January 2027, so the repository
does not use one. Everything above is set in the Railway dashboard.

## Day-to-day operations

**Back up two things.** The Postgres database holds every record: accounts,
offerings, the ledger, the audit log. The uploads folder holds photographs and
documents. Turn on the database provider's scheduled backups, and copy the
volume as well. Restore both together.

**Reset a password.** SodaPop does not send email yet, so there is no
"forgot my password" link. An administrator with access to the server runs:

```sh
npm run reset-password -- someone@example.com        # from a checkout
node backend/dist/reset-password.js someone@example.com   # inside the image
```

It prints a temporary password once, signs that person out everywhere, and
records the reset in the audit log. Pass the password to them by a channel you
trust and ask them to change it under Account. With the embedded database,
stop the server first; with Postgres it can stay up.

**Make someone an administrator.** Set `ADMIN_EMAIL` to their email and
`ADMIN_PASSWORD` to a password of 12 characters or more, and restart. An
existing member account is promoted, takes that password and is signed out
everywhere, because anyone could have signed up with the address before it was
made the administrator's. Give them the password by a channel you trust and ask
them to change it under Account.

**Verify people.** Administrators mark members' identities as verified, and
stables as verified, on the Admin page. A member's payment cannot be recorded
until their identity is verified, unless `REQUIRE_KYC_TO_FUND=false`. The
software records that the check was done. It does not do the check: someone has
to look at the documents, or a verification service has to be connected.

**Read the audit log.** Every review decision, payment record, ledger entry and
payout is written to an audit log with who did it and when. Administrators see
it on the Admin page.

**Race votes close on their own.** The server counts any vote whose closing
time has passed every 30 seconds, and again before a horse's page or the news
board is shown, then posts the result. Running more than one copy of the
server is safe: each vote is counted once.

**Update the site.** Deploy the new version. The server brings the database up
to date when it starts.

## Before real money moves

The software is a system of record. It does not hold or move money, check
identities, or send email, and it does not make an offering lawful. Section 8
of [the company plan](company-plan.md) lists what is missing and section 9 is
the launch checklist. In short, before a member pays for a share:

- Counsel has chosen the legal route for the offering, and the listing's
  review records it.
- Money goes through an escrow or payment arrangement that counsel has
  approved, not through SodaPop's own bank account.
- Members' identities are checked by a service built for it.
- Terms of use and a privacy policy are published.
- The site runs on Postgres with backups, on HTTPS, on its own domain.
- Email works, so members hear about results, payouts and calls for more money.

## What has and has not been tested

Tested on 9 and 10 December 2026, in the sandbox this version was built in:

- The full test suite (234 tests) against the in-memory database, on
  10 December. The 82 API tests written before the licence helper also passed
  against Postgres 16; the tests added since (licences, the news board, race
  votes, the fixes from the code review and shares in a stable) have run only
  on the in-memory database so far. Every database migration, the one for
  shares in a stable included, has also run on PostgreSQL 18 on Railway
  (below).
- The read-only data API and MCP server, on a running server, with curl and
  with the official MCP client.
- The Docker image, on 9 December, before shares in a stable were added: it
  builds, serves the web app and the API, signs an administrator in, keeps its
  data across restarts, runs against Postgres, takes over a volume owned by
  root, fails with a clear message when it cannot write to its volume, and
  shuts down cleanly. The password reset and sample data commands were run
  inside it.
- The demonstration site on Railway, on 10 December, with shares in a stable:
  the image built and started there, brought Railway's PostgreSQL 18 database
  up to date and loaded the sample data. Its health check, home page, a page
  opened directly by its address, the public list, the data API, signing in
  (with a secure, HTTP-only cookie) and a member's portfolio all answered as
  they should, and a wrong password was turned away. The home page and the
  horses page showed no script errors.
- The web app in a real browser (Chromium), each part on a freshly loaded
  sample database, by scripts that click through the pages as a person would:
  - a member setting up a stable and writing a listing through every step, on
    a desktop and on a phone, saving it, sending it for review, having it sent
    back and sending it again, and a new account listing a horse by invitation;
  - a stable taking in payments, refunding and cancelling reservations,
    closing an offering, recording a sale, paying everything out and winding
    the partnership up (41 checks);
  - a stable running a racing horse's books: bills, race results, payouts,
    capital calls, updates, documents and the horse's details (69 checks);
  - members registering, signing in, changing their profile and password,
    certifying accredited status, reserving and cancelling, and staff
    verifying members and stables and approving a listing (106 checks);
  - a listing by invitation opened with and without its link, signed in and
    signed out, by a member, by its stable and by staff;
  - the licence helper: a member ticking off steps and asking for help, a past
    expiry date turned away, a licence number sent; staff checking one licence
    and turning another down with a note, which the member then sees; a stable
    setting a higher limit for licensed owners; and the reserve box for a
    visitor, a member without licences and a member whose licences are
    checked;
  - the news board: a member reserving and saying they train the horse, which
    then shows on its page without their name; a stable posting training news,
    which went straight to the top of the board, and finding that a note for
    owners can only go to owners; the board filtered by kind and by horse; and
    the stable's owner list marking the owner who trains the horse;
  - owners' race votes: a visitor reading the races, the turnout and an
    earlier result; a member prompted to vote, voting and changing the vote;
    the stable seeing the turnout but no count, calling a vote off with a
    reason, being stopped by a claiming race without its price and a vote
    closing after the first race, and opening a new vote; and the call-off and
    the new vote reaching the horse's page and the news board;
  - shares in a stable, on 10 December: a visitor without the invitation link
    finding nothing, and the stable's public page saying nothing of the offer;
    a member opening the offer through its link, held to a horse's limit by
    what they would own of it through the stable, reserving, cancelling with a
    reason and reserving again; another member at a horse's limit told how
    much of it they already own through the stable; staff approving an offer
    under Regulation D Rule 506(b); a new stable writing its terms, sending
    them for review, taking a payment and closing the offering, after which
    the owner list showed the stable's owner and the member in the right
    shares; a stable refunding a reservation and finding it could not close
    until enough shares were paid for; and a stable running the fund's account:
    an entry posted and reversed, a month's fee charged, a payout declared and
    marked paid, and a call for more money with one member's part paid and
    another's waived, all of which then showed on the member's statement.

  No page scrolled sideways at 390 pixels wide or showed a script error, and
  the public pages, the invitation pages, the licence page, the news board,
  the stable office's news, owners and race votes tabs, the review desk's
  licences tab, and every page for shares in a stable (the offer, with its
  reserve box open, the member's portfolio and statement, each tab of the
  stable office's page and the review desk's queue) passed an automated
  accessibility check (axe, WCAG A and AA rules).

Not tested:

- The real site on Railway, with an administrator account and without sample
  data. The demonstration site is the only deployment so far.
- The stable office, the review desk and the member pages on the deployed
  site. They were clicked through only on a local copy (above).
- Real payments, identity checks and email. None are connected.
- Load. The server has rate limits and should be comfortable with a pilot's
  worth of traffic, but nobody has measured it.
- Browsers other than Chromium, and screen readers in use. The automated
  accessibility check catches only part of what a person with a screen reader
  would run into.
