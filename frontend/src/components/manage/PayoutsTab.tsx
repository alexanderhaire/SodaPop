/**
 * Payouts: cash sent from the horse's account to every owner, by shares.
 */

import { useState } from "react";
import { Plus } from "lucide-react";
import {
  distributionInputSchema,
  type DistributionDto,
  type DistributionInput,
  type DistributionLineDto,
  type DistributionPaymentInput,
  type HolderDto,
  type ManageOfferingDto,
} from "@sodapop/shared";
import { api, fieldErrors } from "../../lib/api.ts";
import { count, formatDate, plural, runway, usd2 } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { Badge, Button, Dialog, EmptyState, ErrorNotice, MoneyField, Notice, Segmented, Stat, TextField, useHoldDialogOpen } from "../ui.tsx";
import {
  bookStart,
  bookToday,
  check,
  ConfirmDialog,
  DateField,
  describePayment,
  DialogActions,
  EMPTY_PAYMENT,
  monthlySpend,
  OwnerLines,
  OwnerSplit,
  Panel,
  PaymentFields,
  paymentInput,
  SummaryRow,
  useArrivalAction,
  useFormErrors,
  type PaymentValue,
  type TabProps,
} from "./shared.tsx";

type Kind = DistributionInput["kind"];

function DeclarePayout({
  data,
  initialKind,
  onClose,
  onDone,
}: {
  data: ManageOfferingDto;
  initialKind: Kind;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { offering, holders } = data;
  const balance = offering.books?.balanceCents ?? 0;
  const today = bookToday();
  const start = bookStart(offering);
  const [kind, setKind] = useState<Kind>(initialKind);
  const [declaredOn, setDeclaredOn] = useState(today);
  const [amount, setAmount] = useState<number | null>(null);
  const [memo, setMemo] = useState("");
  const save = useSave((input: DistributionInput) => api.post<{ id: string }>(`/manage/offerings/${offering.id}/distributions`, input));
  useHoldDialogOpen(save.isPending);
  const { errors, setErrors, edit } = useFormErrors(save);

  const total = kind === "final" ? balance : amount;
  const left = total !== null ? balance - total : null;
  const spend = monthlySpend(offering);
  const shown = { ...errors, ...fieldErrors(save.error) };

  function submit() {
    const problems: Record<string, string> = {};
    if (total !== null && total > balance) problems.totalCents = `The account holds ${usd2(balance)}. A payout cannot be larger than that.`;
    if (declaredOn > today) problems.declaredOn = "Use today's date or earlier";
    else if (start && declaredOn < start) problems.declaredOn = `The books open on ${formatDate(start)}, the day the offering closed`;
    const checked = check(distributionInputSchema, { declaredOn, totalCents: total, memo, kind });
    if (checked.fields || Object.keys(problems).length > 0) {
      setErrors({ ...checked.fields, ...problems });
      return;
    }
    setErrors({});
    const input = checked.value;
    save.mutate(input, {
      onSuccess: () =>
        onDone(
          `${input.kind === "final" ? "Final payout" : "Payout"} of ${usd2(input.totalCents)} declared. Send each owner their money, then mark it as sent.`,
        ),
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
      <Segmented
        label="Kind of payout"
        value={kind}
        onChange={edit(setKind, "totalCents", "kind")}
        options={[
          { value: "earnings", label: "Part of the balance" },
          { value: "final", label: "Final payout: everything" },
        ]}
      />
      <p className="mt-2 text-sm leading-relaxed text-ink-soft">
        {kind === "final"
          ? "The final payout empties the account. Declare it once the last bills and any sale money are on the ledger, just before you wind up the partnership."
          : "Pay out what the horse will not need. Keep enough in the account for the bills ahead."}
      </p>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        {kind === "final" ? (
          <div>
            <p className="mb-1.5 text-sm font-semibold">Amount</p>
            <p className="figure rounded-md border border-rule bg-paper px-3 py-2 text-right text-[0.95rem]">{usd2(balance)}</p>
            {shown.totalCents ? (
              <p className="mt-1.5 text-sm font-medium text-cherry-deep">{shown.totalCents}</p>
            ) : (
              <p className="mt-1.5 text-sm leading-snug text-ink-faint">The whole balance, to the cent.</p>
            )}
          </div>
        ) : (
          <MoneyField
            label="Amount"
            value={amount}
            onChange={edit(setAmount, "totalCents")}
            error={shown.totalCents}
            hint={`Up to ${usd2(Math.max(balance, 0))}, what is in the account.`}
          />
        )}
        <DateField
          label="Date declared"
          value={declaredOn}
          onChange={edit(setDeclaredOn, "declaredOn", "date")}
          min={start}
          max={today}
          error={shown.declaredOn ?? shown.date}
          hint="The ledger entry carries this date."
        />
        <TextField
          label="Note for owners"
          value={memo}
          onChange={edit(setMemo, "memo")}
          maxLength={300}
          error={shown.memo}
          className="sm:col-span-2"
          placeholder="Share of the purse from the November allowance win"
          hint="Owners read this on their statement."
        />
      </div>

      <div className="mt-5">
        <p className="mb-2 text-sm font-semibold">Each owner's part, by shares</p>
        <OwnerSplit holders={holders} totalCents={total} amountLabel="Receives" unitsTotal={offering.unitsTotal} />
      </div>

      {total !== null && total > 0 && left !== null && (
        <div className="mt-5 space-y-1.5 rounded-md bg-paper px-4 py-3">
          <SummaryRow label="In the account now">{usd2(balance)}</SummaryRow>
          <SummaryRow label="This payout">
            <span className="text-cherry-deep">{usd2(-total)}</span>
          </SummaryRow>
          <SummaryRow label="Left in the account" strong>
            <span className={left < 0 ? "text-cherry-deep" : undefined}>{usd2(left)}</span>
          </SummaryRow>
          {kind === "earnings" && left > 0 && spend.cents > 0 && (
            <p className="text-sm text-ink-faint">That covers {runway(left, spend.cents)} of bills at the current rate.</p>
          )}
        </div>
      )}
      {kind === "earnings" && left !== null && left >= 0 && spend.cents > 0 && left < spend.cents * 2 && (
        <Notice tone="warning" className="mt-4">
          That leaves less than two months of bills in the account. Owners would have to be asked for money sooner.
        </Notice>
      )}

      <p className="mt-4 text-sm leading-relaxed text-ink-soft">
        When you declare it, the amount comes off the ledger on the date above and each owner sees their part as on its way. SodaPop does not
        move the money: you send it, then mark each payment as sent. Until the first payment is marked as sent, you can still cancel the payout.
        If the horse's shares are trading, the bids waiting in its market are cancelled, because a share bought afterwards comes without
        this payout.
      </p>
      <ErrorNotice error={save.error} className="mt-4" />
      <DialogActions>
        <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
          Cancel
        </Button>
        <Button type="submit" busy={save.isPending} disabled={balance <= 0}>
          {total !== null && total > 0 ? `Declare a payout of ${usd2(total)}` : "Declare the payout"}
        </Button>
      </DialogActions>
    </form>
  );
}

/** Mark one owner's payment as sent, or every unsent payment of a payout when `line` is null. */
function MarkSent({
  distribution,
  line,
  onClose,
  onDone,
}: {
  distribution: DistributionDto;
  line: DistributionLineDto | null;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [payment, setPayment] = useState<PaymentValue>(EMPTY_PAYMENT);
  const save = useSave((input: DistributionPaymentInput) => api.post(`/manage/distributions/${distribution.id}/pay`, input));
  const pending = distribution.lines.filter((other) => other.status === "pending");
  const amount = line ? line.amountCents : pending.reduce((sum, other) => sum + other.amountCents, 0);
  const who = line ? line.fullName : plural(pending.length, "owner");

  return (
    <>
      <div className="space-y-1.5 rounded-md bg-paper px-4 py-3">
        <SummaryRow label={line ? `To ${line.fullName}` : `To ${who}`} strong>
          {usd2(amount)}
        </SummaryRow>
        <p className="text-sm text-ink-faint">
          Payout declared {formatDate(distribution.declaredOn)}: {distribution.memo}
        </p>
      </div>
      <p className="mt-4 leading-relaxed text-ink-soft">
        Mark this only once the money has left the stable's account. SodaPop records the payment; it does not send it.{" "}
        {line ? `${line.fullName} then sees it as paid on their statement.` : "Each owner then sees their payment as paid on their statement."}{" "}
        This cannot be undone.
      </p>
      <div className="mt-5">
        <PaymentFields value={payment} onChange={setPayment} direction="out" errors={fieldErrors(save.error)} />
      </div>
      {!line && pending.length > 1 && <p className="mt-2 text-sm text-ink-faint">The same details are recorded against every payment.</p>}
      <ErrorNotice error={save.error} className="mt-4" />
      <DialogActions>
        <Button variant="secondary" onClick={onClose}>
          Not yet
        </Button>
        <Button
          busy={save.isPending}
          onClick={() =>
            save.mutate(
              { ...paymentInput(payment), lineId: line ? line.id : null },
              { onSuccess: () => onDone(`${usd2(amount)} to ${who} marked as sent.`) },
            )
          }
        >
          Mark {usd2(amount)} as sent
        </Button>
      </DialogActions>
    </>
  );
}

function CancelPayout({ distribution, onClose, onDone }: { distribution: DistributionDto; onClose: () => void; onDone: (message: string) => void }) {
  const save = useSave((_: void) => api.post(`/manage/distributions/${distribution.id}/cancel`));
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
      onConfirm={() => save.mutate(undefined, { onSuccess: () => onDone(`Payout of ${usd2(distribution.totalCents)} cancelled. The money is back on the ledger.`) })}
    >
      <p>
        No payment has been marked as sent, so the payout can be taken back. Owners stop seeing it on their statements, and{" "}
        <span className="figure text-ink">{usd2(distribution.totalCents)}</span> goes back onto the ledger with a reversal dated today.
      </p>
      <p>The original entry and its reversal both stay on the ledger. This cannot be undone, but you can declare a new payout.</p>
    </ConfirmDialog>
  );
}

function PayoutCard({
  distribution,
  holders,
  canCancel,
  onSend,
  onCancel,
}: {
  distribution: DistributionDto;
  holders: HolderDto[];
  canCancel: boolean;
  onSend: (line: DistributionLineDto | null) => void;
  onCancel: () => void;
}) {
  const pending = distribution.lines.filter((line) => line.status === "pending");
  const sent = distribution.lines.length - pending.length;

  return (
    <article className="sheet p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-semibold">
              {distribution.kind === "final" ? "Final payout" : "Payout"}, {formatDate(distribution.declaredOn)}
            </h3>
            {pending.length === 0 ? <Badge tone="turf">All sent</Badge> : <Badge tone="gold">{plural(pending.length, "payment")} to send</Badge>}
          </div>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">{distribution.memo}</p>
        </div>
        <p className="figure text-2xl font-medium">{usd2(distribution.totalCents)}</p>
      </div>

      <div className="mt-4">
        <OwnerLines
          lines={distribution.lines}
          holders={holders}
          stateHeading="Payment"
          state={(line) =>
            line.status === "paid" ? (
              <>
                <Badge tone="turf">Sent</Badge>
                <p className="mt-1 text-xs text-ink-faint">
                  {[line.paidAt ? formatDate(line.paidAt) : null, describePayment(line.paymentReference)].filter(Boolean).join(" · ")}
                </p>
              </>
            ) : (
              <Badge tone="gold">Not sent yet</Badge>
            )
          }
          actions={(line) =>
            line.status === "pending" ? (
              <Button size="sm" onClick={() => onSend(line)} aria-label={`Mark the payment to ${line.fullName} as sent`}>
                Mark as sent
              </Button>
            ) : null
          }
        />
      </div>

      {(pending.length > 1 || (canCancel && sent === 0 && pending.length > 0)) && (
        <div className="mt-4 flex flex-wrap gap-3">
          {pending.length > 1 && (
            <Button variant="secondary" size="sm" onClick={() => onSend(null)}>
              Mark all {count(pending.length)} as sent
            </Button>
          )}
          {canCancel && sent === 0 && pending.length > 0 && (
            <Button variant="danger" size="sm" onClick={onCancel}>
              Cancel this payout
            </Button>
          )}
        </div>
      )}
    </article>
  );
}

export function PayoutsTab({ data, notify }: TabProps) {
  const { offering, holders, distributions } = data;
  const active = offering.status === "active";
  const balance = offering.books?.balanceCents ?? 0;
  const arrivedToDeclare = useArrivalAction("declare");
  const arrivedForFinal = useArrivalAction("final");
  const canDeclare = active && balance > 0;
  const [declaring, setDeclaring] = useState<Kind | null>(canDeclare ? (arrivedForFinal ? "final" : arrivedToDeclare ? "earnings" : null) : null);
  const [sending, setSending] = useState<{ distribution: DistributionDto; line: DistributionLineDto | null } | null>(null);
  const [cancelling, setCancelling] = useState<DistributionDto | null>(null);

  const declared = distributions.reduce((sum, distribution) => sum + distribution.totalCents, 0);
  const unsent = distributions.flatMap((distribution) => distribution.lines.filter((line) => line.status === "pending"));
  const unsentCents = unsent.reduce((sum, line) => sum + line.amountCents, 0);
  const done = (message: string) => {
    setDeclaring(null);
    setSending(null);
    setCancelling(null);
    notify(message);
  };

  return (
    <div className="space-y-8">
      <Panel
        title="Payouts"
        intro={
          active
            ? "A payout sends cash from the horse's account to every owner, in proportion to their shares. The stable is paid for the shares it holds, like everyone else. The amount comes off the ledger the day you declare it. You then send each owner their money and mark it as sent here."
            : "Every payout made to the owners while the partnership ran."
        }
        action={
          active && (
            <Button onClick={() => setDeclaring("earnings")} disabled={!canDeclare}>
              <Plus className="size-4" aria-hidden /> Declare a payout
            </Button>
          )
        }
      >
        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-3">
          <Stat label="In the account" value={usd2(balance)} tone={balance < 0 ? "cherry" : "turf"} />
          <Stat label="Declared so far" value={usd2(declared)} hint={distributions.length > 0 ? plural(distributions.length, "payout") : "None declared"} />
          <Stat
            label="Still to be sent"
            value={usd2(unsentCents)}
            hint={unsent.length > 0 ? plural(unsent.length, "payment") : "Nothing waiting"}
            tone={unsent.length > 0 ? "cherry" : undefined}
          />
        </div>
        {active && balance <= 0 && (
          <p className="mt-4 text-sm text-ink-faint">
            {balance < 0 ? "The account is overdrawn, so there is nothing to pay out." : "There is nothing in the account to pay out."}
          </p>
        )}
      </Panel>

      {distributions.length === 0 ? (
        <EmptyState title="No payouts yet">
          {active
            ? "When the account holds more than the horse needs for the bills ahead, declare a payout and every owner gets their part."
            : "No payout was made from this horse's account."}
        </EmptyState>
      ) : (
        <div className="space-y-5">
          {distributions.map((distribution) => (
            <PayoutCard
              key={distribution.id}
              distribution={distribution}
              holders={holders}
              canCancel={active && distribution.status === "declared"}
              onSend={(line) => setSending({ distribution, line })}
              onCancel={() => setCancelling(distribution)}
            />
          ))}
        </div>
      )}

      <Dialog open={declaring !== null} onClose={() => setDeclaring(null)} title="Declare a payout" wide>
        {declaring && <DeclarePayout data={data} initialKind={declaring} onClose={() => setDeclaring(null)} onDone={done} />}
      </Dialog>
      <Dialog
        open={sending !== null}
        onClose={() => setSending(null)}
        title={sending?.line ? "Mark a payment as sent" : "Mark every payment as sent"}
      >
        {sending && <MarkSent distribution={sending.distribution} line={sending.line} onClose={() => setSending(null)} onDone={done} />}
      </Dialog>
      {cancelling && <CancelPayout distribution={cancelling} onClose={() => setCancelling(null)} onDone={done} />}
    </div>
  );
}
