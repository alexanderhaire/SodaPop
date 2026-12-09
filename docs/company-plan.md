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
entity per horse under a securities exemption, through a registered intermediary. This plan follows them.

**Decide, with counsel:** if any tokens from the prototype were ever sold or given to other people, ask whether
those were unregistered offerings and whether anything has to be unwound before launch.

## 3. The money, as the software implements it

The arithmetic lives in `shared/src` and is covered by tests. In words:

**Share price.** `(valuation + reserve + setup costs) / total shares`, grossed up for any placement fee and rounded up
to a whole dollar. The reserve is the estimated monthly cost times the number of months the stable chooses to prepay.

**Closing.** Members' money pays the stable for the part of the horse it sold, covers their part of the setup costs,
and the rest goes into the reserve. The stable pays into the reserve for the shares it keeps, at the same rate per
share. Unsold shares stay with the stable.

**A race.** The purse is divided by finishing position using the track's own schedule. From the horse's share:
the jockey (typically 10% of a win, 5% of second and third, otherwise a flat mount fee of about $125), the trainer
(typically 10% of purse money for first to third), a barn-staff bonus on wins (a custom, 1% to 3%), any deductions the
state requires (New York: 2% to the horsemen's association and 1% to the jockey injury fund), per-start charges, and
any management fee the stable disclosed. What is left is posted to the horse's account. When the track bookkeeper's
statement differs, the stable enters the statement's figures instead.

**The bills.** Trainer's day rate, vet, farrier, transport, insurance, supplies, bookkeeping, the stable's monthly fee
if it charges one, and SodaPop's servicing fee.

**Payouts and calls.** Divided by shares to the cent. A final payout must equal the whole balance.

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

Not realistic for a first year: Regulation A (months of SEC review, audited financials) and any freely tradeable
token.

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
2. **In parallel:** engage securities counsel with racing experience and choose between B and C for the first public
   offerings. B is faster and narrower. C is what both comparables use and reaches everyone.
3. **First public offerings:** two or three horses on the chosen route, with standard documents.
4. **Later:** consider registering SodaPop's own funding portal (Commonwealth's path) once volume justifies it, and a
   partner for resales after the one-year lock.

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
| No transfers between members | A share cannot change hands inside the system | Transfers the stable approves, after counsel defines when they are allowed (section 12) |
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

**Partners** (the names are the ones the comparables' filings mention, as examples only)

- [ ] Broker of record or funding portal for route C (MyRacehorse uses Dalmore Group).
- [ ] Escrow (Commonwealth uses North Capital).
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
9. After the one-year lock, can resales run through a registered trading partner, and under which state rules?
10. Can SodaPop record transfers between members that the stable approves, without registering, if it takes no fee
    on them? Do the 1990s "passive bulletin board" no-action letters still allow a notice board (section 12)?
11. Does one LLC owning several horses outright raise anything a single-horse offering does not? Could a read-only
    MCP server, or an AI assistant using it, be treated as giving advice?
12. Which Florida licence does a part-owner of a horse need, and may a member who holds the owner's licence be allowed
    above the line in that state?

## 11. Recheck first

Three things were moving when this was written (see the end of `docs/research/regulation.md`): the Supreme Court's
handling of the HISA petition, the lapse of the CLARITY Act on 3 January 2027, and possible amendments to Regulation
Crowdfunding. None changes the recommended sequence, but each can change a detail.

## 12. Trading, crypto, MCP and shares in a stable: ideas weighed

On 9 December 2026 the founder asked about members trading shares with each other (an automated market maker with
liquidity providers, with volatility doing the work of price discovery), taking credit cards and crypto, keeping
money in USDC, post-quantum encryption, an MCP server for traders, a trading engine written in C++ or Rust for very
low latency, and shares in a stable as well as in single horses. This section gives a recommendation on each.

Facts with a section number come from `docs/research/regulation.md`. Facts marked † are general knowledge that was
not rechecked against a primary source for this plan. Check them before relying on them.

### The short answer

| Idea | Recommendation |
|---|---|
| Members selling shares to each other | Yes, in stages: transfers the stable approves first, then resale windows through a registered trading partner once the one-year lock ends |
| An automated market maker, liquidity pools, tokens | No |
| A trading engine in C++ or Rust | Not needed |
| An MCP server | Yes, read-only. Built, with a data API for programs |
| Market makers and liquidity providers | Not the way to an efficient market here. Information for everyone at once, and periodic auctions |
| Credit cards | Only through the intermediary that runs the offering, for smaller amounts, with the fee shown |
| Paying in USDC | Not at launch. Later, only through a processor that pays the horse's account in dollars |
| Keeping money in USDC | No. Bills and purses are in dollars |
| Post-quantum encryption | Yes, on the connection between the browser and the site. Nothing changes in the app's own code |
| Shares in a stable | Yes, as one offering of several horses owned by one LLC. Not shares in the stable's business, and not a fund of other horse LLCs |
| Members above a state's licensing line | Only members who hold the owner's licence, recorded and checked |

### Trading between members

What members need is a way out before the horse is sold or retired, at a fair price. That is worth building. A
market that runs all day is not the way to give it:

- **It is an exchange.** Shares in a horse's LLC are securities, in token form or not (sections 3a and 4). A system
  that brings buyers and sellers of securities together is an exchange or an alternative trading system, and an
  alternative trading system must register as a broker-dealer (section 3d). Running one without registering would
  put SodaPop, its stables and its members where Game of Silks ended up: its NFTs tied to racehorses' earnings
  collapsed, and a class action alleges they were unregistered securities (section 1).
- **Resales are locked for a year.** Regulation Crowdfunding shares cannot be resold for a year except to the issuer,
  accredited buyers or family, and Regulation D shares of a company like a horse's LLC have a one-year holding
  period (section 3d).
- **Inside information.** The trainer, the vet, the stable and the jockey know how a horse is training days before
  anyone else. In a market that moves on news, they would be trading against members who do not know. Trading a
  security on material information others do not have is fraud under the securities laws†, so either the people
  closest to the horse are kept out, or the market is unfair. And a market where someone gains when a horse loses or
  breaks down gives that person a reason to want it, which racing spends a great deal of effort preventing.
- **Volatility is not price discovery here.** A horse has 100 to 1,000 shares and only a handful of members who
  would trade on a given day. Prices in a market that thin are set by a few people and move on rumour. What a horse
  is worth changes when it races, gets hurt or is sold, every few weeks, and SodaPop already publishes those facts.
  Liquidity providers in an automated market maker lose money to whoever knows more than they do. With the stable
  able to trade, nobody sensible would provide that liquidity.

**What to build, in order**, each once counsel agrees:

1. **Transfers the stable approves.** A member who has found a buyer, such as family or another member, asks to
   transfer. The stable consents as manager under the operating agreement (MyRacehorse's interests transfer only with
   the manager's consent and a right of first refusal, section 1). SodaPop checks the buyer the way it checks a
   reservation (identity, accredited status where the route requires it, the per-member limit, the one-year lock) and
   moves the shares in the books. The price is between the two members. No money passes through SodaPop and SodaPop
   takes no fee on the transfer. This closes the "no transfers" gap in section 8.
2. **A notice board after the lock.** Members post that they would sell or buy shares in a horse. SodaPop matches
   nothing and touches no money, and an agreed sale then goes through step 1. The SEC let issuers run "passive
   bulletin boards" on conditions like these in no-action letters from the 1990s†. Counsel should confirm they still
   fit.
3. **Resale windows through a registered trading partner.** Once there is enough interest, a broker-dealer that runs
   an alternative trading system holds a resale window, for example once a month. Members say what they would buy or
   sell and at what price, and everything is matched at one price when the window closes. One price per window treats
   every member alike, and it is the honest price signal the volatility idea is reaching for. This is question 9 in
   section 10.

Not on the list: a market SodaPop runs itself, an automated market maker, tokens, selling short, borrowing to buy
shares, or bets on races (wagering is licensed separately†).

### Speed and the trading engine

Speed is not what this market needs. Value changes on race days, not in microseconds, and a periodic window matched
at one price is the fairer design. When there is a market, the registered partner does the matching. SodaPop's part
is the record and the checks, which the current TypeScript and Postgres stack does well. WebSockets are a way to push
live changes to the browser, not a language, and Node handles them. They are worth adding when there is something
live to show, such as results on race day or a resale window closing. Revisit the engine only if SodaPop itself ever
becomes a registered venue with real volume.

### An MCP server

Worth having, read-only. An MCP server lets a member, or the member's AI assistant, ask SodaPop directly: which horses
are open, what a share costs and what the bills come to, how a horse has run, and what a race would pay each share.
It fits the promise of open books and it is lawful today. Two limits: it answers with facts, not advice on what to
buy or sell (advice is regulated†), and it does not buy, sell or move money. It changes nothing about how much anyone
may own: every reservation, however it arrives, goes through the same per-member check.

**Built on 9 December 2026**, with a public data API beside it, both read-only and limited to the public list (see
the README). The MCP server is for AI assistants; the data API is for people who model horses in code, which is
what quantitative traders use. A member's own holdings and statements through either need a sign-in method for
programs (API keys or OAuth) and come next.

**Market makers and liquidity providers.** Programs that quote both sides of a market need an API with live prices
and order entry, not an MCP server, and that belongs to the registered venue that runs resale windows. They will not
make this market efficient. A business that buys and sells securities for its own account must register as a
dealer†. Holding stock in a horse would take it past the ownership limits in the next subsection. And it would be
quoting against the trainer and the stable, who know first when a horse is off its feed, so it would quote very
wide or not at all. What makes a market like this efficient is information released to everyone at the same moment,
which SodaPop already does with results, bills and updates, and periodic auctions that bring every buyer and seller
together at one price.

### Cards and crypto

**Cards.** Possible, through the broker of record or funding portal that runs an offering, for smaller amounts.
Processors such as Stripe treat investment and crowdfunding services as restricted and must approve them first
(section 6). Card fees run to about 3% of the amount†, which someone has to pay and the offering documents have to
disclose. And a member can dispute a card payment for months afterwards†, by which time the money may have been
spent on the horse. Bank transfers cost far less† and should be the default.

**USDC.** Every bill a horse runs up is in dollars, and so is every purse: trainers, vets, farriers and tracks bill
in dollars, and purses are paid by the horsemen's bookkeeper to the licensed owner of record (section 5). Taking or
keeping money in USDC would add a conversion each way. Holding members' USDC, or moving it between them, would make
SodaPop a money transmitter, licensed state by state (section 6). USDC has also traded below a dollar: in March 2023
it fell to about 87 cents over a weekend while part of its reserves sat in the failed Silicon Valley Bank†, and its
issuer can freeze addresses†. If members ask to pay in USDC, the clean way is a processor, approved for this kind of
business, that accepts it and pays the horse's account in dollars on arrival†. The books stay in dollars either way.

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

### Shares in a stable

This can mean two quite different things:

- **One offering of several horses (recommended).** One LLC owns a string of horses outright, say three to six, and
  members buy shares in the string. One poor horse matters less, which suits first-time owners: roughly nine horses
  in ten do not earn back what they cost to keep (`docs/research/racing-economics.md`, section 6). The LLC should own
  the horses themselves. An LLC holding shares in other horse LLCs instead could be an "investment company", and so
  unable to use Regulation Crowdfunding (question 3 in section 10). The software keeps one horse's books per offering
  today. An offering of several horses needs one set of books across them, with races and bills kept per horse:
  roughly a few weeks of work.
- **Shares in the stable's business** (its training or management company). That is an ordinary company raising
  money, with its own disclosure rules, and a platform hosting it is acting as a funding portal or broker again. Not
  for the first year.

### Members above a state's licensing line

Using SodaPop through an MCP server, or any other way, does not change what a member may own. Each listing has a
per-member limit, set at review just under the licensing line of the state where the horse races, and every
reservation is checked against it. The lines differ by state. Kentucky and HISA draw theirs at 5% (section 5).
Florida's rule draws it at 10% for people holding part of a business that holds a pari-mutuel licence: each needs
their own professional licence, with fingerprints and an $80 fee for three years (Florida Administrative Code rule
75-5.001(3)(c), read 9 December 2026). The Florida pages do not say which licence a part-owner of a horse needs; ask
counsel or the Division of Pari-Mutuel Wagering.

A member who wants more than the line allows should be able to have it once they hold the licence: record the
licence and its state against the member, have staff check it, and raise that member's limit for horses racing in
that state. A small feature, and a useful one for serious owners.

### Recommended next steps

1. ~~Build the read-only MCP server.~~ Done, with a read-only data API (9 December 2026). Next: a sign-in for
   programs, so members can read their own holdings and statements through them.
2. Agree transfers the stable approves with counsel, then build them.
3. Price cards and bank transfers with the intermediary chosen for route B or C.
4. Check the live site's key exchange, and add Cloudflare in front if needed.
5. Design the offering of several horses with counsel and the CPA: the entity, the tax treatment and the books.
6. Leave tokens, automated market makers, a USDC reserve and a low-latency engine aside unless the law changes, and
   recheck when it does.
