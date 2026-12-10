import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ArrowLeft, Printer } from "lucide-react";
import { Link, useParams } from "react-router";
import {
  LEDGER_CATEGORIES,
  type LedgerCategory,
  type LedgerGroup,
  type PortfolioDto,
  type StatementDto,
} from "@sodapop/shared";
import { LedgerTable, RaceTable } from "../components/books.tsx";
import { OfferingStatusBadge, StableLine } from "../components/horse.tsx";
import { Page, useTitle } from "../components/Layout.tsx";
import { PrintStyles } from "../components/member/PrintStyles.tsx";
import { ShareTotals } from "../components/member/ShareTotals.tsx";
import { Receipt, ReceiptLine, ReceiptRule, ReceiptTotal } from "../components/Receipt.tsx";
import { Badge, Button, ErrorNotice, LinkButton, Notice, PageLoading } from "../components/ui.tsx";
import { api, ApiError } from "../lib/api.ts";
import { calendarDateOf, count, describeHorse, formatDate, percentOfHorse, plural, todayIso, usd2 } from "../lib/format.ts";
import { useSession } from "../lib/session.tsx";
import { NotFound } from "./NotFound.tsx";

function Section({ id, title, intro, children }: { id: string; title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="border-t border-rule pt-8">
      <h2 id={id} className="text-2xl leading-tight font-semibold sm:text-3xl">
        {title}
      </h2>
      {intro && <p className="mt-2 max-w-2xl leading-relaxed text-ink-soft">{intro}</p>}
      <div className="mt-6">{children}</div>
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-semibold tracking-wide text-ink-faint uppercase">{label}</dt>
      <dd className="mt-1">{children}</dd>
    </div>
  );
}

/** The owner's share of the horse's books, group by group, adding up to their part of the balance. */
function ShareOfAccount({ statement }: { statement: StatementDto }) {
  const sum = (keep: (category: LedgerCategory) => boolean) =>
    statement.lines.filter((line) => keep(line.category)).reduce((total, line) => total + line.shareCents, 0);
  const group = (name: LedgerGroup) => sum((category) => LEDGER_CATEGORIES[category].group === name);
  const only = (...categories: LedgerCategory[]) => sum((category) => categories.includes(category));

  const lines: { label: string; detail?: string; cents: number; always?: boolean }[] = [
    { label: "Paid in at closing", detail: "The operating reserve and setup money", cents: only("reserve_funding"), always: true },
    { label: "Owners' contributions since", detail: "Capital calls paid in", cents: only("capital_call") },
    { label: "Purses and other racing income", cents: group("racing_income"), always: true },
    { label: "Race costs", detail: "Jockey, trainer, barn staff and track", cents: group("race_costs") },
    { label: "Upkeep", detail: "Training, vet, farrier, transport, insurance", cents: group("upkeep"), always: true },
    { label: "Administration", detail: "Management, servicing fee, legal and accounting", cents: group("administration") },
    { label: "Sale, claim or insurance money", cents: only("sale_proceeds", "insurance_proceeds") },
    { label: "Payouts to owners", cents: only("distribution") },
  ];
  const listed = lines.reduce((total, line) => total + line.cents, 0);
  // Each line is rounded to the cent on its own, so the lines can miss the true share by a cent or two.
  const rounding = statement.shareOfBalanceCents - listed;

  return (
    <Receipt
      title="Your part of the account"
      subtitle={`${percentOfHorse(statement.percent)} of every line in the horse's books`}
      className="print:break-inside-avoid"
    >
      {lines
        .filter((line) => line.always || line.cents !== 0)
        .map((line) => (
          <ReceiptLine key={line.label} label={line.label} detail={line.detail} amountCents={line.cents} />
        ))}
      {rounding !== 0 && <ReceiptLine label="Rounding" amountCents={rounding} muted />}
      <ReceiptTotal
        label="Your part of what is in the account"
        amountCents={statement.shareOfBalanceCents}
        tone={statement.shareOfBalanceCents > 0 ? "turf" : undefined}
        detail={
          statement.offering.status === "wound_up"
            ? "The account was paid out to the owners and closed."
            : `The whole account holds ${usd2(statement.balanceCents)}. It is kept to pay the horse's bills and is paid out only when the stable declares a payout.`
        }
      />
    </Receipt>
  );
}

/** Money that has actually moved between this owner and the horse. */
function MoneyMoved({ statement, paidInCents }: { statement: StatementDto; paidInCents: number | null }) {
  const total = (lines: { amountCents: number; status: string }[], status: string) =>
    lines.filter((line) => line.status === status).reduce((sum, line) => sum + line.amountCents, 0);
  const received = total(statement.distributions, "paid");
  const pending = total(statement.distributions, "pending");
  const contributed = total(statement.capitalCalls, "paid");
  const due = total(statement.capitalCalls, "due");
  const ended = statement.offering.status === "wound_up";
  const opened = statement.offering.closedAt !== null;

  return (
    <Receipt
      title="Between you and the horse"
      subtitle="Money that has changed hands"
      className="print:break-inside-avoid"
      footer={
        pending > 0 || due > 0 ? (
          <>
            {pending > 0 && <p>A payout of {usd2(pending)} has been declared for you and not yet sent.</p>}
            {due > 0 && (
              <p className="font-medium text-cherry-deep">A capital call of {usd2(due)} is due from you. It is not counted above.</p>
            )}
          </>
        ) : undefined
      }
    >
      {paidInCents === null ? (
        <ReceiptLine label="Paid for your shares" value="–" detail="Could not be loaded just now" muted />
      ) : paidInCents > 0 ? (
        <ReceiptLine
          label="Paid for your shares"
          detail={`${plural(statement.units, "share")}. Part paid the stable for the horse; the rest went into the account.`}
          amountCents={-paidInCents}
        />
      ) : (
        <ReceiptLine label="Paid for your shares" detail="Kept by your stable when the offering closed" value="–" />
      )}
      {contributed > 0 && <ReceiptLine label="Paid on capital calls" amountCents={-contributed} />}
      <ReceiptRule />
      <ReceiptLine label="Payouts received" amountCents={received} />
      {paidInCents !== null && (
        <ReceiptTotal
          label={ended ? "Net at the end" : "Net so far"}
          amountCents={received - paidInCents - contributed}
          detail={
            ended
              ? "What came back, less what you paid in. The partnership has ended, so this is the final figure."
              : opened
                ? "What has come back, less what you have paid in. Your part of the account is still held for the horse."
                : "What has come back, less what you have paid in."
          }
        />
      )}
    </Receipt>
  );
}

function Payouts({ statement }: { statement: StatementDto }) {
  if (statement.distributions.length === 0) {
    return <p className="text-ink-soft">No payout has been declared yet.</p>;
  }
  return (
    <ul className="max-w-3xl border-t border-ink/70">
      {statement.distributions.map((line) => (
        <li key={line.id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 border-b border-rule-soft py-3 print:break-inside-avoid">
          <div className="min-w-0 basis-64 grow">
            <p className="font-medium">{line.memo || "Payout to owners"}</p>
            <p className="mt-0.5 text-sm text-ink-faint">Declared {formatDate(line.declaredOn)}</p>
          </div>
          <div className="flex items-center gap-3">
            {line.status === "paid" ? <Badge tone="turf">Sent to you</Badge> : <Badge tone="gold">Declared, not yet sent</Badge>}
            <span className="figure min-w-24 text-right text-lg font-medium text-turf">{usd2(line.amountCents)}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function CapitalCalls({ statement }: { statement: StatementDto }) {
  if (statement.capitalCalls.length === 0) {
    return <p className="text-ink-soft">The stable has not asked the owners for more money.</p>;
  }
  return (
    <ul className="max-w-3xl border-t border-ink/70">
      {statement.capitalCalls.map((line) => (
        <li key={line.id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 border-b border-rule-soft py-3 print:break-inside-avoid">
          <div className="min-w-0 basis-64 grow">
            <p className="font-medium">{line.purpose}</p>
            <p className="mt-0.5 text-sm text-ink-faint">
              Called {formatDate(line.calledOn)} · due {formatDate(line.dueOn)}
            </p>
          </div>
          <div className="flex items-center gap-3">
            {line.status === "due" && <Badge tone="cherry">Due from you</Badge>}
            {line.status === "paid" && <Badge tone="turf">Paid</Badge>}
            {line.status === "waived" && <Badge>Waived by the stable</Badge>}
            <span className="figure min-w-24 text-right text-lg font-medium">{usd2(line.amountCents)}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function Statement() {
  const { offeringId = "" } = useParams();
  const { user } = useSession();
  const query = useQuery({
    queryKey: ["statement", offeringId],
    queryFn: () => api.get<StatementDto>(`/portfolio/${offeringId}/statement`),
  });
  // What the member paid for the shares is part of their portfolio, not of the horse's books.
  const portfolio = useQuery({ queryKey: ["portfolio"], queryFn: () => api.get<PortfolioDto>("/portfolio") });
  const statement = query.data;
  useTitle(statement ? `${statement.offering.horse.name}: my statement` : "My statement");

  if (query.isPending || (query.isSuccess && portfolio.isPending)) return <PageLoading />;
  if (query.error instanceof ApiError && query.error.status === 404) return <NotFound what="That statement" />;
  if (!statement) {
    const notAnOwner = query.error instanceof ApiError && query.error.status === 403;
    return (
      <Page narrow>
        {notAnOwner ? (
          <Notice tone="info" title="Statements are for owners">
            You do not own shares in this horse, so there is no statement for you here.
          </Notice>
        ) : (
          <ErrorNotice error={query.error} />
        )}
        <div className="mt-6">
          <LinkButton to="/portfolio" variant="secondary">
            Back to my shares
          </LinkButton>
        </div>
      </Page>
    );
  }

  const { offering } = statement;
  const { horse, stable } = offering;
  const holding = portfolio.data?.holdings.find((entry) => entry.offering.id === offering.id);
  const paidInCents = holding ? holding.paidInCents : null;
  const opened = offering.closedAt !== null;

  return (
    <Page className="print:py-0">
      <PrintStyles />
      <Link to="/portfolio" className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-soft hover:text-ink print:hidden">
        <ArrowLeft className="size-4" aria-hidden /> My shares
      </Link>

      {/* --- letterhead ------------------------------------------------------------ */}
      <header className="sheet mt-5 p-6 sm:p-8 print:mt-0 print:border-0 print:bg-transparent print:p-0 print:shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
          <div>
            <p className="eyebrow text-cherry">Owner's statement</p>
            <h1 className="mt-2 text-4xl leading-[1.05] font-semibold sm:text-5xl">{horse.name}</h1>
            <p className="mt-2 text-lg text-ink-soft">
              {describeHorse(horse)}, trained by {horse.trainerName}
            </p>
          </div>
          <div className="flex flex-wrap gap-3 print:hidden">
            <LinkButton to={`/horses/${horse.slug}`} variant="secondary">
              Horse page
            </LinkButton>
            <Button variant="secondary" onClick={() => window.print()}>
              <Printer className="size-4" aria-hidden /> Print
            </Button>
          </div>
        </div>
        <dl className="mt-6 grid gap-x-8 gap-y-4 border-t border-dashed border-rule pt-5 sm:grid-cols-2 lg:grid-cols-4">
          <Fact label="Owner">{user?.fullName ?? "–"}</Fact>
          <Fact label="Shares">
            <span className="figure">
              {count(statement.units)} of {count(offering.unitsTotal)}
            </span>
            <span className="text-ink-soft"> · {percentOfHorse(statement.percent)} of the horse</span>
          </Fact>
          <Fact label="Account opened">{opened && offering.closedAt ? formatDate(calendarDateOf(offering.closedAt)) : "Not yet"}</Fact>
          <Fact label="Statement as of">{formatDate(todayIso())}</Fact>
        </dl>
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
          <OfferingStatusBadge status={offering.status} />
          <span className="flex items-center gap-2 text-sm text-ink-faint">
            Managed by <StableLine stable={stable} className="text-ink" />
          </span>
        </div>
      </header>

      {!opened && (
        <Notice tone="info" className="mt-6" title="The horse's account has not opened yet">
          Your payment for {plural(statement.units, "share")} has been recorded and the shares are yours. The offering is still
          open; the books start on the day it closes, and this statement fills in from then.
        </Notice>
      )}
      {offering.status === "wound_up" && (
        <Notice tone="info" className="mt-6" title="This partnership has ended">
          The account was paid out to the owners and closed. Everything that happened is below.
        </Notice>
      )}

      <div className="mt-10 grid items-start gap-x-10 gap-y-8 lg:grid-cols-2">
        {opened && <ShareOfAccount statement={statement} />}
        <MoneyMoved statement={statement} paidInCents={paidInCents} />
      </div>

      {opened && (
        <div className="mt-12 space-y-12">
          <Section
            id="by-category"
            title="The horse's books, and your share"
            intro={`Each line shows the figure for the whole horse, then your ${percentOfHorse(statement.percent)} of it.`}
          >
            <ShareTotals lines={statement.lines} shareLabel={`Your ${percentOfHorse(statement.percent)}`} />
          </Section>

          <Section id="payouts" title="Payouts to you" intro="Cash the stable has declared for the owners, split by shares.">
            <Payouts statement={statement} />
          </Section>

          <Section
            id="calls"
            title="Capital calls"
            intro="When the account runs low, the stable can ask every owner for their part of a top-up."
          >
            <CapitalCalls statement={statement} />
          </Section>

          <Section id="races" title="Race record" intro="Every start since the account opened. Open a deduction to see who was paid.">
            {statement.races.length > 0 ? (
              <RaceTable races={statement.races} />
            ) : (
              <p className="text-ink-soft">No races have been recorded yet.</p>
            )}
          </Section>

          <Section
            id="ledger"
            title="Every entry in the account"
            intro={`${plural(statement.entries.length, "entry", "entries")}, newest first. The balance column is the whole account, not your share.`}
          >
            {statement.entries.length > 0 ? (
              <LedgerTable entries={statement.entries} balanceCents={statement.balanceCents} />
            ) : (
              <p className="text-ink-soft">Nothing has been posted yet.</p>
            )}
          </Section>
        </div>
      )}

      <p className="mt-12 border-t border-rule pt-5 text-sm leading-relaxed text-ink-faint">
        Your share of each figure is rounded to the cent. This statement is a record of the horse's account as the managing
        stable has kept it. It is not tax advice.
      </p>
    </Page>
  );
}
