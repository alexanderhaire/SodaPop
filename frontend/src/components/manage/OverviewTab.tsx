/**
 * The first thing a stable sees for a horse that is racing: what is in the
 * account, how long it lasts, and what is waiting on them.
 */

import { ArrowRight } from "lucide-react";
import {
  LEDGER_CATEGORIES,
  presetForJurisdiction,
  WIND_UP_REASONS,
  type LedgerCategory,
  type LedgerGroup,
  type ManageOfferingDto,
} from "@sodapop/shared";
import { count, daysUntil, formatDate, pct, plural, runway, usd0, usd2 } from "../../lib/format.ts";
import { CategoryTotals, ClosingSlip, LedgerTable } from "../books.tsx";
import { Button, Notice, Stat } from "../ui.tsx";
import { LedgerList } from "./BooksTab.tsx";
import { bookToday, monthlySpend, Panel, WideOnly, type TabKey, type TabProps } from "./shared.tsx";

interface Attention {
  key: string;
  tone: "danger" | "warning" | "info";
  title: string;
  body: string;
  tab: TabKey;
  action: string;
}

/** Everything that is waiting on the stable, most urgent first. */
export function attentionItems(data: ManageOfferingDto): Attention[] {
  const { offering, holders, distributions, capitalCalls } = data;
  const books = offering.books;
  const items: Attention[] = [];
  if (!books) return items;

  const spend = monthlySpend(offering);
  const openCall = capitalCalls.find((call) => call.status === "open");

  if (books.balanceCents < 0) {
    items.push({
      key: "overdrawn",
      tone: "danger",
      title: `The account is overdrawn by ${usd2(-books.balanceCents)}`,
      body: "More has been paid out than came in. Ask the owners for their part of the shortfall, or correct the entry that caused it.",
      tab: openCall ? "calls" : "books",
      action: openCall ? "See the open call" : "Open the books",
    });
  } else if (spend.cents > 0 && books.balanceCents < spend.cents * 2) {
    items.push({
      key: "low",
      tone: "warning",
      title:
        books.balanceCents < spend.cents ? "The account covers less than a month of bills" : "The account covers less than two months of bills",
      body: openCall
        ? "A call for more money is already open. Record owners' payments as they arrive."
        : "Ask the owners for a top-up before it runs out. Each owner pays in proportion to their shares, the stable included.",
      tab: "calls",
      action: openCall ? "See the open call" : "Ask owners for money",
    });
  }

  if (openCall) {
    const due = openCall.lines.filter((line) => line.status === "due");
    if (due.length > 0) {
      const overdue = openCall.dueOn < bookToday();
      const dueCents = due.reduce((sum, line) => sum + line.amountCents, 0);
      items.push({
        key: "call",
        tone: overdue ? "danger" : "info",
        title: `${plural(due.length, "owner")} still ${due.length === 1 ? "owes" : "owe"} ${usd2(dueCents)}`,
        body: overdue
          ? `The call was due ${formatDate(openCall.dueOn)}. Record payments as they arrive, or waive what you will not collect.`
          : `Due ${formatDate(openCall.dueOn)}${daysUntil(openCall.dueOn) >= 0 ? `, in ${plural(daysUntil(openCall.dueOn), "day")}` : ""}. Record each payment when it arrives.`,
        tab: "calls",
        action: "Open capital calls",
      });
    }
  }

  const unsent = distributions.flatMap((distribution) => distribution.lines.filter((line) => line.status === "pending"));
  if (unsent.length > 0) {
    items.push({
      key: "payouts",
      tone: "warning",
      title: `${plural(unsent.length, "payout payment")} not marked as sent`,
      body: `${usd2(unsent.reduce((sum, line) => sum + line.amountCents, 0))} has been taken out of the account for owners. Send it, then mark each payment as sent so owners can see it.`,
      tab: "payouts",
      action: "Open payouts",
    });
  }

  const unlicensed = holders.filter((holder) => holder.needsRacingLicence && !holder.isStable && !holder.licensed);
  const ownersOver = presetForJurisdiction(offering.terms.jurisdiction)?.licensingOwnersOver ?? null;
  if (unlicensed.length > 0 && offering.compliance.licensingThresholdBps !== null) {
    items.push({
      key: "licence",
      tone: "info",
      title: `${plural(unlicensed.length, "owner")} may need a racing licence`,
      body:
        ownersOver !== null
          ? `In ${offering.terms.jurisdiction}, every owner of a horse with ${count(ownersOver)} owners or fewer needs a licence from the racing commission; with more, only owners with ${pct(offering.compliance.licensingThresholdBps)} or more do. Check that theirs are in place before the horse is entered.`
          : `In ${offering.terms.jurisdiction}, an owner with ${pct(offering.compliance.licensingThresholdBps)} of a horse or more needs a licence from the racing commission. Check that theirs are in place before the horse is entered.`,
      tab: "owners",
      action: "See the owners",
    });
  }

  // Owners chose a race: the stable enters the horse, or says in public why it will not.
  const vote = offering.raceVotes[0];
  const chosen = vote?.status === "closed" && !vote.stopped ? vote.options.find((option) => option.id === vote.result?.optionId) : undefined;
  if (chosen && chosen.raceDate >= bookToday()) {
    items.push({
      key: "entry",
      tone: "info",
      title: `Owners chose ${chosen.track}, ${formatDate(chosen.raceDate)}`,
      body: `Enter ${offering.horse.name} before entries close. If the horse is not fit or cannot get in, say why on the Race votes tab: owners and everyone else will see it.`,
      tab: "votes",
      action: "See the result",
    });
  }

  const latest = offering.updates[0];
  const quietSince = latest ? latest.createdAt : offering.closedAt;
  if (quietSince && daysUntil(quietSince.slice(0, 10)) <= -30) {
    items.push({
      key: "quiet",
      tone: "info",
      title: latest ? `Owners last heard from you on ${formatDate(latest.createdAt)}` : "Owners have not had an update yet",
      body: "A few lines on how the horse is training goes a long way.",
      tab: "updates",
      action: "Post an update",
    });
  }
  return items;
}

export function OverviewTab({ data, goTo }: TabProps) {
  const { offering } = data;
  const books = offering.books;
  const woundUp = offering.status === "wound_up";
  if (!books) return null;

  const spend = monthlySpend(offering);
  const items = woundUp ? [] : attentionItems(data);
  const group = (name: LedgerGroup) =>
    books.totalsByCategory.filter((line) => LEDGER_CATEGORIES[line.category].group === name).reduce((sum, line) => sum + line.totalCents, 0);
  const category = (name: LedgerCategory) => books.totalsByCategory.find((line) => line.category === name)?.totalCents ?? 0;
  // The whole life of the account in four figures that add up to what is left in it.
  const paidIn = category("reserve_funding") + category("capital_call");
  const moneyIn = group("racing_income") + category("sale_proceeds") + category("insurance_proceeds");
  const bills = group("race_costs") + group("upkeep") + group("administration");
  const paidOut = -category("distribution");
  const latest = books.entries.slice(0, 6);

  return (
    <div className="space-y-12">
      {woundUp && offering.windUp && (
        <Notice tone="info" title={`${WIND_UP_REASONS[offering.windUp.reason]}, ${formatDate(offering.windUp.effectiveOn)}`}>
          {offering.windUp.note && <p className="prose-plain">{offering.windUp.note}</p>}
          <p className="mt-2">The partnership has ended and the books are closed. Everything below is the permanent record.</p>
        </Notice>
      )}

      {woundUp ? (
        <div className="grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Paid in by the owners" value={usd2(paidIn)} hint="At closing and when asked for more" />
          <Stat label="Purses and other money in" value={usd2(moneyIn)} hint="Sale and insurance money included" tone="turf" />
          <Stat label="Race costs and bills" value={usd2(bills)} tone={bills < 0 ? "cherry" : undefined} />
          <Stat label="Paid out to the owners" value={usd2(paidOut)} hint={`Left in the account: ${usd2(books.balanceCents)}`} />
        </div>
      ) : (
        <div className="grid gap-x-8 gap-y-6 sm:grid-cols-3">
          <Stat label="In the account" value={usd2(books.balanceCents)} tone={books.balanceCents < 0 ? "cherry" : "turf"} />
          <Stat
            label="Spending a month"
            value={usd0(spend.cents)}
            hint={spend.measured ? "Average of recent full months" : "The listing's estimate, until a full month is on the books"}
          />
          <Stat label="That covers" value={runway(books.balanceCents, spend.cents)} hint="At that rate, if no purse money comes in" />
        </div>
      )}

      {!woundUp && (
        <Panel title="Waiting on you">
          {items.length === 0 ? (
            <p className="text-ink-soft">Nothing needs your attention.</p>
          ) : (
            <ul className="space-y-3">
              {items.map((item) => (
                <li key={item.key}>
                  <Notice tone={item.tone} title={item.title}>
                    <p>{item.body}</p>
                    <button
                      type="button"
                      onClick={() => goTo(item.tab)}
                      className="mt-1.5 inline-flex cursor-pointer items-center gap-1 font-semibold underline underline-offset-2"
                    >
                      {item.action} <ArrowRight className="size-3.5" aria-hidden />
                    </button>
                  </Notice>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-6 flex flex-wrap gap-3">
            <Button onClick={() => goTo("races", "record")}>Record a race result</Button>
            <Button variant="secondary" onClick={() => goTo("books", "add")}>
              Add a bill or income
            </Button>
            <Button variant="secondary" onClick={() => goTo("updates")}>
              Post an update
            </Button>
          </div>
        </Panel>
      )}

      <div className="grid items-start gap-x-10 gap-y-10 lg:grid-cols-2">
        <div>
          <h2 className="mb-4 text-2xl leading-tight font-semibold">Since closing, by category</h2>
          <CategoryTotals totals={books.totalsByCategory} />
        </div>
        {offering.closingStatement && (
          <ClosingSlip
            statement={offering.closingStatement}
            unitPriceCents={offering.unitPriceCents}
            setupCostsCents={offering.terms.setupCostsCents}
          />
        )}
      </div>

      <div>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="text-2xl leading-tight font-semibold">Latest entries</h2>
          <button type="button" onClick={() => goTo("books")} className="cursor-pointer text-sm font-semibold text-turf hover:underline">
            See the whole ledger ({books.entries.length.toLocaleString("en-US")} entries)
          </button>
        </div>
        <LedgerList entries={latest} balanceCents={books.balanceCents} />
        <WideOnly>
          <LedgerTable entries={latest} balanceCents={books.balanceCents} />
        </WideOnly>
      </div>
    </div>
  );
}
