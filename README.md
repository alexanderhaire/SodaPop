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
differs. A split a stable writes itself is checked when it is set. It has to
pay the winner something, and it may not pay out more than 125% of the purse in
any field of 2 to 20 starters. The line is above 100% because a few tracks pay
every starter a little on top of the places.

**A horse costs money every month whether it runs or not.** Training fees, the
vet, the farrier, transport, insurance, bookkeeping. Each listing shows its own
monthly estimate for a horse in training and one laid up, and the first year
with races in it.

**Everything is divided by shares.** Payouts, calls for more money when the
reserve runs low, and the final balance when the horse is sold, claimed or
retired. A payout or a call has to come to at least a cent a share, so no
owner's line is worth nothing; a final payout pays whatever is left. The stable
owes its own part of a call and cannot waive it.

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
in the stable, and the horse's page tells them before they reserve. What a
member has in their own name is what they have reserved while the horse's
shares are on sale, and afterwards what they hold now plus what their open bids
in the practice market would add. While a horse's shares are on sale, its
stable is counted as holding every share the listing could close without
selling. Each member's statement shows their part of the stable's account and
of each horse's purses and bills.

**Fees are charged once.** The stable's fee is a percentage a year of the
money members paid in, charged a month at a time once the month has ended. The
month the shares were issued in is charged by the day, and no twelve months
come to more than the yearly fee. Every management fee a horse pays the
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

## What a share is worth, and a practice market

**Once an offering closes, the horse's page charts what a share is worth on
the books.** The estimate is plain: the horse at its last price tag, plus the
money in its account, divided by the shares. The price tag is the horse's value
in the offering until it runs in a claiming race, then that race's claiming
price, and nothing once it is sold, claimed or retired, when the money from a
sale is in the account instead. Bills take the line down, purses and owners'
money put it up, and a payout takes it down by what each share was paid.
Nothing else moves it, and the chart says it is an estimate, not a price anyone
has paid. Owners and the stable see it; a crosshair, the arrow keys and a table
give every figure.

**Shares cannot change hands on a real site yet.** They are securities, and a
market in them needs a registered broker-dealer's trading system (section 12 of
the company plan). On a site showing sample data, members can try one: a
practice market in each racing horse's shares. Limit orders wait in the book
and are matched by price and then by time. Market orders trade at once at the
best prices on offer, going no more than 5% past the best one, and whatever
cannot trade at once is cancelled. A market order is refused when the best
price is itself more than 20% from the last price, so one far-off order alone
in a thin book is never taken by one. It keeps the rules the plan sets for
the real market:

- A buyer passes the same checks as at a reservation, and who may buy follows
  the route the shares were sold under. Shares sold under Regulation D, for one,
  do not trade in their first year. A waiting order is checked again when it
  is matched: a bid that no longer fits its member's limit is cancelled.
- Trading pauses when the stable says news is coming, until the news is
  posted, and for a race the owners chose, from the start of race day until
  its result is posted or, at the latest, the end of the next day. Only a
  result ends a race-day pause: other news, such as the next vote opening,
  does not. SodaPop can pause it too. While it is paused only limit orders can
  be placed, and it reopens with an auction at one price: the price that
  trades the most shares, picked so that nobody who bid more than it, or
  asked less, is left waiting.
- People who work with the horse cannot trade while it is paused or a race the
  owners chose is pending, from the order in which they first say so, and they
  take no part in the auction that reopens trading. Their trades are shown by
  group, never by name.
- A payout goes to those who own the shares on the day it is declared, so a
  share bought afterwards comes without it, and the bids waiting that day are
  cancelled: otherwise whoever saw the payout first, the stable before anyone,
  could sell to them at the old price and keep the payout. A call for more
  money cancels the waiting offers the same way, since an owner cannot sell
  until their part is paid. Each cancelled order says why.
- Each day's last trade is drawn on the chart beside the value on the books,
  and while a horse trades, anyone who can see it can see its books, as a buyer
  would need to.
- Nobody trades with themselves. An order that would reach the member's own
  order on the other side is refused, and the refusal says how many shares
  would trade without reaching it.

No money moves: a trade moves sample shares between sample accounts. On a site
without sample data the market stays off. The sample data has five markets.
Soda Pop's has about 1,400 past trades: months of quiet trading, then three
busy weeks with trades every 8 to 30 minutes from 7am to 11pm New York time.
Cherry Cola's, Root Beer Float's, Sarsaparilla's and Lemon Lime's have a few
hundred each, over three months, and each has a shape of its own: one has
risen, one has fallen, one is flat and quiet, one is lively. The first start
makes them in the background, one horse after another. Until a horse's trades
are in, members' orders in that horse are refused, on the site and through the
trading API (with a 409) and through an assistant, with "The practice market
opens once its sample trades are in, usually within a few minutes." The other
horses trade meanwhile. A site that held sample data before those four horses
were added gains them at its next start, and nothing already there is removed.

While someone has a market open, sample members keep trading in all five, so
prices move as they watch. One timer serves them, and comes round every 6 to
20 seconds. Each round brings a turn in Soda Pop's market, and in each of the
others with a chance of its own: 8 rounds in 10 in Lemon Lime's, 6 in Cherry
Cola's, 5 in Root Beer Float's and 1 in 4 in Sarsaparilla's, the quiet one. A
turn does one thing at most: a small trade, or a waiting order placed, moved
or taken away. A small trade is one share in Soda Pop's market and
Sarsaparilla's, 1 or 2 in Lemon Lime's, 1 to 3 in Cherry Cola's and 1 to 5 in
Root Beer Float's. Each market keeps its own counts. Its small trades slow
down and then pause as their count in the six-hour span nears what a typical
six hours of that horse's sample history traded. Only the trades the sample
members' own orders start are counted, so what visitors trade between
themselves leaves the pace as it was.

One visitor's order cannot run a sample market. A visitor's order priced
better than the fair price the sample members' orders gather around, an offer
below it or a bid above it, is taken only inside the range of prices they trade
in, a few shares at a time, up to an allowance for each six-hour span: 1 to 10
shares at a time and 30 in a span in Soda Pop's market and Cherry Cola's, 1 to
13 and 39 in Root Beer Float's, 1 to 8 and 24 in Lemon Lime's, and 1 or 2 and
6 in Sarsaparilla's. After that it is met only by the small trades at their
usual pace. A sample member never sells into a visitor's bid when that would
leave them fewer than 40 shares of that horse, so one large bid cannot take
everything they hold. A visitor's bid above that range, or offer below it,
such as an offer at $1, is never taken; once it has stood five minutes it is
cancelled, with the reason shown among its owner's orders, so that the other
side of the book can form again. This slows someone set on buying every share
the sample members offer and does not stop them: their waiting offers can
still be bought as fast as they are placed. In a day their orders start no
more than 1,500 trades in Soda Pop's market, 800 in Lemon Lime's, 600 in
Cherry Cola's, 500 in Root Beer Float's and 150 in Sarsaparilla's, and
`SAMPLE_TRADERS=off` stops them.

**Where shares trade, a member opens the site on their portfolio,** laid out
as a brokerage's app lays out its home: what their shares are worth at the
last price, in large figures, with the change over the range chosen and a line
of that worth over the past day, week, month or all time. The line is drawn
for the shares they hold now, at each moment's last price; a horse that has
never traded counts at its value on the books, and one still on sale at the
price on its listing. Under the line come how many horses and shares they
hold, what the shares are worth on the books, what has been paid out to them
and their open orders, with the way to their statements and their orders.
Beside it, a card lists their shares, each with how many they hold, a small
line of its day, its price and its change, then the horses they watch and the
other markets. A member who holds nothing is pointed to the markets.

**Anyone else opens on the markets,** which members find at `/markets`. The
busiest market leads: its name and colours, its last price in large figures
with the change over the range chosen, and a line of its price over the past
day, week, month or all time (see the chart, below). Under the line come the
best bid and ask, the 24 hours' high, low, volume and shares traded, and the
value on the books. Beside the lead, a card lists every market, busiest first
or in the order chosen in its menu (by volume, change, price, market cap,
trades, shares traded, price to book, spread, name or stable, either way, and
remembered), each with a small line of its day, its price and its change, then
the horses whose shares a stable is selling for the first time; choosing a
market in the card puts it in the lead. On a phone the card follows the lead,
and its markets open their trading screens. Then comes the way in for programs
and assistants. Markets is first in the menu, and the header has a search for
horses that opens a market's trading screen, or a listing's page. On a phone,
Trade in the bar along the bottom opens the market last looked at, and
Portfolio the member's front page. Once two markets trade, a strip of their
prices runs under the header of the site's pages. The front page, the markets,
the trading screen and the Orders page do without it, and so do the sign-in
pages, the stable office and the review desk. A racing horse's page opens with
its market, the same price, figures, chart and Buy and Sell, ahead of its
portrait and breeding. On a site without sample data none of this shows: the
menu has no Markets, the front page is the introduction to shared ownership,
`/markets` leads to the horses, and `/orders` leads to the member's shares.

**The list of horses is a table for comparing them,** at `/horses`, as an
exchange lists its coins: each horse's colours, name and market, a line of its
past day, its price, its change over 24 hours, its market cap (the price of a
share times every share in the horse), its volume and trades over 24 hours,
its owners, its all-time high (with a bar of how near the last price stands to
it), its value on the books, stable, trainer, age, record and earnings, and a
way to trade it. Each column's heading puts the list in order by it, and again
the other way. The Sort by menu above offers every order, in three groups: the
market's figures (volume, change, price, market cap, trades, shares traded,
owners, all-time high, value on the books, price to book and spread), the
horse's (name, stable, trainer, age, wins, win rate and earnings) and the
listing's (date listed, shares taken and closing date). An order without a
column of its own adds one after the change, and a button beside the menu turns
the list the other way. A horse without the figure asked for goes last
whichever way the list runs. The filter and the order are kept in the address,
so `/horses?show=active&sort=marketCap` opens the racing horses by market cap.
The table scrolls sideways where it is wider than the screen, the horse's
column staying in view, and on a wide screen the Trade column staying at the
right edge; when the order changes, the column it goes by is brought into
view. Where shares do not trade, the market's columns are left out.

**Every page has one dark look,** the trading screen's. A printed page, such
as a statement, is dark ink on white. The bar that divides a purse and the
chart of a share's value each have one set of colours for the screen and one
for paper.

**Each horse that trades has a trading screen,** at `/horses/<horse>/trade`,
with each horse's market named like a trading pair (Soda Pop's is
SODAPOP-USD). On a screen at least 1,024 pixels wide, such as a desktop's, it
has the site's header and footer and is laid out as a brokerage lays out a
share. Down the left come the horse's name, colours and market, with the way
back to the markets and on to the horse's page and a button to watch the horse
(the member's portfolio lists the horses they watch); the last price in large
figures and the chart, which starts as the line the markets page draws; the key
statistics (the best bid and ask, the 24 hours' high, low, volume, shares and
trades, and the value on the books); the member's open orders (with Cancel
all), order history and shares; and a few lines about the horse. On the right
is an order box for limit and market orders that shows what an order would
trade now, and stays on screen as the page scrolls. The order book and the
recent trades, as two tabs, stand between them on a screen at least 1,280
pixels wide, and side by side under the statistics on a narrower one.

A narrower screen, such as a phone's, gets its own layout: a bar along the top
with the menu, the market and its change over 24 hours (which opens the list
of markets), help on how the market works, and notifications of the member's
orders that traded; a Charts tab with the price and its change over the range,
a link to the horse's page, a star to watch the horse, the chart with its
range under it, the market's figures, and tabs for the order book, recent
trades, the member's shares and their open orders, with Buy
and Sell pinned at the bottom; a Trade tab with the order box and the best
prices in the book under it; and a bar along the bottom to Markets, Trade,
Portfolio and Orders. The bar along the top and the Charts and Trade tabs stay
at the top as the page scrolls. On a screen 500 pixels tall or less, such as a
phone on its side, only the bar stays there, Buy and Sell sit under the chart,
and the chart shrinks to fit between the bars. Markets in that bar opens
`/markets`, and `/orders` lists the member's
orders in every horse: Open orders lists every order still open, each with
Cancel, and Order history the ones traded or cancelled among their latest 100
orders.

The chart starts as a line of the price over the range chosen under it: the
past day (from the price a day ago), week, month or all time, as far back as
the latest 300 days with trades. The line is green when the price ended the
range higher than it started and red when lower, and the value on the books
runs across it as a gold dotted line, or is named at its edge when it is off
the line's scale. Pointing along the line, or moving along it with the arrow
keys, reads the price at each moment into the figures above it. In the chart's
menu the member can pick candles instead, one for each span with trades, sized
to the range: 15 minutes over a day, an hour over a week, 4 hours over a month
and a day over all time. By default candles are filled whichever way the price
went, and only their colour tells a rise from a fall; the member can pick
hollow candles instead, which are hollow when the price rose. A key names the
colours, Rose and Fell: over the chart on a desktop, under it on a phone. The
member can also pick the depth of the book, or the candles as a table, newest
first. With candles, the shares traded are drawn under the price, and the
value on the books and a 20-candle moving average across it, each as the
member chooses: a desktop starts with the shares traded and the value on the
books, a phone with the shares traded alone. A table, the arrow keys and
descriptions for screen readers give every figure.

One share traded far from the rest does not flatten the chart. The price scale
is fitted to the bulk of the candles in view and to the last price, as long as
the last price is between half and twice the others. A price further off, such
as one share sold for a cent, runs off the plot: the chart cuts it there with a
small arrowhead and says so in words underneath, and the table keeps the true
figure. The depth chart draws the orders within 15% of the middle of the book
past each side's best price and counts the ones further out in words. No axis
shows dollars below zero.

The screen refreshes itself every few seconds and says when one of the
member's open orders trades. The order box takes its price from the book, the
best price on the other side, when it opens and when the member changes side,
until they type a price or pick one in the book or with Bid, Mid or Ask. It
never changes the price by itself. Its Buy and Sell and its Limit and Market
choices work with the arrow keys too. If the last refresh failed, or no fresh
answer has come for more than 10 seconds, a notice says the prices may be out
of date, and the figures (on a phone, the change in the bar along the top
too), chart, book and trades turn grey until fresh ones come. A market or a
chart that cannot be loaded says so and why, with Try again, and while SodaPop
cannot be reached the screen keeps asking, so the market comes back by itself.
The chart's settings and the horses being watched are kept in the browser. The
figures come from the web app's own API (`/api/markets`, `market` and
`market/candles` under each horse, and `/api/orders` for the member's own
orders), which is not versioned and may change. A program reads the market
through the data API and places orders through the trading API, both described
under "Data for programs and AI assistants".

**Members can connect an AI assistant to their own account.** Under Account,
API and assistants, a member connects Claude, or any program that speaks MCP,
by approving it there or by making a key. The assistant can then read
their shares and orders and, if they allow it, place and cancel orders for them
in the practice market. They can disconnect it at any time. A program the
member writes themselves can do the same with a key, through the trading API.
That part of the settings lists the member's keys and connected apps and gives
the address of the trading API, the market data API and each MCP server, with
a line to copy for each. The account settings show one part at a time, and
`/account#programs` opens this one, through sign-in if need be. A guide anyone
can read, at `/developers` (API in the menu), lists every call and tool, an
order's fields, examples to copy and the limits.

## What is in the box

| | |
| --- | --- |
| For members | Browse horses, read the deal, the costs and the risks, reserve shares (saying whether they work with the horse), vote on each horse's next race, follow each horse's account line by line and a chart of what a share is worth on the books, download a statement, buy shares in a stable they are invited to and follow its account, work through an owner's licence step by step and send its number for checking, connect an AI assistant to their account, and on a site with sample data, buy and sell shares with each other in a practice market, on a trading screen with candles, the order book and market orders |
| For stables | Create a stable, write a listing with live arithmetic, put it on the public list or offer it by invitation, allow licensed owners a higher limit, submit it for review, record payments, close the offering, post news and notes for owners, see which owners work with the horse, let owners vote on the next race, enter race results and bills, pay out, call for money, wind up, sell shares in the stable itself by invitation and keep its account |
| For SodaPop staff | Review listings and stables' offers of their own shares and record the legal route for each, verify stables and members, check members' licences and help with applications, read the audit log |
| For everyone | A news board with every stable's posts as they happen, how much of each horse its insiders hold, an explainer of racing economics with a worked example, and a plain account of the risks |
| For programs and AI assistants | A read-only data API and an MCP server: the horses on the public list, their terms, costs, results, insiders and owners' race votes, the news board, what a race would pay, and the practice market's prices, order books, trades and candles. A second MCP server for a member's own account, reached with their key or their approval, and a trading API for a member's own program, reached with their key: their shares and orders, and orders in the practice market, where no money moves and no real shares change hands |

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

The data API and the public MCP server are read-only and need no account. They
serve exactly what the public pages serve: horses on the public list and, where
the practice market runs, what anyone sees of the market in their shares.
Listings by invitation, listings not yet approved, the books and anything about
members never come through them, and neither can reserve, buy or sell shares.
(While the practice market runs on sample data, a racing horse's value on the
books is public, as on its page.) A member's own program places orders through
the trading API, further down, with a key the member made.

The site says all of this itself. The guide at `/developers` lists every call
and tool with examples to copy, and a member's account settings, under API and
assistants, give each address beside their keys.

**Data API**, for code. Money is in integer cents and percentages in basis
points (1% = 100). Any site may call it.

```sh
curl https://<your-site>/data/v1/horses              # shares on offer now (?which=all for every horse)
curl https://<your-site>/data/v1/horses/soda-pop     # one horse in full: terms, insiders, a year of racing illustrated
curl "https://<your-site>/data/v1/horses/soda-pop/race-day-payout?purse=60000&finish=1&fieldSize=8"
curl "https://<your-site>/data/v1/news?since=2026-12-01T00:00:00Z"   # the news board, newest first
curl https://<your-site>/data/v1/markets             # every horse whose shares trade in the practice market
curl https://<your-site>/data/v1/markets/soda-pop    # one market: the order book, the trades, the last 24 hours
curl "https://<your-site>/data/v1/markets/soda-pop/candles?interval=1h"   # the candles of the price chart
```

The news comes newest first, each item with its `postedAt` time to the
microsecond. Filter with `kind` and `horse`, ask for up to 100 items with
`limit`, page back with `before` set to the `next` value of the last answer,
and poll with `since` set to the newest `postedAt` you have seen. Answers may be
cached for up to five seconds.

The markets are the practice market's. It runs only on a site with sample
data, where sample accounts trade sample shares: no money moves and no real
shares change hands, so its prices are not prices anyone has paid for a real
share. `/markets` lists each horse whose shares trade, busiest first, with its
slug, a symbol to show people (Soda Pop's is `SODAPOP-USD`), whether its market
is open or paused, the best bid and ask, the value of a share on the books, the
last price, the price 24 hours before, and the last 24 hours' high, low and
volume. `/markets/<slug>` gives one market as its page shows it to a visitor:
up to 25 prices on each side of the book, the latest 200 trades, the same
figures, each day's last price, any pause and the rule on who may buy. A horse
on the public list whose shares do not trade answers with `state` set to `off`
and the reason in `offReason`, and on a site without sample data the list is
empty. `/markets/<slug>/candles` gives the latest 300 candles, oldest first,
for an `interval` of `15m`, `1h`, `4h`, `6h`, `1d` (the default) or `1w`; any
other interval is a 400. Find a market by its slug, not its symbol: two horses
with long names could share a symbol. Market answers may be cached for up to
two seconds, and a program reading a market counts as someone watching it, so
the sample members keep trading while it does.

**MCP server**, for AI assistants, at `https://<your-site>/mcp` (Streamable
HTTP). Tools: `list_horses`, `get_horse`, `get_news` and `race_day_payout`,
and for the practice market `list_markets` and `get_market`, answering in
plain words with the same figures as structured data. Add it to an assistant
as a remote MCP server using that address.

**MCP server for a member's own account**, at
`https://<your-site>/mcp/member`. It answers only with the member's approval,
given one of two ways under Account, API and assistants:

- **Claude on the web, on the desktop or on a phone.** Add a custom connector
  with that address. Claude sends the member to SodaPop to sign in and approve
  it (OAuth 2.1 with PKCE; Claude registers itself), and they choose there
  whether it may trade. The site publishes what Claude needs to find all this
  at `/.well-known/oauth-protected-resource/mcp/member` and
  `/.well-known/oauth-authorization-server`.
- **Claude Code, or a program of your own.** Make a key on the account page.
  It is shown once; send it as a bearer token:

  ```sh
  claude mcp add --transport http sodapop https://<your-site>/mcp/member --header "Authorization: Bearer <your key>"
  ```

Tools: the public server's `list_horses`, `get_horse`, `get_news`,
`race_day_payout` and `list_markets`, with `get_horse` showing a horse as the
member sees it on the site, and `my_shares`, `my_orders`, `value_history` and
a `get_market` that adds what the member owns and has waiting. With trading
allowed, `place_order` (a limit order, or a market order that trades at once)
and `cancel_order` too. Its instructions tell the assistant to place only
orders the member asked for, after saying the terms back to them. Orders go to
the practice market, so on a site without sample data an assistant can read
and every order is refused. SodaPop keeps only a hash of each key and token. A
member can have ten keys, and revoking a key or disconnecting an app on the
account page stops it at once.

**Trading API**, for a member's own program, at
`https://<your-site>/trade/v1`. It reads the member's account and the practice
market as that member sees it, and places and cancels orders for them. It
answers only to a key the member made under Account, API and assistants, sent
with every request. Every key reads; placing and cancelling need a key
the member allowed to trade. An app approved through OAuth is for the MCP
server and is turned away here. Money is in integer cents.

```sh
# Read one horse's market, with the member's shares and orders in it
curl https://<your-site>/trade/v1/markets/soda-pop \
  -H "Authorization: Bearer sp_key_..."

# Place a limit order: buy 5 shares at up to $90.00 each
curl -X POST https://<your-site>/trade/v1/markets/soda-pop/orders \
  -H "Authorization: Bearer sp_key_..." \
  -H "Content-Type: application/json" \
  -d '{"side": "buy", "units": 5, "limitPriceCents": 9000, "insiderRole": null}'
```

| | |
| --- | --- |
| `GET /account` | Whose key it is, what it may do, and whether the practice market runs on this site |
| `GET /portfolio` | The member's shares, reservations and waiting orders, as their own page of the site has them |
| `GET /markets/<slug>` | One horse's market with the member's part in it: what they own, what they may buy and sell, and their orders |
| `GET /orders` | The member's latest 100 orders, newest first: those still waiting or, with `?which=all`, every one. `horse=<slug>` keeps one horse's |
| `POST /markets/<slug>/orders` | Place an order. Answers 201 with the order and `unitsTraded`, the shares that changed hands at once |
| `DELETE /orders/<id>` | Cancel a waiting order. Shares that have already traded stay traded |

An order is a JSON object with `side` (`buy` or `sell`), `units` and
`limitPriceCents`, the worst price for a share the member will take. With
`"type": "market"` in place of a price it is a market order, which trades at
once at the best prices on offer and never waits. A buy also says whether the
member works with the horse: `"insiderRole": null` if they do not, otherwise
`trainer`, `stable_staff`, `vet`, `rider` or `other`. An order passes the same
checks as one placed on the site, and the site shows it as placed by a
program. The API cannot tell a request sent twice from two orders, so a
program that gets no answer should read the member's orders before it sends
the order again.

This is a practice market on sample data: no money moves and no real shares
change hands. On a site without sample data the API can still be read, and
every order is refused.

Every answer is JSON, and a refusal is `{"error": {"code", "message"}}` with
a status that says what kind it is: 400 for an order or a query that cannot be
read, with `fields` naming each part that needs attention; 401 without a key,
or with one that does not work; 403 for a key that only reads (the code is
`key_cannot_trade`) or a member who may not buy these shares (`forbidden`);
404 for a horse the member cannot see or an order that is not theirs; 409 when
the market's rules refuse the order; 429 over the limit. The message says why
in plain words. The API reads no cookie, and sends no header that would let
another site's page call it from a browser, so it is for a program, not a web
page. Its answers are never cached.

The data API allows 900 requests per address per 15 minutes, the public MCP
server 600 per address, a member's MCP server 600 per key or app, and the
trading API 1,200 per key; the last two turn away requests that do not sign in
without counting them. A request to an MCP server carries one message, so
each tool call counts as one: a list of messages in one request is answered
400 and none of them runs. The data API's refusals, the one for too many
requests among them, can be read by a page on another site and are never kept
by a cache. The trading API takes an order of up to 64 kB, and a
member can have 20 orders waiting in one horse, however they were placed.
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
- [docs/market-design.md](docs/market-design.md): how a standing pool could
  keep something to trade against in every horse, a game that rewards knowing
  the horse, and what would bring stables to list, each with its sums and the
  ways it could be gamed. The model behind its tables is
  [docs/research/liquidity-model.ts](docs/research/liquidity-model.ts), and
  [docs/research/reopening-price.ts](docs/research/reopening-price.ts)
  measures the rule for the price a pause ends at.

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
