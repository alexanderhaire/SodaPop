# SodaPop

Shared racehorse ownership with the books open.

A stable lists a horse. Members buy shares. From then on every purse, every
bill, every payout and every request for more money is on a ledger that the
stable and its partners read together, divided by the rules of the track the
horse runs at.

This repository holds the web app, the API, the racing arithmetic they share,
and the plan for turning it into a company.

## How the money works

All of this lives in `shared/src`, is used by both the server and the web app,
and is covered by tests.

**A share has a worked-out price.** Horse valuation, plus a reserve that
prepays some months of bills, plus setup costs, divided by the number of
shares, rounded up to a whole dollar. Nobody types a share price in.

**A purse is divided before owners see any of it.** By finishing position,
using the track's own schedule. Then from the horse's part: the jockey (about
10% of a win, 5% for second and third, a flat mount fee otherwise), the trainer
(about 10% of first to third), the barn staff's bonus on a win, whatever the
state takes for its horsemen's group or injury fund, and the charges for
starting. Presets carry the local numbers for Kentucky, New York, California
and Florida, with a general one for other states and one for harness racing,
and the stable can enter the track bookkeeper's statement instead when it
differs.

**A horse costs money every month whether it runs or not.** Training fees, the
vet, the farrier, transport, insurance, bookkeeping. Each listing shows its own
monthly estimate for a horse in training and one laid up, and the first year
with races in it.

**Everything is divided by shares.** Payouts, calls for more money when the
reserve runs low, and the final balance when the horse is sold, claimed or
retired.

**The picture is not flattering, and the site says so.** The average starter
in the United States earned about $33,000 in purses in 2025, against $50,000 to
$60,000 a year to keep a horse in training. About one horse in nine covers its
costs. Members read that, and tick six separate statements saying they
understand it, before they can reserve a share.

## News, and the people closest to a horse

**News goes to everyone at once.** Everything a stable posts about a horse on
the public list (a work, an entry, a vet's finding, a result) appears on the
horse's page, on the news board, in the data API and through the MCP server at
the same moment. A horse offered by invitation keeps its news on its own page.
Only a note for owners, such as a farm visit or a meeting, can be kept to
owners, and nothing else can.

**Insiders are counted, not named.** When members reserve, they say whether
they work with the horse: as its trainer or the trainer's staff, the stable's
staff, its vet, its rider, or some other way. Each horse's page shows how much
of it the stable, each of those groups and SodaPop staff hold, how many people
are in each group and since when, without names. The stable sees each owner's
answer in its owner list and export. Members who work with a horse are asked to
reserve or cancel only once everything they know has been posted.

## Owners choose the next race

**The stable puts forward the races; owners choose.** When a horse is in
training, its stable can open a vote on two to six races the horse is eligible
for and fit to run in, with the trainer's pick marked and the claiming price
shown wherever the horse could be claimed. Each share an owner held when the
vote opened is one vote. The stable's own shares do not vote, because the
stable chose the list.

**Nobody sees the count before the close, the stable included.** Owners can
change their vote until then. At the close SodaPop counts it and posts the
result, with the shares for each race and the turnout, on the horse's page and
the news board for everyone at the same moment. A tie goes to the trainer's
pick, and if nobody votes, the pick stands.

**The stable can still say no, but only in public.** If the horse is not fit,
the stable can call a vote off or keep the horse out of the race owners chose.
Either way its reason is posted for everyone, and the count of a vote called
off is never published.

## Shares in a stable

**A stable can sell shares in itself.** One share in the stable is a share of
everything the stable holds: its part of each of its horses and the money in
its account. Its listing shows each horse, how much of it the stable owns, what
each has earned and cost, the stable's record, and the stable's fee as a
percentage a year and in dollars.

**Limits count through the stable.** A member with 30 of a stable's 1,000
shares, where the stable holds 80 shares of a horse, owns the same as 2.4 of
that horse's shares. That counts toward the horse's limit on what one
member may hold, whether they then reserve shares in the horse or more shares
in the stable, and the horse's page tells them before they reserve. Each
member's statement shows their part of the stable's account and of each horse's
purses and bills.

**Fees are charged once.** The stable's fee is a percentage a year of the
money members paid in, charged monthly. Every management fee a horse pays the
stable after the shares are issued goes into the stable's account, so members
do not pay a horse's fee on top of the stable's. The stable's part of each
horse's payouts comes into the same account, and its part of each call for more
money is paid out of it.

**Members of a stable leave the racing to it.** A share in a stable carries no
vote on a horse's next race, just as the stable's own shares in a horse do not.

**By invitation only, for now.** A stable whose assets are mostly shares in
horse partnerships can be an investment company, with fewer ways to sell
shares lawfully. Until counsel settles the structure, a stable's shares are
offered only to members it invites, never on the public list or the stable's
public page, and SodaPop records the legal route for each one when it reviews
it.

## What is in the box

| | |
| --- | --- |
| For members | Browse horses, read the deal, the costs and the risks, reserve shares (saying whether they work with the horse), vote on each horse's next race, follow each horse's account line by line, download a statement, buy shares in a stable they are invited to and follow its account, work through an owner's licence step by step and send its number for checking |
| For stables | Create a stable, write a listing with live arithmetic, put it on the public list or offer it by invitation, allow licensed owners a higher limit, submit it for review, record payments, close the offering, post news and notes for owners, see which owners work with the horse, let owners vote on the next race, enter race results and bills, pay out, call for money, wind up, sell shares in the stable itself by invitation and keep its account |
| For SodaPop staff | Review listings and stables' offers of their own shares and record the legal route for each, verify stables and members, check members' licences and help with applications, read the audit log |
| For everyone | A news board with every stable's posts as they happen, how much of each horse its insiders hold, an explainer of racing economics with a worked example, and a plain account of the risks |
| For programs and AI assistants | A read-only data API and an MCP server: the horses on the public list, their terms, costs, results, insiders and owners' race votes, the news board, and what a race would pay |

## Run it

Node.js 22.12 or newer.

```sh
npm install
npm run dev
```

Open http://localhost:5173. It starts with sample stables and horses, and the
sign-in page lists accounts for a member, two stables and staff. In the sample,
Cherry Fizz Racing has sold shares in itself to three members, the sample
member among them, and Root Beer Stables' offer of its own shares is waiting
for review.

```sh
npm run check    # types and tests
npm run build    # production build
npm start        # serve the production build on port 4000
```

[docs/deployment.md](docs/deployment.md) covers settings, Docker, hosting,
backups and password resets.

## Data for programs and AI assistants

Both are read-only and need no account. They serve exactly what the public
pages serve: horses on the public list. Listings by invitation, listings not
yet approved, the books and anything about members never come through them,
and neither can reserve, buy or sell shares.

**Data API**, for code. Money is in integer cents and percentages in basis
points (1% = 100). Any site may call it.

```sh
curl https://<your-site>/data/v1/horses              # shares on offer now (?which=all for every horse)
curl https://<your-site>/data/v1/horses/soda-pop     # one horse in full: terms, insiders, a year of racing illustrated
curl "https://<your-site>/data/v1/horses/soda-pop/race-day-payout?purse=60000&finish=1&fieldSize=8"
curl "https://<your-site>/data/v1/news?since=2026-12-01T00:00:00Z"   # the news board, newest first
```

The news comes newest first, each item with its `postedAt` time to the
microsecond. Filter with `kind` and `horse`, ask for up to 100 items with
`limit`, page back with `before` set to the `next` value of the last answer,
and poll with `since` set to the newest `postedAt` you have seen. Answers may be
cached for up to five seconds.

**MCP server**, for AI assistants, at `https://<your-site>/mcp` (Streamable
HTTP). Tools: `list_horses`, `get_horse`, `get_news` and `race_day_payout`, answering in
plain words with the same figures as structured data. Add it to an assistant
as a remote MCP server using that address.

Each allows 900 (data API) or 600 (MCP) requests per address per 15 minutes.
Version 1 may still change before launch.

## Layout

```
shared/     Racing arithmetic and the types both sides use. No I/O.
              purse.ts        dividing a purse by finishing position
              settlement.ts   jockey, trainer, barn and track deductions
              costs.ts        what a horse costs a month
              offering.ts     share price, closing, payouts, calls
              projection.ts   a year in outline, break-even
              presets.ts      rules and costs by jurisdiction, with sources
backend/    The API: Express and Postgres (an embedded database for development).
              src/services/   listings, review, reservations, closing, the books
              src/db/         schema and migrations
              test/           the life of a listing, end to end
frontend/   The web app: React, Vite, Tailwind.
docs/       The company plan, deployment notes and the research behind both.
```

## The company

- [docs/company-plan.md](docs/company-plan.md): what SodaPop is, how it earns,
  the legal routes, what to ask of every stable, a launch checklist and the
  questions to take to a lawyer.
- [docs/research/racing-economics.md](docs/research/racing-economics.md): purse
  splits, jockey and trainer pay, cost of keeping a horse, and what horses
  actually earn, with sources.
- [docs/research/regulation.md](docs/research/regulation.md): how the existing
  companies are structured, securities exemptions, racing licences, payments
  and tax, with sources.

## Where it stands

The software keeps the records. It does not yet take payments, check
identities or send email, and using it does not make an offering lawful:
selling shares in a racehorse to the public is selling securities in the
United States, and each offering needs a route that a securities lawyer has
signed off. The company plan sets out the options and what is still missing.
None of the documents here are legal, tax or financial advice.

An earlier version of this project was a Solana token launchpad. That
direction was dropped, for reasons the company plan gives, and the code now in
this repository replaces it. The old code is in the git history.

## License

Business Source License 1.1. See [LICENSE](LICENSE).
