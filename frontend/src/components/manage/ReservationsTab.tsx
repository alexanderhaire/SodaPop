/**
 * While shares are on offer: who has reserved, who has paid, and the buttons
 * that record money arriving or going back.
 */

import { useState } from "react";
import {
  ACCREDITATION_STATUSES,
  KYC_STATUSES,
  PAYMENT_METHODS,
  type OfferingDetailDto,
  type PaymentReferenceInput,
  type SubscriptionDto,
} from "@sodapop/shared";
import { api } from "../../lib/api.ts";
import { count, daysUntil, formatDate, percentOfHorse, plural, usd, usd0, usd2 } from "../../lib/format.ts";
import { useSave, useSession } from "../../lib/session.tsx";
import { ProgressBar } from "../horse.tsx";
import { ReceiptLine } from "../Receipt.tsx";
import { Badge, Button, cx, Dialog, EmptyState, ErrorNotice, Notice, Stat, TableScroll, TD, TD_NUM, TextAreaField, TH, TH_NUM, type Tone } from "../ui.tsx";
import {
  ConfirmDialog,
  DialogActions,
  EMPTY_PAYMENT,
  Panel,
  PaymentFields,
  paymentInput,
  StackedList,
  WideOnly,
  type PaymentValue,
  type TabProps,
} from "./shared.tsx";

const STATUS_BADGE: Record<SubscriptionDto["status"], { label: string; tone: Tone }> = {
  reserved: { label: "Awaiting payment", tone: "gold" },
  funded: { label: "Paid", tone: "turf" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  refunded: { label: "Refunded", tone: "neutral" },
};

type Member = NonNullable<SubscriptionDto["member"]>;

/**
 * Why the server would refuse to record this member's payment, if it would.
 * Mirrors the checks in the API so the button is not offered in vain.
 */
function fundingBlock(offering: OfferingDetailDto, member: Member, identityRequired: boolean): string | null {
  if (identityRequired && member.kycStatus !== "verified") {
    return `SodaPop has not verified ${member.fullName}'s identity yet (${KYC_STATUSES[member.kycStatus].toLowerCase()}). Their payment cannot be recorded until that is done. The member starts the check from their account page.`;
  }
  const { compliance } = offering;
  if (compliance.investorEligibility === "accredited_only") {
    // "Accredited" is the law's word for a person above a set income or net worth.
    if (compliance.securitiesPath === "reg_d_506c" && member.accreditationStatus !== "verified") {
      return `Shares in this horse can only go to members SodaPop has verified as accredited, which is the law's term for people above a set income or net worth. ${member.fullName} has not been verified yet.`;
    }
    if (member.accreditationStatus === "not_provided") {
      return `Shares in this horse can only go to accredited members, which is the law's term for people above a set income or net worth. ${member.fullName} has not confirmed that they qualify.`;
    }
  }
  return null;
}

function Checks({ offering, member, inline }: { offering: OfferingDetailDto; member: Member; inline?: boolean }) {
  const accreditedOnly = offering.compliance.investorEligibility === "accredited_only";
  return (
    <div className={inline ? "contents" : "flex flex-col items-start gap-1"}>
      <Badge tone={member.kycStatus === "verified" ? "turf" : member.kycStatus === "rejected" ? "cherry" : "gold"}>
        Identity: {KYC_STATUSES[member.kycStatus].toLowerCase()}
      </Badge>
      {accreditedOnly && (
        <Badge tone={member.accreditationStatus === "verified" ? "turf" : member.accreditationStatus === "self_certified" ? "gold" : "cherry"}>
          Accredited: {ACCREDITATION_STATUSES[member.accreditationStatus].toLowerCase()}
        </Badge>
      )}
    </div>
  );
}

function SubscriptionSummary({ subscription }: { subscription: SubscriptionDto }) {
  return (
    <div className="rounded-md bg-paper px-4 py-3">
      <ReceiptLine
        label={`${plural(subscription.units, "share")} for ${subscription.member?.fullName ?? "this member"}`}
        detail={`At ${usd(subscription.unitPriceCents)} a share`}
        amountCents={subscription.totalCents}
        strong
      />
    </div>
  );
}

function RecordPayment({
  subscription,
  block,
  onClose,
  onDone,
}: {
  subscription: SubscriptionDto;
  /** Why the server would refuse this payment, when it would. */
  block: string | null;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [payment, setPayment] = useState<PaymentValue>(EMPTY_PAYMENT);
  const fund = useSave((input: PaymentReferenceInput) => api.post(`/manage/subscriptions/${subscription.id}/fund`, input));
  const name = subscription.member?.fullName ?? "This member";

  return (
    <>
      <SubscriptionSummary subscription={subscription} />
      {block ? (
        <Notice tone="warning" className="mt-4">
          {block}
        </Notice>
      ) : (
        <>
          <p className="mt-4 leading-relaxed text-ink-soft">
            Record this only once <span className="figure text-ink">{usd2(subscription.totalCents)}</span> has arrived in the stable's
            account. SodaPop does not collect the money for you.
          </p>
          <p className="mt-2 leading-relaxed text-ink-soft">
            From then on {name} holds these shares. The reservation can no longer be cancelled, only refunded by you, and the shares count
            toward closing.
          </p>
          <div className="mt-5">
            <PaymentFields value={payment} onChange={setPayment} direction="in" />
          </div>
        </>
      )}
      <ErrorNotice error={fund.error} className="mt-4" />
      <DialogActions>
        <Button variant="secondary" onClick={onClose}>
          {block ? "Close" : "Not yet"}
        </Button>
        {!block && (
          <Button
            busy={fund.isPending}
            onClick={() =>
              fund.mutate(paymentInput(payment), {
                onSuccess: () => onDone(`Payment recorded. ${name} now holds ${plural(subscription.units, "share")}.`),
              })
            }
          >
            Record {usd2(subscription.totalCents)} as received
          </Button>
        )}
      </DialogActions>
    </>
  );
}

function ReasonedAction({
  subscription,
  kind,
  onClose,
  onDone,
}: {
  subscription: SubscriptionDto;
  kind: "refund" | "cancel";
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [reason, setReason] = useState("");
  const save = useSave((input: { reason: string | null }) =>
    api.post(kind === "refund" ? `/manage/subscriptions/${subscription.id}/refund` : `/reservations/${subscription.id}/cancel`, input),
  );
  const name = subscription.member?.fullName ?? "this member";
  const shares = plural(subscription.units, "share");

  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={kind === "refund" ? `Refund ${name}?` : `Cancel ${name}'s reservation?`}
      confirmLabel={kind === "refund" ? `Record the refund of ${usd2(subscription.totalCents)}` : "Cancel the reservation"}
      danger
      busy={save.isPending}
      error={save.error}
      onConfirm={() =>
        save.mutate(
          { reason: reason.trim() || null },
          {
            onSuccess: () =>
              onDone(
                kind === "refund"
                  ? `Refund recorded. ${shares} are back on offer.`
                  : `Reservation cancelled. ${shares} are back on offer.`,
              ),
          },
        )
      }
    >
      {kind === "refund" ? (
        <>
          <p>
            Send <span className="figure text-ink">{usd2(subscription.totalCents)}</span> back to {name} first. SodaPop records the refund; it
            does not move the money.
          </p>
          <p>
            {name} stops being an owner of these {shares}, and they go back on offer. This cannot be undone: to come back in, {name} would
            reserve again.
          </p>
        </>
      ) : (
        <p>
          Nothing has been paid on this reservation, so there is nothing to send back. The {shares} go back on offer and {name} sees the
          reservation as cancelled. This cannot be undone.
        </p>
      )}
      <TextAreaField
        label="Reason"
        optional
        rows={2}
        value={reason}
        onChange={setReason}
        maxLength={300}
        hint="Kept with the reservation's record."
      />
    </ConfirmDialog>
  );
}

/** When the reservation last changed hands: reserved, paid, cancelled or refunded. */
function whenText(subscription: SubscriptionDto): string {
  if (subscription.status === "funded" && subscription.fundedAt) {
    // The method keeps its own capitals: "ACH / bank transfer", not "ach".
    const method =
      subscription.paymentMethod && subscription.paymentMethod in PAYMENT_METHODS
        ? ` · ${PAYMENT_METHODS[subscription.paymentMethod as keyof typeof PAYMENT_METHODS]}`
        : "";
    return `Paid ${formatDate(subscription.fundedAt)}${method}`;
  }
  if (subscription.cancelledAt) return `${subscription.status === "refunded" ? "Refunded" : "Cancelled"} ${formatDate(subscription.cancelledAt)}`;
  return `Reserved ${formatDate(subscription.createdAt)}`;
}

interface RowHandlers {
  onPay?: (subscription: SubscriptionDto) => void;
  onRefund?: (subscription: SubscriptionDto) => void;
  onCancel?: (subscription: SubscriptionDto) => void;
  /** Why a member's payment cannot be recorded yet, when it cannot. */
  blockFor?: (subscription: SubscriptionDto) => string | null;
}

/** The buttons the server will accept for this reservation, or nothing. */
function rowButtons(subscription: SubscriptionDto, { onPay, onRefund, onCancel, blockFor }: RowHandlers) {
  const name = subscription.member?.fullName ?? "this member";
  if (subscription.status === "reserved" && (onPay || onCancel)) {
    const held = blockFor?.(subscription) ?? null;
    return (
      <>
        {onPay &&
          (held ? (
            // The payment would be refused, so the button explains instead of recording.
            <Button size="sm" variant="secondary" onClick={() => onPay(subscription)} aria-label={`See why the payment from ${name} cannot be recorded yet`}>
              Why it cannot be paid yet
            </Button>
          ) : (
            <Button size="sm" onClick={() => onPay(subscription)} aria-label={`Record the payment from ${name}`}>
              Record payment
            </Button>
          ))}
        {onCancel && (
          <Button size="sm" variant="danger" onClick={() => onCancel(subscription)} aria-label={`Cancel the reservation of ${name}`}>
            Cancel
          </Button>
        )}
      </>
    );
  }
  if (subscription.status === "funded" && onRefund) {
    return (
      <Button size="sm" variant="danger" onClick={() => onRefund(subscription)} aria-label={`Refund ${name}`}>
        Refund
      </Button>
    );
  }
  return null;
}

function ReservationRows({ offering, subscriptions, ...handlers }: { offering: OfferingDetailDto; subscriptions: SubscriptionDto[] } & RowHandlers) {
  const actions = Boolean(handlers.onPay || handlers.onRefund || handlers.onCancel);
  const part = (subscription: SubscriptionDto) => percentOfHorse((subscription.units / offering.unitsTotal) * 100);
  return (
    <>
      <StackedList until="lg">
        {subscriptions.map((subscription) => {
          const badge = STATUS_BADGE[subscription.status];
          const buttons = rowButtons(subscription, handlers);
          return (
            <li key={subscription.id} className="py-4">
              <div className="flex items-baseline justify-between gap-4">
                <p className="min-w-0 font-semibold">{subscription.member?.fullName ?? "Member"}</p>
                <p className="figure shrink-0 font-medium">{usd2(subscription.totalCents)}</p>
              </div>
              <p className="text-xs break-all text-ink-faint">{subscription.member?.email}</p>
              <p className="mt-1 text-sm text-ink-soft">
                {plural(subscription.units, "share")}, {part(subscription)} of the horse
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <Badge tone={badge.tone}>{badge.label}</Badge>
                {subscription.member && <Checks offering={offering} member={subscription.member} inline />}
              </div>
              <p className="mt-1.5 text-xs text-ink-faint">
                {whenText(subscription)}
                {subscription.status === "funded" && subscription.paymentReference ? ` · Ref. ${subscription.paymentReference}` : ""}
              </p>
              {buttons && <div className="mt-3 flex flex-wrap gap-2">{buttons}</div>}
            </li>
          );
        })}
      </StackedList>
      <WideOnly from="lg">
        <TableScroll>
          <table className="w-full min-w-[760px] border-collapse">
            <thead>
              <tr>
                <th className={TH}>Member</th>
                <th className={TH_NUM}>Shares</th>
                <th className={TH_NUM}>Amount</th>
                <th className={TH}>Status</th>
                <th className={TH}>Checks</th>
                {actions && (
                  <th className={TH}>
                    <span className="sr-only">What you can do</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {subscriptions.map((subscription) => {
                const badge = STATUS_BADGE[subscription.status];
                return (
                  <tr key={subscription.id}>
                    <td className={TD}>
                      <p className="font-semibold">{subscription.member?.fullName ?? "Member"}</p>
                      <p className="text-xs text-ink-faint">{subscription.member?.email}</p>
                    </td>
                    <td className={TD_NUM}>
                      {count(subscription.units)}
                      <span className="block text-xs text-ink-faint">{part(subscription)}</span>
                    </td>
                    <td className={TD_NUM}>{usd2(subscription.totalCents)}</td>
                    <td className={TD}>
                      <Badge tone={badge.tone}>{badge.label}</Badge>
                      <p className="mt-1 text-xs text-ink-faint">{whenText(subscription)}</p>
                      {subscription.status === "funded" && subscription.paymentReference && (
                        <p className="text-xs text-ink-faint">Ref. {subscription.paymentReference}</p>
                      )}
                    </td>
                    <td className={TD}>{subscription.member && <Checks offering={offering} member={subscription.member} />}</td>
                    {actions && (
                      <td className={cx(TD, "text-right whitespace-nowrap")}>
                        <div className="flex justify-end gap-2">{rowButtons(subscription, handlers)}</div>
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

export function ReservationsTab({ data, notify, goTo }: TabProps) {
  const { offering, subscriptions } = data;
  const { progress, terms } = offering;
  const { platform } = useSession();
  // Identity checks are on unless the platform says otherwise.
  const identityRequired = (platform as { requireKycToFund?: boolean }).requireKycToFund ?? true;
  const blockFor = (subscription: SubscriptionDto) => (subscription.member ? fundingBlock(offering, subscription.member, identityRequired) : null);
  const [paying, setPaying] = useState<SubscriptionDto | null>(null);
  const [undoing, setUndoing] = useState<{ subscription: SubscriptionDto; kind: "refund" | "cancel" } | null>(null);

  const current = subscriptions.filter((subscription) => subscription.status === "reserved" || subscription.status === "funded");
  const past = subscriptions.filter((subscription) => subscription.status === "cancelled" || subscription.status === "refunded");
  const taken = progress.unitsReserved + progress.unitsFunded;
  const closesIn = terms.closesOn ? daysUntil(terms.closesOn) : null;
  const shortOfMinimum = Math.max(terms.minUnitsToClose - progress.unitsFunded, 0);
  const done = (message: string) => {
    setPaying(null);
    setUndoing(null);
    notify(message);
  };

  return (
    <div className="space-y-10">
      <div className="sheet p-5 sm:p-6">
        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label="Paid for"
            value={plural(progress.unitsFunded, "share")}
            hint={usd0(progress.unitsFunded * offering.unitPriceCents)}
            tone="turf"
          />
          <Stat
            label="Reserved, not yet paid"
            value={plural(progress.unitsReserved, "share")}
            hint={usd0(progress.unitsReserved * offering.unitPriceCents)}
          />
          <Stat label="Still on offer" value={plural(progress.unitsAvailable, "share")} hint={`of ${count(progress.unitsOffered)} offered`} />
          <Stat
            label="Needed to close"
            value={terms.minUnitsToClose > 0 ? plural(terms.minUnitsToClose, "share") : "No minimum"}
            hint={
              terms.minUnitsToClose > 0
                ? shortOfMinimum > 0
                  ? `${count(shortOfMinimum)} more to be paid for`
                  : "Reached"
                : "Paid shares only are counted"
            }
          />
        </div>
        <ProgressBar taken={taken} funded={progress.unitsFunded} total={progress.unitsOffered} className="mt-6" />
        <p className="mt-2 flex flex-wrap justify-between gap-x-6 gap-y-1 text-sm text-ink-faint">
          <span>
            {count(taken)} of {count(progress.unitsOffered)} shares taken at {usd(offering.unitPriceCents)} a share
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
      </div>

      {closesIn !== null && closesIn < 0 && (
        <Notice tone="warning" title="The closing date has passed">
          Members can no longer reserve. Record the last payments, then close the offering or withdraw it.{" "}
          <button type="button" className="cursor-pointer font-semibold underline" onClick={() => goTo("close")}>
            Go to closing
          </button>
        </Notice>
      )}

      <Panel
        title="Reservations"
        intro="A reservation holds shares for a member. It becomes ownership when you record that their payment has arrived. Members pay the stable directly, using the instructions you send them."
      >
        {current.length === 0 ? (
          <EmptyState title="No reservations yet">
            When a member reserves shares in {offering.horse.name}, they appear here with what they owe.
          </EmptyState>
        ) : (
          <ReservationRows
            offering={offering}
            subscriptions={current}
            onPay={setPaying}
            blockFor={blockFor}
            onRefund={(subscription) => setUndoing({ subscription, kind: "refund" })}
            onCancel={(subscription) => setUndoing({ subscription, kind: "cancel" })}
          />
        )}
      </Panel>

      {past.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer text-sm font-semibold text-ink-soft hover:text-ink">
            Cancelled and refunded reservations ({count(past.length)})
          </summary>
          <div className="mt-4">
            <ReservationRows offering={offering} subscriptions={past} />
          </div>
        </details>
      )}

      <Dialog
        open={paying !== null}
        onClose={() => setPaying(null)}
        title={paying && blockFor(paying) ? "This payment cannot be recorded yet" : "Record a payment"}
      >
        {paying && <RecordPayment subscription={paying} block={blockFor(paying)} onClose={() => setPaying(null)} onDone={done} />}
      </Dialog>
      {undoing && <ReasonedAction subscription={undoing.subscription} kind={undoing.kind} onClose={() => setUndoing(null)} onDone={done} />}
    </div>
  );
}

/** The same table, read only, for a horse whose offering has closed. */
export function ReservationHistory({ offering, subscriptions }: { offering: OfferingDetailDto; subscriptions: SubscriptionDto[] }) {
  if (subscriptions.length === 0) return null;
  return <ReservationRows offering={offering} subscriptions={subscriptions} />;
}
