/**
 * Payouts to the stable's owners: money sent from the stable's account to
 * everyone who owns the stable, by shares.
 */

import { useState } from "react";
import { Plus } from "lucide-react";
import {
  distributionPaymentSchema,
  stablePayoutInputSchema,
  type DistributionPaymentInput,
  type StablePaymentLineDto,
  type StablePayoutDto,
  type StablePayoutInput,
} from "@sodapop/shared";
import { api, fieldErrors } from "../../lib/api.ts";
import { count, formatDate, plural, usd2 } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import {
  bookToday,
  check,
  ConfirmDialog,
  DateField,
  DialogActions,
  EMPTY_PAYMENT,
  Panel,
  PaymentFields,
  paymentInput,
  SummaryRow,
  useFormErrors,
  type PaymentValue,
} from "../manage/shared.tsx";
import { Badge, Button, cx, Dialog, EmptyState, ErrorNotice, MoneyField, Notice, Stat, TextField, useHoldDialogOpen, type Tone } from "../ui.tsx";
import { HoldOpen, issuedOn, OwnerSplitTable, StableLines, sumLines, type FundSectionProps } from "./parts.tsx";

function DeclarePayout({ office, onClose, onDone }: { office: FundSectionProps["office"]; onClose: () => void; onDone: (message: string) => void }) {
  const balance = office.balanceCents;
  const today = bookToday();
  const start = issuedOn(office);
  const [declaredOn, setDeclaredOn] = useState(today);
  const [totalCents, setTotalCents] = useState<number | null>(null);
  const [memo, setMemo] = useState("");
  const save = useSave((input: StablePayoutInput) => api.post<{ id: string }>(`/manage/stable-shares/${office.fund.id}/payouts`, input));
  useHoldDialogOpen(save.isPending);
  const { errors, setErrors, edit } = useFormErrors(save);
  const shown = { ...errors, ...fieldErrors(save.error) };
  const left = totalCents !== null ? balance - totalCents : null;

  function submit() {
    const problems: Record<string, string> = {};
    if (totalCents !== null && totalCents > balance) problems.totalCents = `The account holds ${usd2(balance)}. A payout cannot be larger than that.`;
    if (declaredOn > today) problems.declaredOn = "Use today's date or earlier";
    else if (start && declaredOn < start) problems.declaredOn = `The account opens on ${formatDate(start)}, the day the shares were issued`;
    const checked = check(stablePayoutInputSchema, { declaredOn, totalCents, memo });
    if (checked.fields || Object.keys(problems).length > 0) {
      setErrors({ ...checked.fields, ...problems });
      return;
    }
    setErrors({});
    const input = checked.value;
    save.mutate(input, {
      onSuccess: () => onDone(`Payout of ${usd2(input.totalCents)} declared. Send each owner their part, then mark it as paid.`),
    });
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      noValidate
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <MoneyField
          label="Amount"
          value={totalCents}
          onChange={edit(setTotalCents, "totalCents")}
          error={shown.totalCents}
          hint={`Up to ${usd2(Math.max(balance, 0))}, what is in the account.`}
        />
        <DateField
          label="Date declared"
          value={declaredOn}
          onChange={edit(setDeclaredOn, "declaredOn", "date")}
          min={start}
          max={today}
          error={shown.declaredOn ?? shown.date}
          hint="The account entry carries this date."
        />
        <TextField
          label="Note for owners"
          value={memo}
          onChange={edit(setMemo, "memo")}
          maxLength={300}
          error={shown.memo}
          className="sm:col-span-2"
          placeholder="The stable's part of the purses from the fall meet"
          hint="Owners read this on their statement."
        />
      </div>

      <div className="mt-5">
        <p className="mb-2 text-sm font-semibold">Each owner's part, by shares</p>
        <OwnerSplitTable owners={office.owners} unitsTotal={office.fund.terms.unitsTotal} totalCents={totalCents} amountLabel="Receives" />
      </div>

      {totalCents !== null && totalCents > 0 && left !== null && (
        <div className="mt-5 space-y-1.5 rounded-md bg-paper px-4 py-3">
          <SummaryRow label="In the account now">{usd2(balance)}</SummaryRow>
          <SummaryRow label="This payout">
            <span className="text-cherry-deep">{usd2(-totalCents)}</span>
          </SummaryRow>
          <SummaryRow label="Left in the account" strong>
            <span className={left < 0 ? "text-cherry-deep" : undefined}>{usd2(left)}</span>
          </SummaryRow>
        </div>
      )}

      <p className="mt-4 text-sm leading-relaxed text-ink-soft">
        When you declare it, the amount comes off the stable's account on the date above and each owner sees their part as on its way. The
        stable's principals are paid for the shares they hold, like everyone else. SodaPop does not move the money: you send it, then mark each
        payment as paid. Until the first one is marked as paid, you can still cancel the payout.
      </p>
      <ErrorNotice error={save.error} className="mt-4" />
      <DialogActions>
        <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
          Cancel
        </Button>
        <Button type="submit" busy={save.isPending} disabled={balance <= 0}>
          {totalCents !== null && totalCents > 0 ? `Declare a payout of ${usd2(totalCents)}` : "Declare the payout"}
        </Button>
      </DialogActions>
    </form>
  );
}

/** Mark one owner's payment as paid, or every one still to be paid when `line` is null. */
function MarkPaid({
  payout,
  line,
  onClose,
  onDone,
}: {
  payout: StablePayoutDto;
  line: StablePaymentLineDto | null;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [payment, setPayment] = useState<PaymentValue>(EMPTY_PAYMENT);
  const save = useSave((input: DistributionPaymentInput) => api.post(`/manage/stable-payouts/${payout.id}/pay`, input));
  useHoldDialogOpen(save.isPending);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const pending = payout.lines.filter((other) => other.status === "pending");
  const amount = line ? line.amountCents : sumLines(pending, "pending");
  const who = line ? line.name : plural(pending.length, "owner");
  const shown = { ...problems, ...fieldErrors(save.error) };

  function submit() {
    const checked = check(distributionPaymentSchema, { ...paymentInput(payment), lineId: line ? line.id : null });
    if (checked.fields) {
      setProblems(checked.fields);
      return;
    }
    setProblems({});
    save.mutate(checked.value, { onSuccess: () => onDone(`${usd2(amount)} to ${who} marked as paid.`) });
  }

  return (
    <>
      <div className="space-y-1.5 rounded-md bg-paper px-4 py-3">
        <SummaryRow label={`To ${who}`} strong>
          {usd2(amount)}
        </SummaryRow>
        <p className="text-sm text-ink-faint">
          Payout declared {formatDate(payout.declaredOn)}: {payout.memo}
        </p>
      </div>
      <p className="mt-4 leading-relaxed text-ink-soft">
        Mark this only once the money has left the stable's account. SodaPop records the payment; it does not send it.{" "}
        {line ? `${line.name} then sees it as paid on their statement.` : "Each owner then sees their part as paid on their statement."} This
        cannot be undone.
      </p>
      <div className="mt-5">
        <PaymentFields value={payment} onChange={setPayment} direction="out" errors={shown} />
      </div>
      {!line && pending.length > 1 && <p className="mt-2 text-sm text-ink-faint">The same details are recorded against every payment.</p>}
      <ErrorNotice error={save.error} className="mt-4" />
      <DialogActions>
        <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
          Not yet
        </Button>
        <Button busy={save.isPending} onClick={submit}>
          Mark {usd2(amount)} as paid
        </Button>
      </DialogActions>
    </>
  );
}

function CancelPayout({ payout, onClose, onDone }: { payout: StablePayoutDto; onClose: () => void; onDone: (message: string) => void }) {
  const save = useSave((_: void) => api.post(`/manage/stable-payouts/${payout.id}/cancel`));
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title="Cancel this payout?"
      confirmLabel="Cancel the payout"
      backLabel="Keep it"
      danger
      busy={save.isPending}
      error={save.error}
      onConfirm={() => save.mutate(undefined, { onSuccess: () => onDone(`Payout of ${usd2(payout.totalCents)} cancelled. The money is back on the account.`) })}
    >
      <HoldOpen saving={save.isPending} />
      <p>
        No payment has been marked as paid, so the payout can be taken back. Owners stop seeing it on their statements, and{" "}
        <span className="figure text-ink">{usd2(payout.totalCents)}</span> goes back onto the stable's account with a reversal dated today.
      </p>
      <p>The original entry and its reversal both stay on the account. This cannot be undone, but you can declare a new payout.</p>
    </ConfirmDialog>
  );
}

const PAYOUT_BADGE: Record<StablePayoutDto["status"], { label: string; tone: Tone }> = {
  declared: { label: "Waiting to be paid", tone: "gold" },
  paid: { label: "All paid", tone: "turf" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

function PayoutCard({
  payout,
  onPay,
  onCancel,
}: {
  payout: StablePayoutDto;
  onPay: (line: StablePaymentLineDto | null) => void;
  onCancel: () => void;
}) {
  const declared = payout.status === "declared";
  const pending = payout.lines.filter((line) => line.status === "pending");
  const paid = payout.lines.filter((line) => line.status === "paid");
  const badge = declared ? { label: `${plural(pending.length, "payment")} to make`, tone: "gold" as Tone } : PAYOUT_BADGE[payout.status];

  return (
    <article className={cx("sheet p-5 sm:p-6", payout.status === "cancelled" && "opacity-75")}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-semibold">Payout, {formatDate(payout.declaredOn)}</h3>
            <Badge tone={badge.tone}>{badge.label}</Badge>
          </div>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">{payout.memo}</p>
        </div>
        <p className="figure text-2xl font-medium">{usd2(payout.totalCents)}</p>
      </div>

      {payout.status === "cancelled" ? (
        <p className="mt-3 text-sm text-ink-faint">Cancelled before any payment was made. The amount went back onto the account.</p>
      ) : (
        <>
          <div className="mt-4">
            <StableLines
              lines={payout.lines}
              stateHeading="Payment"
              state={(line) =>
                line.status === "paid" ? (
                  <>
                    <Badge tone="turf">Paid</Badge>
                    {line.paidAt && <p className="mt-1 text-xs text-ink-faint">{formatDate(line.paidAt)}</p>}
                  </>
                ) : (
                  <Badge tone="gold">Not paid yet</Badge>
                )
              }
              actions={(line) =>
                declared && line.status === "pending" ? (
                  <Button size="sm" onClick={() => onPay(line)} aria-label={`Mark as paid: the payment to ${line.name}`}>
                    Mark as paid
                  </Button>
                ) : null
              }
            />
          </div>
          {declared && (pending.length > 1 || paid.length === 0) && (
            <div className="mt-4 flex flex-wrap gap-3">
              {pending.length > 1 && (
                <Button variant="secondary" size="sm" onClick={() => onPay(null)}>
                  Mark all {count(pending.length)} as paid
                </Button>
              )}
              {paid.length === 0 && (
                <Button variant="danger" size="sm" onClick={onCancel}>
                  Cancel this payout
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </article>
  );
}

export function StablePayouts({ office, notify }: FundSectionProps) {
  const { payouts, balanceCents } = office;
  const [declaring, setDeclaring] = useState(false);
  const [paying, setPaying] = useState<{ payout: StablePayoutDto; line: StablePaymentLineDto | null } | null>(null);
  const [cancelling, setCancelling] = useState<StablePayoutDto | null>(null);

  const kept = payouts.filter((payout) => payout.status !== "cancelled");
  const waiting = payouts.find((payout) => payout.status === "declared");
  const declaredCents = kept.reduce((sum, payout) => sum + payout.totalCents, 0);
  const unpaid = kept.flatMap((payout) => payout.lines.filter((line) => line.status === "pending"));
  const unpaidCents = sumLines(unpaid, "pending");
  const done = (message: string) => {
    setDeclaring(false);
    setPaying(null);
    setCancelling(null);
    notify(message);
  };

  return (
    <div className="space-y-8">
      <Panel
        title="Payouts to owners"
        intro="A payout sends money from the stable's account to everyone who owns the stable, in proportion to their shares. The amount comes off the account the day you declare it. You then send each owner their part and mark it as paid here."
        action={
          <Button onClick={() => setDeclaring(true)} disabled={balanceCents <= 0 || Boolean(waiting)}>
            <Plus className="size-4" aria-hidden /> Declare a payout
          </Button>
        }
      >
        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-3">
          <Stat label="In the account" value={usd2(balanceCents)} tone={balanceCents < 0 ? "cherry" : "turf"} />
          <Stat label="Declared so far" value={usd2(declaredCents)} hint={kept.length > 0 ? plural(kept.length, "payout") : "None declared"} />
          <Stat
            label="Still to be paid"
            value={usd2(unpaidCents)}
            hint={unpaid.length > 0 ? plural(unpaid.length, "payment") : "Nothing waiting"}
            tone={unpaid.length > 0 ? "cherry" : undefined}
          />
        </div>
        {waiting ? (
          <Notice tone="info" className="mt-5">
            One payout can wait to be paid at a time. Mark the one waiting as paid, or cancel it, before declaring another.
          </Notice>
        ) : (
          balanceCents <= 0 && (
            <p className="mt-4 text-sm text-ink-faint">
              {balanceCents < 0 ? "The account is overdrawn, so there is nothing to pay out." : "There is nothing in the account to pay out."}
            </p>
          )
        )}
      </Panel>

      {payouts.length === 0 ? (
        <EmptyState title="No payouts yet">
          When the account holds more than the stable needs for the bills ahead, declare a payout and every owner gets their part.
        </EmptyState>
      ) : (
        <div className="space-y-5">
          {payouts.map((payout) => (
            <PayoutCard key={payout.id} payout={payout} onPay={(line) => setPaying({ payout, line })} onCancel={() => setCancelling(payout)} />
          ))}
        </div>
      )}

      <Dialog open={declaring} onClose={() => setDeclaring(false)} title="Declare a payout" wide>
        <DeclarePayout office={office} onClose={() => setDeclaring(false)} onDone={done} />
      </Dialog>
      <Dialog open={paying !== null} onClose={() => setPaying(null)} title={paying?.line ? "Mark a payment as paid" : "Mark every payment as paid"}>
        {paying && <MarkPaid payout={paying.payout} line={paying.line} onClose={() => setPaying(null)} onDone={done} />}
      </Dialog>
      {cancelling && <CancelPayout payout={cancelling} onClose={() => setCancelling(null)} onDone={done} />}
    </div>
  );
}
