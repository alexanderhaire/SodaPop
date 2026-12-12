import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { Link } from "react-router";
import {
  BENCHMARKS,
  costProfileFromTier,
  dollars,
  findJurisdictionPreset,
  purseDollarBreakdown,
  purseScheduleFromPreset,
  raceTermsFromPreset,
  type OfferingSummaryDto,
} from "@sodapop/shared";
import { MonthlyCostSlip, PurseDollarBar, PurseSlip, SourceLink } from "../components/economics.tsx";
import { HorseCard, SaddleCloth } from "../components/horse.tsx";
import { useTitle } from "../components/Layout.tsx";
import { LinkButton, SectionHeading } from "../components/ui.tsx";
import { api } from "../lib/api.ts";

// The example on this page: an ordinary allowance race in Kentucky.
const KENTUCKY = findJurisdictionPreset("us-ky")!;
const EXAMPLE_TERMS = raceTermsFromPreset(KENTUCKY);
const EXAMPLE_SCHEDULE = purseScheduleFromPreset(KENTUCKY.pursePreset);
const EXAMPLE_PURSE = dollars(48_000);
const EXAMPLE_COSTS = costProfileFromTier("mid", {
  insuredValueCents: dollars(40_000),
  managementMonthlyCents: 0,
  platformMonthlyCents: dollars(75),
});

const HEADLINE_FACTS = ["average_earnings", "annual_cost", "break_even"]
  .map((key) => BENCHMARKS.find((benchmark) => benchmark.key === key))
  .filter((benchmark) => benchmark !== undefined);

const STEPS = [
  {
    title: "A stable lists its horse",
    body: "The owner says what the horse is worth and why, how much of it they are keeping, and what it costs to run. SodaPop checks the stable and the paperwork before the listing opens.",
  },
  {
    title: "You buy shares",
    body: "The price of a share is your part of the horse plus your part of a reserve for the bills ahead. You see each piece before you commit, and what you are agreeing to.",
  },
  {
    title: "The horse runs",
    body: "Every result is settled the way the track's bookkeeper does it: the purse, then the jockey, the trainer, the barn and the track's deductions, line by line.",
  },
  {
    title: "The books stay open",
    body: "Every bill and every payout goes on the horse's ledger, where its owners can read it. When there is money to share out, it is divided by shares, to the cent.",
  },
];

function Hero() {
  return (
    <section className="relative overflow-hidden border-b border-rule">
      <div className="mx-auto grid max-w-6xl items-center gap-x-12 gap-y-12 px-5 pt-12 pb-16 lg:grid-cols-[1.05fr_0.95fr] lg:pt-20 lg:pb-24">
        <div className="rise">
          <p className="eyebrow text-cherry">Racehorse co-ownership</p>
          <h1 className="mt-4 text-[2.6rem] leading-[1.03] font-semibold sm:text-6xl">
            Own a share of a racehorse. See where <em className="text-cherry">every dollar</em> goes.
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-ink-soft sm:text-xl">
            Stables list their horses here. You buy a share. After each race you see the purse, what the jockey, the trainer
            and the track took, the month's bills, and what is left for the owners.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <LinkButton to="/horses" size="lg">
              See the horses <ArrowRight className="size-5" aria-hidden />
            </LinkButton>
            <LinkButton to="/economics" size="lg" variant="secondary">
              How the money works
            </LinkButton>
          </div>
          <p className="mt-6 text-sm text-ink-faint">
            Have a horse and partners who want in?{" "}
            <Link to="/owners" className="font-semibold text-ink underline decoration-cherry decoration-2 underline-offset-4">
              List it with SodaPop
            </Link>
          </p>
        </div>

        {/* Two slips: what a win brings in, and what a month takes out. */}
        <div className="relative mx-auto w-full max-w-md lg:mr-0">
          <div className="rise absolute top-10 -right-3 hidden w-[78%] rotate-[4deg] opacity-95 sm:block" style={{ animationDelay: "0.18s" }} aria-hidden>
            <MonthlyCostSlip profile={EXAMPLE_COSTS} mode="training" title="The same month's bills" subtitle="Kentucky, $100 a day" />
          </div>
          <div className="rise relative -rotate-[1.5deg] sm:mr-[18%]" style={{ animationDelay: "0.08s" }}>
            <PurseSlip
              schedule={EXAMPLE_SCHEDULE}
              terms={EXAMPLE_TERMS}
              purseCents={EXAMPLE_PURSE}
              fieldSize={8}
              finishPosition={1}
              title="A win at Churchill Downs"
              subtitle="Allowance race, purse $48,000, field of 8"
            />
          </div>
        </div>
      </div>
    </section>
  );
}

function Facts() {
  return (
    <section className="border-b border-rule bg-paper-deep/45">
      <div className="mx-auto max-w-6xl px-5 py-12">
        <p className="max-w-3xl font-display text-2xl leading-snug font-semibold sm:text-3xl">
          Most racehorses lose money. We would rather you knew that before you bought a share than after.
        </p>
        <ul className="mt-9 grid gap-x-10 gap-y-8 md:grid-cols-3">
          {HEADLINE_FACTS.map((fact) => (
            <li key={fact.key} className="border-t-2 border-ink pt-4">
              <p className="figure text-4xl font-medium tracking-tight">{fact.figure}</p>
              <p className="mt-2 text-base font-semibold">{fact.label}</p>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">{fact.detail}</p>
              <p className="mt-2 text-xs text-ink-faint">
                <SourceLink source={fact.source} />
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function FeaturedHorses() {
  const offerings = useQuery({ queryKey: ["offerings"], queryFn: () => api.get<OfferingSummaryDto[]>("/offerings") });
  const order = { live: 0, active: 1, wound_up: 2 } as Record<string, number>;
  const featured = [...(offerings.data ?? [])].sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9)).slice(0, 3);
  if (offerings.isSuccess && featured.length === 0) return null;

  return (
    <section className="mx-auto max-w-6xl px-5 py-16 sm:py-20">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeading eyebrow="In the barn" title="Horses on SodaPop" />
        <Link to="/horses" className="inline-flex items-center gap-1.5 font-semibold text-turf hover:underline">
          All horses <ArrowRight className="size-4" aria-hidden />
        </Link>
      </div>
      <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {offerings.isPending
          ? [0, 1, 2].map((index) => <div key={index} className="sheet aspect-[4/5] animate-pulse bg-paper-deep/60" />)
          : featured.map((offering) => <HorseCard key={offering.id} offering={offering} />)}
      </div>
    </section>
  );
}

function HowItWorks() {
  return (
    <section className="border-y border-rule bg-card">
      <div className="mx-auto max-w-6xl px-5 py-16 sm:py-20">
        <SectionHeading eyebrow="How it works" title="From the purse to your pocket, in four steps" />
        <ol className="mt-10 grid gap-x-8 gap-y-10 md:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((step, index) => (
            <li key={step.title}>
              <SaddleCloth number={index + 1} />
              <h3 className="mt-4 text-xl font-semibold">{step.title}</h3>
              <p className="mt-2 leading-relaxed text-ink-soft">{step.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function Filmstrip() {
  const reduceMotion = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return (
    <section className="relative isolate overflow-hidden bg-ink">
      <video
        className="absolute inset-0 -z-10 size-full object-cover opacity-55"
        src="/media/racing-loop.mp4"
        poster="/media/racing-loop-poster.jpg"
        autoPlay={!reduceMotion}
        muted
        loop
        playsInline
        preload="metadata"
        aria-hidden
      />
      <div className="mx-auto max-w-6xl px-5 py-24 sm:py-32">
        <p className="max-w-3xl font-display text-3xl leading-tight font-semibold text-card sm:text-5xl">
          A horse earns on a few afternoons a year. It eats every day.
        </p>
        <p className="mt-5 max-w-xl text-lg leading-relaxed text-card/85">
          The average runner starts fewer than six times a year. Training, vet, farrier and insurance are due every month,
          whether it runs or not.
        </p>
      </div>
    </section>
  );
}

function PurseDollar() {
  return (
    <section className="mx-auto max-w-6xl px-5 py-16 sm:py-20">
      <div className="grid items-start gap-x-14 gap-y-10 lg:grid-cols-[0.9fr_1.1fr]">
        <SectionHeading eyebrow="The winner's purse" title="Where each dollar of a win goes">
          <p>
            The winner does not take the whole purse, and the owners do not keep all of the winner's share. In Kentucky the
            jockey and the trainer each take a tenth, the barn gets its bonus, and the rest reaches the horse's account.
          </p>
          <p className="mt-4">
            <Link to="/economics" className="inline-flex items-center gap-1.5 font-semibold text-turf hover:underline">
              Try other tracks, finishes and purses <ArrowRight className="size-4" aria-hidden />
            </Link>
          </p>
        </SectionHeading>
        <div className="sheet p-6 sm:p-8">
          <p className="eyebrow text-ink-faint">Of every $1 earned for a win</p>
          <div className="mt-4">
            <PurseDollarBar slices={purseDollarBreakdown(EXAMPLE_TERMS, 1)} />
          </div>
          <p className="mt-6 border-t border-dashed border-rule pt-4 text-sm leading-relaxed text-ink-soft">
            Flat costs come on top: a mount fee when the horse finishes out of the money, and race-day charges every time
            it starts. A stable that charges a management fee on purses shows it on its listing.
          </p>
        </div>
      </div>
    </section>
  );
}

function OwnersBand() {
  return (
    <section className="bg-turf text-card">
      <div className="mx-auto grid max-w-6xl items-center gap-8 px-5 py-14 md:grid-cols-[1.3fr_auto]">
        <div>
          <p className="eyebrow text-card/85">For stables and owners</p>
          <h2 className="mt-2 text-3xl leading-tight font-semibold sm:text-4xl">Bring partners into your horse without the spreadsheet.</h2>
          <p className="mt-3 max-w-2xl text-lg leading-relaxed text-card/85">
            Set your terms, keep the share you want, and let SodaPop keep the list of owners, divide every purse and bill, and show
            your partners the books.
          </p>
        </div>
        <LinkButton to="/owners" size="lg" variant="secondary" className="border-card/0">
          List your horse <ArrowRight className="size-5" aria-hidden />
        </LinkButton>
      </div>
    </section>
  );
}

export function Home({ title = null }: { title?: string | null }) {
  useTitle(title);
  return (
    <>
      <Hero />
      <Facts />
      <FeaturedHorses />
      <HowItWorks />
      <Filmstrip />
      <PurseDollar />
      <OwnersBand />
    </>
  );
}
