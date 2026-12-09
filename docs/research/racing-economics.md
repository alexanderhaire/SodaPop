# Racehorse economics: purses, deductions and costs

Research notes as of 9 December 2026.

These figures are the basis for the presets in `shared/src/presets.ts`: the purse splits, the jockey, trainer and
barn deductions by state, the monthly cost tiers and the industry benchmarks shown on the site. They were gathered
from public pages by an AI research pass for this project. Every figure names the page it was read on and the year
it describes. Condition books are reissued every meet and several state scales change each year, so treat every
number as a starting point to confirm against the track's current book and the horse's own training agreement.

How to read it:

- "Snippet" marks a figure seen only in a search excerpt because the page blocked automated access.
- "Weak" marks a non-authoritative or undated source.
- "I" and "my" refer to the research pass. Estimates are labelled as such.

## 1. Purse distribution by finish position

| Track / race type | 1st–5th, % of purse | 6th and lower | Source (data year) |
|---|---|---|---|
| Churchill Downs non-stakes | 56/20/10/5/3 | 1.5% each, so the total paid varies with field size | (source: https://www.churchilldowns.com/wp-content/uploads/sites/3/2026/04/RACE-2116_Spring-2026-Condition-Book-Vol.-1_FINAL3_nc.pdf, 2026) |
| Churchill and Gulfstream stakes | 62/20/10/5/3 of what remains after 6th and lower are paid | 1% each | (source: same, and https://www.gulfstreampark.com/assets/71tzd15sgbj0/7qHG163sW0pZCFeg7ix9uh/512c3cb476e2b68857214a989b27f8d2/2026-27_Championship_Meet_Book_1.pdf, 2026) |
| Kentucky Derby, $5M | $3.1M, $1M, $500k, $250k, $150k | nothing | (source: Churchill book above, 2026) |
| Kentucky-bred (KTDF) supplement | 60/20/10/5/3 | 2% shared | (source: Churchill book above, 2026) |
| Keeneland | 62/20/10/5/3 of the remainder | 1.25% each | (source: https://www.keeneland.com/racing/horsemens-bookkeeper, 2026) |
| NYRA, except stakes with stated awards | 55/20/12/6/4 | 3% shared equally | (source: https://nyra.com/saratoga/news/increased-purses,-new-purse-distribution-announced-for-2018-saratoga-meet, 2018) |
| Santa Anita and Del Mar, including two stakes charted | 60/20/12/6/2; 5th at least $500 | flat $500 each, on top of the purse | (source: https://tvg.equibase.com/static/chart/pdf/SA110126USA.pdf and https://tvg.equibase.com/static/chart/pdf/DMR112126USA.pdf, 2026) |
| Santa Anita stakes with listed awards | fixed dollars, 58/20/10/5/3 | 6th 2.5%, 7th 1.5% | (source: https://www.santaanita.com/assets/rkhnw24d6im5/3iu6BSSWJewVRapxpckFWX/837af69daa57d144abe17b0d89d32d29/sap_condition_book_1_2027_Classic.pdf, 2027 meet) |
| Gulfstream overnights | winner 60; 2nd/3rd/4th by field size: 21/10/5 (8 starters), 20/10/4 (10), 19/9/4 (12) | 1% each from 5th down | (source: https://www.gulfstreampark.com/assets/71tzd15sgbj0/Re4kgdOOtvldEUSc1k6sb/22d347ec0b6d6675ba0c98f1450d5192/CB_GSP_CONDITION_BOOK_RULES-11-8-26.pdf, 2026) |

- There is no national rule. The usual "standard" is 60/20/10/5/3 with the last 2% shared by the rest; the KTDF row is the documented case.
- 2026 Equibase charts confirmed the Churchill, Keeneland and NYRA rows (source: https://tvg.equibase.com/static/chart/pdf/CD112126USA.pdf, https://tvg.equibase.com/static/chart/pdf/KEE101626USA.pdf and https://tvg.equibase.com/static/chart/pdf/SAR080826USA.pdf, 2026).
- Dead heats: tied horses pool the shares of the places they occupy and split equally. A Saratoga dead heat for first in a $120,000 race paid each $45,000, which is (55% + 20%) / 2 (source: Saratoga chart above, 2026; rule text https://www.law.cornell.edu/regulations/ohio/Ohio-Admin-Code-3769-6-06, current).

## 2. Jockey compensation (paid by the owner through the bookkeeper)

- Win is 10% of the winner's purse share in all four states. California first deducts fees "paid exclusively by the owner to enter"; New York uses "Owners' Gross Share of Purse". 2nd and 3rd are 5% of that placing's share at higher purses and fixed dollars at lower ones (source: https://www.law.cornell.edu/regulations/california/4-CCR-1632, 2025).

| State (effective) | 2nd, 3rd, 4th | Losing mount | Source (data year) |
|---|---|---|---|
| Kentucky (June 2024) | purse under $100k: greater of 5% or $140, $135, $130; $100k and up: 5% each | $125; $500 in $1M+ races | (source: https://apps.legislature.ky.gov/law/kar/titles/810/004/070/, 2024) |
| New York (Feb 2025 to Jan 2028) | under $50k: greater of 5% or $155, greater of 5% or $145, $135; $50k–$99,999: 5%, 5%, greater of 5% or $185; $100k and up: 5% each | $125 under $50k; $135 to $99,999; $150 to $999,999; $500 at $1M+ | (source: https://www.thoroughbreddailynews.com/wp-content/uploads/2025/01/NYTHA-JOCKEYS-GUILD-AGREE-ON-NEW-MOUNT-FEES-FOR-NYRA-JOCKEYS-1_28_2025-ATTACHMENT.pdf, 2025) |
| Florida, Gulfstream | under $25k: $125 each; $25k and up: 5%, 5%, then the losing fee | $125; $130 at $100k+ | (source: Gulfstream rules above, 2026) |
| California | 5% of the place or show purse + $10 at $10k+ purses; 3rd at least $2 above losing; 4th is a losing mount | $158.42 under $10k; then $168.97, $179.51, $200.66, $232.34; $285.16 at $100k+ | (source: https://www.chrb.ca.gov/rule_law/1632/Rule_1632_Explanation_Changes_2025.pdf, 2026) |

- The Kentucky Derby sets a "minimum $500 jockey mount fee" beyond third (source: Churchill book above, 2026).

## 3. Trainer compensation

Day rates (no authoritative 2024–2026 survey by circuit found):
- $65 to $125 a day "depending on where you're racing" (source: https://pastthewire.com/ownerview-thoroughbred-owner-conference-virtual-series-begins-with-panel-on-accounting-and-tax-considerations, 2023).
- About $50 at small tracks to $120 at major ones; snippet (source: https://ownerview.com/getting-started/estimated-training-costs, undated).
- Saratoga $150–200; Santa Anita and Del Mar $130–175; Churchill and Keeneland $120–160; Fair Grounds $90–120; small Louisiana tracks $75–95; weak (source: https://horseracingsense.com/how-much-does-it-cost-to-own-a-racehorse/, 2026).

Commission:
- "the standard 10% gross trainer commission from purse earnings for horses finishing first, second, or third" (source: https://mdhorsemen.com/programs/trainer-commission-program, 2026).
- California's paymaster deducts "10% of the purse" for the trainer unless the owner opts out (source: https://www.chrb.ca.gov/forms/chrb_134_access-0825.pdf, 2022).
- New Jersey's default covers wins only: "10 percent of an owner's share of winning purse" (source: https://www.law.cornell.edu/regulations/new-jersey/N-J-A-C-13-70-20-13, current).

Staff: "Barn stake: 1%-3% of the purse"; weak (source: https://old.toconline.com/racingownership/owner-handbook/operating-costs/, undated).

## 4. Other deductions and per-start fees

- Horsemen's association: New York tracks "withhold one percent of all purses", NYRA 2% through 31 Aug 2027 (source: https://www.nysenate.gov/legislation/laws/PML/228, current). Florida takes 1% of the purse pool (source: https://florida.public.law/statutes/fla._stat._550.2614, current).
- Jockey injury fund, New York: up to 2% of the owner's share of purses, capped at 1% after 1 April 2027 (source: https://www.nysenate.gov/legislation/laws/PML/221, current).
- Aftercare, California: 0.3% of the owner's net purse, with opt-out. A 2026 BloodHorse article prints 0.03%; the rule is authoritative (source: https://www.law.cornell.edu/regulations/california/4-CCR-1467, current).
- Aftercare, New York: $10 per start, plus 1.5% added to every claim price (source: https://www.nyra.com/aqueduct/news/nyra-and-nytha-announce-new-initiative-for-thoroughbred-aftercare-funding, 2019).
- Aftercare, Kentucky: $5 per start, voluntary (source: https://www.drf.com/news/kentucky-tracks-horsemen-form-partnership-benefit-thoroughbred-aftercare-alliance, 2015).
- Workers' comp, California: owners pay $174 per start, up from $158 (source: https://toconline.com/toc-general-news/workers-comp-rates-to-increase-10-percent-in-2026/, 2026).
- Stakes fees: a $200,000 Churchill stakes and a $100,000 Santa Anita stakes each cost $100 to nominate, $750 to enter and $750 to start. A $100,000 Gulfstream stakes has free nomination and $975 to enter (source: the three condition books above, 2026).
- Kentucky Derby: $25,000 to enter plus $25,000 to start; supplemental nomination $200,000 for all three Triple Crown races or $50,000 for the Derby only. The regular nomination of $600 early or $6,000 late is a snippet only (source: Churchill book above, 2026).

## 5. Cost of keeping a horse in training

- All-in: "$50,000-$60,000 as a good estimate to begin with" (source: https://www.bloodhorse.com/horse-racing/articles/292993/panel-provides-insights-for-owners-on-expected-expenses, 2026).
- Break-even earnings: about $66,500 a year, built from a leading stable's costs (source: https://www.thoroughbreddailynews.com/yale-study-of-racing-biz-areas-of-surprising-strength-amid-sharp-declines/, 2022).
- Vet, vanning, blacksmith, travel and race expenses together: "$1,000 to $3,000 a month" (source: OwnerView panel above, 2023).
- Vet: "a couple hundred dollars a month" routine, diagnostics extra (source: BloodHorse panel above, 2026); $400–$700, weak (source: blog above, 2026).
- Farrier: $90–$150 per shoeing, about every four weeks; weak (source: TOC handbook above, undated).
- Mortality insurance: racing Thoroughbreds "begin at approximately 6.5% of the insured value" (source: https://marshallsterling.com/equine-insurance-coverages-for-race-horses/, 2023). An older range is 4–6% (source: https://www.drf.com/news/horse-world-insurance-needs-vary, 2010).
- Vanning $1,500–$3,000 a year; layup $35–$60 a day; supplements $100–$300 a month; all weak (source: blog above, 2026).

## 6. Earnings reality

| Measure | Value | Source (data year) |
|---|---|---|
| US gross purses; starters | $1,280,683,112; 38,857 | (source: https://www.jockeyclub.com/default.asp?section=FB&area=12, 2025) |
| Average earnings per starter, before jockey and trainer shares | $32,959 | (source: same, 2025) |
| Average field size; starts per runner (US, Canada, Puerto Rico) | 7.40; 5.79 | (source: https://www.jockeyclub.com/default.asp?section=FB&area=10, 2025) |
| Median earnings per runner | $9,225, against a mean of $21,632 | (source: https://www.drf.com/news/higher-purses-going-fewer-runners, 2015) |
| Runners with no win all year; earning under $1,000; earning $100,000 or more | 52%; almost 1 in 5; 3% | (source: same, 2015) |
| Horses earning enough to break even | "below 8% in 2003 to over 11% in 2022" | (source: Yale study above, 2022) |
| Registered foals that ever start | about 70% | (source: https://www.jockeyclub.com/default.asp?section=FB&area=psft, 2021 crop) |

The mean ($33k) is below annual cost ($50k–$66k) and the median is far lower: roughly nine horses in ten do not cover their costs.

## 7. Claiming races

- Any starter can be bought at its entered price by "a licensed owner in good standing, an authorized agent, or by the holder of a claiming license". Nobody can claim their own horse (source: https://apps.legislature.ky.gov/law/kar/titles/810/004/050/, 2026).
- The claim goes in before the race (Kentucky: at least 15 minutes before post) with the price and sales tax (Kentucky 6%, Florida 7%) on account. Competing claims are drawn by lot, and a claim is irrevocable (source: same, 2026).
- "Title to a claimed horse shall be vested in the successful claimant from the time the horse is a starter". The price goes to the previous owner, who also keeps that race's purse (source: same, 2026).
- The claim is void if the horse dies, is vanned off, or goes on the vets' list for bleeding or lameness, unless the claimant waived that (source: https://public-inspection.federalregister.gov/2024-06911.pdf, 2024).
- Claiming prices in current books: Gulfstream $6,250–$75,000; Santa Anita $8,000–$80,000; Churchill from $12,500 (source: condition books above, 2026).

## 8. Career length and residual value

- "a career of around 15.8 starts per starter" (source: https://www.grayson-jockeyclub.org/resources/eletter26.pdf, 2025). At 5.79 starts a year that is about 2.7 seasons (my arithmetic).
- A horse leaves by claim (the owner receives the claim price), private or auction sale, breeding, or aftercare. I found no sourced typical residual value.
- Accredited aftercare costs $615.01 per horse per month (source: https://www.thoroughbredaftercare.org/wp-content/uploads/2026/04/TAA-2025-Annual-Report-Digital-Version.pdf, 2024).
- On retirement, New York's TAKE THE LEAD sends a $2,000–$5,000 stipend with the horse; CARMA asks a $500 intake donation (source: https://www.bloodhorse.com/horse-racing/articles/292838/panel-discusses-importance-of-planning-for-aftercare, 2026).

## 9. Standardbred and Quarter Horse differences

- Harness purses pay five places only: 50/25/12/8/5 with five or more starters, 55/25/12/8 with four (source: https://www.chrb.ca.gov/rule_law/Scientific_Material/USTA_RuleBook_ADA_OK.pdf, 2026).
- Harness trainers take a "standard 5%" of earnings, half the Thoroughbred rate; day rates run $40–$75 and shipping $100–$700 a trip. The driver's 5% is a snippet only (source: https://www.drf.com/news/harness-so-you-want-be-horse-owner, 2026).
- Quarter Horse jockeys in Kentucky get 10% of the win purse; losing mounts pay $75 to $125 depending on purse (source: Kentucky jockey fee rule above, 2024).
- Kentucky owner licences: Thoroughbred $150, Standardbred $125, Quarter Horse $50 (source: https://khrc.ky.gov/Documents/2026.02.11%20Notice%20re%20fees%20810%20KAR%203%20020.pdf, 2026).

## Recommended product defaults

| Parameter | Default | Note |
|---|---|---|
| Purse split | 60/20/10/5/3, last 2% split equally among 6th and lower | offer the section 1 rows as presets |
| Jockey win / place / show | 10% / 5% / 5% of the owner's purse share for that place | never below the losing fee |
| Losing mount fee | $125 | $500 in $1M+ races; California by purse band |
| Trainer commission | 10% of purse earnings for 1st–3rd | option: all earnings |
| Staff stake | 1% of purse earnings | weak |
| Trainer day rate | $135 top circuit, $100 mid, $70 small | my estimate: 2023's $65–$125 range plus three years of increases |
| Vet | $400 a month | range $200–$700 |
| Farrier | $150 a month | weak |
| Mortality insurance | 6% of insured value a year | range 4–6.5% |
| Vanning | $200 a month | weak |
| Layup | $50 a day | weak |
| Misc | $150 a month | weak |
| Horsemen's dues | 1% of purse earnings | NYRA 2%, plus up to 2% jockey injury fund |
| Aftercare | 0.3% of purse earnings | New York: $10 a start instead |
| Per-start fees | $50 for pony and race-day Lasix | components unverified; California adds $174 |

With year-round training, six starts and a $30,000 insured value, the mid-tier defaults total about $50,000 a year, in line with the 2026 panel.

Several values expire: California's jockey scale is re-indexed each January, New York's 2% rates step down in 2027, and condition books are reissued every meet.

## Things I could not verify

- Day rates by circuit for 2024–2026 from an authoritative source; OwnerView's cost page blocked automated access.
- Median earnings, and the share of starters winning, for any year after 2015.
- Kentucky HBPA dues, California's backstretch and welfare percentages, and Maryland's per-start amount.
- Current pony-to-post and Lasix fees (about $20–$30 each in undated pages and snippets), NYTHA's per-start fee ($50–$90 in 2022, snippet), and whether Kentucky's $5 aftercare contribution still applies.
- Typical residual value at retirement; current layup and breaking rates from an authoritative source.
- The final approved wording of the HISA claiming rule; I read the FTC notice of April 2024.
- Quarter Horse costs ($30–$50 a day in an AQHA snippet); AQHA's pages blocked automated access.
- A repeated TOBA claim that fewer than 10% of racehorses cover their costs; I found it only second-hand.

