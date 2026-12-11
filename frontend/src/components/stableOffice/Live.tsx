/**
 * While the stable's shares are on offer: how many are taken and paid for,
 * the reservations with the buttons that record money arriving or going back,
 * and closing the offering.
 */

import { useState } from "react";
import {
  closeStableFund,
  formatFraction,
  INVESTOR_ELIGIBILITY,
  paymentReferenceSchema,
  SECURITIES_PATHS,
  type PaymentReferenceInput,
  type StableFundClosing,
  type StableFundDto,
  type StableFundTerms,
  type StableFundTermsDto,
  type StableReservationDto,
} from "@sodapop/shared";
import { api, fieldErrors } from "../../lib/api.ts";
import { count, daysUntil, formatDate, pct, plural, usd, usd0, usd2 } from "../../lib/format.ts";
import { useSave, useSession } from "../../lib/session.tsx";
import { attempt } from "../economics.tsx";
import { ProgressBar } from "../horse.tsx";
import {
  check,
  ConfirmDialog,
  describePayment,
  DialogActions,
  EMPTY_PAYMENT,
  Panel,
  PaymentFields,
  paymentInput,
  StackedList,
  WideOnly,
  type PaymentValue,
} from "../manage/shared.tsx";
import { ReceiptLine } from "../Receipt.tsx";
import { TermsSlip } from "../stableShares.tsx";
import {
  Badge,
  Button,
  Checkbox,
  cx,
  Dialog,
  EmptyState,
  ErrorNotice,
  Notice,
  Stat,
  TableScroll,
  TD,
  TD_NUM,
  TextAreaField,
  TH,
  TH_NUM,
  useHoldDialogOpen,
  type Tone,
} from "../ui.tsx";
import { HoldOpen, type FundSectionProps } from "./parts.tsx";
import { WithdrawFund } from "./Withdraw.tsx";

const STATUS_BADGE: Record<StableReservationDto["status"], { label: string; tone: Tone }> = {
  reserved: { label: "Awaiting payment", tone: "gold" },
  funded: { label: "Paid", tone: "turf" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  refunded: { label: "Refunded", tone: "neutral" },
};

/** The terms the shared engine works from. */
export function engineTermsOf(terms: StableFundTermsDto): StableFundTerms {
  return {
    unitsTotal: terms.unitsTotal,
    unitsRetained: terms.unitsRetained,
    unitPriceCents: terms.unitPriceCents,
    feeBps: terms.feeBps,
    minUnitsToClose: terms.minUnitsToClose,
    maxUnitsPerMember: terms.maxUnitsPerMember,
  };
}

function totalOf(reservations: readonly StableReservationDto[]): number {
  return reservations.reduce((sum, reservation) => sum + reservation.totalCents, 0);
}

/** How SodaPop approved the shares to be offered, in a sentence. */
export function offeredUnder(fund: StableFundDto): string {
  return `SodaPop approved these shares to be offered under ${SECURITIES_PATHS[fund.securitiesPath]}. ${INVESTOR_ELIGIBILITY[fund.investorEligibility]}.`;
}

// --- progress ---------------------------------------------------------------------

export function LiveProgress({ office, onGoToClose }: { office: FundSectionProps["office"]; onGoToClose: () => void }) {
  const { fund, reservations } = office;
  const { terms } = fund;
  const unpaidUnits = fund.unitsTaken - fund.unitsFunded;
  const onOffer = Math.max(terms.unitsOffered - fund.unitsTaken, 0);
  const shortOfMinimum = Math.max(terms.minUnitsToClose - fund.unitsFunded, 0);
  const closesIn = terms.closesOn ? daysUntil(terms.closesOn) : null;

  return (
    <div className="space-y-5">
      <div className="sheet p-5 sm:p-6">
        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label="Paid for"
            value={plural(fund.unitsFunded, "share")}
            hint={usd0(totalOf(reservations.filter((reservation) => reservation.status === "funded")))}
            tone="turf"
          />
          <Stat
            label="Reserved, not yet paid"
            value={plural(unpaidUnits, "share")}
            hint={usd0(totalOf(reservations.filter((reservation) => reservation.status === "reserved")))}
          />
          <Stat label="Still on offer" value={plural(onOffer, "share")} hint={`of ${count(terms.unitsOffered)} offered`} />
          <Stat
            label="Needed to close"
            value={terms.minUnitsToClose > 0 ? plural(terms.minUnitsToClose, "share") : "No minimum"}
            hint={terms.minUnitsToClose > 0 ? (shortOfMinimum > 0 ? `${count(shortOfMinimum)} more to be paid for` : "Reached") : "Paid shares only are counted"}
          />
        </div>
        <ProgressBar taken={fund.unitsTaken} funded={fund.unitsFunded} total={terms.unitsOffered} className="mt-6" />
        <p className="mt-2 flex flex-wrap justify-between gap-x-6 gap-y-1 text-sm text-ink-faint">
          <span>
            {count(fund.unitsTaken)} of {count(terms.unitsOffered)} shares taken at {usd(terms.unitPriceCents)} a share
          </span>
          {terms.closesOn && closesIn !== null && (
            <span>
              {closesIn < 0
                ? `Reservations ended ${formatDate(terms.closesOn)}`
                : closesIn === 0
                  ? "Reservations end today"
                  : `Reservations end ${formatDate(terms.closesOn)} (${plural(closesIn, "day")} left)`}
            </span>
          )}
        </p>
        <p className="mt-4 text-sm leading-relaxed text-ink-soft">{offeredUnder(fund)}</p>
      </div>

      {closesIn !== null && closesIn < 0 && (
        <Notice tone="warning" title="The closing date has passed">
          Members can no longer reserve. Record the last payments, then close the offering or withdraw it.{" "}
          <button type="button" className="cursor-pointer font-semibold underline" onClick={onGoToClose}>
            Go to closing
          </button>
        </Notice>
      )}
    </div>
  );
}

// --- reservations -------------------------------------------------------------------

function ReservationSummary({ reservation, unitPriceCents }: { reservation: StableReservationDto; unitPriceCents: number }) {
  return (
    <div className="rounded-md bg-paper px-4 py-3">
      <ReceiptLine
        label={`${plural(reservation.units, "share")} for ${reservation.name}`}
        detail={`At ${usd(unitPriceCents)} a share`}
        amountCents={reservation.totalCents}
        strong
      />
    </div>
  );
}

/** What the server checks before it records a payment, said before the stable tries. */
function fundingChecks(fund: StableFundDto, name: string, identityRequired: boolean): string[] {
  const checks: string[] = [];
  if (identityRequired) checks.push(`SodaPop must have verified ${name}'s identity.`);
  if (fund.investorEligibility === "accredited_only") {
    checks.push(
      fund.securitiesPath === "reg_d_506c"
        ? `These shares are for accredited investors only, the law's term for people above a set income or net worth, and SodaPop must have verified that ${name} is one.`
        : `These shares are for accredited investors only, the law's term for people above a set income or net worth, and ${name} must have confirmed that they qualify.`,
    );
  }
  return checks;
}

function RecordPayment({
  reservation,
  fund,
  onClose,
  onDone,
}: {
  reservation: StableReservationDto;
  fund: StableFundDto;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { platform } = useSession();
  const [payment, setPayment] = useState<PaymentValue>(EMPTY_PAYMENT);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const save = useSave((input: PaymentReferenceInput) => api.post(`/manage/stable-reservations/${reservation.id}/fund`, input));
  useHoldDialogOpen(save.isPending);
  const checks = fundingChecks(fund, reservation.name, platform.requireKycToFund);

  function submit() {
    const checked = check(paymentReferenceSchema, paymentInput(payment));
    if (checked.fields) {
      setProblems(checked.fields);
      return;
    }
    setProblems({});
    save.mutate(checked.value, {
      onSuccess: () =>
        onDone(
          `Payment recorded. ${plural(reservation.units, "share")} for ${reservation.name} now ${reservation.units === 1 ? "counts" : "count"} toward closing.`,
        ),
    });
  }

  return (
    <>
      <ReservationSummary reservation={reservation} unitPriceCents={fund.terms.unitPriceCents} />
      <p className="mt-4 leading-relaxed text-ink-soft">
        Record this only once <span className="figure text-ink">{usd2(reservation.totalCents)}</span> has arrived in the stable's account.
        SodaPop does not collect the money for you.
      </p>
      <p className="mt-2 leading-relaxed text-ink-soft">
        From then on the reservation can no longer be cancelled, only refunded by you. The shares count toward closing, and {reservation.name}{" "}
        becomes an owner of the stable when the offering closes.
      </p>
      {checks.length > 0 && (
        <div className="mt-3 text-sm leading-relaxed text-ink-soft">
          <p>SodaPop records the payment only if:</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {checks.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-5">
        <PaymentFields value={payment} onChange={setPayment} direction="in" errors={{ ...problems, ...fieldErrors(save.error) }} />
      </div>
      <ErrorNotice error={save.error} className="mt-4" />
      <DialogActions>
        <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
          Not yet
        </Button>
        <Button busy={save.isPending} onClick={submit}>
          Record {usd2(reservation.totalCents)} as received
        </Button>
      </DialogActions>
    </>
  );
}

function ReasonedAction({
  reservation,
  kind,
  onClose,
  onDone,
}: {
  reservation: StableReservationDto;
  kind: "refund" | "cancel";
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [reason, setReason] = useState("");
  const save = useSave((input: { reason: string | null }) =>
    api.post(kind === "refund" ? `/manage/stable-reservations/${reservation.id}/refund` : `/stable-reservations/${reservation.id}/cancel`, input),
  );
  const { name } = reservation;
  const shares = plural(reservation.units, "share");
  const backOnOffer = `${shares} ${reservation.units === 1 ? "is" : "are"} back on offer`;

  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={kind === "refund" ? `Refund ${name}?` : `Cancel ${name}'s reservation?`}
      confirmLabel={kind === "refund" ? `Record the refund of ${usd2(reservation.totalCents)}` : "Cancel the reservation"}
      danger
      busy={save.isPending}
      error={save.error}
      onConfirm={() =>
        save.mutate(
          { reason: reason.trim() || null },
          {
            onSuccess: () =>
              onDone(kind === "refund" ? `Refund recorded. ${backOnOffer}.` : `Reservation cancelled. ${backOnOffer}.`),
          },
        )
      }
    >
      <HoldOpen saving={save.isPending} />
      {kind === "refund" ? (
        <>
          <p>
            Send <span className="figure text-ink">{usd2(reservation.totalCents)}</span> back to {name} first. SodaPop records the refund; it
            does not move the money.
          </p>
          <p>
            {reservation.units === 1 ? "The share goes back on offer and stops" : `The ${shares} go back on offer and stop`} counting toward
            closing. This cannot be undone: to come back in, {name} would reserve again.
          </p>
        </>
      ) : (
        <p>
          Nothing has been paid on this reservation, so there is nothing to send back.{" "}
          {reservation.units === 1 ? "The share goes back on offer" : `The ${shares} go back on offer`} and {name} sees the reservation as
          cancelled. This cannot be undone.
        </p>
      )}
      <TextAreaField label="Reason" optional rows={2} value={reason} onChange={setReason} maxLength={300} hint="Kept with the reservation's record." />
    </ConfirmDialog>
  );
}

/** Where the reservation stands, in a few words. */
function whenText(reservation: StableReservationDto): string {
  switch (reservation.status) {
    case "funded":
      return reservation.fundedAt ? `Paid ${formatDate(reservation.fundedAt)}` : "Paid";
    case "reserved":
      return `Reserved ${formatDate(reservation.createdAt)}`;
    case "cancelled":
      return reservation.cancelledReason ? `Cancelled: ${reservation.cancelledReason}` : "Cancelled";
    case "refunded":
      return reservation.cancelledReason ? `Refunded: ${reservation.cancelledReason}` : "Refunded";
  }
}

interface RowHandlers {
  onPay?: (reservation: StableReservationDto) => void;
  onRefund?: (reservation: StableReservationDto) => void;
  onCancel?: (reservation: StableReservationDto) => void;
}

/** The buttons the server will accept for this reservation, or nothing. */
function rowButtons(reservation: StableReservationDto, { onPay, onRefund, onCancel }: RowHandlers) {
  if (reservation.status === "reserved" && (onPay || onCancel)) {
    return (
      <>
        {onPay && (
          <Button size="sm" onClick={() => onPay(reservation)} aria-label={`Record payment from ${reservation.name}`}>
            Record payment
          </Button>
        )}
        {onCancel && (
          <Button size="sm" variant="danger" onClick={() => onCancel(reservation)} aria-label={`Cancel the reservation of ${reservation.name}`}>
            Cancel
          </Button>
        )}
      </>
    );
  }
  if (reservation.status === "funded" && onRefund) {
    return (
      <Button size="sm" variant="danger" onClick={() => onRefund(reservation)} aria-label={`Refund ${reservation.name}`}>
        Refund
      </Button>
    );
  }
  return null;
}

function ReservationRows({
  reservations,
  unitsTotal,
  ...handlers
}: { reservations: StableReservationDto[]; unitsTotal: number } & RowHandlers) {
  const actions = Boolean(handlers.onPay || handlers.onRefund || handlers.onCancel);
  const part = (reservation: StableReservationDto) => `${formatFraction(reservation.units / unitsTotal)} of the stable`;
  const reference = (reservation: StableReservationDto) =>
    reservation.status === "funded" ? describePayment(reservation.paymentReference) : null;

  return (
    <>
      <StackedList until="lg">
        {reservations.map((reservation) => {
          const badge = STATUS_BADGE[reservation.status];
          const buttons = rowButtons(reservation, handlers);
          const paidBy = reference(reservation);
          return (
            <li key={reservation.id} className="py-4">
              <div className="flex items-baseline justify-between gap-4">
                <p className="min-w-0 font-semibold">{reservation.name}</p>
                <p className="figure shrink-0 font-medium">{usd2(reservation.totalCents)}</p>
              </div>
              <p className="text-xs break-all text-ink-faint">{reservation.email}</p>
              <p className="mt-1 text-sm text-ink-soft">
                {plural(reservation.units, "share")}, {part(reservation)}
              </p>
              <div className="mt-2">
                <Badge tone={badge.tone}>{badge.label}</Badge>
              </div>
              <p className="mt-1.5 text-xs text-ink-faint">
                {whenText(reservation)}
                {paidBy ? ` · ${paidBy}` : ""}
              </p>
              {buttons && <div className="mt-3 flex flex-wrap gap-2">{buttons}</div>}
            </li>
          );
        })}
      </StackedList>
      <WideOnly from="lg">
        <TableScroll label="Reservations">
          <table className="w-full min-w-[720px] border-collapse">
            <thead>
              <tr>
                <th className={TH}>Member</th>
                <th className={TH_NUM}>Shares</th>
                <th className={TH_NUM}>Amount</th>
                <th className={TH}>Status</th>
                {actions && (
                  <th className={TH}>
                    <span className="sr-only">What you can do</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {reservations.map((reservation) => {
                const badge = STATUS_BADGE[reservation.status];
                const paidBy = reference(reservation);
                return (
                  <tr key={reservation.id}>
                    <td className={TD}>
                      <p className="font-semibold">{reservation.name}</p>
                      <p className="text-xs text-ink-faint">{reservation.email}</p>
                    </td>
                    <td className={TD_NUM}>
                      {count(reservation.units)}
                      <span className="block text-xs text-ink-faint">{part(reservation)}</span>
                    </td>
                    <td className={TD_NUM}>{usd2(reservation.totalCents)}</td>
                    <td className={TD}>
                      <Badge tone={badge.tone}>{badge.label}</Badge>
                      <p className="mt-1 text-xs text-ink-faint">{whenText(reservation)}</p>
                      {paidBy && <p className="text-xs text-ink-faint">{paidBy}</p>}
                    </td>
                    {actions && (
                      <td className={cx(TD, "text-right whitespace-nowrap")}>
                        <div className="flex justify-end gap-2">{rowButtons(reservation, handlers)}</div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScroll>
      </WideOnly>
    </>
  );
}

export function LiveReservations({ office, notify }: FundSectionProps) {
  const { fund, reservations } = office;
  const [paying, setPaying] = useState<StableReservationDto | null>(null);
  const [undoing, setUndoing] = useState<{ reservation: StableReservationDto; kind: "refund" | "cancel" } | null>(null);

  const current = reservations.filter((reservation) => reservation.status === "reserved" || reservation.status === "funded");
  const past = reservations.filter((reservation) => reservation.status === "cancelled" || reservation.status === "refunded");
  const done = (message: string) => {
    setPaying(null);
    setUndoing(null);
    notify(message);
  };

  return (
    <div className="space-y-10">
      <Panel
        title="Reservations"
        intro="A reservation holds shares in the stable for a member. Members pay the stable directly, using the instructions you send them. Record each payment when it arrives: paid shares count toward closing, and the members who paid become owners of the stable when it closes."
      >
        {current.length === 0 ? (
          <EmptyState title="No reservations yet">
            When a member opens the invitation link and reserves shares in {fund.stable.name}, they appear here with what they owe.
          </EmptyState>
        ) : (
          <ReservationRows
            reservations={current}
            unitsTotal={fund.terms.unitsTotal}
            onPay={setPaying}
            onRefund={(reservation) => setUndoing({ reservation, kind: "refund" })}
            onCancel={(reservation) => setUndoing({ reservation, kind: "cancel" })}
          />
        )}
      </Panel>

      {past.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer text-sm font-semibold text-ink-soft hover:text-ink">
            Cancelled and refunded reservations ({count(past.length)})
          </summary>
          <div className="mt-4">
            <ReservationRows reservations={past} unitsTotal={fund.terms.unitsTotal} />
          </div>
        </details>
      )}

      <Dialog open={paying !== null} onClose={() => setPaying(null)} title="Record a payment">
        {paying && <RecordPayment reservation={paying} fund={fund} onClose={() => setPaying(null)} onDone={done} />}
      </Dialog>
      {undoing && <ReasonedAction reservation={undoing.reservation} kind={undoing.kind} onClose={() => setUndoing(null)} onDone={done} />}
    </div>
  );
}

/** Every reservation once the offering has closed, read only. */
export function ReservationHistory({ office }: { office: FundSectionProps["office"] }) {
  const { fund, reservations } = office;
  if (reservations.length === 0) return null;
  return <ReservationRows reservations={reservations} unitsTotal={fund.terms.unitsTotal} />;
}

// --- closing ------------------------------------------------------------------------

export function CloseOffering({ office, notify }: FundSectionProps) {
  const { fund, reservations } = office;
  const { terms } = fund;
  const [confirming, setConfirming] = useState(false);
  const [moneyIn, setMoneyIn] = useState(false);
  const close = useSave((_: void) => api.post<StableFundClosing>(`/manage/stable-shares/${fund.id}/close`));

  const paid = reservations.filter((reservation) => reservation.status === "funded");
  const payers = new Set(paid.map((reservation) => reservation.userId)).size;
  const unpaid = reservations.filter((reservation) => reservation.status === "reserved");
  const unpaidUnits = unpaid.reduce((sum, reservation) => sum + reservation.units, 0);
  const closing = attempt(() => closeStableFund(engineTermsOf(terms), fund.unitsFunded));

  const blockers: string[] = [];
  if (fund.unitsFunded < 1) {
    blockers.push("No shares have been paid for yet. Record members' payments under Reservations first, or withdraw the offering.");
  } else if (fund.unitsFunded < terms.minUnitsToClose) {
    blockers.push(
      `At least ${plural(terms.minUnitsToClose, "share")} must be paid for before this offering can close. ${count(fund.unitsFunded)} are paid so far, so ${count(terms.minUnitsToClose - fund.unitsFunded)} more are needed.`,
    );
  }
  const unsold = closing ? closing.unitsKeptByPrincipals - terms.unitsRetained : 0;

  const dismiss = () => {
    setConfirming(false);
    setMoneyIn(false);
    close.reset();
  };

  return (
    <div className="space-y-12">
      <Panel
        title="Close the offering"
        intro="Closing ends the sale. Members who have paid become owners of the stable, its principals keep every share that did not sell, and the stable's account opens with what members paid in. From then on every payout, bill and fee goes on that account, and its owners can read it."
      >
        {blockers.length > 0 && (
          <Notice tone="warning" title="Not ready to close" className="mb-6">
            <ul className="list-disc space-y-1 pl-4">
              {blockers.map((blocker) => (
                <li key={blocker}>{blocker}</li>
              ))}
            </ul>
          </Notice>
        )}

        <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-2">
          <div>
            <h3 className="text-lg font-semibold">If you closed today</h3>
            <ol className="mt-3 space-y-3 leading-relaxed text-ink-soft">
              <li>
                {fund.unitsFunded === 0 ? (
                  "No shares are paid for yet, so none would go to members."
                ) : (
                  <>
                    <strong className="text-ink">{plural(fund.unitsFunded, "share")}</strong> paid for {fund.unitsFunded === 1 ? "goes" : "go"} to{" "}
                    {plural(payers, "member")}: {formatFraction(fund.unitsFunded / terms.unitsTotal)} of the stable.
                  </>
                )}
              </li>
              <li>
                {unpaid.length > 0 ? (
                  <>
                    <strong className="text-ink">{plural(unpaid.length, "unpaid reservation")}</strong> ({plural(unpaidUnits, "share")}){" "}
                    {unpaid.length === 1 ? "lapses" : "lapse"}. {unpaid.length === 1 ? "That member sees" : "Those members see"} that the
                    offering closed before their payment arrived.
                  </>
                ) : (
                  "There are no unpaid reservations to lapse."
                )}
              </li>
              {closing && (
                <li>
                  The stable's principals keep <strong className="text-ink">{plural(closing.unitsKeptByPrincipals, "share")}</strong>: the{" "}
                  {count(terms.unitsRetained)} they kept back{unsold > 0 ? ` and ${count(unsold)} that did not sell` : ""}.
                </li>
              )}
              {closing && (
                <li>
                  The stable's account opens with <strong className="figure text-ink">{usd2(closing.paidInCents)}</strong>, what members
                  paid in.
                  {/* The monthly figure is a plain twelfth, to give an idea of what a month costs. */}
                  {closing.feeBps > 0 &&
                    ` The stable's fee of ${pct(closing.feeBps)} a year comes to ${usd2(closing.feeYearlyCents)} a year, ${usd2(closing.feeMonthlyCents)} a month, charged from that account a month at a time, once each month has ended.`}
                </li>
              )}
              <li>Closing cannot be undone, and shares once issued cannot be refunded here.</li>
            </ol>
            <Button className="mt-6" size="lg" disabled={blockers.length > 0 || !closing} onClick={() => setConfirming(true)}>
              Close the offering
            </Button>
          </div>

          {closing ? (
            <TermsSlip terms={terms} closing={closing} title="The terms at closing, as it stands" subtitle={`With ${plural(closing.unitsSold, "share")} paid for`} />
          ) : (
            <div className="rounded-lg border border-dashed border-rule px-6 py-10 text-center text-sm leading-relaxed text-ink-soft">
              The terms at closing appear here once enough shares have been paid for.
            </div>
          )}
        </div>
      </Panel>

      <WithdrawFund office={office} notify={notify} />

      <ConfirmDialog
        open={confirming}
        onClose={dismiss}
        title="Close the offering?"
        confirmLabel="Close the offering"
        danger
        disabled={!moneyIn}
        busy={close.isPending}
        error={close.error}
        onConfirm={() =>
          close.mutate(undefined, {
            onSuccess: (result) => {
              setConfirming(false);
              notify(
                `The offering is closed. ${plural(result.unitsSold, "share")} went to members, and the stable's account opened with ${usd2(result.paidInCents)}.`,
              );
            },
          })
        }
      >
        <HoldOpen saving={close.isPending} />
        {closing && (
          <ul className="list-disc space-y-1.5 pl-4">
            <li>
              {plural(closing.unitsSold, "share")} {closing.unitsSold === 1 ? "is" : "are"} issued to members for {usd2(closing.paidInCents)}.
            </li>
            <li>The stable's principals keep the other {plural(closing.unitsKeptByPrincipals, "share")}.</li>
            {unpaid.length > 0 && (
              <li>
                {plural(unpaid.length, "unpaid reservation")} ({plural(unpaidUnits, "share")}) {unpaid.length === 1 ? "lapses" : "lapse"}.
              </li>
            )}
            <li>The stable's account opens with {usd2(closing.paidInCents)}, and its owners can read it from then on.</li>
            <li>This cannot be undone.</li>
          </ul>
        )}
        <Checkbox checked={moneyIn} onChange={setMoneyIn}>
          <span className="text-ink">Every payment marked as paid has arrived in the stable's account.</span>
        </Checkbox>
      </ConfirmDialog>
    </div>
  );
}
