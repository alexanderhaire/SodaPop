/**
 * Capital calls: asking every owner for more money to keep the horse going.
 */

import { useState } from "react";
import { Plus } from "lucide-react";
import {
  capitalCallInputSchema,
  type CallLineActionInput,
  type CapitalCallDto,
  type CapitalCallInput,
  type CapitalCallLineDto,
  type HolderDto,
  type ManageOfferingDto,
} from "@sodapop/shared";
import { api, fieldErrors } from "../../lib/api.ts";
import { formatDate, plural, usd0, usd2 } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { Badge, Button, cx, Dialog, EmptyState, ErrorNotice, MoneyField, Notice, Stat, TextField, type Tone } from "../ui.tsx";
import {
  addDays,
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

function sumOf(lines: CapitalCallLineDto[], status: CapitalCallLineDto["status"]): number {
  return lines.filter((line) => line.status === status).reduce((sum, line) => sum + line.amountCents, 0);
}

function NewCall({ data, onClose, onDone }: { data: ManageOfferingDto; onClose: () => void; onDone: (message: string) => void }) {
  const { offering, holders } = data;
  const today = bookToday();
  const start = bookStart(offering);
  const balance = offering.books?.balanceCents ?? 0;
  const spend = monthlySpend(offering);
  const [calledOn, setCalledOn] = useState(today);
  const [dueOn, setDueOn] = useState(addDays(today, 14));
  const [totalCents, setTotalCents] = useState<number | null>(null);
  const [purpose, setPurpose] = useState("");
  const save = useSave((input: CapitalCallInput) => api.post<{ id: string }>(`/manage/offerings/${offering.id}/capital-calls`, input));
  const { errors, setErrors, edit } = useFormErrors(save);
  const shown = { ...errors, ...fieldErrors(save.error) };

  function submit() {
    const problems: Record<string, string> = {};
    if (calledOn > today) problems.calledOn = "Use today's date or earlier";
    else if (start && calledOn < start) problems.calledOn = `The books open on ${formatDate(start)}, the day the offering closed`;
    const checked = check(capitalCallInputSchema, { calledOn, dueOn, totalCents, purpose });
    if (checked.fields || Object.keys(problems).length > 0) {
      setErrors({ ...checked.fields, ...problems });
      return;
    }
    setErrors({});
    const input = checked.value;
    save.mutate(input, {
      onSuccess: () => onDone(`Owners have been asked for ${usd2(input.totalCents)}, due ${formatDate(input.dueOn)}. Record each payment as it arrives.`),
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
      <div className="space-y-1.5 rounded-md bg-paper px-4 py-3">
        <SummaryRow label="In the account now">
          <span className={balance < 0 ? "text-cherry-deep" : undefined}>{usd2(balance)}</span>
        </SummaryRow>
        <SummaryRow label={spend.measured ? "Spending a month, lately" : "Spending a month, by the listing's estimate"}>{usd0(spend.cents)}</SummaryRow>
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <MoneyField
          label="Total to raise"
          value={totalCents}
          onChange={edit(setTotalCents, "totalCents")}
          error={shown.totalCents}
          className="sm:col-span-2 sm:max-w-xs"
          hint="From all owners together. Each owes their part by shares."
        />
        <DateField
          label="Date of the call"
          value={calledOn}
          onChange={edit(setCalledOn, "calledOn", "dueOn", "date")}
          min={start}
          max={today}
          error={shown.calledOn ?? shown.date}
        />
        <DateField label="Due by" value={dueOn} onChange={edit(setDueOn, "dueOn")} min={calledOn} error={shown.dueOn} hint="Give owners a fair time to pay. Two weeks is usual." />
        <TextField
          label="What the money is for"
          value={purpose}
          onChange={edit(setPurpose, "purpose")}
          maxLength={300}
          error={shown.purpose}
          className="sm:col-span-2"
          placeholder="Training and vet bills for January to March"
          hint="Owners read this on their statement."
        />
      </div>

      <div className="mt-5">
        <p className="mb-2 text-sm font-semibold">Each owner's part, by shares</p>
        <OwnerSplit holders={holders} totalCents={totalCents} amountLabel="Owes" unitsTotal={offering.unitsTotal} />
      </div>

      <p className="mt-4 text-sm leading-relaxed text-ink-soft">
        When you make the call, every owner sees what they owe and by when. Nothing goes on the ledger yet. SodaPop does not collect the money:
        owners pay the stable, and each payment goes on the ledger the day you record it. The stable owes its own part too. You can cancel the
        call until the first payment is recorded. If the horse's shares are trading, the offers waiting in its market are cancelled: an
        owner cannot sell until their part is paid.
      </p>
      <ErrorNotice error={save.error} className="mt-4" />
      <DialogActions>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" busy={save.isPending}>
          {totalCents !== null && totalCents > 0 ? `Ask owners for ${usd2(totalCents)}` : "Make the call"}
        </Button>
      </DialogActions>
    </form>
  );
}

function RecordCallPayment({
  call,
  line,
  onClose,
  onDone,
}: {
  call: CapitalCallDto;
  line: CapitalCallLineDto;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [payment, setPayment] = useState<PaymentValue>(EMPTY_PAYMENT);
  const save = useSave((input: CallLineActionInput) => api.post(`/manage/capital-calls/${call.id}/lines/${line.id}`, input));
  return (
    <>
      <div className="space-y-1.5 rounded-md bg-paper px-4 py-3">
        <SummaryRow label={`From ${line.fullName}`} strong>
          {usd2(line.amountCents)}
        </SummaryRow>
        <p className="text-sm text-ink-faint">{call.purpose}</p>
      </div>
      <p className="mt-4 leading-relaxed text-ink-soft">
        Record this only once the money has arrived in the stable's account. It goes on the ledger today as an owner contribution, and{" "}
        {line.fullName} sees their part of the call as paid. This cannot be undone.
      </p>
      <div className="mt-5">
        <PaymentFields value={payment} onChange={setPayment} direction="in" errors={fieldErrors(save.error)} />
      </div>
      <ErrorNotice error={save.error} className="mt-4" />
      <DialogActions>
        <Button variant="secondary" onClick={onClose}>
          Not yet
        </Button>
        <Button
          busy={save.isPending}
          onClick={() =>
            save.mutate(
              { action: "paid", ...paymentInput(payment) },
              { onSuccess: () => onDone(`${usd2(line.amountCents)} from ${line.fullName} recorded and added to the account.`) },
            )
          }
        >
          Record {usd2(line.amountCents)} as received
        </Button>
      </DialogActions>
    </>
  );
}

function WaiveLine({
  call,
  line,
  isStable,
  onClose,
  onDone,
}: {
  call: CapitalCallDto;
  line: CapitalCallLineDto;
  isStable: boolean;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const save = useSave((input: CallLineActionInput) => api.post(`/manage/capital-calls/${call.id}/lines/${line.id}`, input));
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={`Waive ${line.fullName}'s part?`}
      confirmLabel={`Waive ${usd2(line.amountCents)}`}
      backLabel="Keep it owed"
      danger
      busy={save.isPending}
      error={save.error}
      onConfirm={() => save.mutate({ action: "waived" }, { onSuccess: () => onDone(`${line.fullName}'s ${usd2(line.amountCents)} has been waived.`) })}
    >
      <p>
        Waiving means {line.fullName} will not be asked for this <span className="figure text-ink">{usd2(line.amountCents)}</span>. Nothing goes
        on the ledger for it, so the call brings in that much less and the account is short by the same amount.
      </p>
      {isStable && <p className="font-medium text-ink">This is the stable's own part. If you waive it, the other owners carry the cost alone.</p>}
      <p>This cannot be undone. The other owners still owe their parts.</p>
    </ConfirmDialog>
  );
}

function CancelCall({ call, onClose, onDone }: { call: CapitalCallDto; onClose: () => void; onDone: (message: string) => void }) {
  const save = useSave((_: void) => api.post(`/manage/capital-calls/${call.id}/cancel`));
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title="Cancel this call?"
      confirmLabel="Cancel the call"
      backLabel="Keep it"
      danger
      busy={save.isPending}
      error={save.error}
      onConfirm={() => save.mutate(undefined, { onSuccess: () => onDone(`The call for ${usd2(call.totalCents)} has been cancelled.`) })}
    >
      <p>
        No payment has been recorded, so the call can be withdrawn. Owners stop seeing <span className="figure text-ink">{usd2(call.totalCents)}</span>{" "}
        as owed, and nothing changes on the ledger.
      </p>
      <p>This cannot be undone, but you can make a new call afterwards.</p>
    </ConfirmDialog>
  );
}

const LINE_BADGE: Record<CapitalCallLineDto["status"], { label: string; tone: Tone }> = {
  due: { label: "Owed", tone: "gold" },
  paid: { label: "Paid", tone: "turf" },
  waived: { label: "Waived", tone: "neutral" },
};

function CallCard({
  call,
  holders,
  onPay,
  onWaive,
  onCancel,
}: {
  call: CapitalCallDto;
  holders: HolderDto[];
  onPay: (line: CapitalCallLineDto) => void;
  onWaive: (line: CapitalCallLineDto) => void;
  onCancel: () => void;
}) {
  const open = call.status === "open";
  const overdue = open && call.dueOn < bookToday();
  const paid = sumOf(call.lines, "paid");
  const waived = sumOf(call.lines, "waived");
  const due = sumOf(call.lines, "due");
  const badge: { label: string; tone: Tone } =
    call.status === "cancelled"
      ? { label: "Cancelled", tone: "neutral" }
      : call.status === "settled"
        ? { label: "Settled", tone: "turf" }
        : overdue
          ? { label: "Overdue", tone: "cherry" }
          : { label: "Open", tone: "gold" };

  return (
    <article className={cx("sheet p-5 sm:p-6", call.status === "cancelled" && "opacity-75")}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-semibold">Call of {formatDate(call.calledOn)}</h3>
            <Badge tone={badge.tone}>{badge.label}</Badge>
          </div>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">{call.purpose}</p>
          <p className="mt-1 text-sm text-ink-faint">Due by {formatDate(call.dueOn)}</p>
        </div>
        <p className="figure text-2xl font-medium">{usd2(call.totalCents)}</p>
      </div>

      {call.status === "cancelled" ? (
        <p className="mt-3 text-sm text-ink-faint">Withdrawn before any payment was recorded. Nothing went on the ledger.</p>
      ) : (
        <>
          <p className="mt-3 text-sm text-ink-soft">
            <span className="figure text-ink">{usd2(paid)}</span> received
            {waived > 0 && (
              <>
                , <span className="figure text-ink">{usd2(waived)}</span> waived
              </>
            )}
            {due > 0 && (
              <>
                , <span className={cx("figure", overdue ? "text-cherry-deep" : "text-ink")}>{usd2(due)}</span> still owed
              </>
            )}
            .
          </p>
          <div className="mt-3">
            <OwnerLines
              lines={call.lines}
              holders={holders}
              stateHeading="Status"
              state={(line) => (
                <>
                  <Badge tone={line.status === "due" && overdue ? "cherry" : LINE_BADGE[line.status].tone}>
                    {line.status === "due" && overdue ? "Overdue" : LINE_BADGE[line.status].label}
                  </Badge>
                  {line.status === "paid" && (
                    <p className="mt-1 text-xs text-ink-faint">
                      {[line.paidAt ? formatDate(line.paidAt) : null, describePayment(line.paymentReference)].filter(Boolean).join(" · ")}
                    </p>
                  )}
                </>
              )}
              actions={(line) =>
                open && line.status === "due" ? (
                  <>
                    <Button size="sm" onClick={() => onPay(line)} aria-label={`Record the payment from ${line.fullName}`}>
                      Record payment
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => onWaive(line)} aria-label={`Waive the amount owed by ${line.fullName}`}>
                      Waive
                    </Button>
                  </>
                ) : null
              }
            />
          </div>
          {open && !call.lines.some((line) => line.status === "paid") && (
            <div className="mt-4">
              <Button variant="danger" size="sm" onClick={onCancel}>
                Cancel this call
              </Button>
            </div>
          )}
        </>
      )}
    </article>
  );
}

export function CallsTab({ data, notify }: TabProps) {
  const { offering, holders, capitalCalls } = data;
  const active = offering.status === "active";
  const arrivedToAsk = useArrivalAction("ask");
  const openCall = capitalCalls.find((call) => call.status === "open");
  const [asking, setAsking] = useState(arrivedToAsk && active && !openCall);
  const [paying, setPaying] = useState<{ call: CapitalCallDto; line: CapitalCallLineDto } | null>(null);
  const [waiving, setWaiving] = useState<{ call: CapitalCallDto; line: CapitalCallLineDto } | null>(null);
  const [cancelling, setCancelling] = useState<CapitalCallDto | null>(null);

  const kept = capitalCalls.filter((call) => call.status !== "cancelled");
  const received = kept.reduce((sum, call) => sum + sumOf(call.lines, "paid"), 0);
  const owed = kept.reduce((sum, call) => sum + sumOf(call.lines, "due"), 0);
  const done = (message: string) => {
    setAsking(false);
    setPaying(null);
    setWaiving(null);
    setCancelling(null);
    notify(message);
  };

  return (
    <div className="space-y-8">
      <Panel
        title="Capital calls"
        intro={
          active
            ? "A capital call asks every owner for more money to keep the horse going, each in proportion to their shares. The stable owes its part like everyone else. Nothing reaches the ledger when you make the call: each payment goes on the day you record it."
            : "Every time the owners were asked for more money while the partnership ran."
        }
        action={
          active && (
            <Button onClick={() => setAsking(true)} disabled={Boolean(openCall)}>
              <Plus className="size-4" aria-hidden /> Ask owners for money
            </Button>
          )
        }
      >
        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-3">
          <Stat label="In the account" value={usd2(offering.books?.balanceCents ?? 0)} tone={(offering.books?.balanceCents ?? 0) < 0 ? "cherry" : "turf"} />
          <Stat label="Received from calls" value={usd2(received)} hint={kept.length > 0 ? plural(kept.length, "call") : "No calls made"} />
          <Stat label="Still owed" value={usd2(owed)} tone={owed > 0 ? "cherry" : undefined} hint={owed > 0 ? undefined : "Nothing outstanding"} />
        </div>
        {active && openCall && (
          <Notice tone="info" className="mt-5">
            One call can be open at a time. Record or waive what is still owed on the open call, or cancel it, before making another.
          </Notice>
        )}
      </Panel>

      {capitalCalls.length === 0 ? (
        <EmptyState title="No calls yet">
          {active
            ? "If the account runs low, ask the owners for a top-up here. Each owner's part is worked out from their shares."
            : "The owners were never asked for more money."}
        </EmptyState>
      ) : (
        <div className="space-y-5">
          {capitalCalls.map((call) => (
            <CallCard
              key={call.id}
              call={call}
              holders={holders}
              onPay={(line) => setPaying({ call, line })}
              onWaive={(line) => setWaiving({ call, line })}
              onCancel={() => setCancelling(call)}
            />
          ))}
        </div>
      )}

      <Dialog open={asking} onClose={() => setAsking(false)} title="Ask owners for money" wide>
        <NewCall data={data} onClose={() => setAsking(false)} onDone={done} />
      </Dialog>
      <Dialog open={paying !== null} onClose={() => setPaying(null)} title="Record a payment">
        {paying && <RecordCallPayment call={paying.call} line={paying.line} onClose={() => setPaying(null)} onDone={done} />}
      </Dialog>
      {waiving && (
        <WaiveLine
          call={waiving.call}
          line={waiving.line}
          isStable={holders.some((holder) => holder.isStable && holder.userId === waiving.line.userId)}
          onClose={() => setWaiving(null)}
          onDone={done}
        />
      )}
      {cancelling && <CancelCall call={cancelling} onClose={() => setCancelling(null)} onDone={done} />}
    </div>
  );
}
