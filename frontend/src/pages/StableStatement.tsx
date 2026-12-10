/**
 * An owner's statement for their shares in a stable: their part of the
 * stable's account, of each horse it holds part of, and the money that has
 * moved between them and the stable.
 */

import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ArrowLeft, Printer } from "lucide-react";
import { Link, useParams } from "react-router";
import { formatFraction, formatShareCount, type StableShareStatementDto } from "@sodapop/shared";
import { OfferingStatusBadge } from "../components/horse.tsx";
import { Page, useTitle } from "../components/Layout.tsx";
import { PrintStyles } from "../components/member/PrintStyles.tsx";
import { Receipt, ReceiptLine, ReceiptRule, ReceiptTotal } from "../components/Receipt.tsx";
import { SilksIcon } from "../components/Silks.tsx";
import { StableAccountTable, StableAccountTotals, StableFundStatusBadge, TermsSlip } from "../components/stableShares.tsx";
import { Badge, Button, cx, ErrorNotice, LinkButton, PageLoading, TableScroll, TD, TD_NUM, TH, TH_NUM } from "../components/ui.tsx";
import { api, ApiError } from "../lib/api.ts";
import { calendarDateOf, count, formatDate, percentOfHorse, plural, todayIso, usd, usd2 } from "../lib/format.ts";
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

/** The whole account by category, then the owner's part of it. */
function ShareOfAccount({ statement }: { statement: StableShareStatementDto }) {
  return (
    <Receipt
      title="The stable's account"
      subtitle={`Everything in and out since the shares were issued. You own ${formatFraction(statement.fraction)} of it.`}
      className="print:break-inside-avoid"
    >
      <StableAccountTotals entries={statement.entries} />
      <ReceiptRule />
      <ReceiptLine label="The whole account holds" amountCents={statement.balanceCents} strong />
      <ReceiptTotal
        label={`Your ${formatFraction(statement.fraction)}`}
        amountCents={statement.myBalanceCents}
        tone={statement.myBalanceCents > 0 ? "turf" : undefined}
        detail="Held by the stable to buy horses and pay its part of their bills. It is paid out only when the stable declares a payout to its owners."
      />
    </Receipt>
  );
}

/** Money that has actually changed hands between this owner and the stable. */
function MoneyMoved({ statement }: { statement: StableShareStatementDto }) {
  const total = (lines: { amountCents: number; status: string }[], status: string) =>
    lines.filter((line) => line.status === status).reduce((sum, line) => sum + line.amountCents, 0);
  const priceCents = statement.fund.closing?.unitPriceCents ?? statement.fund.terms.unitPriceCents;
  const paidIn = statement.units * priceCents;
  const received = total(statement.payouts, "paid");
  const pending = total(statement.payouts, "pending");
  const contributed = total(statement.calls, "paid");
  const due = total(statement.calls, "due");
  return (
    <Receipt
      title="Between you and the stable"
      subtitle="Money that has changed hands"
      className="print:break-inside-avoid"
      footer={
        pending > 0 || due > 0 ? (
          <>
            {pending > 0 && <p>A payout of {usd2(pending)} has been declared for you and not yet sent.</p>}
            {due > 0 && <p className="font-medium text-cherry-deep">A call for {usd2(due)} is due from you. It is not counted above.</p>}
          </>
        ) : undefined
      }
    >
      <ReceiptLine label="Paid for your shares" detail={`${plural(statement.units, "share")} at ${usd(priceCents)}`} amountCents={-paidIn} />
      {contributed > 0 && <ReceiptLine label="Paid on calls for more money" amountCents={-contributed} />}
      <ReceiptRule />
      <ReceiptLine label="Payouts received" amountCents={received} />
      <ReceiptTotal
        label="Net so far"
        amountCents={received - paidIn - contributed}
        detail="What has come back, less what you have paid in. Your part of the stable's account and of its horses is still held by the stable."
      />
    </Receipt>
  );
}

function HorseParts({ statement }: { statement: StableShareStatementDto }) {
  if (statement.horses.length === 0) {
    return <p className="text-ink-soft">The stable holds no horse that is racing or on sale on SodaPop right now.</p>;
  }
  return (
    <TableScroll label="The stable's horses">
      <table className="w-full min-w-[720px] border-collapse">
        <thead>
          <tr>
            <th className={TH}>Horse</th>
            <th className={TH_NUM}>Your part</th>
            <th className={TH_NUM}>Its purses</th>
            <th className={TH_NUM}>Your part of them</th>
            <th className={TH_NUM}>Its bills</th>
            <th className={TH_NUM}>Your part of them</th>
          </tr>
        </thead>
        <tbody>
          {statement.horses.map((horse) => (
            <tr key={horse.offeringId}>
              <td className={TD}>
                <Link to={`/horses/${horse.slug}`} className="font-semibold hover:underline">
                  {horse.name}
                </Link>
                <div className="mt-1">
                  <OfferingStatusBadge status={horse.offeringStatus} />
                </div>
              </td>
              <td className={TD_NUM}>
                {formatShareCount(horse.shares)} of {count(horse.unitsTotal)} shares
                <span className="block text-xs text-ink-faint">
                  {horse.stableUnitsSettled ? "" : "up to "}
                  {percentOfHorse(horse.fraction * 100)} of the horse
                </span>
              </td>
              <td className={cx(TD_NUM, "text-turf")}>{usd2(horse.pursesSinceCents)}</td>
              <td className={cx(TD_NUM, "text-turf")}>{usd2(horse.myPursesCents)}</td>
              <td className={TD_NUM}>{usd2(horse.billsSinceCents)}</td>
              <td className={TD_NUM}>{usd2(horse.myBillsCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

function Payouts({ statement }: { statement: StableShareStatementDto }) {
  if (statement.payouts.length === 0) return <p className="text-ink-soft">The stable has not declared a payout to its owners yet.</p>;
  return (
    <ul className="max-w-3xl border-t border-ink/70">
      {statement.payouts.map((line) => (
        <li key={line.id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 border-b border-rule-soft py-3 print:break-inside-avoid">
          <div className="min-w-0 basis-64 grow">
            <p className="font-medium">{line.memo}</p>
            <p className="mt-0.5 text-sm text-ink-faint">Declared {formatDate(line.declaredOn)}</p>
          </div>
          <div className="flex items-center gap-3">
            {line.status === "paid" && <Badge tone="turf">Sent to you</Badge>}
            {line.status === "pending" && <Badge tone="gold">Declared, not yet sent</Badge>}
            {line.status === "cancelled" && <Badge>Cancelled</Badge>}
            <span className="figure min-w-24 text-right text-lg font-medium text-turf">{usd2(line.amountCents)}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Calls({ statement }: { statement: StableShareStatementDto }) {
  if (statement.calls.length === 0) return <p className="text-ink-soft">The stable has not asked its owners for more money.</p>;
  return (
    <ul className="max-w-3xl border-t border-ink/70">
      {statement.calls.map((line) => (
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
            {line.status === "cancelled" && <Badge>Cancelled</Badge>}
            <span className="figure min-w-24 text-right text-lg font-medium">{usd2(line.amountCents)}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function StableStatement() {
  const { fundId = "" } = useParams();
  const { user } = useSession();
  const query = useQuery({
    queryKey: ["stable-statement", fundId],
    queryFn: () => api.get<StableShareStatementDto>(`/portfolio/stables/${fundId}/statement`),
  });
  const statement = query.data;
  useTitle(statement ? `${statement.fund.stable.name}: my statement` : "My statement");

  if (query.isPending) return <PageLoading />;
  if (query.error instanceof ApiError && query.error.status === 404) return <NotFound what="That statement" />;
  if (!statement) {
    return (
      <Page narrow>
        <ErrorNotice error={query.error} />
        <div className="mt-6">
          <LinkButton to="/portfolio" variant="secondary">
            Back to my shares
          </LinkButton>
        </div>
      </Page>
    );
  }

  const { fund } = statement;
  const { stable } = fund;

  return (
    <Page className="print:py-0">
      <PrintStyles />
      <Link to="/portfolio" className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-soft hover:text-ink print:hidden">
        <ArrowLeft className="size-4" aria-hidden /> My shares
      </Link>

      <header className="sheet mt-5 p-6 sm:p-8 print:mt-0 print:border-0 print:bg-transparent print:p-0 print:shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
          <div className="flex items-center gap-5">
            <SilksIcon silks={stable.silks} className="h-20 w-auto shrink-0" title={`The silks of ${stable.name}`} />
            <div>
              <p className="eyebrow text-cherry">Owner's statement · shares in the stable</p>
              <h1 className="mt-2 text-4xl leading-[1.05] font-semibold sm:text-5xl">{stable.name}</h1>
            </div>
          </div>
          <div className="flex flex-wrap gap-3 print:hidden">
            <LinkButton to={`/stables/${stable.slug}/shares`} variant="secondary">
              The stable's terms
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
              {count(statement.units)} of {count(fund.terms.unitsTotal)}
            </span>
            <span className="text-ink-soft"> · {formatFraction(statement.fraction)} of the stable</span>
          </Fact>
          <Fact label="Shares issued">{fund.closedAt ? formatDate(calendarDateOf(fund.closedAt)) : "–"}</Fact>
          <Fact label="Statement as of">{formatDate(todayIso())}</Fact>
        </dl>
        <div className="mt-5">
          <StableFundStatusBadge status={fund.status} />
        </div>
      </header>

      <div className="mt-10 grid items-start gap-x-10 gap-y-8 lg:grid-cols-2">
        <ShareOfAccount statement={statement} />
        <MoneyMoved statement={statement} />
      </div>

      <div className="mt-12 space-y-12">
        <Section
          id="horses"
          title="Your part of each horse"
          intro="What your shares in the stable come to in each horse it holds part of, and your part of what each has won and spent since your shares were issued. A horse's purses and bills go through its own account first; the stable's part of what is left comes to the stable's account as payouts."
        >
          <HorseParts statement={statement} />
        </Section>

        <Section id="payouts" title="Payouts to you" intro="Money the stable has paid out to its owners, split by shares.">
          <Payouts statement={statement} />
        </Section>

        <Section
          id="calls"
          title="Calls for more money"
          intro="When the stable's account runs low, the stable can ask every owner, its principals included, for their part of a top-up."
        >
          <Calls statement={statement} />
        </Section>

        <Section
          id="account"
          title="Every entry in the stable's account"
          intro={`${plural(statement.entries.length, "entry", "entries")}, newest first. The balance column is the whole account, not your part.`}
        >
          <StableAccountTable entries={statement.entries} balanceCents={statement.balanceCents} />
        </Section>

        <Section id="terms" title="The terms you bought on">
          <div className="max-w-md">
            <TermsSlip terms={fund.terms} closing={fund.closing} />
          </div>
        </Section>
      </div>

      <p className="mt-12 border-t border-rule pt-5 text-sm leading-relaxed text-ink-faint">
        Your part of each figure is rounded to the cent, and your part of the account is rounded down. This statement is a record
        of the stable's account as the stable has kept it. It is not tax advice.
      </p>
    </Page>
  );
}
