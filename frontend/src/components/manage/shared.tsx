/**
 * Pieces the stable office tabs share: the dates the books accept, checking a
 * form before it is sent, confirmation dialogs, payment details and the split
 * of an amount between owners.
 */

import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import {
  allocateProRata,
  PAYMENT_METHODS,
  type HolderDto,
  type ManageOfferingDto,
  type OfferingDetailDto,
  type OfferingTerms,
  type PaymentMethod,
  type PaymentReferenceInput,
} from "@sodapop/shared";
import { count, percentOfHorse, plural, todayIso, usd2 } from "../../lib/format.ts";
import { attempt } from "../economics.tsx";
import { Button, cx, Dialog, ErrorNotice, Field, optionsFrom, SelectField, TableScroll, TD, TD_NUM, TextField, TH, TH_NUM } from "../ui.tsx";

// --- tabs ------------------------------------------------------------------------

export type TabKey =
  | "status"
  | "reservations"
  | "close"
  | "overview"
  | "books"
  | "races"
  | "votes"
  | "owners"
  | "payouts"
  | "calls"
  | "updates"
  | "documents"
  | "horse"
  | "windup";

export interface TabProps {
  data: ManageOfferingDto;
  /** Show a short confirmation above the tabs once something has been saved. */
  notify: (message: string) => void;
  /** Switch to another tab, optionally opening one of its forms on arrival. */
  goTo: (tab: TabKey, action?: string) => void;
}

/**
 * True when the tab was opened with `?do=<name>` in the address, which is how
 * the overview's shortcuts open a form. The marker is removed straight away so
 * a reload does not open the form again.
 */
export function useArrivalAction(name: string): boolean {
  const [params, setParams] = useSearchParams();
  const [arrived] = useState(() => params.get("do") === name);
  useEffect(() => {
    if (params.get("do") === null) return;
    const next = new URLSearchParams(params);
    next.delete("do");
    setParams(next, { replace: true });
  }, [params, setParams]);
  return arrived;
}

// --- dates and terms ---------------------------------------------------------------

/**
 * The latest date the books accept. The server keeps calendar dates in UTC, so
 * "today" is whichever of the two calendars is behind.
 */
export function bookToday(): string {
  const local = todayIso();
  const utc = new Date().toISOString().slice(0, 10);
  return local < utc ? local : utc;
}

/** The first date the books accept: the day the offering closed. */
export function bookStart(offering: OfferingDetailDto): string | undefined {
  return offering.closedAt ? offering.closedAt.slice(0, 10) : undefined;
}

export function addDays(dateOnly: string, days: number): string {
  const date = new Date(`${dateOnly}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The offering's terms in the shape the pricing engine takes. */
export function engineTerms(offering: OfferingDetailDto): OfferingTerms {
  const { terms } = offering;
  return {
    structure: terms.structure,
    valuationCents: terms.valuationCents,
    unitsTotal: terms.unitsTotal,
    unitsRetained: terms.unitsRetained,
    reserveMonths: terms.reserveMonths,
    monthlyCostCents: terms.monthlyCostCents,
    setupCostsCents: terms.setupCostsCents,
    placementFeeBps: terms.placementFeeBps,
  };
}

/** What the horse spends in a month: the recent average once there is one, the listing's estimate until then. */
export function monthlySpend(offering: OfferingDetailDto): { cents: number; measured: boolean } {
  const recent = offering.books?.recentMonthlyBurnCents ?? null;
  return recent !== null && recent > 0 ? { cents: recent, measured: true } : { cents: offering.terms.monthlyCostCents, measured: false };
}

// --- checking a form ---------------------------------------------------------------

interface Parser<Output> {
  safeParse(
    data: unknown,
  ):
    | { success: true; data: Output }
    | { success: false; error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] } };
}

/**
 * Run the same check the server runs, so mistakes show up next to the field
 * without a round trip. Returns the cleaned value, or a message for each field.
 */
export function check<Output>(schema: Parser<Output>, input: unknown): { value: Output; fields: null } | { value: null; fields: Record<string, string> } {
  const result = schema.safeParse(input);
  if (result.success) return { value: result.data, fields: null };
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.length > 0 ? issue.path.map(String).join(".") : "_";
    if (!(key in fields)) fields[key] = issue.message;
  }
  return { value: null, fields };
}

/**
 * The messages from a form's last check. `edit` wraps a field's setter so that
 * the field's own message goes as soon as its value changes, instead of
 * staying next to a corrected field until the form is sent again.
 */
export function useFormErrors(mutation?: { isError: boolean; reset: () => void }) {
  const [errors, setErrors] = useState<Record<string, string>>({});

  function forget(matches: (key: string) => boolean) {
    setErrors((current) => {
      const kept = Object.entries(current).filter(([key]) => !matches(key));
      return kept.length === Object.keys(current).length ? current : Object.fromEntries(kept);
    });
    // What the server said was about the form as it was sent, not as it now stands.
    if (mutation?.isError) mutation.reset();
  }

  function edit<Value>(set: (value: Value) => void, ...keys: string[]) {
    return (value: Value) => {
      set(value);
      forget((key) => keys.includes(key));
    };
  }

  return { errors, setErrors, edit, forget };
}

// --- layout ------------------------------------------------------------------------

export function Panel({
  title,
  intro,
  action,
  children,
  className,
}: {
  title: string;
  intro?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section className={className}>
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div className="max-w-2xl">
          <h2 className="text-2xl leading-tight font-semibold sm:text-3xl">{title}</h2>
          {intro && <div className="mt-2 leading-relaxed text-ink-soft">{intro}</div>}
        </div>
        {action && <div className="flex flex-wrap gap-3">{action}</div>}
      </div>
      {children && <div className="mt-6">{children}</div>}
    </section>
  );
}

/** The row of buttons at the bottom of a dialog. */
export function DialogActions({ children }: { children: ReactNode }) {
  return <div className="mt-6 flex flex-wrap justify-end gap-3">{children}</div>;
}

/** One fact in a summary box: a label on the left, the figure on the right. */
export function SummaryRow({ label, children, strong }: { label: ReactNode; children: ReactNode; strong?: boolean }) {
  return (
    <div className={cx("flex items-baseline justify-between gap-4 text-[0.95rem]", strong && "font-semibold")}>
      <span className={strong ? undefined : "text-ink-soft"}>{label}</span>
      <span className="figure text-right">{children}</span>
    </div>
  );
}

// --- tables that become lists on a phone -------------------------------------------
//
// A table with a button in its last column pushes that button off the side of
// a phone. So each of the office's tables is drawn twice: as a table where the
// screen is wide enough for every column, and as a stacked list where it is not.
// Only one of the two is ever displayed, so only one is read out or tabbed through.

/** The table, shown from tablet width up ("md") or from laptop width up ("lg"). */
export function WideOnly({ from = "md", children, className }: { from?: "md" | "lg"; children: ReactNode; className?: string }) {
  return <div className={cx(from === "lg" ? "hidden lg:block" : "hidden md:block", className)}>{children}</div>;
}

/** The same rows one under the other, shown below the width at which the table takes over. */
export function StackedList({ until = "md", children, className }: { until?: "md" | "lg"; children: ReactNode; className?: string }) {
  return (
    <ul className={cx("divide-y divide-rule-soft border-y border-rule-soft", until === "lg" ? "lg:hidden" : "md:hidden", className)}>{children}</ul>
  );
}

interface OwnerLine {
  id: string;
  userId: string;
  fullName: string;
  units: number;
  amountCents: number;
}

/** The owners' lines of a payout or of a call for money: who, how many shares, how much, where it stands and what can be done. */
export function OwnerLines<Line extends OwnerLine>({
  lines,
  holders,
  stateHeading,
  state,
  actions,
}: {
  lines: readonly Line[];
  holders: readonly HolderDto[];
  /** Heading of the column that says where each line stands. */
  stateHeading: string;
  state: (line: Line) => ReactNode;
  /** The buttons for a line, or nothing when the line is settled. */
  actions: (line: Line) => ReactNode;
}) {
  const stableIds = new Set(holders.filter((holder) => holder.isStable).map((holder) => holder.userId));
  const owner = (line: Line) => (
    <>
      {line.fullName}
      {stableIds.has(line.userId) && <span className="font-normal text-ink-faint"> (the stable)</span>}
    </>
  );

  return (
    <>
      <StackedList>
        {lines.map((line) => {
          const buttons = actions(line);
          return (
            <li key={line.id} className="py-3.5">
              <div className="flex items-baseline justify-between gap-4">
                <p className="min-w-0 font-medium">{owner(line)}</p>
                <p className="figure shrink-0 font-medium">{usd2(line.amountCents)}</p>
              </div>
              <p className="text-sm text-ink-faint">{plural(line.units, "share")}</p>
              <div className="mt-2">{state(line)}</div>
              {buttons && <div className="mt-3 flex flex-wrap gap-2">{buttons}</div>}
            </li>
          );
        })}
      </StackedList>
      <WideOnly>
        <TableScroll>
          <table className="w-full min-w-[600px] border-collapse">
            <thead>
              <tr>
                <th className={TH}>Owner</th>
                <th className={TH_NUM}>Shares</th>
                <th className={TH_NUM}>Amount</th>
                <th className={TH}>{stateHeading}</th>
                <th className={TH}>
                  <span className="sr-only">What you can do</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.id}>
                  <td className={TD}>{owner(line)}</td>
                  <td className={TD_NUM}>{count(line.units)}</td>
                  <td className={cx(TD_NUM, "font-medium")}>{usd2(line.amountCents)}</td>
                  <td className={TD}>{state(line)}</td>
                  <td className={cx(TD, "text-right whitespace-nowrap")}>
                    <div className="flex justify-end gap-2">{actions(line)}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      </WideOnly>
    </>
  );
}

// --- confirmation ------------------------------------------------------------------

/** Asks before anything that moves money or cannot be undone, saying exactly what will happen. */
export function ConfirmDialog({
  open,
  onClose,
  title,
  children,
  confirmLabel,
  onConfirm,
  busy,
  error,
  danger,
  disabled,
  backLabel = "Go back",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  busy?: boolean;
  error?: unknown;
  /** The action cannot be undone. */
  danger?: boolean;
  disabled?: boolean;
  backLabel?: string;
}) {
  return (
    <Dialog open={open} onClose={onClose} title={title}>
      <div className="space-y-3 leading-relaxed text-ink-soft">{children}</div>
      <ErrorNotice error={error} className="mt-4" />
      <DialogActions>
        <Button variant="secondary" onClick={onClose}>
          {backLabel}
        </Button>
        <Button variant={danger ? "accent" : "primary"} busy={busy} disabled={disabled} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// --- form fields -------------------------------------------------------------------

export const INPUT_CLASS =
  "block w-full rounded-md border border-ink/25 bg-card px-3 py-2 text-[0.95rem] text-ink placeholder:text-ink-faint/70 " +
  "focus:border-turf focus:outline-2 focus:outline-offset-0 focus:outline-turf/35 disabled:bg-paper-deep disabled:text-ink-faint";

export function DateField({
  label,
  value,
  onChange,
  min,
  max,
  hint,
  error,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  hint?: ReactNode;
  error?: string;
  className?: string;
}) {
  return <TextField type="date" label={label} value={value} onChange={onChange} min={min} max={max} hint={hint} error={error} className={className} />;
}

/** A select whose options are grouped under headings. */
export function GroupedSelectField<Value extends string>({
  label,
  hint,
  error,
  value,
  onChange,
  groups,
  className,
}: {
  label: string;
  hint?: ReactNode;
  error?: string;
  value: Value;
  onChange: (value: Value) => void;
  groups: readonly { label: string; options: readonly { value: Value; label: string }[] }[];
  className?: string;
}) {
  return (
    <Field label={label} hint={hint} error={error} className={className}>
      {(field) => (
        <select
          {...field}
          className={cx(INPUT_CLASS, "pr-8", error && "border-cherry")}
          value={value}
          onChange={(event) => onChange(event.target.value as Value)}
        >
          {groups.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      )}
    </Field>
  );
}

// --- payments ----------------------------------------------------------------------

export interface PaymentValue {
  paymentMethod: PaymentMethod;
  paymentReference: string;
}

export const EMPTY_PAYMENT: PaymentValue = { paymentMethod: "ach", paymentReference: "" };

export function paymentInput(value: PaymentValue): PaymentReferenceInput {
  return { paymentMethod: value.paymentMethod, paymentReference: value.paymentReference.trim() || null };
}

/**
 * The server stores how a payment travelled as "ach" or "ach: 20417". This
 * turns that back into words: "ACH / bank transfer, ref. 20417".
 */
export function describePayment(note: string | null): string | null {
  if (!note) return null;
  const [method = "", ...rest] = note.split(": ");
  const reference = rest.join(": ").trim();
  if (!(method in PAYMENT_METHODS)) return note;
  const label = PAYMENT_METHODS[method as PaymentMethod];
  return reference ? `${label}, ref. ${reference}` : label;
}

/** How a payment travelled and the number to match it to a bank statement. */
export function PaymentFields({
  value,
  onChange,
  errors,
  direction,
}: {
  value: PaymentValue;
  onChange: (value: PaymentValue) => void;
  errors?: Record<string, string>;
  /** "in" when the stable received the money, "out" when it sent it. */
  direction: "in" | "out";
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <SelectField
        label={direction === "in" ? "How it arrived" : "How it was sent"}
        value={value.paymentMethod}
        onChange={(paymentMethod) => onChange({ ...value, paymentMethod })}
        options={optionsFrom(PAYMENT_METHODS)}
        error={errors?.paymentMethod}
      />
      <TextField
        label="Reference"
        optional
        value={value.paymentReference}
        onChange={(paymentReference) => onChange({ ...value, paymentReference })}
        maxLength={120}
        hint="A transfer or cheque number, to match it to the bank statement."
        error={errors?.paymentReference}
      />
    </div>
  );
}

// --- splitting an amount between owners ----------------------------------------------

/** Each owner's part of an amount, split by shares exactly as the server will split it. */
export function ownerSplit(holders: readonly HolderDto[], totalCents: number): number[] | null {
  if (holders.length === 0 || !Number.isSafeInteger(totalCents) || totalCents <= 0) return null;
  return attempt(() =>
    allocateProRata(
      totalCents,
      holders.map((holder) => holder.units),
    ),
  );
}

export function OwnerSplit({
  holders,
  totalCents,
  amountLabel,
  unitsTotal,
}: {
  holders: readonly HolderDto[];
  totalCents: number | null;
  amountLabel: string;
  unitsTotal: number;
}) {
  const amounts = totalCents === null ? null : ownerSplit(holders, totalCents);
  return (
    <TableScroll>
      <table className="w-full min-w-[320px] border-collapse">
        <thead>
          <tr>
            <th className={TH}>Owner</th>
            <th className={TH_NUM}>Shares</th>
            <th className={TH_NUM}>{amountLabel}</th>
          </tr>
        </thead>
        <tbody>
          {holders.map((holder, index) => (
            <tr key={holder.userId}>
              <td className={TD}>
                {holder.fullName}
                {holder.isStable && <span className="text-ink-faint"> (the stable)</span>}
              </td>
              <td className={TD_NUM}>
                {count(holder.units)} <span className="text-ink-faint">({percentOfHorse((holder.units / unitsTotal) * 100)})</span>
              </td>
              <td className={cx(TD_NUM, "font-medium")}>{amounts ? usd2(amounts[index] ?? 0) : "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}
