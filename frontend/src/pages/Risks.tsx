import type { ReactNode } from "react";
import { Link } from "react-router";
import { BENCHMARKS, RISK_ACKNOWLEDGEMENTS } from "@sodapop/shared";
import { SourceLink } from "../components/economics.tsx";
import { Page, PageHeader, useTitle } from "../components/Layout.tsx";
import { LinkButton } from "../components/ui.tsx";

const benchmark = (key: string) => BENCHMARKS.find((entry) => entry.key === key);

function Risk({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return (
    <section className="grid gap-x-6 gap-y-2 border-t border-rule py-9 sm:grid-cols-[3.5rem_1fr]">
      <p className="figure text-3xl font-medium text-cherry" aria-hidden>
        {String(number).padStart(2, "0")}
      </p>
      <div>
        <h2 className="text-2xl leading-snug font-semibold sm:text-3xl">{title}</h2>
        <div className="mt-3 space-y-3 text-[1.05rem] leading-relaxed text-ink-soft">{children}</div>
      </div>
    </section>
  );
}

function Fact({ id }: { id: string }) {
  const entry = benchmark(id);
  if (!entry) return null;
  return (
    <div className="border-t-2 border-ink pt-3">
      <p className="figure text-2xl font-medium tracking-tight text-ink">{entry.figure}</p>
      <p className="mt-1 text-sm font-semibold text-ink">{entry.label}</p>
      <p className="mt-1 text-xs text-ink-faint">
        <SourceLink source={entry.source} />
      </p>
    </div>
  );
}

export function Risks() {
  useTitle("The risks, plainly");
  return (
    <Page narrow>
      <PageHeader eyebrow="Read this first" title="The risks, plainly">
        <p>
          A share in a racehorse is a share in an animal that may never win. Read this page before you pay for one. If
          anything here comes as a surprise afterwards, we have not done our job.
        </p>
      </PageHeader>

      <Risk number={1} title="You can lose everything you put in">
        <p>
          Most racehorses earn less in purses than they cost to keep. That is not a warning about bad luck. It is the
          ordinary result, and it is true of well-bred horses with good trainers.
        </p>
        <div className="grid gap-5 py-2 sm:grid-cols-3">
          <Fact id="median_earnings" />
          <Fact id="no_win" />
          <Fact id="break_even" />
        </div>
        <p>
          Buy a share because you want to own part of a racehorse and follow it. Do not buy one with money you need, or
          because you expect to get more back than you paid.
        </p>
      </Risk>

      <Risk number={2} title="You may be asked for more money">
        <p>
          The share price includes a reserve for the horse's bills. The reserve is an estimate. A vet bill, a long rest or
          a run of poor finishes can use it up early.
        </p>
        <p>
          When the account cannot cover the bills, the managing stable can ask every owner for their part of a top-up.
          This is a capital call. What happens to an owner who does not pay is set out in that horse's operating
          agreement, and it can include losing part or all of the share. Read the agreement before you reserve.
        </p>
      </Risk>

      <Risk number={3} title="You may not be able to sell your share">
        <p>
          There is no market for these shares and SodaPop does not run one. Transfers are restricted by each horse's
          operating agreement and, depending on how the offering is made, by law for at least the first year.
        </p>
        <p>Expect to hold a share until the horse is sold, claimed or retired.</p>
      </Risk>

      <Risk number={4} title="Horses get hurt, and can be taken">
        <p>
          A racehorse can be injured in a race, in training or in its stall. It can fall ill. It can die. Insurance, where
          the stable carries it, usually pays only if the horse dies, and only up to the insured value.
        </p>
        <p>
          A horse entered in a claiming race is for sale at the price of the race. If another owner claims it, the
          partnership ends that afternoon, at that price, whatever the owners would have preferred.
        </p>
      </Risk>

      <Risk number={5} title="The stable decides, and its interests are not always yours">
        <p>
          The managing stable chooses the trainer, the vet work and the moment to sell or retire the horse, and it decides
          when the horse is fit to run. Owners do not vote on these.
        </p>
        <p>
          Owners do vote on which race the horse runs in next, but only between races the stable puts forward, so the
          stable shapes the choice. If the horse is not fit for the race owners chose, the stable can keep it out. It has
          to say why, in public.
        </p>
        <p>
          The stable also set the value of the horse when it sold you the share, and it was paid for the part it sold. It
          may charge a monthly fee, take a percentage of purses, or keep part of any gain when the horse is sold. Each of
          these is stated on the listing. Read them as you would read any seller's terms.
        </p>
      </Risk>

      <Risk number={6} title="The figures are estimates, and the stable keeps the books">
        <p>
          Monthly costs, the year's outlook and the reserve are worked out from the stable's own assumptions. The purse
          split and the deductions use published rules where they exist and estimates where they do not. Tracks change
          their rules, and the track bookkeeper's statement is what counts.
        </p>
        <p>
          The ledger for each horse is entered by its managing stable. SodaPop checks who the stable is and reviews each
          listing before it opens. It does not audit every bill. Owners can see every entry, and the receipt when one is
          attached, and should ask when something looks wrong.
        </p>
      </Risk>

      <Risk number={7} title="The rules can change">
        <p>
          Racing is regulated state by state and by a federal authority whose powers are being argued in court. The sale
          of shares is regulated as well. A change in either can alter what a horse may do, who may own part of it, or
          what it costs.
        </p>
        <p>
          The route an offering is made under decides who may buy, how much, and when a share may be transferred. The
          listing says which route applies.
        </p>
      </Risk>

      <Risk number={8} title="Tax is your own affair">
        <p>
          Money you receive from a horse may be taxable, and a loss may not be deductible. The answer depends on how the
          partnership is set up and on your own situation. Nothing on this site is tax advice. Ask someone qualified.
        </p>
      </Risk>

      <Risk number={9} title="What SodaPop is, and is not">
        <p>
          SodaPop is a record-keeper and a marketplace. It checks stables, reviews listings, keeps the list of owners,
          works out the division of each purse and bill, and shows owners the books.
        </p>
        <p>
          SodaPop does not own, train or race the horses. It does not hold members' money: how and to whom you pay is set
          out in each offering's documents. It does not recommend any horse and it does not promise any result.
        </p>
      </Risk>

      <section className="mt-4 rounded-lg border border-cherry/30 bg-cherry-soft/50 p-6 sm:p-8">
        <h2 className="text-2xl font-semibold">The six statements you will be asked to accept</h2>
        <p className="mt-2 text-ink-soft">Before you can reserve a share, you confirm each of these, one by one.</p>
        <ol className="mt-5 space-y-3">
          {RISK_ACKNOWLEDGEMENTS.map((statement, index) => (
            <li key={statement.key} className="flex gap-3 leading-relaxed">
              <span className="figure mt-0.5 w-5 shrink-0 text-sm font-medium text-cherry-deep">{index + 1}</span>
              <span>{statement.text}</span>
            </li>
          ))}
        </ol>
      </section>

      <div className="mt-10 flex flex-wrap items-center gap-4">
        <LinkButton to="/economics">See how the money works</LinkButton>
        <Link to="/horses" className="font-semibold text-turf hover:underline">
          Look at the horses
        </Link>
      </div>
    </Page>
  );
}
