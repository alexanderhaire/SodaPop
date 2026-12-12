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
| `member@sodapop.test` | A member who owns shares in seven horses and in Cherry Fizz Racing itself |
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
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Your email and a password of 12 characters or more | Creates the first administrator at startup. If a member account with that email already exists, it is promoted, takes `ADMIN_PASSWORD`, is signed out everywhere, and has its keys revoked and its connected apps disconnected, since anyone could have signed up with the address first and left a key or an app behind. An existing administrator keeps its own password. |
| `PORT` | Usually set by the host | The port the server listens on. Defaults to 4000. If it cannot listen there, as when another program has the port, it logs a line starting `[server] cannot listen on`, with the address and the reason, and stops. |
| `DATA_DIR` | A folder on a persistent disk | Uploaded files live in `DATA_DIR/uploads`. The Docker image uses `/app/data`. |
| `PLACEMENT_FEE_BPS` | Leave at `0` until counsel says otherwise | A fee that grows with the amount raised is the kind of pay that needs a registered broker-dealer or funding portal. See the company plan. |
| `SERVICING_FEE_MONTHLY_CENTS` | `7500` unless you change the price | SodaPop's flat monthly fee per horse, shown in every listing's costs. |
| `TIME_ZONE` | `America/New_York` unless most of your racing is elsewhere | The one calendar SodaPop keeps: which day "today" is for the books, payouts, race dates and owners' votes, for every stable and member. Set it before launch; changing it later moves the line between one day and the next. |
| `PUBLIC_URL` | The site's address, such as `https://sodapop.example`, with no path | Programs that sign in to a member's account through OAuth, Claude's apps among them, are told this address as the one that signs them in, and the links in assistants' answers start with it. Unset, it is read from each request, which works behind one proxy at one address. Set it once the site answers at more than one address, such as Railway's and your own domain. |
| `TRUST_PROXY_HOPS` | Leave it at `1` on Railway | How many proxies in front of the app add to `X-Forwarded-For`. The app trusts them to say that a visitor came over https, and, where `CLIENT_IP_HEADER` does not apply, for the visitor's address. See [Behind a proxy](#behind-a-proxy). |
| `CLIENT_IP_HEADER` | Leave it unset on Railway, even behind Cloudflare | The header the proxy in front puts each visitor's address in, which the rate limits count by. On Railway it is `X-Real-IP` without being set; elsewhere, unset, the address comes from `X-Forwarded-For` as `TRUST_PROXY_HOPS` allows, or from the connection. `off` turns it off, on Railway too. Name a header only where the proxy in front replaces it and nobody can reach the app without going through that proxy. See [Behind a proxy](#behind-a-proxy). |
| `PRACTICE_MARKET` | Leave it unset | Members can buy and sell shares with each other in a practice market only while the database holds sample data. On a site without sample data it never runs, whatever this says. `false` turns it off on a demonstration site too. |
| `SAMPLE_TRADERS` | Leave it unset | While someone has a market open, sample members keep trading in every sample market, so prices move as a visitor watches. It is on wherever sample data loads; `off` stops them. [How the sample members trade](#how-the-sample-members-trade) has their rules and each market's figures. |

The server creates its tables, and applies any later changes to them, each time
it starts. There is no separate migration step.

On a site with sample data, the first start with the practice market on also
makes each market's history once the server is listening, one horse after
another: about 1,400 sample trades in Soda Pop's shares, then a few hundred
in each of Cherry Cola's, Root Beer Float's, Sarsaparilla's and Lemon Lime's,
about 2,500 in all, each followed by the orders waiting in that horse's book.
Until a horse's history is in, the API and the trading API answer members'
orders in that horse with a 409, and the member's MCP server refuses
`place_order` for it, all saying "The practice market opens once its sample
trades are in, usually within a few minutes." The other horses trade
meanwhile. On Railway's Postgres, where each query crosses the private
network, Soda Pop's history took a few minutes, and the other four took two
minutes together on 12 December: Cherry Cola's 26 seconds, Root Beer Float's
33, Sarsaparilla's 17 and Lemon Lime's 38. If the server stops part way, the
run is taken over at once on the embedded database, which only one server can
have open, and on Postgres once nothing has been heard from it for 3 minutes,
so a run another server is still making is left alone. The server that takes
it over keeps the trades already made and carries the history on from just
after the last of them to a few minutes ago. A run that fails, as when the
database connection drops, is tried again a minute later, and each minute
after: the server takes its own failed run over at once, on either database.
A shutdown during the run logs only
`[server] SIGTERM received, shutting down`, and the next start carries the run
on. What the server logs about it:

- `[seed] N sample trades in Soda Pop's shares (practice market), in S seconds`:
  that horse's history is in. There is one such line for each of the five
  horses that trade.
- `[seed] another server is making the sample trades, or one stopped part way through: checking again every minute`:
  a run is under way that this server cannot take over yet. It looks again
  every minute.
- `[seed] finished the sample trades in Soda Pop's shares that a stopped server began: N more, in S seconds; orders are waiting in the book`:
  this server took over a run that had stopped, and finished it. The same line
  ends `that this server's last try began: ...` when the run was this server's
  own, after a failure.
- `[seed] another server took over the sample trades because this one stopped checking in for a few minutes; this one stops`:
  on Postgres, this server's run went unheard for 3 minutes and another
  server took it over.
- `[seed] added N sample horses whose shares trade`: the sample horses added
  to the code since this database was loaded are now in it (below). A new
  database loads them with the rest of its sample data, and logs no line of
  their own.
- `[seed] could not add the sample horse NAME; the site is as it was, and the next start tries again: REASON`:
  one of those horses could not be added, as when a visitor signed in as its
  sample stable has changed the stable so that its listings cannot be
  approved. Nothing of that horse was kept, and the server carries on.
- `[seed] EMAIL could not buy shares of the sample horse NAME, which is added without them: REASON`:
  the account visitors sign in as could not take its shares in a horse being
  added, as when a visitor has changed the account. The horse is added all
  the same.
- `[seed] sample trades failed; trying again in a minute`:
  the first failure, followed by the whole error. Each later one logs
  `[seed] sample trades failed again (N times); trying again in a minute:`
  and the error's message.
- `[market] sample members trade in the practice market while someone watches it (SAMPLE_TRADERS=off stops them)`:
  at each start, while the practice market and the sample members are on.
- `[db] idle client error: <message>`: on Postgres, a connection the server
  was keeping was lost, as when the database restarts. The server replaces
  it; a transaction that loses its connection fails, and the server carries
  on.

The sample data has grown since the first sample sites were loaded: on 11
December 2026 four horses whose shares trade were added to it. A database
that already holds sample data gains such horses once, at its next start with
`SEED_DEMO` on, before their histories are made (`npm run seed:demo` does the
same). Each horse is added whole, in one transaction and through the same
services the API uses: its listing, the sample members' shares, its bills,
races, news and payouts. The same transaction notes that the horse's history
is still to come, so its market refuses members' orders, with the 409 above,
from the moment the horse is there until its history is in. Nothing already in
the database is removed or
changed, visitors' accounts and orders included, though the books of a sample
stable that sold shares in itself gain its part of the new horses' payouts.
Which horses are in is kept in `platform_state` under `demo_more_horses`. A
horse that cannot be added is left out whole, logs one line (above), and is
tried again at the next start. Turning `SEED_DEMO` off stops the adding and
leaves the horses already there.

To empty a Postgres database and start again with fresh sample data, run
`DROP SCHEMA public CASCADE; CREATE SCHEMA public;` as the database's owner,
then restart the app: it makes its tables and loads the sample data again.
If the app's own role may create schemas, as on Railway, where it connects as
`postgres`, `DROP SCHEMA public CASCADE` alone is enough, because a start
makes the `public` schema again when no schema on the search path exists.

### How the sample members trade

While someone has a market open, sample members keep trading in all five
sample markets (`SAMPLE_TRADERS`, above). A look at any market, on the site,
through the data API or through the trading API, keeps them going in every
market for two minutes. One timer serves them all: a round every 6 to 20
seconds, each after the one before has finished. A round brings a turn in
Soda Pop's market, and in each of the others with a chance of its own, so a
quieter market has fewer turns. A turn does one thing at most: a small trade
at the best price on the other side, or one of their waiting orders placed,
moved or taken away, so that each side of a book keeps 12 to 15 prices of
theirs, a step of the price apart, with more shares further out. A horse
whose history is not in yet, or whose market is paused, has no turn, and the
others go on.

Each market is traded on its own: around a fair price of its own, with its
own counts and its own records. What differs between them:

| Market | A turn in a round | Shares in a small trade | Trades their orders start in a day, at most | From a visitor's better-priced order: shares at a time, and in a six-hour span | A span first seen part way: shares at the usual pace, then slowly | Where the fair price settles | A step of the price |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Soda Pop | Every round | 1 | 1,500 | 1 to 10, and 30 | 60, then 30 | 2% over the book value | 25 cents |
| Cherry Cola | 6 in 10 | 1 to 3 | 600 | 1 to 10, and 30 | 60, then 30 | 7% over | 25 cents |
| Root Beer Float | 5 in 10 | 1 to 5 | 500 | 1 to 13, and 39 | 78, then 39 | 2% under | 10 cents |
| Sarsaparilla | 1 in 4 | 1 | 150 | 1 or 2, and 6 | 12, then 6 | 2% over | 25 cents |
| Lemon Lime | 8 in 10 | 1 or 2 | 800 | 1 to 8, and 24 | 48, then 24 | 6% over | 50 cents |

The rules are the same in every market:

- **The pace of a six-hour span.** The small trades slow down and then pause
  as the six-hour span's count of them nears a typical bar times a factor
  from 0.8 to 1.4 chosen once for each span. Only the shares in trades a
  sample member's order started are counted, as for the day's limit, so what
  visitors trade between themselves leaves the pace as it was. The count
  grows at the usual pace to 60% of the span's size; then the trades come at
  least two minutes apart, spread over the rest of the span, and stop at its
  size until the next span starts, while the waiting orders keep moving. A
  span they first see part way through may still take the shares in the
  table.
- **The records.** The typical bar is measured once, the first time it is
  needed, as the 75th percentile of the 45 six-hour bars before that span,
  which are the sample history's. It is kept in `platform_state`, with the
  first look at the span under way, and every later span goes by the kept
  figure. Soda Pop's two records are `sample_traders_typical` and
  `sample_traders_span`, as they have been since the market began; each later
  horse's have its key added, as in `sample_traders_typical:cherry-cola`. A
  server that restarts, or a second one on the same database, carries on from
  them.
- **A visitor's order priced better than the fair price** the sample members'
  orders gather around, an offer below it or a bid above it, is taken only
  inside the band they trade in: from the book value less 4% and 16 steps of
  the price to the book value plus 10% and 16 steps, and never below one
  step. In Soda Pop's market 16 steps are $4. It is taken on 70% of turns, a
  few shares at a time, up to the span's allowance in the table, and after
  that it is met only by the small trades at their usual pace.
- **A floor.** A sample member never sells into a visitor's bid when that
  would leave them fewer than 40 shares of that horse. Their waiting offers
  and their buying are not held back.
- **Far-off orders.** A visitor's bid above the band or offer below it, such
  as an offer at $1 or a bid at $500, is never taken. Once it has stood five
  minutes it is cancelled, one such order a turn, with a reason its owner
  reads among their orders and a `market.clear` line in the audit log.
- **The fair price.** It stays between 4% below the book value and 10% above
  it. After ten minutes without a turn, and at each start, it starts again
  from the last trade if that lies between those limits, from the nearer
  limit if the last trade is no more than six steps of the price past it,
  and otherwise from where the table says it settles. A trade of their own
  can be a step past a limit while the fair price stands at it; a trade
  further out, such as one between two visitors, is no guide. Each sample
  history's busy days keep inside the same limits, by more than one order's
  prices reach, so the sample members carry on from where a history ends.
- **Who they are.** The sample members are looked up again every five
  minutes, and at once after the market refuses one of their orders. None is
  an account the sign-in page offers, or the administrator's.
- **Clearing away.** Their own orders cancelled without trading are cleared
  away, in every market, with their lines in the audit log, once 3 days old
  (checked hourly).

### Behind a proxy

In production the app trusts one proxy in front of it (`TRUST_PROXY_HOPS=1`,
right for Railway) to say that a visitor came over https. The links in
assistants' answers, and the check that a form was sent from the site itself,
rely on that. With more proxies in front, each adding to `X-Forwarded-For` and
none naming the visitor in a header of its own, raise it to their number.

The rate limits count visitors by their own address. A member's MCP server
and the trading API are the exceptions: the MCP server counts each key and
each connected app on its own, and the trading API each key, however a
request writes the key and wherever it comes from, so members whose
assistants or programs share an address do not share a count. A request that
does not sign in, because it has no key or token, or one that is wrong,
revoked or expired, is turned away with directions to sign in and is not
counted, so nobody else's requests can keep an assistant or a program from
being told to sign in again.

On Railway the app takes a visitor's address from the `X-Real-IP` header by
itself (`CLIENT_IP_HEADER`), which Railway's documentation says its edge
sends to identify the visitor. Railway does not promise how the
`X-Forwarded-For` it sends is laid out, and counting by that, as earlier
versions did, counted the machines at Railway's edge: everyone who came
through the same one shared a count, and a few people watching a trading
screen could use it up for all of them. Railway's staff say the edge replaces
any `X-Real-IP` a visitor sends, and on the demonstration site it did, on 11
December ([What has and has not been
tested](#what-has-and-has-not-been-tested)). Requests that do not pass through
the edge carry whatever `X-Real-IP` their sender chose: those from another
service in the same Railway project, over the private network, and those
through a TCP proxy. The demonstration site has neither.

Leave `CLIENT_IP_HEADER` unset on Railway even with Cloudflare in front.
Railway's staff say the edge fills `X-Real-IP` in from Cloudflare's
`CF-Connecting-IP` when a request comes from Cloudflare, and anyone can send
their own `CF-Connecting-IP` to the site's Railway address, which still
answers. On a server of your own, name a header only where the proxy in front
replaces it and nobody can reach the server without going through that proxy,
such as `CF-Connecting-IP` behind a firewall that lets in only Cloudflare. The
header must hold one bare address, with no port and no list: the server says
once in its log when a request's header does not, and counts that request by
the address it would have used without the header. At each start the server
warns when `CLIENT_IP_HEADER` names any header but `X-Real-IP` on Railway,
and elsewhere when it names one it does not know proxies to send, in case
the name is misspelt: requests without the header are counted as if the
setting were unset.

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

### Data API and MCP servers

The public ones are on by default, read-only and need no settings:
`/data/v1/...` for programs and `/mcp` for AI assistants (the README lists the
addresses). They serve the public list only, and each has its own rate limit
per address ([Behind a proxy](#behind-a-proxy) says how a visitor's address is
found). The data API's answers are public and may be kept by shared caches
for up to 30 seconds (the news for 5, and the practice market's prices for 2),
so its rate limit headers carry nothing worked out from the visitor's address.
Its refusals, the one for too many requests among them, say
`Cache-Control: no-store`, so nothing in front keeps one, and a page on
another site can read them as it can the answers. A request to either MCP
server carries one message. A list of more than one is answered with a 400
and none of it runs, so the rate limit counts every call.

A member's own MCP server, at `/mcp/member`, needs no settings either. It
answers to a key the member made on their account page, or to a token from the
OAuth sign-in that Claude's apps use, served under `/oauth/` (registering a
program, the approval, tokens and revoking them) and described at
`/.well-known/oauth-authorization-server` and
`/.well-known/oauth-protected-resource/mcp/member`. Whatever sits in front of
the server must pass those paths through, and the `Authorization` header with
them. The member approves a program on the web app's own page,
`/oauth/consent`. Tokens last an hour and renewals 30 days, and each renewal
can be used once; keys last until the member revokes them. The database keeps
only a hash of each. Set `PUBLIC_URL` on the real site (above).

The trading API, at `/trade/v1/...`, is for a member's own program and needs
no settings either. It answers only to a key the member made on their account
page, never to a cookie or to a token from the OAuth sign-in, so whatever sits
in front of the server must pass the `Authorization` header through to it. Its
answers say `Cache-Control: no-store`, and nothing in front should keep them.
It allows each key 1,200 requests in 15 minutes, wherever they come from. Its
orders go to the practice market, which runs only while the database holds
sample data (`PRACTICE_MARKET`, above): no money moves and no real shares
change hands, and on the real site every order is refused. The web app has
pages of its own at `/trade` and under `/horses/`, so a rule in front of the
server that treats the API differently should match `/trade/v1/` and not
`/trade` alone.

The site describes all of this to its visitors: the guide at `/developers`
lists every call and tool, and a member's account settings, under API and
assistants, give each address beside their keys.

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
  the accounts the sign-in page lists, the sample administrator included, and
  to `jo@sodapop.test` (a sample member whose identity has not been checked),
  and see anyone who registers on the demonstration site. On a database
  seeded by this version, the four sample members who trade on their own
  (`ana@sodapop.test`, `marcus@sodapop.test`, `priya@sodapop.test` and
  `reed@sodapop.test`) get random passwords nobody knows instead. This site's
  database was seeded again by this version on 11 December (below), so that
  holds here. A database seeded by an earlier version keeps the shared
  password on those four until it is reset.
- The health check path is `/healthz`.
- `PUBLIC_URL` and `PRACTICE_MARKET` are not set. The site has one address,
  so it reads it from each request, and the practice market runs on the
  sample data.
- `CLIENT_IP_HEADER` and `TRUST_PROXY_HOPS` are not set. The app trusts one
  proxy to say a visitor came over https. Since 11 December the site runs a
  version that reads `X-Real-IP`, so each visitor is counted by the address
  in that header, which Railway's edge sends. Earlier versions counted
  visitors by the machine at Railway's edge they came through (below, and
  [Behind a proxy](#behind-a-proxy)).
- The service deploys from `main`. Until the work was merged, it followed the
  working branch instead, so the demonstration could go up first.
- On 11 December the version with the trading screens went live, and the
  database was emptied and seeded again so the site shows this version's
  sample market. First the Postgres service was backed up in Railway, as
  "Before the demo reset, 11 December", a backup kept until someone deletes
  it. Then a one-off Railway function, deleted straight after, ran
  `DROP SCHEMA public CASCADE` and made the `public` schema again, and the
  service was restarted. It made its tables, loaded the sample data and made
  Soda Pop's 1,416 sample trades in 144 seconds, while members' orders were
  refused with the 409 described above.
- Later on 11 December the version with the fixes from the review of the sums
  went live. It added no migration and the database was left as it was, so
  the sample members carried on from the trades already there, under their
  new rules.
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
   - `PUBLIC_URL`: the site's address, once it has its own domain, so
     programs signing in to members' accounts always see the same one.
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
existing member account is promoted, takes that password, is signed out
everywhere, and has its keys revoked and its connected apps disconnected,
because anyone could have signed up with the address before it was made the
administrator's and left a key or an app behind. Give them the password by a
channel you trust and ask them to change it under Account.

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

**A paused practice market reopens on its own**, on a site with sample data.
In the same 30-second round, and again before a horse's market is shown, the
server reopens any market whose race-day or news pause is over, with an
auction at one price. A stable pauses its horse's market when news is coming,
and posting the news reopens it; staff can pause any market. Both do it from
the horse's page.

**Members' keys and connected apps.** Members make and revoke keys, and
disconnect apps, under Account, API and assistants. A disconnected app loses
its tokens at once. Each key made or revoked and each app connected,
refused or disconnected is in the audit log, and so is each practice order
placed or cancelled, except the sample members' own orders cancelled without
trading, which are cleared away, with their lines in the log, once 3 days old
(see [How the sample members trade](#how-the-sample-members-trade)). A
visitor's order the practice market cancels itself, because it stood far
outside the prices the sample members trade at, is logged as `market.clear`
with no actor. Every six hours the server deletes tokens and approval requests
that have run out.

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

Tested on 9, 10, 11 and 12 December 2026, in the sandbox this version was
built in:

- The full test suite (546 tests, and one more that runs only on Postgres)
  against the in-memory database, on 12 December, and the server's tests
  against Postgres 16 the same day: 324 of them, that one included. The 13 that
  follow the sample members over simulated hours and days, the 16 on the four
  later sample horses and on the sample members' trading in every market, and
  the 2 on Soda Pop's history made at four in the morning, always use the
  in-memory database, whose clock they set. Every database migration has also
  run on PostgreSQL 18 on Railway, the last two on 11 December (below).
- A review of the arithmetic, on 11 December: the practice market's rules, the
  money sums, the sample members and the trading screen's figures. Each
  finding was reproduced in a test or in a browser before it was fixed, and
  the fix checked the same way after. In Chromium, at 1440 and 390 pixels
  wide, after the fixes: a share traded at $110.00 against others near $91 was
  on every chart at once with nothing cut; one traded at a cent ran off the
  bottom of the plot with an arrowhead and the words for it, and no axis went
  below zero; the horse page's chart kept its scale through both; the pill in
  a phone's top bar fitted a change under 0.01% beside the horse's whole name
  (54 checks, no script errors). Amounts typed into money and number fields
  were read as typed: "12,50" was not read as $1,250, and "1e3" was not read
  as a number. The sample data loaded line for line as before the money fixes
  (216 lines compared).
- On Postgres 16, on 11 December: a server started on an emptied database
  made its tables, loaded the sample data and made its 1,414 sample trades
  (39 seconds, or 197 with about 2.7 ms added to each query), then kept
  trading with no errors; two servers on one database, as in an overlapping
  deploy, made one history between them; a server whose connections were cut
  part way finished the history on its next try a minute later, and one
  stopped part way had it finished by the next start.
- The read-only data API and MCP server, on a running server, with curl and
  with the official MCP client.
- A member's MCP server and its sign-in, on 10 December, with the web app in
  Chromium and a script standing in for Claude. The script found the sign-in
  from the server's first refusal and the two descriptions, registered itself
  and sent the member's browser to approve it. The member signed in and
  approved, and the script came back with the code, exchanged it with its PKCE
  verifier and listed ten tools. It read the member's shares, the market and
  the value of a share, bought a share, placed an order that waited and
  cancelled it. The approval page refused to answer in a second browser. A key
  made on the account page worked with the same server. Renewing tokens, a
  code or a renewal used twice, a wrong verifier, unsafe return addresses,
  read-only approvals, refusals and revoked keys are covered by the automated
  tests.
- The production build, on 10 December, run as it would be on a host: the
  sign-in's descriptions and registration answered, the member's server
  turned away a request without a key and named the way to sign in, the
  approval page loaded, and the sample market's 87 trades were loaded. Run
  again the same way after the trading screen was added, on a fresh database:
  it applied every migration, loaded 182 sample trades, answered the list of
  markets and the hourly candles, and served the trading screen, which loaded
  in Chromium with no script errors.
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
- The demonstration site on Railway, on 11 December, with the trading screens,
  after its database was emptied and seeded again (above), in Chromium and
  with curl. The trading screen on a phone 402 pixels wide, beside the
  screenshots it was built from, with each candle span from 15 minutes to a
  week and each sheet; a limit order placed and cancelled, and a market order
  for one share, which traded at once at $90.50; the same screen on a desktop,
  signed out, and on a phone on its side. It did not scroll sideways at 402 or
  360 pixels wide or show a script error, and the automated accessibility
  check passed on it on a phone and on a desktop. The home page, a horse's
  page, the Markets, Order history, My shares and account pages as a member on
  a phone 402 pixels wide, and the stable office as a stable and the review
  desk as staff on a desktop, each opened with no script errors, no failed
  requests and nothing scrolling sideways. The health check, the list of
  markets, a market and its candles, a member's orders, the public MCP server
  and its tools, the sign-in's descriptions, which gave the site's own https
  address, and the member's MCP server, which turned a request without a key
  away and named the way to sign in, all answered as they should, and the four
  sample members who trade on their own turned the demonstration password
  away. The logs showed no server errors after the restart. These checks found
  that the rate limits counted visitors by the machine at Railway's edge they
  came through ([Behind a proxy](#behind-a-proxy)).
- The demonstration site on Railway, later on 11 December, with the fixes from
  the review of the sums and the version that reads `X-Real-IP`. The image
  built and started, the health check passed, and the log said the rate
  limits take a visitor's address from `x-real-ip`. With curl and with Node,
  23 requests to `/api/markets` were each counted under their sender's own
  address: the key in each answer's `RateLimit-Policy` header was the one
  worked out from the source address in Railway's request log. Eight of them
  carried made-up addresses, in `X-Real-IP` (over HTTP/1.1 and HTTP/2, and
  with the header sent twice), in `X-Forwarded-For`, in both, and in
  `CF-Connecting-IP`. None was counted under a made-up address, and an echo
  service showed that those headers left the test machine as written.
  Requests on one connection counted down together, and requests from
  different addresses each had a count of their own. In Chromium, signed out,
  at 1,440 and 390 pixels wide, the home page, the list of horses, a horse's
  page, the Markets page and the trading screen loaded with no script errors
  and no failed requests, and the sample members made five trades in two
  minutes while the market was watched. The server logged nothing after its
  start-up lines. These checks found a horse's page 9 pixels wider than a
  390-pixel screen: when none of the latest trades carries a note, the hidden
  heading of that column sits past the screen's edge, outside the box that
  scrolls the table. Nobody signed in, and no order was placed by hand.
- The fix for that, on a local copy, on 11 December: a table's scrolling box
  now keeps its hidden headings inside it. With twelve trades that carry no
  note at the top of the list, a horse's page was 399 pixels wide on a
  390-pixel screen before the fix and 390 after it, and the table still
  scrolled in its box, from the keyboard too, with all four headings read
  out. The home page and the other public pages, a member's shares,
  statements, account and order history, the stable office with a horse's and
  a stable's pages, and the review desk, with the tabs on each opened in turn
  (46 states), were no wider than the screen at 390 and 360 pixels. At 320
  pixels two were: the page for stables and owners, and the stable office,
  each with a button whose words do not fit on one line.
- The same fix on the demonstration site, later on 11 December, signed out
  in Chromium. Just before it went live a horse's page was 399 pixels wide on
  screens 390 and 360 pixels wide and could be moved sideways; the twelve
  latest trades carried no note. Just after, with twelve such trades again,
  the page was no wider than either screen and did not move sideways, and the
  table still had its four headings and scrolled in its box from the
  keyboard. The image built and started, the health check passed, and the
  server logged nothing after its start-up lines. Eleven public pages loaded
  at 1,440 and 390 pixels wide with no script errors, no failed requests and
  none wider than the screen. These checks signed in to nothing and placed no
  order.
- The demonstration site on Railway, on 12 December, with all of the above: the
  site as an exchange first, the trading API, the data API's market addresses,
  the assistants' market tools, the four later sample horses, the sample
  members trading in every market and the fixes from the security read. Main
  moved on to this version, and the image built and started with no migration.
  On the site's database, which held the sample data from 11 December, the
  server added the four horses 4 seconds after it started and made their
  histories one after another in two minutes on PostgreSQL 18: Cherry Cola's
  258 trades in 26 seconds, Root Beer Float's 317 in 33, Sarsaparilla's 123 in
  17 and Lemon Lime's 381 in 38. It logged no errors. The checks run on the
  production build on a local copy (above) passed there too, but for the order:
  the health check, eight pages, the data API's list of five markets, one
  market, its candles and its answers to an unknown horse, a name that is not a
  slug and a POST, the trading API turning away a request without a key and one
  with a made-up key, the public MCP server answering one message and refusing
  a list of two, the member's server naming the way to sign in, the sample
  member signing in and seeing five markets, and a sample member who trades on
  their own turning the demonstration password away. Watched for 200 seconds
  through the data API, the sample members made 20 trades: 11 in Soda Pop's
  market, 4 in Lemon Lime's, 3 in Cherry Cola's, 2 in Sarsaparilla's and none
  in Root Beer Float's, which made three in the two minutes after. Every book
  kept 12 prices or more on each side, and every last price stood inside the
  limits of the sample members' fair price, Lemon Lime's highest at 9.55% over
  its book value. In Chromium, eleven pages loaded with no script errors, no
  failed requests and none wider than the screen: signed out, the front page,
  the Markets page, two horses' pages, a trading screen and the page on the API
  and assistants at 1,440 pixels wide, and the front page, the trading screen
  and a third horse's page at 390; as the sample member, the settings' part on
  the API and assistants at 1,440 and the front page at 390. These checks
  placed no order and made no key.
- The trading API, the market data addresses and both MCP servers, on a
  running local server with the sample data, on 11 December, by scripts that
  signed in as the sample member, made one key that may trade and one that may
  only read, and revoked both at the end. Every call the guide at
  `/developers` lists answered as the guide says, and where the first run
  showed the guide wrong, the guide was corrected. The trading API turned away
  a request with no key and one with a made-up key, and told the read-only key
  that it may not trade. With the other key it placed a limit order below the
  best bid, which waited and came first among the member's waiting orders,
  cancelled it, and refused to cancel it a second time. It refused to sell
  more shares than the member owns, saying how many they own; named the
  missing fields of an order sent without a price; and answered an address it
  does not have, a method it does not take and a body that is not JSON in
  JSON, each with its status. A limit buy at one cent was accepted and
  waited: only a market order is refused for its price. The market data
  addresses gave the list of markets, one market with its book and trades,
  and its candles by the day and by the hour, and refused a span they do not
  have, a horse that does not exist and a POST. The public MCP server listed
  its six tools, read the markets and one market, and had no tool that places
  an order. The member's server turned away a request without a key and named
  the way to sign in, listed nine tools for the read-only key and eleven for
  the other, placed an order that waited, recorded as an assistant's,
  cancelled it, and turned a revoked key away. On the built web app's own
  server `/trade` and `/markets` opened the web app and `/trade/v1` answered
  as the API. A key that had made 1,200 calls was refused the next one with a
  429 that gave the seconds to wait, while a second key of the same member
  and the market data addresses went on answering. Every order the scripts
  placed was cancelled.
- The site as an exchange first, on a local copy with the sample data, on 11
  December, in Chromium. As a member at 1,440 pixels wide: the front page
  (its leading market, its chart and its table of markets), the trading
  screen, the list of horses, a horse's page with its market first, My
  shares, Order history, the account settings and the guide; the front page
  and the trading screen again at 1,280 pixels, and those two with a horse's
  page, Order history and the account settings at 1,024. On a phone 390
  pixels wide: 16 public pages signed out, eight pages as a member with the
  menu opened on two of them, four pages of the stable office as a stable and
  the review desk as staff; then five pages at 768 pixels and four at 360.
  The stable office and the review desk were also opened at 1,440. No page
  showed a script error or was wider than its screen. Signing in through the
  form, a member landed on the markets, a stable on its office and staff on
  the review desk; `/markets` and `/trade` led where the README says; and
  `/account#programs` opened the settings' part for programs, through sign-in
  for a visitor. A member made a key there, was shown it once, and revoked
  it. On a copy started with `PRACTICE_MARKET=off` the menu had no Markets or
  Trade, the front page was the introduction, and `/orders` led to the
  member's shares. The strip of prices under the header was seen that day
  with a second market made up in the browser, since the sample data then had
  one, and later with five (below). A statement, the page on a purse's split
  and a horse's page were also looked at as they would print: dark ink on
  white, with the charts in their colours for paper.
- The automated accessibility check (axe, with its WCAG 2.0, 2.1 and 2.2 A
  and AA rules) on those pages, the same day, at 1,440 pixels wide and, for
  most of them, at 390 as well: 15 public pages signed out; as a member, the
  front page, My shares, the statements for a horse and for a stable, each
  part of the account settings, Order history, the list of horses, a horse's
  page, the trading screen and the guide, with a new key on show and with the
  box that asks before a key is revoked; as a stable, the office, its listing
  form, and a horse's and a stable's pages with every tab opened in turn; and
  the review desk with every tab. The first run found three faults, all since
  fixed. The percentages written on the bar that divides a purse were too
  faint against three of its colours (white on them measured 3.0, 3.4 and 2.8
  to 1), so each slice's figure now takes the ink that reads on it, 4.5 to 1
  or better on the screen and on paper. One small heading on the page for
  stables and owners measured 4.2 to 1 against its band, and now measures
  5.7. Four links on the licences page were closer together than a finger
  needs. After the fixes all 149 runs passed. What the check could not judge
  for itself was worked out by hand: the figures along the charts' axes
  measure 5.1 to 1 or better against each of the three dark surfaces. The
  purse bar's colours were run through the palette check for people who see
  colours differently, the screen's set against both dark surfaces and
  paper's set against white, and passed.
- The five sample markets, on 11 December. On the in-memory database, a local
  copy whose sample data was loaded before the four later horses gained them
  at its next start and made their histories (294, 278, 124 and 415 trades, in
  4, 4, 2 and 6 seconds), and a copy started on nothing loaded it all and made
  the five histories, Soda Pop's 1,384 trades first, in about 35 seconds. On
  Postgres 16, a database made to look like a sample site from before the
  four horses (six horses, Soda Pop's 1,384 trades and 30 orders waiting)
  gained them and their 1,111 trades in about 11 seconds at the server's next
  start. Soda Pop's trades and waiting orders were as before, every share of
  the new horses had an owner, and each new book had 29 orders waiting. A
  second start logged nothing about sample data and left every count as it
  was. Then the deploy itself was rehearsed there: the version the
  demonstration site runs loaded its sample data into an empty database, a
  visitor signed in as the sample member left an order waiting, made a trade
  and made a key, and this version was started on that database. It added the
  four horses and their histories in 12 seconds. The key made before the
  change read the member's account and waiting orders through the trading
  API. Of the 7,554 rows the database held before, one differed afterwards:
  that key's own, with the time it was last used. The market data API listed
  five open markets, each with a bid and an ask. The front page was looked at
  with the five, at 1,440 pixels wide and at 390: the strip of prices under
  the header, which scrolls inside itself on a phone, the leading market with
  its chart, and the table of all markets with a small chart in each row. The
  accessibility check passed on
  37 more runs, each a page or one tab of a page at one width, with no page
  wider than its screen and no script error: signed out, the front page, the
  list of horses, the news board, the four new horses' pages, both stables'
  pages and a new horse's trading screen; as a member, the front page, My
  shares, Order history, a new horse's page and a new horse's trading screen;
  most of those again at 390 pixels wide; and the office of each sample
  stable. The calls of the trading API and of the market data API were run
  again with one of the later horses as the market traded in, and answered as
  before; the order they left waiting was cancelled.
- A security read of the trading API, the data API and both MCP servers, on 11
  and 12 December, and the fixes for what it found. Each fault was reproduced
  in a test that failed before its fix and passes after it. A request to an MCP
  server could carry a list of up to 100 messages and count as one against the
  rate limit; a request now carries one message, and a list is refused with
  none of it run. A horse's name holding a character the database cannot store
  reached the database, so the data API answered with a 500 and four of the
  public MCP server's tools passed the database's own words on; such a name is
  now looked up nowhere, and any other text of that kind is answered with a
  400. A later sample horse's market took members' orders for the few seconds
  between the horse being added and its history starting; the step that adds
  the horse now holds its market shut until the history is in. The data API's
  refusals could be kept by a cache, its refusal for too many requests could
  not be read by a page on another site, and its refusal of a method did not
  name the methods it takes; all three are put right. Beyond the read's
  findings, an account that a start makes the administrator's now loses its
  keys and connected apps along with its sessions. In a test, 900 requests from
  one address used up the data API's allowance and the next was refused, with
  an answer no cache keeps and a page on another site can read.
- The sample members trading in all five markets, on 12 December. The
  automated tests follow 120 rounds of their timer over simulated time on a
  new sample site: a turn in Soda Pop's market in every round, fewer in each
  of the others and fewest in Sarsaparilla's; trades in every market, between
  that market's sample members alone, no larger than the market's own lot, at
  prices on its step and inside its band; 12 prices or more kept on each side
  of every book; each market's two records under its own names; and one
  market stopping at its own day's limit while the others go on. Then a local
  copy was started on nothing with the sample members on, and a script signed
  in as the sample member tried an order in each market every second from the
  moment the server answered. Each market refused it with the 409 until its
  own history was in and took it after, Soda Pop's first, 22 seconds after
  the server answered, and Lemon Lime's last, 40 seconds after. Every order
  was cancelled. Watched for 200 seconds through the data API, the sample
  members made 21 trades: 10 in Soda Pop's market, 7 in Cherry Cola's, 3 in
  Sarsaparilla's, 1 in Root Beer Float's and none in Lemon Lime's.
- The fault that watch found, and its fix, the same day. Lemon Lime's history,
  made at a quarter past seven in the evening in New York, had ended 10.25%
  over the book value, above the 10% the sample members' fair price keeps to.
  Its last trade was no guide to them, so they took their bids away and
  formed the book again about 4% lower before trading at all, and the bid
  side fell to three prices meanwhile. The four later histories were then
  made at eight times of day, on four different days: Lemon Lime's ended
  outside the limits at that one, Root Beer Float's came within about a step
  of them at another, and Cherry Cola's within three. The busy days' price
  now keeps inside the limits by as far as one order reaches past it. Made
  again at the same eight times, every history ended inside them, between
  3.67% under the book value and 9.55% over, and in the first 30 rounds after
  each the sample members traded in all four markets, 3 to 16 trades in
  each, with 12 prices or more on each side of every book. Soda Pop's
  history, at the time the tests pin it, was trade for trade what it was. A
  test now makes the four histories at the time that failed.
- A second gap of the same kind, closed on 12 December. While the fair price
  stands at one of its limits, a trade of the sample members' own can be a
  step past it. All five histories were made at the time Lemon Lime's ends
  9.55% over its book value, and the sample members were followed for 900
  rounds, three and a quarter hours of simulated watching: Lemon Lime's last
  trade lay past the limit after 17 of them, by about one step at most, and
  no other market's did after any. A break of ten minutes at such a moment
  started the fair price again from where it usually settles, about 3.5%
  lower, and the book formed again as in the fault above. The fair price now
  starts again from the nearer limit when the last trade is no more than six
  steps of the price past it. A test has two visitors trade four steps past
  Lemon Lime's upper limit and then eight, with eleven minutes unwatched
  after each: the sample members start again from the limit after the first
  and from where the price usually settles after the second. Against the
  rule as it was, that test failed. Another now holds each market's fair
  price, after its first turn, to within half of one percent of its
  history's last price.
- Soda Pop's history at a second time of day, on 12 December. The tests that
  hold it to what it was make it at half past ten in the morning, when its
  busy days stay well inside the limits, so they would pass without the rule
  that keeps them there. Made at four in the morning without that rule, its
  busy days went under the lower limit: a trade at $86.75 on 2 December, at
  a book value of $90.56, where the limit is $86.94. A test now makes it at
  that time and holds every busy day's trade inside the limits around that
  day's book value, and has the sample members trade at once from where it
  ends, with 12 prices or more on each side of the book. Without the rule
  it fails on that trade.
- The production build with all of that, on 12 December, started as a host
  would start it on an empty data folder with sample data, once before the last
  change to where the fair price starts again and once after, with the same
  checks passing both times; the figures are from the second. It made the five
  histories in 34 seconds and logged nothing after its start-up lines. Eight of
  the web app's pages, the health check and the sign-in's description answered.
  The data API gave the list of five markets, one market and its six-hour
  candles, answered an unknown horse and a name that is not a slug with a 404,
  and a POST with a 405 that names the methods it takes. The trading API turned
  away a request without a key and one with a made-up key. The public MCP
  server answered one message and refused a list of two, and the member's
  server turned a request without a key away and named the way to sign in. The
  sample member signed in, left an order waiting in Lemon Lime's market and
  cancelled it, and a sample member who trades on their own could not be signed
  in to. Watched for 200 seconds, the sample members made 29 trades: 10 in Soda
  Pop's market, 6 in Lemon Lime's, 5 in Cherry Cola's, 5 in Root Beer Float's
  and 3 in Sarsaparilla's. Lemon Lime's last price stood 9.08% over its book
  value, and every book kept 13 prices or more on each side.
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
    another's waived, all of which then showed on the member's statement;
  - the value of a share and the practice market, on 10 December: the chart on
    a racing horse's page, signed out and as a member, with the crosshair
    followed by mouse and by the arrow keys and the table view; the
    placeholder on a horse whose offering is still open; a member buying two
    shares at the best price on offer, which traded at once; and the market,
    the trade box and the stable's pause control on a desktop and on a phone;
  - the trading screen, on 10 December, before its phone layout was rebuilt:
    the candle chart with its crosshair, zoom and table view, the depth view
    and the list of markets, signed out, as a member and as the horse's
    stable, on a desktop and on a phone; a member buying at market, which
    traded at once, placing a limit order at the best bid, which waited, and
    cancelling it, which moved it to the finished orders; selling one share
    at market while the member's own bid waited lower in the book, which
    traded with the better bid; and trying to sell twenty, which the order box
    warned would reach the member's own bid and the server refused, naming the
    eleven shares that could be sold; a horse whose shares do not trade; the
    links from a horse's page and the portfolio; a waiting bid that another
    sample member sold into, which raised a notice on the screen within one
    refresh; Cancel all with its confirm step; and the chart's span kept
    across a reload;
  - the trading screen with its phone layout as rebuilt, on 11 December, on
    phones 402, 360 and 320 pixels wide and on a desktop 1,280 pixels wide,
    signed out and as a member: the bar along the top with its menu, markets,
    help and notifications sheets; the Charts and Trade tabs; each chart type,
    and the candles with every indicator; the order book, recent trades,
    shares and open orders tabs; Buy, Sell and a price in the book opening
    the order box; its limit and market orders on both sides, with its
    warning when the book could not fill a market order; the Markets and
    Order history pages, with both of the latter's tabs; and the screen while
    SodaPop could not be reached, and with a market or a chart that could not
    be loaded. All 195 states passed the automated accessibility check (axe,
    with its WCAG 2.0, 2.1 and 2.2 A and AA rules), and no page scrolled
    sideways at 320, 360 or 402 pixels wide or showed a script error. The
    screen was walked through with the keyboard, and nothing the keyboard
    reached was hidden by the bars that stay on screen, on a phone held
    upright or on its side (874 by 402 and 844 by 390 pixels). With forced
    colours the chosen tabs and side, the current page in the bar along the
    bottom, and Buy and Sell kept visible marks, and out-of-date figures still
    turned grey; with reduced motion nothing slid, glowed or glided; and with
    wider text spacing nothing was cut off on a phone;
  - connecting an assistant, on 10 December: the account page's keys and
    connected apps, a key made and shown once with the command for Claude
    Code, and the approval page on a desktop and on a phone.

  No page scrolled sideways at 390 pixels wide or showed a script error, and
  the public pages, the invitation pages, the licence page, the news board,
  the stable office's news, owners and race votes tabs, the review desk's
  licences tab, every page for shares in a stable (the offer, with its
  reserve box open, the member's portfolio and statement, each tab of the
  stable office's page and the review desk's queue), a racing horse's page
  with its chart, table view and market (signed out, as a member and as its
  stable, on a desktop and on a phone), the trading screen before its phone
  layout was rebuilt (the same, with its depth view, table view, list of
  markets, both kinds of order, the order box's warnings and the finished
  orders), the account page's assistants and programs, and the approval page
  passed an automated accessibility check (axe, WCAG A and AA rules). The
  trading screen as rebuilt, with its sheets and the Markets and Order
  history pages, passed it again on 11 December, with the WCAG 2.2 rules
  added (above). A table too wide for the screen can be scrolled from the
  keyboard.

Not tested:

- The real site on Railway, with an administrator account and without sample
  data. The demonstration site is the only deployment so far.
- Placing orders and making keys on the deployed site with this version:
  through the site, the trading API or an assistant, in the four later
  markets or in Soda Pop's. The checks there on 12 December (above) placed no
  order and made no key; all of it was tried on a local copy (above).
- The sample members in the four later markets over hours and days. The
  tests that follow them that long, through six-hour spans, a visitor's large
  order and far-off orders, do so in Soda Pop's market. In the others they
  were followed for 120 rounds of the timer, about half an hour, and each
  market's figures for a six-hour span and for a visitor's order were checked
  as sums.
- A program that sends the same order twice. The trading API has no way to
  tell a repeat from a second order, so a call that timed out and was sent
  again can place two; the guide tells a program to read the member's orders
  first.
- Working through the stable office, the review desk and the member pages on
  the deployed site. There they were only opened (above); they were clicked
  through on a local copy.
- Connecting an assistant on the deployed site. Its MCP servers and sign-in
  descriptions answered there (above), but no assistant has signed in through
  them.
- Claude's own apps and Claude Code connecting to a member's account. The
  sign-in was run with a script that follows the MCP specification, not with
  Claude, which needs a public address to reach. The demonstration site has
  had the version with this sign-in since 11 December, so both can be tried
  against it.
- The version that went live later on 11 December, signed in. On the
  demonstration site its pages were opened signed out (above). What it
  changed for a member who is signed in was checked in the automated tests
  and on a local copy.
- A visitor's address on a deployment with Cloudflare, another proxy, a
  private network or a TCP proxy in front. The check on the demonstration
  site (above) covers Railway's edge alone.
- The deployed site over a whole day, including the change of trading day at
  midnight in New York.
- Real payments, identity checks and email. None are connected.
- Load. The server has rate limits and should be comfortable with a pilot's
  worth of traffic, but nobody has measured it.
- Browsers other than Chromium, Safari on an iPhone among them, and screen
  readers in use. The automated accessibility check catches only part of what
  a person with a screen reader would run into.
