import { useState } from "react";
import { ArrowRight, Check } from "lucide-react";
import { Link } from "react-router";
import { priceOffering, type OfferingTerms } from "@sodapop/shared";
import { ClosingSlip } from "../components/books.tsx";
import { attempt, SharePriceSlip } from "../components/economics.tsx";
import { SaddleCloth } from "../components/horse.tsx";
import { useTitle } from "../components/Layout.tsx";
import { LinkButton, MoneyField, Notice, NumberField, SectionHeading } from "../components/ui.tsx";
import { pct, percentOfHorse, usd, usd0 } from "../lib/format.ts";
import { useSession } from "../lib/session.tsx";

const STEPS = [
  {
    title: "Set up your stable",
    body: "Your name, where you are based, your racing licence and your silks. SodaPop checks who you are, and that you own or manage the horses you list, before anything opens.",
  },
  {
    title: "Describe the horse and the deal",
    body: "The value of the horse, how many shares there are, how many you keep, what it costs a month, and how purses are divided where you race. The share price is worked out from those figures and shown line by line.",
  },
  {
    title: "We review the listing",
    body: "Every listing is read before it opens. We settle with you which legal route the offering uses and who may buy, and we set a limit per member so small owners stay below your state's licensing threshold.",
  },
  {
    title: "Members reserve, you confirm payment",
    body: "Members reserve shares and accept the risk statements. You record each payment as it arrives. When you close the offering the reserve is funded, including your part for the shares you keep.",
  },
  {
    title: "Run the horse in the open",
    body: "Record a result and the purse is divided for you: jockey, trainer, barn, track charges, then the horse's account. Enter the bills as they come. Your partners read the same ledger you do.",
  },
  {
    title: "Pay out, call, or wind up",
    body: "Send a payout by shares when the account allows it. Ask owners for more when it does not. Close the books when the horse is sold, claimed or retired.",
  },
];

const DOES = [
  { title: "The list of owners", body: "Who holds how many shares, kept current from the first reservation to the last payout, and ready to export for the stewards." },
  { title: "Every purse, divided", body: "Enter the finish and the purse. Jockey, trainer, barn and track deductions are worked out to the cent for your state, or typed in from the bookkeeper's statement." },
  { title: "The books", body: "One account per horse. Every bill and every purse is an entry your partners can read, with the receipt attached if you have it." },
  { title: "Payouts and calls", body: "Divided by shares automatically, with a line for each owner to mark as paid." },
  { title: "News from the barn", body: "Training notes, race reports and vet news, to everyone or to owners only." },
  { title: "The paperwork", body: "Registration papers, the operating agreement and vet reports, shared with the people entitled to see them." },
];

const KEEP = [
  "The racing, training and veterinary decisions",
  "Your trainer and your barn",
  "As much of the horse as you choose not to sell",
  "Your own terms, once they have passed review",
];

const OWE = [
  "A valuation you can explain: what you paid and how you arrived at today's figure",
  "Books kept current: every bill and every purse, entered when it happens",
  "News to your partners, bad as well as good",
  "A plan for the horse when its racing days are over",
];

function Calculator() {
  const { platform } = useSession();
  const [valueCents, setValueCents] = useState<number | null>(5_000_000);
  const [unitsTotal, setUnitsTotal] = useState<number | null>(1_000);
  const [unitsRetained, setUnitsRetained] = useState<number | null>(300);
  const [monthlyCents, setMonthlyCents] = useState<number | null>(420_000);
  const [reserveMonths, setReserveMonths] = useState<number | null>(12);
  const [setupCents, setSetupCents] = useState<number | null>(250_000);

  const terms: OfferingTerms = {
    structure: "prepaid",
    valuationCents: valueCents ?? 0,
    unitsTotal: unitsTotal ?? 0,
    unitsRetained: unitsRetained ?? 0,
    reserveMonths: reserveMonths ?? 0,
    monthlyCostCents: monthlyCents ?? 0,
    setupCostsCents: setupCents ?? 0,
    placementFeeBps: platform.placementFeeBps,
  };
  const pricing = attempt(() => priceOffering(terms));
  const closing = pricing?.fullySubscribed;
  const keptPercent = terms.unitsTotal > 0 ? (terms.unitsRetained / terms.unitsTotal) * 100 : 0;

  return (
    <div className="grid items-start gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div className="space-y-5">
        <MoneyField label="What the whole horse is worth" value={valueCents} onChange={setValueCents} />
        <div className="grid grid-cols-2 gap-4">
          <NumberField label="Shares in total" value={unitsTotal} onChange={setUnitsTotal} />
          <NumberField label="Shares you keep" value={unitsRetained} onChange={setUnitsRetained} />
          <MoneyField label="Bills in an average month" value={monthlyCents} onChange={setMonthlyCents} />
          <NumberField label="Months in the reserve" value={reserveMonths} onChange={setReserveMonths} decimals={1} />
          <MoneyField
            label="Setup costs"
            value={setupCents}
            onChange={setSetupCents}
            className="col-span-2"
            hint="Legal work, filings and the vet exam before the sale. Shared by every share, yours included."
          />
        </div>
        {closing && pricing && (
          <div className="rounded-md border border-turf/30 bg-turf-soft/60 p-4 leading-relaxed">
            <p>
              If every share sells at <strong className="figure font-medium">{usd(pricing.unitPriceCents)}</strong>, you keep{" "}
              {percentOfHorse(keptPercent)} of the horse and{" "}
              {closing.netCashToSellerCents >= 0 ? (
                <>
                  receive <strong className="figure font-medium">{usd0(closing.netCashToSellerCents)}</strong> at closing.
                </>
              ) : (
                <>
                  pay in <strong className="figure font-medium">{usd0(-closing.netCashToSellerCents)}</strong> at closing.
                </>
              )}
            </p>
            <p className="mt-2 text-sm text-ink-soft">
              That is {usd0(closing.horseEquitySoldCents)} for the part of the horse you sold, less{" "}
              {usd0(closing.reserveFromSellerCents)} into the reserve and {usd0(closing.setupFromSellerCents)} of setup costs
              for the shares you keep. The horse's account opens with{" "}
              {usd0(closing.reserveFundedCents + closing.setupFromBuyersCents + closing.setupFromSellerCents)}: the reserve and the
              setup costs.
            </p>
          </div>
        )}
      </div>
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-1">
        <SharePriceSlip terms={terms} />
        {closing && pricing && (
          <ClosingSlip
            statement={closing}
            unitPriceCents={pricing.unitPriceCents}
            setupCostsCents={terms.setupCostsCents}
            title="If every share sells"
          />
        )}
      </div>
    </div>
  );
}

export function Owners() {
  useTitle("For horse owners");
  const { user, platform } = useSession();
  const officeLink = user ? "/office" : "/register?next=/office";

  return (
    <>
      <section className="border-b border-rule">
        <div className="mx-auto max-w-6xl px-5 py-12 sm:py-16">
          <p className="eyebrow text-cherry">For stables and owners</p>
          <h1 className="mt-2 max-w-4xl text-4xl leading-[1.06] font-semibold sm:text-6xl">
            Bring partners into your horse. Keep the spreadsheet out of it.
          </h1>
          <p className="mt-5 max-w-2xl text-xl leading-relaxed text-ink-soft">
            Sell part of a horse you own, keep the part you want and keep the decisions. SodaPop keeps the list of owners,
            divides every purse and every bill, and shows your partners the books.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <LinkButton to={officeLink} size="lg">
              {user ? "Open the stable office" : "Create an account to list a horse"} <ArrowRight className="size-5" aria-hidden />
            </LinkButton>
            <Link to="/economics" className="font-semibold text-turf hover:underline">
              See how the money is worked out
            </Link>
          </div>
        </div>
      </section>

      <section className="border-b border-rule bg-card">
        <div className="mx-auto max-w-6xl px-5 py-16 sm:py-20">
          <SectionHeading eyebrow="What SodaPop does" title="The bookkeeping a partnership needs, done once and visible to everyone" />
          <dl className="mt-10 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
            {DOES.map((item) => (
              <div key={item.title} className="border-t-2 border-ink pt-4">
                <dt className="font-display text-xl font-semibold">{item.title}</dt>
                <dd className="mt-2 leading-relaxed text-ink-soft">{item.body}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 py-16 sm:py-20">
        <SectionHeading eyebrow="How listing works" title="Six steps from your barn to a full list of owners" />
        <ol className="mt-10 grid gap-x-10 gap-y-10 md:grid-cols-2 lg:grid-cols-3">
          {STEPS.map((step, index) => (
            <li key={step.title}>
              <SaddleCloth number={index + 1} />
              <h3 className="mt-4 text-xl font-semibold">{step.title}</h3>
              <p className="mt-2 leading-relaxed text-ink-soft">{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="border-y border-rule bg-paper-deep/45">
        <div className="mx-auto max-w-6xl px-5 py-16 sm:py-20">
          <SectionHeading eyebrow="Your numbers" title="What you would receive, and what a share would cost">
            <p>
              Put in your own horse. You pay into the reserve for the shares you keep, at the same rate as everyone else, so
              the horse's bills are covered whoever owns what.
            </p>
          </SectionHeading>
          <div className="mt-10">
            <Calculator />
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 py-16 sm:py-20">
        <div className="grid gap-x-14 gap-y-12 lg:grid-cols-2">
          <div>
            <SectionHeading eyebrow="What it costs" title="A flat fee per horse. Nothing hidden in the share price." />
            <ul className="mt-8 space-y-6">
              <li className="border-t-2 border-ink pt-4">
                <p className="figure text-4xl font-medium tracking-tight">
                  {usd(platform.servicingFeeMonthlyCents)}
                  <span className="ml-2 font-sans text-base font-normal text-ink-soft">a month, per horse</span>
                </p>
                <p className="mt-2 font-semibold">Servicing fee</p>
                <p className="mt-1.5 leading-relaxed text-ink-soft">
                  Charged to the horse's account from the day the offering closes, and shown as its own line in the monthly
                  bills every owner sees. Nothing is charged for a listing that does not close.
                </p>
              </li>
              <li className="border-t-2 border-ink pt-4">
                <p className="figure text-4xl font-medium tracking-tight">
                  {pct(platform.placementFeeBps)}
                  <span className="ml-2 font-sans text-base font-normal text-ink-soft">of the money raised</span>
                </p>
                <p className="mt-2 font-semibold">Placement fee</p>
                <p className="mt-1.5 leading-relaxed text-ink-soft">
                  {platform.placementFeeBps > 0
                    ? "Taken from the money members pay in at closing, and shown as its own line in the share price and on the closing statement."
                    : "SodaPop takes no cut of what your partners pay in, and no share of your purses."}
                </p>
              </li>
            </ul>
            <p className="mt-6 text-sm leading-relaxed text-ink-faint">
              Your own costs of making the offering, such as legal work and filings, are the setup costs on your listing.
              Members see them as a line in the share price.
            </p>
          </div>

          <div className="space-y-10">
            <div>
              <h3 className="text-2xl font-semibold">What stays yours</h3>
              <ul className="mt-4 space-y-3">
                {KEEP.map((item) => (
                  <li key={item} className="flex gap-3 leading-relaxed">
                    <Check className="mt-1 size-5 shrink-0 text-turf" aria-hidden />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="text-2xl font-semibold">What you owe your partners</h3>
              <ul className="mt-4 space-y-3">
                {OWE.map((item) => (
                  <li key={item} className="flex gap-3 leading-relaxed">
                    <span className="mt-2.5 size-1.5 shrink-0 rounded-full bg-cherry" aria-hidden />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        <Notice tone="warning" title="Selling shares in a racehorse is regulated" className="mt-14">
          <p>
            In the United States an offering like this is generally treated as a sale of securities, and each racing
            commission has its own rules about which owners must be licensed. SodaPop records the legal route for every
            listing and does not open one without it. Your offering documents and your licences remain your
            responsibility. Speak to a lawyer who knows racing partnerships before you list.
          </p>
        </Notice>
      </section>

      <section className="bg-turf text-card">
        <div className="mx-auto grid max-w-6xl items-center gap-8 px-5 py-14 md:grid-cols-[1.3fr_auto]">
          <div>
            <h2 className="text-3xl leading-tight font-semibold sm:text-4xl">Start with your stable. The first listing takes about twenty minutes.</h2>
            <p className="mt-3 max-w-2xl text-lg leading-relaxed text-card/85">
              You can save a draft and come back. Nothing is public until SodaPop has reviewed it and you have said go.
            </p>
          </div>
          <LinkButton to={officeLink} size="lg" variant="secondary" className="border-card/0">
            {user ? "Open the stable office" : "Create an account"} <ArrowRight className="size-5" aria-hidden />
          </LinkButton>
        </div>
      </section>
    </>
  );
}
