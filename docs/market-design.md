# Something to trade against, a game worth playing, and reasons to list: the sums

On 11 December 2026 the founder asked how mathematics could make sure there is always something for a member to buy
from and sell to, how the site could be made more of a game, and what would bring horse owners to list their horses,
"tokenomics" included. This note works each of those out, says how each could be gamed, and recommends what to build.

Four things back it:

- `shared/src/pool.ts` holds the rule for a standing pool, in whole shares and whole cents, with tests
  (`shared/test/pool.test.ts`). Nothing in the practice market uses it yet.
- `docs/research/liquidity-model.ts` is a model that produces every table below. Run it with
  `npx tsx docs/research/liquidity-model.ts`. The same seed gives the same figures each time.
- `docs/research/reopening-price.ts` measures the rule for the price a paused market reopens at against the rule
  it replaced. Run it with `npx tsx docs/research/reopening-price.ts`.
- The figures use Soda Pop from the sample data: 1,000 shares, about $90.50 a share on the books, and about $4,170 of
  bills a month, which is 14 cents a share a day.

Everything about how members and horses behave in the model is an assumption, written down where it is used. The
comparisons between rules are the result. The levels would be different with different members. Legal points are
flagged for counsel, as in `company-plan.md`, and none of this changes the plan's route: a real market in shares
needs a registered trading system (section 12 there), and until one is connected these mechanics belong in the
practice market.

## 1. The short answer

1. **Nothing makes a market always liquid for free.** Whoever promises to buy at any time is carrying the risk that
   the horse is worth less tomorrow. The question is who carries it, how much of it, and what they get for it.
2. **A standing pool does the job.** One account per horse holds shares and money and always shows a price each
   way, worked out from what it holds. With a tenth of Soda Pop's shares and the same again in money, a member's
   order for 5 shares trades at once within 1.7% of the pool's price, and one for 10 within 2.8%.
3. **A racehorse needs three rules a plain pool does not have.** The pool's prices slide down each day with the
   horse's budgeted bills, it leaves the book while the market is paused for a race or for news, and it trades only
   so much one way between two auctions. In the model the first rule stops it buying all the way down, and the
   second halves what it loses to whoever reacts first.
4. **A weekly auction adds nothing to a book that is open all week.** It gives fairer prices only if it replaces the
   open book, and then members wait longer. The auction that matters is the one the market already runs when it
   reopens after a pause.
5. **The game should pay for knowing the horse and for standing in the book, never for trading more.** A forecast
   league scored with a rule that rewards honest forecasts, points for resting orders on both sides near the price,
   and points for voting and reading the books. Tiers come from thresholds, because a prize for first place rewards
   exaggeration: in the model a member who pushes every forecast towards certainty scores worse on average and still
   tops a table of 50 in 18% of seasons.
6. **For stables, a reward that can be bought and sold is the wrong tool.** It cannot pay out more than the fees
   that back it, which is $270 a horse a year at 50 horses, and it adds a second thing to speculate on and a second
   set of securities questions. Credits against SodaPop's fees carry the same money with none of that. What moves a
   stable more is a cheaper and quicker offering, a market in the shares it keeps, a record that follows it to its
   next horse, and for the first stables a part of SodaPop itself.

**Decide:** which of sections 3, 4 and 5 to build first in the practice market. The recommended order is in
section 6.

## 2. What "always" can mean

A member who wants to sell wants three things: to trade soon, at a price near what the share is worth, and for the
whole amount. Each way of running a market gives some of that, and someone pays for it.

| Way | What it gives | Who carries the cost |
|---|---|---|
| The book alone (today) | A trade when another member happens to want the other side | Nobody; the seller waits |
| One price for everyone at set times (an auction) | Prices nearer the fair one, nobody picked off | Everyone waits for the bell |
| A standing pool | A price each way at any moment, for a known size | Whoever puts the shares and money in |
| The horse buying shares back with spare money | A floor a little under the books, a few times a year | The owners who stay |

The model's thin market shows the size of each effect. Members arrive at random, each values a share at the fair
price give or take 3%, and each leaves a limit order at that value for two weeks.

| Orders a day | Way | Shares that trade | Orders done the day they arrive | Wait when done | Prices from fair |
|---|---|---|---|---|---|
| 0.3 | The book alone | 45% | 23% | 3.2 days | 2.66% |
| 0.3 | A weekly auction alone | 39% | 4% | 5.1 days | 2.47% |
| 0.3 | The book and a pool | 47% | 35% | 1.7 days | 1.70% |
| 1 | The book alone | 63% | 34% | 2.7 days | 2.24% |
| 1 | A weekly auction alone | 52% | 6% | 4.5 days | 1.85% |
| 1 | The book and a pool | 59% | 39% | 2.0 days | 1.59% |
| 3 | The book alone | 72% | 40% | 2.1 days | 1.73% |
| 3 | A weekly auction alone | 53% | 7% | 4.0 days | 1.11% |
| 3 | The book and a pool | 67% | 43% | 1.7 days | 1.34% |

Three things follow.

- Between a quarter and a half of the shares never trade under any rule, because a seller who thinks a share is
  worth more than every buyer does will not sell. No mechanism should try to fix that.
- An auction alone trades fewer shares and makes members wait, and in return its prices are closer to fair. Added to
  a book that is open all week it changes nothing, because orders that could meet have already met.
- A pool is what shortens the wait: at 0.3 orders a day, from 3.2 days to 1.7, with half again as many orders done
  the day they arrive, and prices a third closer to fair.

A market order is a harder test than a patient limit order, because it gets nothing from an empty book. If buyers
turn up at random, half a buyer a day on average, the chance that one turns up within an hour of a seller is 2%, and
within a day 39%. Only standing money closes that gap, and section 3 is about that money.

## 3. A standing pool

### The rule

The pool holds `x` shares and `y` dollars and keeps `x × y` the same as it trades.

- Its price is `p = y / x`.
- Buying `d` shares from it costs `y × d / (x - d)`, an average of `p × x / (x - d)` a share. The more that is
  bought, the dearer it gets, and buying all `x` shares would cost more than any sum, so it never runs out.
- Selling `d` shares to it pays `y × d / (x + d)`, an average of `p × x / (x + d)` a share.
- A pool with 200 shares and $18,100 sells 1 share 0.5% above its price, 10 shares 5.3% above, and 25 shares 14.3%
  above.

Nobody sets its prices. It needs no feed of what a horse is worth. Buying from it and selling straight back always
costs the member something.

### As a ladder in the book

The pool is not a second market. It rests ordinary limit orders in the book, a ladder each side of its price, and
the book's own rules do the rest: price then time, the 5% band on market orders, the insider rules, the pauses and
the single price a paused market reopens at. Between two prices `a` and `b` above its own, the curve releases
`√(k / a) - √(k / b)` shares, where `k = x × y`. The rung at `b` offers exactly those shares, all at `b`. Bids are
the same below. Selling the curve's shares at the far end of each step, in whole shares, means every rounding goes
the pool's way. `poolSells` and `poolBuys` refuse any fill at a price the curve does not allow, and the tests take
more than 5,000 random trades and check that no share or cent goes missing and no round trip pays the member.

### Reach

A plain pool spreads what it holds over every price from zero up, and most of it sits at prices that will never be
seen. `reach` concentrates it: the pool quotes as if it were that many times its size, near its price, and in return
runs out on one side after a large enough move.

| Reach | Shares in each 1% step, per 100 held | Out of shares after a rise of | Out of money after a fall of |
|---|---|---|---|
| 1 | 0.5 | never | never |
| 3 | 1.5 | 125% | 56% |
| 5 | 2.5 | 56% | 36% |
| 10 | 5.0 | 23% | 19% |

What a market order pays against the pool alone, with rungs 1% apart on a 25-cent tick and the nearest half a
percent from the pool's price:

| Pool | Buy 1 | Buy 5 | Buy 10 | Sell 10 |
|---|---|---|---|---|
| 200 shares and $18,100, reach 1 | $92.00 (+1.7%) | $94.00 (+3.9%) | only 5 trade | only 6 trade |
| 100 shares and $9,050, reach 5 | $91.00 (+0.6%) | $92.00 (+1.7%) | $93.00 (+2.8%) | $88.10 (-2.7%) |
| 50 shares and $4,525, reach 10 | $91.00 (+0.6%) | $92.00 (+1.7%) | $93.00 (+2.8%) | $88.10 (-2.7%) |

The 5% band stops a market order at about 11 shares against either of the last two; a limit order can go further.

### Three rules for a racehorse

**It slides with the bills.** A horse sold with its running costs paid up front is worth a little less each day,
because the reserve is being spent: 14 cents a share a day for Soda Pop. A plain pool reads that as a falling price
and buys all the way down. In the model it ends the year holding 181 shares where it started with 100, bought at
out-of-date prices. `movePool` moves the pool's price by the budgeted bills each day without a trade. The budget is
fixed when the offering closes, so nobody can move it by trading. Purses lift the price at races, the pool sells
into each lift, and over a season it passes shares to members and collects money: it ends the year with about 44
shares, and the stable can top it up from the shares it keeps. A horse whose owners are billed as costs arise does
not drain a reserve and needs no slide.

The slide has to go in small steps. A step moves every price the pool shows at the same moment, so a member can
sell to it just before a step down and buy back just after. Buying from a ladder costs more than the curve's own
price and selling to one fetches less, each by at least the ladder's closest spacing, so the trip pays nothing
while the step is no more than that spacing: the smaller of the half spread and the gap between rungs
(`largestStepCents`). For Soda Pop that is 44 cents against 14 cents of bills a day, so one step a day is enough. A
$10 share with the same bills could take 4 cents at a time, and would slide four times a day. The tests take
nearly 4,000 such trips, more than 2,700 of them around the largest step allowed, with orders of up to 400 shares,
and none pays. Around a step of $2 taken at once, selling one Soda Pop share and buying it back leaves the member
$1.25 ahead.

A payout is a step and not a slide. It belongs to the owners on the day it is declared, so a share bought
afterwards is worth less by that amount at once, and a call for more money works the other way. The practice
market now cancels the waiting orders such a step leaves out of date, the bids after a payout and the offers after
a call, each with the reason. Without that, whoever sees the payout first sells to yesterday's bids and keeps the
payout, and the stable, which declares it, sees it first. A pool would take the same step with `movePool` before
its ladder goes back in the book.

**It leaves the book while the market is paused.** The market already pauses on race day and for news, and
reopens at one price for everyone. The pool's orders are cancelled with the pause and come back after it. When
its ladder takes part in an auction, every rung that fills does so at the auction's one price, which is the new
price: a test shows the pool then holds exactly what it would be worth had it not traded. Trading through a race,
the same rungs fill one by one at yesterday's prices, to whoever is quickest.

**The price a pause ends at.** An auction often has a run of prices at which the same number of shares would
trade, and the rule that picks one of them sets the last price for everyone. The market's rule (`auctionPrice`)
takes, in order: the price that trades the most shares; of those, the one that leaves the fewest shares unmatched;
then the highest such price when buyers are the ones left over, and the lowest when sellers are; and only then the
price nearest the last trade. The third step means nobody who bid more than the price, or asked less, is left
waiting while others trade. `docs/research/reopening-price.ts` sets it beside the rule it replaced, which went
from the second step straight to the last trade, on 54,412 random books in which buyers and sellers overlap.

| | The rule before | The rule now |
|---|---|---|
| Books in which the last trade can choose the price | 46.2%, by $1.55 on average | 5.1%, by $1.40 on average |
| Books in which a buyer who bid more than the price is left short | 15.3% | None |
| Books in which a seller who asked less than the price is left with shares | 15.3% | None |

One share traded between two accounts is enough to set the last trade, so a rule that leans on it can be steered
for the price of that share. The 5.1% that is left is books that balance exactly over a run of prices, and every
member who trades in one has already agreed to any price in the run. The cost shows in the table in section 2:
an auction that leans less on the last trade lands a little further from fair in the thinnest market, 2.47%
against 2.11% under the rule before, because the model's last trade is near the fair price by assumption. The
rule now is also quicker. It prices a book of 20,000 orders a side in about 0.03 seconds where the rule before
took about 8, having added up every order again for each price it tried.

**It trades only so much one way between two auctions.** The risk that is left is somebody who knows before the
pause. A limit on the shares the pool will sell, or buy, before the next auction (`mostToSell` and `mostToBuy`)
caps what that person can take.

### A season for whoever funds it

A pool of 100 shares and $9,050. Members send 1.5 market orders a day, either way, for 1 to 25 shares, and give up
when the price is further from fair than their own tolerance, between 0.5% and 6%. The horse starts 8 times: a win
adds $18 a share, a second $4.80, a third $2.40, a fourth or fifth $1, an unplaced run takes $1.50 off, and one
start in fifty ends in a layoff that takes $15 off. "The quick" are whoever takes a rung that stands on the wrong
side of the fair price. Figures are shares of what the pool holds, means over 200 seasons.

| Rules | Members' shares filled | Their cost | Taken in from members | Given up to the quick | Days with one side empty |
|---|---|---|---|---|---|
| Reach 1, nothing else | 24% | 2.0% | 6.2% | 1.9% | 0% |
| Reach 5, nothing else | 65% | 1.4% | 11.5% | 8.9% | 10% |
| Reach 5, slides with the bills | 64% | 1.4% | 11.6% | 9.0% | 7% |
| Reach 5, slides, pauses for races | 64% | 1.4% | 11.6% | 4.6% | 7% |
| Reach 3, slides, pauses | 52% | 1.7% | 11.5% | 3.5% | 0% |
| Reach 10, slides, pauses | 59% | 1.0% | 7.7% | 2.7% | 31% |
| Reach 5, slides, pauses, quiet market (0.3 orders a day) | 65% | 1.4% | 2.4% | 1.1% | 7% |
| Reach 5, slides, pauses, 3 results in 10 traded on early | 63% | 1.4% | 11.4% | 5.9% | 8% |
| The same, 15 shares one way at most | 63% | 1.4% | 11.2% | 5.1% | 8% |

Adding a weekly auction to the fourth row changes no figure in it.

- **Reach is the trade-off.** At reach 1 members get a quarter of what they ask for. At reach 10 they get the best
  prices and the pool has one side empty on three days in ten. Reach 3 to 5 is the range to start in.
- **Pausing for races is worth more than anything else here**: it takes what the pool gives up from 9.0% to 4.6%.
- **The pool's result depends on how busy the market is.** At 1.5 orders a day it takes in about 7% a year more
  than it gives up; at 0.3 a day, 1.3%. Against simply holding the same shares and money, the busy pool finished
  between 1.8% behind and 21.7% ahead in nine seasons out of ten, and the quiet one between 13.6% behind and 16.8%
  ahead. Most of that spread is the shares it happened to be holding when the price moved, which is a risk and not
  an income.
- **Information traded on early is the exploit that costs money**: with three results in ten traded on before the
  pause, what the pool keeps falls from 7.0 points a year to 5.5. The one-way limit brings it back to 6.1, at the
  cost of turning away a few members' orders.

Two formulas give the feel of the risk. A plain pool whose price is moved from `p` to `r × p` by trades along its
curve ends up worth `2√r / (1 + r)` of what the same shares and money would be worth untouched: 0.4% less after a
20% rise, 2.4% less after a 36% fall, 5.7% less after a halving. With a reach of `n` the loss is about `n` times
that until a side runs out. And early in a horse's time on the site about half of what a share is worth is money in
the horse's account, which no bad day at the races can take away.

### Who puts the shares and money in

| Who | How | What they get | The question for counsel |
|---|---|---|---|
| The stable | Some of the shares it keeps, and money of its own or raised with the offering | A market in its own horse, and the pool's takings | Whether a pool run by a published rule answers the insider rules for the stable's own trades |
| The horse's own account | Spare money only, a few times a year (below) | Remaining owners gain when it buys under the books | Whether the co-ownership agreement can allow it |
| Members who choose to | Shares and money pooled, with a part of the pool in return | The pool's takings | A part of a pool is a new security of its own |
| SodaPop | Its own money | Busier markets | Trading for its own account is a dealer's business |
| A registered market maker | Through the venue, as section 12 of the plan says | Its spread | None new |

The recommendation is the first row, tried in the practice market now, with the last row as the fallback. The
capital is the real cost: a pool that fills a 10-share order within 3% ties up a tenth of the horse's shares and
about $9,000, on a horse valued at $40,000. Raising that money with the offering would add about $13 to each of
the 700 shares sold. The stable holding it from its own money, in return for the takings and a live market in the shares it
keeps, is the arrangement to test with the first stables.

### A floor from the horse's own spare money

When a horse's account holds more than its reserve needs, the usual thing is a payout to every owner. A buy-back
pays only the owners who want to leave, and helps the rest. If the books show `E` in all and there are `N` shares,
buying back `q` of them at a price `P` leaves each remaining share with `(E - q × P) / (N - q)`, which is more
than before whenever `P` is under `E / N`. For Soda Pop, buying 50 shares at 10% under the books costs $4,073 and
lifts every remaining share from $90.50 to $90.98.

Two limits matter more than the formula. It must use spare money only, never the reserve: money spent buying out
the first owners to leave cannot pay the feed bill, and the owners who stayed would get the call for more money. And
it should be a set window, a few times a year, for a capped number of shares, with the price a fixed step under the
books, so that it is a floor and not a second market.

### How the pool can be gamed

| Attack | What stops it | What is left |
|---|---|---|
| Trading against out-of-date prices after news | The pool is out of the book during pauses, and its ladder takes part in the auction that ends one, every rung that fills at the auction's one price | News that never causes a pause. Every result and every vet's report should |
| Setting the last price with one share between two accounts, for the pool to follow | The pool follows no price but its own: it moves with its own trades and with the budgeted slide, never with the last trade or an auction it took no part in | Nothing |
| Selling to it just before the day's slide and buying back just after | The slide goes in steps no larger than the ladder's closest spacing (`largestStepCents`) | Nothing. Tested, and a larger step is shown to pay |
| Trading on a result before the pause | People who work with the horse cannot trade from the day its race is chosen; the one-way limit caps anyone else | Up to the limit, each time. 15 shares in the model |
| Buying and selling back to shift its price | Every round trip costs the member: the rounding and the spread go to the pool | Nothing. Tested |
| Pushing an auction's price to trade with the pool there | The pool only sells above its own price and buys below it, so moving the price costs whoever moved it | Nothing, unless they also know something |
| Draining it through rounding | Whole shares, whole cents, every rounding towards the pool, and fills checked against the curve | Nothing. Tested with the largest figures the books accept |
| Moving what the slide follows | It follows the budget fixed at closing, not the ledger or the last trade | A budget set too high lets the pool's offers drift under fair value: the quick buy them, a rung at a time |
| Seeing a member's order coming and trading ahead of it | Orders reach the server privately and trade in the order they arrive | The operator. The audit log covers it |
| Many accounts | The pool treats every order alike, so there is nothing to split | Nothing |
| A stable feeding its own pool bad shares before bad news | Adding and removing only at an auction, announced beforehand | For counsel: the stable is an insider |

## 4. A game worth playing

A member already plays a slow game: they own part of a horse and it runs eight times a year. The gap to fill is the
six weeks between races. Three principles keep the game from becoming a prompt to trade, which regulators look hard
at in any app for trading securities†, and from being gamed.

- **Points are for knowing the horse, for standing in the book, and for turning up. Never for trading more.** A
  trade earns nothing, so trading with yourself earns nothing.
- **Every reward has a fixed budget.** However many points are scored, the same perks are shared out.
- **Tiers come from thresholds, never from rank.** A table with a prize for first place rewards whoever takes the
  wildest position. The model shows it below.

### A practice balance

Orders in the practice market move shares and no money, so a bid costs nothing to place. Before any points are
given for resting orders, each member needs a practice balance, and a bid must be backed by it. In the real market
the venue holds the money.

### The forecast league

Before each race, every member can say how likely each runner listed on SodaPop is to finish in the first three.
The league closes at the end of the day before the race, before the market pauses for race day.

- **The score** for a forecast `f` is `1 - (f - o)²`, where `o` is 1 if it happened and 0 if not. Under this rule
  the forecast that scores best on average is the member's honest one. The model checks it: when the true chance is
  0.25, the best forecast is 0.25. A simpler rule, points equal to the chance given to what happened, is best
  played by saying 0.01 or 0.99 every time.
- **What counts** is the margin over the usual chance: the member's score minus the score of giving every runner
  the same chance, three in eight in a field of eight. Somebody who knows nothing and says so scores zero, and somebody who guesses confidently scores
  below zero.
- **A prize for first place breaks it.** One member in a league of 50, with the same knowledge as the rest, pushes
  every forecast towards certainty. Their average score falls from 0.818 to 0.814, and they top the table in 18% of
  seasons where an even chance is 2%.
- **So tiers come from a test, not a table.** A member earns the tier when their average margin is above zero by
  more than luck would give once in twenty tries. That takes many forecasts:

| Forecasts | Knows the true chances | Knows half of what matters | Guesses |
|---|---|---|---|
| 40 | 44% pass | 16% | 0.4% |
| 160 | 91% | 32% | 0.0% |
| 400 | 100% | 60% | 0.0% |
| 800 | 100% | 85% | 0.0% |

  Forecasting only wins is much slower: 160 forecasts pass 56% of members who know the true chances. So the league
  should cover every runner SodaPop lists, not only the member's own horse, and show nothing but a count until a
  member has made 160.
- **No money goes in and none comes out.** A forecast with a stake is a bet, and betting on horse races has its own
  law. Counsel should confirm that a free league with perks as prizes is outside it.
- Trainers, managers and anyone else the market treats as an insider forecast in a table of their own.

### Points for standing in the book

At moments chosen at random, each member's resting orders in each horse are scored.

- Each side scores the shares resting, up to 25, times `(1 - d / 3%)²`, where `d` is how far the order stands from
  the middle of the market. Orders 3% away or more score nothing.
- The member's score is the lower of the two sides, so only somebody both buying and selling scores.
- A season's budget is shared in proportion to scores.

| Orders | Score |
|---|---|
| 10 shares each side, 0.5% from the middle | 6.94 |
| 10 shares each side, 2% from the middle | 1.11 |
| 100 shares on one side only, 0.1% from the middle | 0 |
| The first line split between two accounts | 6.94 in all |
| 60 shares each side in one account | 17.36 |
| The same 60 split between three accounts | 41.67 in all |

The last two lines are the weak point: any cap rewards splitting across accounts. One account for each
identity-checked person is what stops it, and the cap bounds what a second account could gain.

### Points for turning up

A point for each vote on a horse's next race, for each month's statement opened, and for each owners' call joined,
capped at what one owner can do in a month. These reward attention, and a stable gains from owners who pay it.

### What points are for

Tiers shown beside a member's name. First call on new listings, a day or two before they open to everyone, which
costs SodaPop nothing and is worth money to a stable (section 5). The perks stables already offer: mornings at the
barn, the paddock on race day. Not money, and not shares.

### What to leave out

Anything that rewards the act of trading: streaks for trading, confetti after an order, a table of who gained most
this week, alerts that a price is moving. A table of gains has the same fault as a prize for first place, and it
teaches members that a racehorse share is a way to get rich, when most horses lose money.

### How the game can be gamed

| Attack | What stops it | What is left |
|---|---|---|
| Exaggerating forecasts to top a table | No table: tiers by threshold | Nothing |
| Several accounts covering every outcome | One identity, one account; the margin is an average, so a second account earns nothing the first would not | Nothing worth the effort |
| Forecasting after a late scratch | The league closes the day before the race | A scratch voids that runner's forecasts |
| Dropping forecasts that went badly | A forecast cannot be changed or withdrawn once the league closes | Nothing |
| Inside knowledge | A separate table for insiders | Friends of insiders, as in the market itself |
| Orders placed for a moment to be scored | Random moments, and a minimum time resting | Nothing |
| Orders far from the market, or on one side | The weight falls to zero at 3%; the lower side counts | Nothing |
| Moving the middle with one's own orders | The middle is the pool's price, or the last auction's, never the member's own orders | Nothing |
| Bids with nothing behind them | The practice balance, or money at the venue | Nothing |
| Trading with oneself to look busy | Trades score nothing | Nothing |

## 5. Reasons for a stable to list

### The stable's sums today

Listing costs a stable about $9,000 on a $65,000 raise at the low end, 14% (section 4 of the plan), plus the work of
keeping books in public. In return it is paid for the part of the horse it sells, shares the bills, and keeps what
it negotiated: a management fee, a part of any gain on a sale. Those are the stable's own terms. SodaPop's levers
are the ones below, in the order of how much they are worth to a stable.

1. **A cheaper offering.** The plan already says one set of standard documents is worth paying counsel for once.
   If that takes legal and accounting from $5,000 to $2,000 an offering, the stable's cost falls from 14% to 9%.
   No reward SodaPop could pay from a $75 monthly fee comes close to $3,000 a horse.
2. **A quicker close.** Until an offering closes the stable pays the horse's bills alone: about $137 a day for Soda
   Pop, of which $96 is for the part being sold. Each week sooner is worth about $670. First call for members with
   standing (section 4) is aimed at this.
3. **A market in the shares it keeps.** A stable that keeps 300 shares and funds a pool with 100 of them has a live
   price for the other 200, and the pool's takings: in the model about 7% of the pool a year in a busy market and
   1.3% in a quiet one, with the risks in section 3.
4. **A record that follows it.** Every stable gets a public record: statements out on time, forecast bills against
   actual bills, payouts made, calls for more money. The score should not let two good months outrank four good
   years, so it leans towards a middling 0.8 until there is evidence: `(months on time + 4) / (months + 5)`. Two
   months out of two scores 0.86, ten out of twelve 0.82, and forty-eight out of fifty 0.95. A good record should
   earn the stable a lighter review and a higher place on the listings page for its next horse.
5. **Credits against SodaPop's fees.** A quarter off a month's servicing fee when that month's statement is out by
   the 10th and an update has been posted. At most $225 a horse a year, which at 50 horses is $11,250 of the
   $45,000 the fee brings in. A credit is a discount: it cannot be sold, it runs out after two years, and it never
   costs more than the fee it reduces.
6. **A part of SodaPop for the first stables.** The first stables take the most risk and bring the members. A fixed
   part of the company, for example 5%, set aside for them: one unit for each horse for each month on the site in
   good standing, counted for three years, no stable holding more than a fifth of the units, and the set-aside
   shared in proportion to units at the end. The instrument, and whether a stable may hold it at all, are for
   counsel.

### A reward that can be bought and sold

This is what the word tokenomics usually means: a unit that stables earn for listing, that members and outsiders
can buy, and whose price is meant to rise as the site grows. It deserves a straight sum.

The value that reaches stables in a year is the number of units handed out times their price. That money has to
come from somewhere, and there are two places only: what SodaPop puts behind the unit from its fees, and what new
buyers pay for it.

    units handed out × price  ≤  fees put behind the unit  +  new buyers' money

At 50 horses the servicing fee brings in $45,000 a year. Put 30% of it behind the unit and stables receive, between
them, $13,500 a year: $270 a horse. That is the fee credit in the list above, at a higher cost. For the unit to pay
each stable $3,000 a year, enough to matter against a $9,000 offering, would take $150,000 a year, more than three
times everything SodaPop takes in. The rest could only be new buyers' money, and they lose it when the buying
stops.

What the unit adds to a credit:

- **A second set of securities questions.** A unit bought in the hope that SodaPop's work makes it worth more is
  the textbook investment contract, to be registered or exempted like the horse shares themselves†. Trading it
  needs a venue. The September 2026 exemption covers tokenized shares of exchange-listed companies only (section 12
  of the plan).
- **A discount for wobble.** A stable has feed bills in dollars. Paid in something whose price swings, it values
  the payment below its price and sells at once, which pushes the price down for everybody else.
- **A second thing to speculate on**, competing with the horses for the same members' attention and money.

There is one version worth keeping in mind. If SodaPop itself is ever offered to the public, its own shares, held
through a transfer agent and traded where the horse shares trade, would do everything the unit is meant to do, and
they are a claim on something real. The set-aside for the first stables in the list above is the same idea at a
size that can be done now.

**The recommendation** is items 1 to 6 above and no unit that can be bought and sold. **Decide:** whether that
settles it, or whether counsel should be asked what a public offering of SodaPop's own shares would take.

### How the rewards can be gamed

| Attack | What stops it | What is left |
|---|---|---|
| Invented owners, to look bigger | Nothing here is paid by the number of owners; owners are identity-checked | Nothing |
| Weak horses listed to collect credits or units | A listing only counts once members have paid for it, units need good standing, and no stable holds more than a fifth | A stable's own money buying its own offering: the closing statement shows who bought |
| A statement marked on time with bills entered later | The record counts a bill dated in a month already reported as a correction, against the stable | Needs the ledger to lock a reported month. Not built |
| A stable funding its pool to trade on what it knows | The pool trades by a published rule; shares and money go in and out only at an auction, announced beforehand | For counsel |
| Credits sold on | They reduce that horse's fee and nothing else | Nothing |

## 6. What to build, and in what order

All of it belongs in the practice market first. None of it needs anything the plan does not already ask for.

1. **The pool in the practice market**, one for each horse that trades: an account that holds shares and a
   practice balance, the ladder from `shared/src/pool.ts` put back in the book after each of its trades, the daily
   slide in steps no larger than `largestStepCents`, out of the book during pauses, the one-way limit. Its price
   follows its own trades and the slide and nothing else. It would replace the sample members as the thing a
   visitor trades against, and unlike them it could exist in a real market.
2. **A practice balance** for every member, so that bids are backed.
3. **The forecast league.**
4. **Points for standing in the book and for turning up, and the tiers.**
5. **The stable's public record and the fee credits.**

For counsel, added to the questions in section 10 of the plan: whether a stable may fund a pool that trades its
own horse's shares by a published rule; whether a horse's account may buy shares back; whether a free forecast
league with perks is outside the law on betting; and what form a part of SodaPop for the first stables should take.

## 7. What a review of the sums left open

The same week the practice market's rules, the money sums, the sample members and the trading screen's figures were
reviewed for mistakes and for ways to game them. What was wrong is fixed and tested. These are the gaps that need a
decision first, because each fix changes a rule members or stables would notice.

| Gap | What can be done with it today | A fix to consider |
|---|---|---|
| One share traded between two accounts sets the last price | The 24-hour figures, the newest candle and the order of the markets list follow it. The charts no longer flatten, and the sample members ignore a last trade far from the book value | A limit on how far a trade may be from a price one share cannot move, such as the last auction's or the book value: beyond it the market pauses a few minutes and reopens through the auction |
| A visitor can buy every share the sample members offer | In a test, four sweeps of their waiting offers took all 276 shares in 29 minutes. Before the fixes one order took them in 12 | The same limit, and the practice balance of section 4, so that bids are backed. The pool of section 3 replaces the sample members altogether |
| A large bid inside the range the sample members trade in | Their offers cannot form under it, so their trading thins out while it stands and picks up again when it is cancelled | A cap on the size of one waiting order in the practice market |
| Orders placed during a pause can be seen and cancelled before the reopening auction | An order shown and then withdrawn can steer what others expect the reopening price to be | No cancelling in the last minutes before a planned reopening, or an end time drawn at random within a minute |
| A stable's pause for news has no end | A stable can keep its own horse's market closed | A longest pause, after which SodaPop must extend it, and a count of each stable's pauses on its record |
| A stable can call a pause and lift it with no news posted | Members' orders wait for nothing | Lifting takes a posted note, shown with the pause |
| A stable's own shares do not vote, but shares it sells just before opening a vote do | A stable can move shares to a friendly account and open the vote | Shares count on a vote's roll once held for a set number of days |
| A receipt for one share rounds the fee for each share; the closing statement rounds once on the total | The two differ by up to half a cent a share: $498.40 at the most, on 99,681 shares | Choose which is the record, and show the other as an estimate |
| Each deduction from a purse is rounded on its own | Ten lines of 10% can leave the net 5 cents under zero | Round on the total, or let the last line take the difference |
| A stable that has sold shares in itself sells shares in a new horse | The sale money goes to the stable's principals and not to the stable's account | Whose money this is belongs in the stable's own agreement: a question for counsel |
| Waiting orders never expire | An order forgotten for months still trades | An expiry a member chooses, with a default |

Measured and left alone, because nothing is slow at today's size: the roll-up of trades into days for the value
chart takes 88 ms at 50,000 trades and 1.1 seconds at 600,000; loading the sample data takes about 58,000 statements
and 25 seconds, once for each database.

† General knowledge that was not rechecked against a primary source for this note. Check it before relying on it.
