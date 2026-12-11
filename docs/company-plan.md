# SodaPop: company plan

Working draft, 9 December 2026.

This plan turns the software in this repository into a company. It is written for the founder. It is **not legal,
tax or financial advice**: the regulatory parts summarise desk research (see `docs/research/`) and exist so the first
meeting with counsel starts from a concrete proposal. Decisions that only the founder can make, with a lawyer, are
marked **Decide**.

## 1. What SodaPop is

SodaPop is a marketplace and a set of books for shared racehorse ownership.

- A **stable** (an owner or a syndicate manager) lists a horse it owns: what the horse is worth, how many shares
  there are, how many it keeps, what the horse costs a month, and how purses are divided where it races.
- **Members** buy shares. The price of a share is worked out, not chosen: a slice of the horse, a slice of a reserve
  that pays the bills, and a slice of the setup costs.
- From the day the offering closes, the horse has its own **operating account** on the ledger. Every purse is divided
  by the rules of the track (jockey, trainer, barn staff, track charges) and the remainder is posted. Every bill is an
  entry. Owners see the same books the stable sees.
- Payouts and requests for more money are divided by shares. When the horse is sold, claimed or retired, the stable
  pays out the balance and closes the books.

The supply side already exists: owners willing to list their horses. The plan below is about doing that legally,
earning their partners' trust, and being paid for it.

## 2. What changed from the first version, and why

The earlier prototype was a Solana token launchpad with a bonding curve. That direction has been dropped.

- A token that represents a share of a horse's earnings is a security in a different wrapper. SEC staff said in
  January 2026 that the token format "does not affect application of the federal securities laws". Nothing found in
  the research permits unregistered public trading of such tokens (`docs/research/regulation.md`, section 4).
- The closest precedent, Game of Silks, sold NFTs tied to real racehorses' earnings, collapsed in 2024 and has faced a
  class action alleging unregistered securities since February 2025 (section 1).
- Payment processors treat it the same way: Stripe prohibits initial coin offerings and requires prior approval for
  crowdfunding and investment services (section 6).

The two companies that do this at scale, MyRacehorse and Commonwealth, both sell ordinary interests in one legal
entity per horse under a securities exemption, through a registered intermediary. This plan follows them, and since
9 December 2026 it also aims at a real market in those interests, through a registered trading system rather than
tokens (section 12).

**Decide, with counsel:** if any tokens from the prototype were ever sold or given to other people, ask whether
those were unregistered offerings and whether anything has to be unwound before launch.

## 3. The money, as the software implements it

The arithmetic lives in `shared/src` and is covered by tests. In words:

**Share price.** `(valuation + reserve + setup costs) / total shares`, grossed up for any placement fee and rounded up
to a whole dollar. The reserve is the estimated monthly cost times the number of months the stable chooses to prepay.

**Closing.** Members' money pays the stable for the part of the horse it sold, covers their part of the setup costs,
and the rest goes into the reserve. The stable pays into the reserve for the shares it keeps, at the same rate per
share. Unsold shares stay with the stable.

**A race.** The purse is divided by finishing position using the track's own schedule. A schedule a stable writes
itself is refused if it leaves the winner nothing or pays out more than 125% of the purse in any field of 2 to 20
starters. From the horse's share:
the jockey (typically 10% of a win, 5% of second and third, otherwise a flat mount fee of about $125), the trainer
(typically 10% of purse money for first to third), a barn-staff bonus on wins (a custom, 1% to 3%), any deductions the
state requires (New York: 2% to the horsemen's association and 1% to the jockey injury fund), per-start charges, and
any management fee the stable disclosed. What is left is posted to the horse's account. When the track bookkeeper's
statement differs, the stable enters the statement's figures instead.

**The bills.** Trainer's day rate, vet, farrier, transport, insurance, supplies, bookkeeping, the stable's monthly fee
if it charges one, and SodaPop's servicing fee.

**Payouts and calls.** Divided by shares to the cent, and never less than a cent a share. A final payout must equal
the whole balance. The stable owes its part of a call like any owner and cannot waive it.

**The honest picture.** The average U.S. starter earned $32,959 in purses in 2025 before any deduction, against a
commonly quoted $50,000 to $60,000 a year to keep a horse in training. The median runner earns far less than the
average, about half of runners do not win a race in a year, and roughly one horse in nine covers its costs
(`docs/research/racing-economics.md`, sections 5 and 6). The product says this on the front page, on every listing
and before every reservation. That candour is the brand, and it is also the safest way to sell this.

## 4. Business model

### What others charge

| Company | What it takes | Source |
|---|---|---|
| MyRacehorse (Reg A and Reg CF) | Up to 15% management and due-diligence fee plus up to 12.5% organizational fee on money raised; up to 5% bloodstock fee; 10% of gross stakes purses; on a sale, 5% of proceeds up to cost and 20% of any gain. Its broker of record adds 1% plus $15,000 (Reg A) or 2.25% plus $2,500 (Reg CF). | regulation.md, section 2 |
| Commonwealth (Reg CF, own portal) | The portal takes 10% in cash, 2% in units and up to $16,675 of expenses. At the maximum raise, 61.7% of the money buys the horse interest and 24.1% funds two years of costs. | regulation.md, section 2 |
| Traditional syndicates | A markup on the horse and/or a monthly management fee; bills passed through monthly or quarterly. | regulation.md, section 2 |

### What SodaPop charges today

| Fee | Default | Where it shows |
|---|---|---|
| Servicing fee | $75 per horse per month (`SERVICING_FEE_MONTHLY_CENTS`) | A line in the monthly bills on every listing, and a ledger entry |
| Placement fee | 0% of money raised (`PLACEMENT_FEE_BPS`) | A line in the share price and on the closing statement when above zero |

The placement fee is zero on purpose. A fee that scales with the money raised is transaction-based compensation, and
taking it generally requires a registered broker-dealer or funding portal (regulation.md, section 3c). It can be
turned on per listing once an intermediary stands behind the offering.

SodaPop takes nothing from purses. Stables may charge their partners a monthly management fee, a percentage of
purses, or a share of the gain on a sale; each is disclosed on the listing.

### What that earns: arithmetic, not a forecast

| | 10 horses | 50 horses | 200 horses |
|---|---|---|---|
| Servicing fee at $75 a month | $9,000 a year | $45,000 a year | $180,000 a year |
| Placement fee at 5% of a $70,000 raise, on every new horse | $35,000 | $175,000 | $700,000 |

The servicing fee alone does not carry a company until there are a few hundred horses. The levers, in the order
they become available:

1. **A flat listing fee** per offering (for example $1,500 to $2,500), invoiced to the stable for the review and
   setup work. Whether a flat fee avoids the broker-dealer question is for counsel.
2. **A higher or tiered servicing fee**, for example a base plus a small amount per owner on the books. The fee is a
   configuration value today; tiering by owner count would be a small change.
3. **A placement fee through a registered intermediary**, shared with that intermediary. This is where the two
   comparables make most of their money, and it is only available on the regulated route.
4. **The books as a product.** Traditional syndicates run on spreadsheets. The stable office (owner list, purse
   settlement, statements, payouts, calls) is useful to them without any public offering, as a monthly subscription.
   It needs no securities licence because nothing is being sold.

**Decide:** which of these to launch with. Lever 4 can start immediately and builds the relationships the
marketplace needs.

### What an offering costs the stable

Under Regulation Crowdfunding the published costs are an intermediary at 2.25% plus $2,500 at the low end, legal work
of $3,000 to $10,000 and accounting of $2,000 to $10,000 per offering (regulation.md, recommended launch path). On a
$65,000 raise the low end is about $9,000, or 14% of the money raised. Those are the listing's setup costs and they go
into the share price, so small offerings are expensive per share. Two consequences:

- Standard documents (one operating agreement, one offering template) that only change per horse are worth paying
  counsel for once.
- There is a floor on sensible deal size. A $15,000 claimer is hard to offer publicly; it suits a private partnership.

## 5. The legal route

Centrally managed racing partnerships sold to passive members are securities, and have been treated that way since
the 1970s (regulation.md, section 3a). The question is which exemption to use and who the regulated party is.

| Route | Who can buy | Speed and cost | What the software still needs |
|---|---|---|---|
| **A. Books only** for horses that already have partners | Nobody new: no shares are sold | Immediate | Nothing. The stable lists the horse *by invitation* and sends its partners the link. |
| **B. Regulation D, Rule 506(c)**, one LLC per horse | Accredited members only, each verified | Fastest public route. No SEC review. Advertising allowed. The platform must avoid transaction-based fees or use a broker-dealer. | A verification provider for accreditation; e-signature of the subscription documents. The eligibility rule (`reg_d_506c` needs verified accreditation) is already enforced. |
| **C. Regulation Crowdfunding**, one LLC per horse, through a rented broker of record or funding portal | Everyone, within annual limits for non-accredited members | Comparable platforms report two to four weeks per offering. $5 million a year per issuer group. One-year resale lock. Off-platform advertising limited to a notice of terms. | Checkout and escrow through the intermediary, per-member investment limits, Form C data export. |
| **D. No-profit racing club** | Anyone | No securities filing, on the Churchill Downs Racing Club model: fixed dues, no share of profit | A membership product without shares or payouts. It cannot be sold as ownership of earnings. |
| **E. Regulation A, Tier 2**, a series LLC with one series per horse (MyRacehorse's structure) | Everyone. Non-accredited members may put in up to 10% of their income or net worth | Slowest and costliest to start: audited financial statements, an SEC review of months (some over a year), tens of thousands of dollars per amendment. Up to $75 million a year. The only route whose shares can trade from the first day | The yearly limit for non-accredited members, a link to the trading venue (ownership, limit and licence checks, pauses around races), reports of insiders' trades (section 12) |

Regulation A is slow to start, but it is the route for horses meant to trade: its shares are not locked, and a
registered trading system can list them at once (regulation.md, sections 3 and 10; section 12 here). A freely
tradeable token remains off the table (regulation.md, section 4).

**Listings by invitation.** A stable can keep a listing off every public page. It is then reached only through a link
the stable hands out, link previews show nothing about it, and only people who came through the link can reserve.
This is how route A works in the software. It is also the only form in which the software will approve an offering
under Rule 506(b), the traditional private placement among people the stable already knows, because that rule bars
general solicitation (regulation.md, section 3) and a page anyone can open is solicitation. The software enforces
the two things it can: no public page, and accredited status on the member's account. Whether a given group of
invitees fits the rule (existing relationships, the limits on non-accredited buyers, what has to be disclosed to
them) is a question for counsel on each offering.

**Recommended sequence, to confirm with counsel:**

1. **Now:** route A with the first two or three stables, on horses whose partners already exist, each listed by
   invitation. This proves the bookkeeping with real condition books and real bills, and costs nothing in legal fees.
2. **In parallel:** engage securities counsel with racing experience. Start a Regulation A Tier 2 offering statement
   for a series LLC (route E) for horses meant to trade, because the review takes months, and choose between B and C
   for the offerings that come before it. B is faster and narrower. C reaches everyone.
3. **First public offerings:** two or three horses on B or C, with standard documents.
4. **First traded horses:** once the Tier 2 offering is qualified, list its series with a registered trading partner,
   under the insider rules in section 12. B and C shares can join after their one-year lock where the venue allows.
5. **Later:** consider registering SodaPop's own funding portal (Commonwealth's path) once volume justifies it.

### Racing regulators

| Where | Rule that shapes the product |
|---|---|
| Kentucky | A person owning 5% or less of a horse needs no licence. A group names a licensed principal owner and discloses every interest to the stewards. |
| New York | With more than 35 owners, only holders of 3% or more are licensed. A change was out for comment in August 2026. |
| California | No percentage threshold. An LLC owner appoints a licensed managing employee and discloses every interest. |
| Florida | For a business licensee, officers, managers and holders of 10% or more need individual licences. |
| HISA (federal) | Owners below 5% need not register. HISA's authority was before the Supreme Court in December 2026. |

The software answers these with a limit per member set at review (just under the state's threshold), a record of
the managing stable for each horse, and an owner list export for the stewards.

### Money

- Members' money should go to a **qualified third party** (a bank or broker-dealer escrow) until an offering closes.
  Commonwealth uses North Capital. The software records payments; it does not move or hold money, by design.
- Whether paying out purses to owners makes SodaPop a **money transmitter** is unsettled, and state rules differ.
  The safe arrangement is for each horse's LLC to pay its own owners from its own bank account, with SodaPop
  keeping the record.
- **Stripe** restricts crowdfunding and investment services; ask before building on it.

### Tax

Each horse LLC is either taxed as a corporation (owners receive 1099s, and losses stay inside the entity) or as a
partnership (each owner receives a K-1, and losses are generally passive). MyRacehorse chose the first. **Decide**
with a CPA who works with equine clients; it changes what owners are told and what the software must export.

## 6. What to ask of every stable

Before a listing opens, collect and keep:

- Proof of ownership and the Jockey Club registration papers.
- The owner's and trainer's licences for each state the horse will race in.
- The training agreement, with the day rate and the commission terms.
- How the valuation was arrived at: the purchase price and date, and any appraisal or recent comparable sale.
- A pre-sale veterinary exam, and the mortality insurance binder if there is one.
- The operating agreement for the horse's LLC, including what happens when an owner does not pay a call.
- A plan for the horse after racing, and the money set aside for it. Accredited aftercare costs about $615 a month.

During the partnership, expect from every stable: each bill and each result entered within a few days, the track
bookkeeper's statement attached when it differs from the estimate, and an update to owners after every race and every
change in the horse's health.

## 7. Finding members

- The explainer at `/economics` and the open books are the marketing. Nobody else in this market leads with what a
  horse costs.
- Start with each stable's own circle. Their friends, clients and followers already want to be asked.
- Racing media, track partnerships and owner days at the barn come next. The perks on a listing (paddock access,
  barn visits) matter more to most members than the arithmetic.
- Sell the experience of ownership. Never advertise an expected gain. On route C, advertising away from the
  intermediary's platform is limited to a plain notice of the terms.

## 8. What the software does not do yet

Each of these is a decision or a build, in rough order of need.

| Gap | Why it matters | What closes it |
|---|---|---|
| No email | No address confirmation, no password reset by email, no notice of updates, calls or payouts. An administrator resets a password from the command line. | A transactional email provider and a small notifications module |
| Payments are recorded, not processed | The stable marks each reservation as paid by hand | An escrow or payments partner chosen for the legal route |
| Identity and accreditation checks are set by hand | An administrator changes a member's status after checking documents outside the system | A verification provider |
| No signed documents | Subscription and operating agreements are uploaded files, not e-signatures | An e-signature provider |
| No limits for Regulation Crowdfunding | The yearly cap for non-accredited members is not calculated | Build with route C |
| No trading or transfers | Members cannot sell shares to each other on a real site. A practice market with the planned rules runs only on sample data | Trading on a registered partner's system for Regulation A shares, and transfers the stable approves for the rest (section 12) |
| A share's value is an estimate from the books | Between claiming races nobody re-values the horse, so one that improves or is hurt keeps its last price tag until it races in a claimer or is sold | Counsel's view (question 20), then an appraisal at set times, or the market's own prices once shares trade |
| No insider trading windows or trade reports | News first and declared insiders are built; the rules for when insiders may trade are not | Counsel's policy, then a build with the trading venue (section 12) |
| Shares in a stable are by invitation only | A stable can sell shares in itself, with limits, statements and fees counted through it, but only to members it invites: never on the public list or its public page. Staff record the legal route for each, and the sample is approved under Regulation D Rule 506(b) | Counsel's choice of structure (questions 15 and 18), then what that structure needs (section 12) |
| A vote's result is not checked against the race run | A stable could run the horse elsewhere without posting a reason | Compare the next race the stable records with the race owners chose, and post any difference on the board |
| Owners cannot check a vote's count themselves | They see their own vote and the totals SodaPop posts | Receipts that let each owner find their ballot in the published count, if owners ask (section 12) |
| No limits for Regulation A | The yearly 10% limit for non-accredited members is not calculated | Build with route E |
| The stable's share of a sale gain is disclosed, not calculated | The stable posts it by hand at wind-up | A sale entry that works it out |
| Reservations do not expire | An unpaid reservation holds shares until the stable cancels it or the offering closes | A scheduled job |
| No tax documents | K-1 or 1099 data is not exported | Build once the tax treatment is chosen |
| Uploads live on the server's disk | Needs a persistent volume in production | Object storage |
| One administrator role, no two-step sign-in | Fine for a pilot, thin for a company holding people's records | Roles and two-step sign-in before public launch |
| Results are typed in | No feed from Equibase or the tracks | A data licence, later |
| U.S. Thoroughbred and harness presets only | Other breeds and countries need their own rules | Add presets as stables ask |

## 9. Launch checklist

**Company**

- [ ] Form or confirm the company entity and open its bank account.
- [ ] Check the name "SodaPop" for trademark conflicts before spending on a brand.
- [ ] Engage securities counsel with racing-partnership experience.
- [ ] Engage a CPA with equine clients.
- [ ] Decide the legal route for the first public offerings (section 5).
- [ ] Decide the fee model for launch (section 4).
- [ ] Terms of use, privacy policy and the standard offering documents, written by counsel.
- [ ] An insider trading policy, written by counsel (section 12).

**Partners** (the names are the ones the comparables' filings mention, as examples only)

- [ ] Broker of record or funding portal for route C (MyRacehorse uses Dalmore Group).
- [ ] Escrow (Commonwealth uses North Capital).
- [ ] A broker-dealer that runs an alternative trading system, for Regulation A shares (Rialto is one; section 12).
- [ ] Stripe's approval, for calls for money and payouts after closing (section 12).
- [ ] Identity and accreditation verification.
- [ ] Transactional email.
- [ ] An accredited aftercare organisation to work with.

**Product**

- [ ] Deploy with a managed Postgres database and a volume for uploads (`docs/deployment.md`).
- [ ] Set the administrator account, turn off sample data, set the fees.
- [ ] Close the gaps in section 8 that the chosen route requires.

**First horses**

- [ ] Two or three stables on route A, with real horses and real bills, for one full month of books.
- [ ] Collect the documents in section 6 for each horse.
- [ ] Have each stable's existing partners sign in and read their statement. Fix what confuses them.
- [ ] First public offering on the chosen route.

## 10. Questions for counsel

From the research, in the order they block decisions:

1. Does the fee model (a flat listing fee, a monthly servicing fee, a percentage of the raise, any share of purses)
   require broker-dealer or funding-portal registration, or can a broker of record cover it?
2. If SodaPop forms or administers each horse's LLC, are those LLCs under common control for the $5 million yearly
   limit, and is SodaPop a co-issuer?
3. Is an LLC that holds only a minority, non-managing interest in a horse an "investment company", and therefore
   ineligible for Regulation Crowdfunding?
4. How does checkout on SodaPop's own site satisfy "exclusively through the intermediary's platform"?
5. Were any token sales from the prototype unregistered offerings, and does anything need to be unwound?
6. Which members need a racing licence in each launch state, especially New York, California and Florida?
7. Does holding reserves and paying out purses trigger state money-transmitter licensing?
8. Corporation or partnership tax treatment for each horse LLC?
9. Which states allow resales of Tier 2 shares on an alternative trading system, and can the venue limit buyers to
   those states? After the one-year lock, can Regulation D and Crowdfunding shares trade there too?
10. Can SodaPop record transfers between members that the stable approves, without registering, if it takes no fee
    on them?
11. Does one LLC owning several horses outright raise anything a single-horse offering does not? Could the MCP
    servers, or an AI assistant using them, be treated as giving advice?
12. Which Florida licence does a part-owner of a horse need, and may a member who holds the owner's licence be allowed
    above the line in that state?
13. Once a horse's shares trade, must its series use a registered transfer agent, and does it keep the conditional
    exemption from registering under the Exchange Act as its number of holders grows?
14. May the managing stable, the trainer, the vet and the rider trade a horse's shares, under what insider policy
    (trading windows, public reports of their trades, the stable's advance notice of sales)? Do any launch state's
    racing rules bar a jockey, a vet or a racing official from owning part of a horse they ride, treat or judge?
15. Can a stable sell shares in itself while it holds stakes in horse LLCs, and how do shares held through a stable
    count against the racing licence lines? Which of the three structures in section 12 keeps a stable a racing
    business rather than an investment company: owning its horses outright, owning more than half of each horse's
    LLC, or managing each horse's LLC as its largest holder under Rule 3a-1? How does Rule 3a-1's income test apply
    to a business that usually loses money?
16. May SodaPop be paid by the trading venue at all, and how, without registering as a broker-dealer?
17. May the operating agreement let owners choose by vote between races the managing owner puts forward, while it
    stays the manager and the licensed owner of record and the trainer makes the entry? Does such a vote change who
    must be licensed or registered as an owner or authorised agent in any launch state?
18. Is a stable that is paid a fee to run a stable fund an investment adviser under any of the three structures, and
    if so, which exemption fits a small one?
19. Once shares trade, may a member let an AI assistant place orders for them, through SodaPop's MCP server or the
    venue's, and what must come first: the member's approval of each order, limits on what it may do, a record of
    what it did?
20. Is the value of a share on the books, charted beside the market's prices, fair to show buyers and sellers as it is
    made, or does it need an appraisal, another method or more warnings first?

## 11. Recheck first

Three things were moving when this was written (see the end of `docs/research/regulation.md`): the Supreme Court's
handling of the HISA petition, the lapse of the CLARITY Act on 3 January 2027, and possible amendments to Regulation
Crowdfunding. None changes the recommended sequence, but each can change a detail. Add a fourth for the market: the
SEC's request for comment on its September 2026 exemption (section 12), whose outcome could open it to shares like
SodaPop's.

## 12. A real market, and the founder's other ideas

On 9 December 2026 the founder asked about members trading shares with each other, taking credit cards and crypto,
keeping money in USDC, post-quantum encryption, an MCP server for traders, a fast trading engine, and shares in a
stable. A first version of this section advised holding trading back. The founder's answer was that trading and
speculation are the point: people should be able to buy and sell shares in a horse as its prospects change, a
trainer who may own a horse should be able to trade it, and people should be able to buy into a stable. This version
aims at a real market from the start, built so that it is lawful and fair. Later the same day the founder asked for
owners to vote on each horse's next race, and described a stable as a fund of horses; both are below. On 10 December
the founder asked for a chart, like a stock's, of what a horse's shares are worth over time, and for members to be
able to connect Claude and trade; both are below too.

Facts with a section number come from `docs/research/regulation.md`; section 10 there holds the ones gathered for
this version. Facts marked † are general knowledge that was not rechecked against a primary source for this plan.
Check them before relying on them.

### The short answer

| Idea | Recommendation |
|---|---|
| A real market in shares | Yes. Offer horses meant to trade under Regulation A Tier 2, whose shares can be resold at once, and trade them on a registered broker-dealer's alternative trading system |
| SodaPop running the market itself | Only if SodaPop registers as a broker-dealer and its system as an alternative trading system. Never an unregistered market with real money |
| Trainers, stables and others close to a horse trading | Yes, under insider rules: news to everyone first and insiders' holdings shown (both built), then trading windows and public reports of insiders' trades |
| Market makers and liquidity providers | Through the trading venue, registered as dealers where the law requires. Ask the SEC to extend its September 2026 exemption to shares like these |
| A news board | Built: every stable's news, at the same moment, on the site, through the data API and through the MCP server |
| An MCP server and data API | Built: read-only for everyone, and an MCP server for each member's own account, which they connect to Claude with a key or an approval |
| A chart of what a share is worth | Built: the value on the books, day by day, beside the practice market's prices where it runs |
| A practice market | Built, on sample data only, with the rules planned for the real market and a trading screen, so both can be tried. It never runs on real shares |
| AI assistants trading for members | Built for the practice market, only where the member allowed it. With real shares, the venue's rules and counsel decide (question 19) |
| A trading engine in C++ or Rust | The venue's job, not SodaPop's |
| Stripe | Yes, with Connect, for the money that moves after an offering closes, once Stripe approves the business. Money for offerings and trades goes through the broker-dealer |
| USDC | Payouts in USDC through Stripe for owners who want them, once Stripe opens that to platforms like SodaPop. Bills, purses and the books stay in dollars |
| Credit cards | Through the broker-dealer or Stripe, for smaller amounts, with the fee shown |
| Post-quantum encryption | Yes, on the connection between the browser and the site. Nothing changes in the app's own code |
| Owners choosing the next race | Built: owners vote with their shares between races the stable puts forward, nobody sees the count until the close, and SodaPop posts the result to everyone at once |
| A stable keeping part of a horse | Works today |
| Shares in a stable, as a fund of its horses | Built, by invitation only: licence limits and statements count through the stable, and no fee is charged twice. Offer it more widely once counsel confirms a structure that keeps the stable a racing business rather than an investment company |
| Members above a state's licensing line | Built: a licence helper, and a higher limit for members whose licences SodaPop has checked |

### Why build a market, and what makes it fair

The founder's case is that the value is in being able to buy and sell. A share that can only be held until the
horse is sold or retired is a few years of bills and the odd purse. A share that can be sold when the horse wins, or
bought when it looks to be coming right, is something people will want to own, and a market gives every owner a way
out before the end.

Three facts shape how to build it:

- **Shares in a horse's LLC are securities** (section 3a), so a market in them must be run by a registered party. An
  alternative trading system must register as a broker-dealer (section 3d). The SEC charged EtherDelta's founder
  personally for running an unregistered exchange (section 10), trades made through one can be voided in court†,
  and Game of Silks, whose NFTs were tied to racehorses' earnings, faces a class action alleging they were
  unregistered securities (section 1). An unregistered market ends a company rather than costing it a fine.
- **Most routes lock shares for a year.** Regulation Crowdfunding and Regulation D shares cannot be resold freely
  for a year (section 3d). Regulation A shares can (section 10).
- **People close to a horse know first.** The trainer, the stable, the vet and the rider know how a horse is training
  days before anyone else. That is no reason to bar them: an owner-trainer is normal in racing, and company directors
  own and trade their own company's stock. It is a reason for rules of the kind public companies live by. Trading a
  security on material information others do not have is fraud under the securities laws†.

### The route: Regulation A Tier 2 and a registered trading system

**The offering.** Regulation A Tier 2 allows up to $75 million a year, needs audited financial statements, and limits
what each non-accredited member may put in to 10% of their income or net worth (section 3). Its shares are not
locked (section 10). It is slow and costly to start: SEC review takes months, some reviews over a year, and each
amendment costs tens of thousands of dollars (section 3). MyRacehorse shows the shape that keeps the cost down: one
series LLC, one Tier 2 offering statement, and a series per horse (section 1), each new horse added by amending the
statement†. Its later 2026
filing names Rialto as broker-dealer of record (section 10). Commonwealth used Regulation A from 2019 to 2023 and
moved to Regulation Crowdfunding because Regulation A took months (section 1); that is the trade-off. Once
qualified, a Tier 2 issuer files annual, half-yearly and event reports†.

**The market.** A registered broker-dealer that runs an alternative trading system lists each horse's series and
matches buyers and sellers. Rialto is one. It says Regulation A shares can trade on its system at once, though its
secondary business was small in 2023 (section 10). SodaPop's part:

- the record of who owns what, kept in step with the venue (whether a registered transfer agent is needed is
  question 13 for counsel);
- the news board, the insider declarations and the books, which every trader reads at the same moment;
- the checks that do not go away when shares change hands: each buyer's per-member limit and licences, and the
  insider rules below;
- no share of trading fees. A fee that depends on trades is the mark of a broker, which must register†.

**State rules on resales.** An SEC advisory committee recommended taking resales of Tier 2 shares out of state
rules, and the SEC has not acted (section 10). The venue may have to limit buyers to states that allow the resale.
Question 9 for counsel.

**Around races and news.** Value moves on race days and on news, not by the microsecond. Two rules for the venue
make that fair: trading in a horse pauses from post time until the result is official and posted on the board, then
reopens with an auction at one price; and it pauses when the stable says news is coming, such as a vet's
examination or an offer for the horse, until the news is posted.

**Horses offered other ways.** Shares sold under Regulation D, Regulation Crowdfunding or by invitation would change
hands by transfers the stable approves, still to build: a member who has found a buyer asks, the stable consents as
manager, SodaPop checks the buyer as it checks a reservation and moves the shares in the books, and no money passes
through SodaPop. After the one-year lock they can trade on the venue where its rules allow.

### Insider rules

Built on 9 December 2026:

1. **News goes to everyone at once.** Everything a stable posts about a horse on the public list appears on its page,
   on the news board, in the data API and through the MCP server at the same moment, timed to the microsecond. Only a
   note for owners, such as a farm visit or a meeting, can be kept to owners; the posting form allows nothing else.
2. **Insiders are declared and counted.** When members reserve, they say whether they work with the horse and how.
   The horse's page shows how much of it the managing stable, each group (the trainer's side, the stable's staff, the
   vet, riders, others) and SodaPop staff hold, how many people are in each group and since when, without names. The
   stable sees each owner's answer in its owner list and export.

To build with the venue, once counsel has written the policy:

3. **Trading windows for insiders.** Insiders trade only when no news is pending: not between the stable learning
   something and posting it, and not from a horse's entry until its result is posted. Public companies run windows
   like these†; the details are for counsel.
4. **Insiders' trades reported publicly**, within a business day, on the horse's page and the board: which group,
   bought or sold, how many shares, at what price, without names. Directors and large holders of registered companies
   report their trades within two business days†.
5. **The stable announces its own sales in advance.** A stable selling part of its share in a horse posts the plan
   before selling, so a large seller who knows the horse best surprises nobody.
6. **SodaPop watches for trades just before news**, using the board's timestamps. The terms of use and each operating
   agreement forbid trading on news that has not been posted.

Racing rules may limit who can own part of a horse at all, such as a jockey who rides it or a racing official. That
is question 14 for counsel.

### Market makers, liquidity providers and the September 2026 exemption

On 17 September 2026 the SEC exempted permissioned venues for tokenized exchange-listed stock from registering as
exchanges, and liquidity providers on them from registering as dealers, until 2031, automated market makers and
liquidity pools included. It asked for public comment (section 10). Horse shares are not exchange-listed, so the
exemption does not reach them. SodaPop could comment asking the SEC to extend it to Regulation A Tier 2 shares traded
on a registered alternative trading system. Until then, market makers trade through the venue like anyone else,
registered as dealers where the law requires†, with the news board and the data API as their feed.

On 11 December 2026 the founder asked how to make sure there is always something to trade against, how to make the
site more of a game, and what would bring stables to list. `market-design.md` works those out: a standing pool for
each horse that quotes by a published rule (`shared/src/pool.ts`), a forecast league and points that reward knowing
the horse and never trading more, and credits and a part of SodaPop for stables in place of a reward that can be
bought and sold. It adds four questions for counsel, and all of it belongs in the practice market first.

### Speed and the trading engine

The venue runs the matching engine, so SodaPop needs no engine in C++ or Rust. SodaPop's speed is in the news: it
reaches everyone at once, and programs can poll the board every few seconds (`/data/v1/news`, cached for at most five
seconds) or ask through the MCP server (`get_news`). A live push over WebSockets is worth adding once the venue's
market is running, for results on race day and news as it is posted. The practice market below has a small engine of
its own inside the server, for trying the rules, not for speed.

### A chart of a share's value, and a practice market

Built on 10 December 2026.

**The chart.** Without a market there is no price to chart, so the chart shows the value on the books: the horse at
its last price tag (its value in the offering, then the claiming price of any claiming race it runs in, then nothing
once it has gone), plus its account, divided by the shares. Bills, purses, owners' money, payouts and a sale move it,
and nothing else does. It says it is an estimate. It is built from the books, so only owners and the stable see it;
where shares trade, anyone who can see the horse does, because a buyer needs what a seller knows. Between claiming
races nobody re-values the horse (section 8 and question 20).

**The practice market.** It runs only while the site holds sample data, so the rules in this section can be tried on
the demonstration site before real money depends on them:

- limit orders, matched by price and then by time, each trade at the price of the order that was waiting, and
  market orders, which trade at once at the best prices on offer but go no more than 5% past the best one, and are
  refused when the best price is itself more than 20% from the last price (or from the value on the books while
  nothing has traded), so a thin book cannot fill one at any price;
- nobody trades with themselves: an order that would reach the member's own order is refused;
- a buyer passes the checks of a reservation, the per-member limit, licences and shares held through a stable
  included, and who may buy follows the route the shares were sold under: under Regulation A, anyone at once; under
  Regulation Crowdfunding, accredited investors only in the first year; under Regulation D, nobody in the first year;
  under any other route, nobody until counsel says how. The checks are made again when a waiting order is matched: a
  bid that no longer fits its member's limit, because a licence ran out, is cancelled and not filled;
- trading pauses when the stable says news is coming, when SodaPop pauses it, and for a race the owners chose, from the
  start of race day until the result is posted or, at the latest, the end of the next day. Every race the owners have
  chosen counts, not only the latest, and only a result ends a race-day pause: word that the next vote has opened does
  not. While it is paused only limit orders can be placed, and each pause ends with an auction at one price: the
  price that trades the most shares, picked so that nobody who bid more than it, or asked less, is left waiting;
- people who work with the horse cannot trade while it is paused or a chosen race is pending, from the very order in
  which they say they work with it, and they take no part in the auction that ends a pause: the price there is set on
  news they had first. Their trades are shown by group, never by name;
- a payout belongs to the owners on the day it is declared, so the bids waiting that day are cancelled, each with the
  reason: a share bought afterwards comes without the payout, and the stable, which declares it, would be the first
  to know. A call for more money cancels the waiting offers the same way, because an owner cannot sell until their
  part is paid. Cancelling the payout or the call clears the other side;
- each order records whether it came from the website or through the connection that AI assistants use. A member's
  own program comes through the same connection and is marked the same way.

**The trading screen.** Each horse that trades has a trading screen: the last price and its change over 24 hours,
candles with the shares traded and, as the member chooses, the value on the books, the depth of the book, the order
book, the recent trades, an order box and the member's own orders, refreshed every few seconds, with a notice and
greyed figures when the prices may be out of date. A phone gets its own layout, with Charts and Trade tabs, and pages
list every market, with a watchlist, and each member's orders in every horse. It is what members will expect of the
real market, built on the practice market so it can be tried first.

**Assistants.** A member connects Claude to their own account, with OAuth for Claude's apps or a key for Claude Code,
and chooses separately whether it may trade. The server tells the assistant to place only orders the member asked
for, after saying the terms back, and it gives no advice. Every order still passes the checks above. With real
shares, who may place orders for a member is question 19.

### An MCP server and data API

Built on 9 December 2026, read-only and limited to the public list (see the README): the horses, their terms, costs,
results and insiders, the news board, and what a race would pay. The MCP server is for AI assistants; the data API is
for programs, which is what quantitative traders use. Both answer with facts, not advice on what to buy or sell
(advice is regulated†), and neither buys, sells or moves money. On 10 December a second MCP server followed, for a
member's own account, with a sign-in for programs (above). Members' statements, and their own records through the
data API, are still to build.

### Stripe, cards and USDC

**Stripe** fits the money that moves after an offering closes: calls for more money from owners, and payouts of purses
and sale proceeds to them. With Stripe Connect, Stripe holds and moves the money for a marketplace, which is how
marketplaces avoid holding customers' money themselves†. Two catches. Stripe must approve the business first, because
investment and crowdfunding services are on its restricted list (section 6). And money for an offering, or for a
trade, goes through the broker-dealer and its escrow, not through SodaPop's Stripe account.

**USDC.** Stripe can hold a business's balance in USDC, and is trialling USDC payouts for Connect platforms: the
platform's balance stays in dollars, Stripe converts, and for now payouts go only to individuals and sole proprietors
in supported countries (section 10). That is the clean way to pay owners who want USDC: they choose it, Stripe
converts, and the books stay in dollars. Bills and purses stay in dollars because trainers, vets, farriers and tracks
bill in dollars and purses are paid by the horsemen's bookkeeper to the licensed owner of record (section 5). Holding
members' USDC itself, or moving it between them, would make SodaPop a money transmitter, licensed state by state
(section 6). USDC has also traded below a dollar, at about 87 cents over a weekend in March 2023 while part of its
reserves sat in the failed Silicon Valley Bank†, and its issuer can freeze addresses†.

**Cards.** Through the broker-dealer or Stripe, for smaller amounts. Card fees run to about 3% of the amount†, the
offering documents must say who pays them, and a member can dispute a card payment for months afterwards†, by which
time the money may have been spent on the horse. Bank transfers cost far less† and should be the default.

### Post-quantum encryption

The risk today is "harvest now, decrypt later": traffic recorded now could be read once a large enough quantum
computer exists. The defence is post-quantum key exchange on the connection between the browser and the site. NIST
standardised ML-KEM for this in August 2024†, and current Chrome, Edge and Firefox already use hybrid
X25519MLKEM768 key exchange with any server that offers it†.

On Railway that connection ends at Railway's edge, so it depends on Railway. To check: open the live site in Chrome,
open the developer tools' Security panel and read the key exchange. If it is not X25519MLKEM768, put Cloudflare in
front of the site, which offers it†.

Inside the app nothing needs to change. Passwords are hashed with scrypt, and session tokens are 256-bit random
values stored as SHA-256 hashes. Quantum computers weaken neither in a way that matters†. The Node.js in the Docker
image (22.24) is built with OpenSSL 3.5, which supports ML-KEM for connections the app makes itself (checked
9 December 2026). One tension to note: USDC moves on blockchains whose signatures are not post-quantum†, so
"post-quantum" and "everything in USDC" pull in opposite directions.

### Owners choose the next race

Built on 9 December 2026, after the founder asked for a decentralised vote on which race a horse runs in, among the
races it is eligible for.

**The stable proposes, the owners choose.** While a horse is in training or racing, including before its first start,
its stable can put two to six races to a vote: races the horse is eligible for and the stable is ready to run it in,
each with its date, track,
kind, distance, surface and purse, and the claiming price wherever the horse could be claimed. The stable confirms
that the horse is eligible for each race and fit to run, and marks one race as the trainer's pick.

**One share, one vote, counted as held when the vote opened.** Every owner who held shares when the vote opened can
vote, each share counting once, so shares bought during a vote carry no votes in it. Owners who work with the horse
vote like anyone else, with the shares they bought. The stable's own shares do not vote: its view is the trainer's
pick, shown on the ballot.

**A sealed count, posted to everyone at once.** Until a vote closes nobody sees how it stands, the stable included;
the site shows only how many owners and shares have voted. Owners can change their vote until the close, and the log
records that an owner voted, not how. A vote stays open at least 12 hours and at most 14 days, and closes before the
day of the first race on the list. At the close SodaPop counts it and posts the result, with the shares for each race
and the turnout, on the horse's page and the news board, where everyone sees it at the same moment. A tie, or a vote
nobody cast, goes to the trainer's pick.

**The stable keeps its duties, in public.** The managing owner still decides whether the horse is fit to run, and the
trainer still makes the entry. The stable can call off an open vote, or keep the horse out of the race owners chose,
only by posting its reason on the board, and the count of a vote called off is never published. An entry does not
promise a start: races fill up or are called off, and a trainer can scratch a horse that is not right on the day. The
risk statement members accept before reserving now says that owners vote, at most, between races the stable puts
forward.

**Why not on a blockchain.** The decentralised part is who decides: the owners, by shares, rather than the stable
alone. A blockchain would add little to that. The owners are known, verified people on an LLC's books, which are the
legal record of who owns what; a public chain would keep a permanent record of how each holder voted, which owners
may not want; and it would need the shares themselves on a chain, which this section leaves aside until the law
changes. What a chain would add is a count owners can check without trusting SodaPop. That can come without one if
owners ask for it: each ballot gets a receipt that only its owner holds, and the result lists every receipt with the
race it counted for, so each owner can find theirs.

Whether the operating agreement and each launch state's racing rules allow owners this say is question 17 for
counsel.

### A stable's part of a horse, and a stable as a fund

**A stable keeping part of a horse works today.** A listing says how many shares the stable keeps. At closing they
become the stable's holding, and the horse's page shows them under insiders. A stable keeping 40% of a horse is
ordinary.

**The founder's model.** On 9 December 2026 the founder put the market this way: horses are like stocks, and
everything around them is the stock market. A stable is like a venture fund, and its horses like the companies it
holds. A member could buy shares in one horse, with more risk and more upside, or shares in the stable, which spreads
the same money across its horses, with less risk and less upside, and pays the stable a fee it sets for running it.
Most of the pieces exist: the stable's part of each horse it lists would be the fund's holdings, the books already
show each horse's bills and purses, and the board already carries its news.

**What spreading across horses does.** It narrows the range of outcomes: one poor horse matters less, and so does
one good one. It does not raise the average, and in racing the average is a loss: roughly nine horses in ten do not
earn back what they cost to keep (`docs/research/racing-economics.md`, section 6). A share in a stable of ten horses
will tend to do about as well as the average of those ten, less the stable's fee. So the honest description is less
chance of losing everything and less chance of a big win, and a stable's listing should show both in dollars. A
stable earns its fee by choosing and training horses better than average. Its record, horse by horse (starts, wins,
purses against costs), is what members should judge it on, and SodaPop already keeps those books.

**Fees, once.** Members of a horse already pay the stable's fees on that horse: a monthly management fee, a share of
purses or a share of the gain on a sale (section 4). A stable fund that owns part of the same horses must not pay them
twice. As built, the stable's fee on the fund is a yearly percentage of the money members paid in, charged a month at
a time once the month has ended, and shown in percent and in dollars before anyone buys. The month the shares were
issued in is charged by the day, and no twelve months come to more than the yearly fee. Every management fee a horse
pays the stable after the fund's shares are issued, monthly or as a share of a purse, goes into the fund's account
rather than to the stable's principals, so the fund's members do not pay a horse's fee on top of the fund's. The
horse's bills (the trainer's day rate, the vet, the farrier) are costs, not fees, and are shared as they are now.

**Votes.** A fund's members leave the running of its horses to the stable; that is what its fee pays for. So the
stable's part of a horse still does not vote on the next race, and its view is the trainer's pick. The owners who
vote are those who bought into that horse directly.

**The legal route.** Shares in a stable are securities, sold under the same routes as a horse's (section 5), and
under Regulation A Tier 2 they could trade on the same venue. The question is whether the stable is a racing
business or an investment fund:

- **A fund of shares in horses is an investment company.** A company in the business of holding securities, more
  than 40% of whose assets (leaving out cash and government securities) are investment securities, can be an
  investment company†, and shares in horse LLCs are securities. An investment company can use neither Regulation A†
  nor Regulation Crowdfunding, which also shuts out private funds that rely on section 3(c) of the Act
  (`docs/research/regulation.md`, section 11). What is left is registering as an investment company, out of reach for
  a stable, or a private fund sold under Regulation D, with at most 100 owners under section 3(c)(1) or only very
  wealthy ones under 3(c)(7)†, and no public market.
- **A stable that runs its horses is a racing business.** Three structures could keep it one, each for counsel
  (question 15):
  1. The stable owns its horses outright. Horses are not securities, the position MyRacehorse's filings rest on
     (regulation.md, section 10). This is the offering of several horses described below, run by the stable.
  2. The stable owns more than half of each horse's LLC. Securities of a majority-owned subsidiary are not investment
     securities†.
  3. The stable manages each horse's LLC and holds more of it than anyone else. Rule 3a-1 deems a company not to be
     an investment company if no more than 45% of its assets and of its income come from securities other than those
     of companies it "controls primarily" and through which it runs a business other than investing (regulation.md,
     section 11). SEC staff read "controls primarily" as control under the Act plus more control than anyone else. A
     stable that manages each of its horses and is the largest holder of each, at 40% for example, may qualify. This
     fits SodaPop best, because stables already keep part of each horse they list and manage it, but it rests on
     staff readings and needs counsel's opinion, including on how the income test applies to a business that usually
     loses money.
- **The Advisers Act.** Someone paid to manage a pool of securities for others is generally an investment adviser†,
  which means registering with the SEC or a state, or an exemption. A stable running horses as a racing business
  under one of the three structures manages horses, not securities. Question 18.
- **Licence limits count through the stable.** Owning 25% of a stable that holds 40% of a horse is owning 10% of the
  horse, Florida's line; 12.5% of that stable reaches the 5% line of Kentucky and HISA (section 5). The limit check
  adds what a member owns through a stable to what they own directly, both when they reserve shares in the horse and
  when they reserve shares in the stable. What they own directly is what they have reserved while the horse's shares
  are on sale, and afterwards what they hold plus what their open bids in the practice market would add. Built.

**What is built.** A stable can sell shares in itself. Its listing shows its horses and its part of each, its record
across all of them, and its fee in percent and dollars. SodaPop reviews each listing as it does a horse's, records the
legal route and can set the most one member may hold. Limits count through the stable, and each member's statement shows
their part of the stable's account and of each horse's bills and purses since the shares were issued. The stable's
part of each horse's payouts comes into the stable's account, its part of each call for more money goes out of it,
and the fee rule above applies. The stable's members do not vote on a horse's races.

Until counsel answers questions 15 and 18, it runs as a private fund would. A stable's shares are offered only by
invitation, never on the public list or the stable's public page. SodaPop's staff record the route counsel chose
when they approve each one, and the review form warns that an investment company cannot use Regulation A or
Crowdfunding. The sample stable's shares are approved under Regulation D Rule 506(b), for accredited members only.
The structure counsel picks decides what to build next: owning horses outright needs the books for several horses
below; majority ownership or Rule 3a-1 needs a check that the stable holds enough of each horse. Either way, a
stable's principals should be declared as insiders of the stable and of each of its horses.

**One offering of several horses** remains a good product for first-time owners: one LLC owns a string of three to
six horses outright and members buy shares in the string. One poor horse matters less, and roughly nine horses in ten
do not earn back what they cost to keep (`docs/research/racing-economics.md`, section 6). The software keeps one
horse's books per offering today. A string needs one set of books across them, with races and bills kept per horse:
a few weeks of work.

### Members above a state's licensing line

Built on 9 December 2026. Each listing has a per-member limit, set at review just under the licensing line of the
state where the horse races, and every reservation is checked against it, however it arrives. Kentucky's and HISA's
lines are 5% and Florida's is 10% (section 5). A stable can allow a higher limit to members who hold the licences the
horse needs. A member works through the steps for their state on the site, sends the licence number, and staff check
it. The higher limit then applies until the licence expires. The Florida pages do not say which licence a part-owner
of a horse needs; that is question 12 for counsel.

### Recommended next steps

1. ~~The news board and insider declarations, the licence helper, the read-only MCP server and data API, and owners'
   race votes.~~ Done, 9 December 2026.
2. With counsel, choose the route for horses meant to trade (Regulation A Tier 2 through a series LLC) and start the
   offering statement early: the review takes months.
3. Talk to broker-dealers that run alternative trading systems, Rialto among them, about listing horse series,
   checking buyers' limits and licences with SodaPop, pauses around races and news, and fees.
4. Have counsel write the insider policy (trading windows, reports of insiders' trades, a stable's advance notice of
   sales), then build the parts the venue does not.
5. Have counsel check owners' race votes against the operating agreement and each launch state's racing rules
   (question 17) before the first vote with real owners.
6. Comment to the SEC asking that its September 2026 exemption extend to Regulation A shares on registered trading
   systems.
7. Apply to Stripe for approval, and ask about the stablecoin payouts preview.
8. Agree with counsel when the stable may approve a transfer, for horses that will not trade, then build transfers.
9. Before any stable sells its own shares to real members: counsel's choice of structure and its view on the
   Advisers Act (questions 15 and 18). Stable shares are built and stay by invitation only until then; build what
   the chosen structure needs (above) before offering them more widely.
10. ~~A sign-in for programs, so members can read their own holdings through the MCP server.~~ Done, 10 December
    2026, with orders in the practice market. Members' statements, and the data API, still to build.
11. Check the live site's key exchange, and add Cloudflare in front if needed.
12. Leave aside an unregistered market, tokens outside an exemption, and a USDC reserve, and recheck when the law
    changes.
