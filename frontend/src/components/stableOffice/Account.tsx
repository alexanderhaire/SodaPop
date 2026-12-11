/**
 * The stable's account once its shares are issued: what is in it, every
 * entry with a way to reverse the stable's own, what the stable spends on
 * itself, and its fee, charged a month at a time.
 */

import { useState } from "react";
import { Plus, Undo2 } from "lucide-react";
import {
  feeEntryDate,
  MANUAL_STABLE_ACCOUNT_CATEGORIES,
  signedStableAmount,
  STABLE_ACCOUNT_CATEGORIES,
  stableAccountEntryInputSchema,
  stableFeeInputSchema,
  type StableAccountEntryDto,
  type StableAccountEntryInput,
  type StableFeeMonthDto,
} from "@sodapop/shared";
import { api, fieldErrors } from "../../lib/api.ts";
import { formatDate, pct, plural, usd, usd2 } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { bookToday, check, ConfirmDialog, DateField, DialogActions, Panel, SummaryRow, useFormErrors } from "../manage/shared.tsx";
import { Receipt, ReceiptTotal } from "../Receipt.tsx";
import { StableAccountTable, StableAccountTotals } from "../stableShares.tsx";
import {
  Badge,
  Button,
  cx,
  Dialog,
  ErrorNotice,
  MoneyField,
  SelectField,
  Stat,
  TableScroll,
  TD,
  TD_NUM,
  TextField,
  TH,
  TH_NUM,
  useHoldDialogOpen,
} from "../ui.tsx";
import { HoldOpen, issuedOn, type FundSectionProps } from "./parts.tsx";

type ManualCategory = (typeof MANUAL_STABLE_ACCOUNT_CATEGORIES)[number];

const CATEGORY_OPTIONS = MANUAL_STABLE_ACCOUNT_CATEGORIES.map((category) => ({
  value: category,
  label: STABLE_ACCOUNT_CATEGORIES[category].label,
}));

function AddEntry({ office, onClose, onDone }: { office: FundSectionProps["office"]; onClose: () => void; onDone: (message: string) => void }) {
  const today = bookToday();
  const start = issuedOn(office);
  const [category, setCategory] = useState<ManualCategory>("stable_cost");
  const [amountCents, setAmountCents] = useState<number | null>(null);
  const [entryDate, setEntryDate] = useState(today);
  const [memo, setMemo] = useState("");
  const save = useSave((input: StableAccountEntryInput) => api.post<{ id: string }>(`/manage/stable-shares/${office.fund.id}/entries`, input));
  useHoldDialogOpen(save.isPending);
  const { errors, setErrors, edit } = useFormErrors(save);

  const info = STABLE_ACCOUNT_CATEGORIES[category];
  const moneyIn = info.direction === "in";
  const balance = office.balanceCents;
  const signed = amountCents !== null && amountCents > 0 ? signedStableAmount(category, amountCents) : null;
  const shown = { ...errors, ...fieldErrors(save.error) };

  function submit() {
    const problems: Record<string, string> = {};
    if (entryDate > today) problems.entryDate = "Use today's date or earlier";
    else if (start && entryDate < start) problems.entryDate = `The account opens on ${formatDate(start)}, the day the shares were issued`;
    const checked = check(stableAccountEntryInputSchema, { entryDate, category, amountCents, memo });
    if (checked.fields || Object.keys(problems).length > 0) {
      setErrors({ ...checked.fields, ...problems });
      return;
    }
    setErrors({});
    const input = checked.value;
    save.mutate(input, {
      onSuccess: () =>
        onDone(`Entry posted: ${usd2(signedStableAmount(input.category, input.amountCents))} for ${STABLE_ACCOUNT_CATEGORIES[input.category].label.toLowerCase()}.`),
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
        <SelectField
          label="What it is"
          value={category}
          onChange={edit(setCategory, "category")}
          options={CATEGORY_OPTIONS}
          error={shown.category}
          className="sm:col-span-2"
          hint={
            <>
              <strong className="font-semibold text-ink-soft">{moneyIn ? "Money into the account." : "Money out of the account."}</strong> {info.hint}
            </>
          }
        />
        <MoneyField
          label="Amount"
          value={amountCents}
          onChange={edit(setAmountCents, "amountCents")}
          error={shown.amountCents}
          hint={moneyIn ? "Type it as a plain figure. It is added to the account." : "Type it as a plain figure. It is taken off the account."}
        />
        <DateField
          label={moneyIn ? "Date received" : "Date paid"}
          value={entryDate}
          onChange={edit(setEntryDate, "entryDate", "date")}
          min={start}
          max={today}
          error={shown.entryDate ?? shown.date}
          hint="Between the day the shares were issued and today."
        />
        <TextField
          label="Description"
          value={memo}
          onChange={edit(setMemo, "memo")}
          maxLength={300}
          error={shown.memo}
          className="sm:col-span-2"
          placeholder={moneyIn ? "Sponsorship from the feed merchant, spring meet" : "Accountant's fee for the stable's yearly return"}
          hint="The stable's owners read this on its account."
        />
      </div>

      {signed !== null && (
        <div className="mt-5 space-y-1.5 rounded-md bg-paper px-4 py-3">
          <SummaryRow label="In the account now">{usd2(balance)}</SummaryRow>
          <SummaryRow label="This entry">
            <span className={signed < 0 ? "text-cherry-deep" : "text-turf"}>{usd2(signed)}</span>
          </SummaryRow>
          <SummaryRow label="In the account afterwards" strong>
            <span className={balance + signed < 0 ? "text-cherry-deep" : undefined}>{usd2(balance + signed)}</span>
          </SummaryRow>
        </div>
      )}

      <p className="mt-4 text-sm leading-relaxed text-ink-faint">
        Once posted, an entry cannot be edited or deleted. A mistake is put right with a reversal, which owners can also see.
      </p>
      <ErrorNotice error={save.error} className="mt-4" />
      <DialogActions>
        <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
          Cancel
        </Button>
        <Button type="submit" busy={save.isPending}>
          Post the entry
        </Button>
      </DialogActions>
    </form>
  );
}

function ReverseEntry({ entry, onClose, onDone }: { entry: StableAccountEntryDto; onClose: () => void; onDone: (message: string) => void }) {
  const reverse = useSave((_: void) => api.post(`/manage/stable-entries/${entry.id}/reverse`));
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title="Reverse this entry?"
      confirmLabel={`Post a reversal of ${usd2(-entry.amountCents)}`}
      danger
      busy={reverse.isPending}
      error={reverse.error}
      onConfirm={() => reverse.mutate(undefined, { onSuccess: () => onDone(`Reversal posted: ${usd2(-entry.amountCents)}.`) })}
    >
      <HoldOpen saving={reverse.isPending} />
      <div className="space-y-1.5 rounded-md bg-paper px-4 py-3 text-ink">
        <SummaryRow label={formatDate(entry.entryDate)}>{usd2(entry.amountCents)}</SummaryRow>
        <p className="text-sm">{entry.memo}</p>
        <p className="text-xs text-ink-faint">{STABLE_ACCOUNT_CATEGORIES[entry.category].label}</p>
      </div>
      <p>
        A new entry dated today, for the opposite amount, is added to the account. Both entries stay on the record and the stable's owners can
        see them both.
      </p>
      {entry.category === "stable_fee" && <p>The month goes back among those whose fee has not been charged, so it can be charged again.</p>}
      <p>A reversal cannot itself be reversed. If you reverse the wrong entry, post it again as a new one.</p>
    </ConfirmDialog>
  );
}

function ChargeFee({
  office,
  month,
  onClose,
  onDone,
}: {
  office: FundSectionProps["office"];
  month: StableFeeMonthDto;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const charge = useSave((input: { month: string }) => api.post<{ id: string }>(`/manage/stable-shares/${office.fund.id}/fees`, input));
  const [problem, setProblem] = useState<Error | null>(null);
  const closing = office.fund.closing;
  // A month is offered only once it has ended, so its fee is dated its last day.
  const dated = feeEntryDate(month.month, bookToday());

  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={`Charge the fee for ${month.label}?`}
      confirmLabel={`Charge ${usd2(month.amountCents)}`}
      busy={charge.isPending}
      error={problem ?? charge.error}
      onConfirm={() => {
        const checked = check(stableFeeInputSchema, { month: month.month });
        if (!checked.value) {
          setProblem(new Error(checked.fields.month ?? "Pick a month"));
          return;
        }
        charge.mutate(checked.value, { onSuccess: () => onDone(`The fee for ${month.label} is on the account: ${usd2(month.amountCents)}.`) });
      }}
    >
      <HoldOpen saving={charge.isPending} />
      <p>
        <span className="figure text-ink">{usd2(month.amountCents)}</span> comes out of the stable's account, dated {formatDate(dated)}, the
        month's last day.
        {closing &&
          (month.days
            ? ` The shares were issued part way through ${month.label}, so it is charged for ${month.days.charged} of its ${month.days.inMonth} days: that part of a twelfth of ${pct(closing.feeBps)} a year of the ${usd(closing.paidInCents)} members paid in.`
            : ` It is a twelfth of ${pct(closing.feeBps)} a year of the ${usd(closing.paidInCents)} members paid in.`)}
      </p>
      <p>The stable's owners see it on the account. If it was a mistake, reverse it.</p>
    </ConfirmDialog>
  );
}

function FeeMonths({ office, onCharge }: { office: FundSectionProps["office"]; onCharge: (month: StableFeeMonthDto) => void }) {
  const { feeMonths } = office;
  const closing = office.fund.closing;
  const due = feeMonths.filter((month) => !month.charged);
  if (!closing || closing.feeBps === 0) {
    return <p className="leading-relaxed text-ink-soft">The stable charges no fee, so there is nothing to charge.</p>;
  }
  if (closing.feeYearlyCents <= 0) {
    return <p className="leading-relaxed text-ink-soft">The fee comes to less than a cent a year, so there is nothing to charge.</p>;
  }
  // The yearly fee is the figure that binds. The monthly one is a plain twelfth, shown to give an idea: the months
  // in the table can differ from it by a cent, so that twelve of them add up to the year exactly.
  const terms = `${pct(closing.feeBps)} a year of the ${usd(closing.paidInCents)} members paid in comes to ${usd2(closing.feeYearlyCents)} a year, ${usd2(closing.feeMonthlyCents)} for a typical month.`;
  if (feeMonths.length === 0) {
    return (
      <p className="leading-relaxed text-ink-soft">
        {terms} A month's fee can be charged once the month has ended, and none has ended since the shares were issued. The first is
        charged by the day, from the day they were issued.
      </p>
    );
  }
  const newestFirst = [...feeMonths].reverse();
  return (
    <div>
      <p className="leading-relaxed text-ink-soft">
        {terms} A month's fee can be charged once the month has ended, and the month the shares were issued in is charged by the day.
        Charge each month once; nothing is taken until you do.{" "}
        {due.length > 0 ? `${plural(due.length, "month")} not charged yet.` : "Every month that has ended has been charged."}
      </p>
      <TableScroll label="The stable's fee, month by month" className="mt-4">
        <table className="w-full min-w-[420px] border-collapse">
          <thead>
            <tr>
              <th className={TH}>Month</th>
              <th className={TH_NUM}>Fee</th>
              <th className={TH}>
                <span className="sr-only">Charged or not</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {newestFirst.map((month) => (
              <tr key={month.month}>
                <td className={TD}>
                  {month.label}
                  {month.days && (
                    <span className="block text-sm text-ink-faint">
                      {month.days.charged} of its {month.days.inMonth} days
                    </span>
                  )}
                </td>
                <td className={TD_NUM}>{usd2(month.amountCents)}</td>
                <td className={cx(TD, "text-right whitespace-nowrap")}>
                  {month.charged ? (
                    <Badge tone="turf">Charged</Badge>
                  ) : (
                    <Button size="sm" variant="secondary" onClick={() => onCharge(month)} aria-label={`Charge the fee for ${month.label}`}>
                      Charge
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </div>
  );
}

export function StableAccount({ office, notify }: FundSectionProps) {
  const { balanceCents, entries } = office;
  const closing = office.fund.closing;
  const [adding, setAdding] = useState(false);
  const [reversing, setReversing] = useState<StableAccountEntryDto | null>(null);
  const [charging, setCharging] = useState<StableFeeMonthDto | null>(null);

  const done = (message: string) => {
    setAdding(false);
    setReversing(null);
    setCharging(null);
    notify(message);
  };

  return (
    <div className="space-y-10">
      <Panel
        title="The stable's account"
        intro="Everything that comes into the stable and goes out of it, as its owners see it. SodaPop posts the stable's part of each horse's payouts, fees and calls as the money moves. You post what the stable spends on itself and any other income."
        action={
          <Button onClick={() => setAdding(true)}>
            <Plus className="size-4" aria-hidden /> Add an entry
          </Button>
        }
      >
        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-3">
          <Stat label="In the account" value={usd2(balanceCents)} tone={balanceCents < 0 ? "cherry" : "turf"} />
          {closing && <Stat label="Paid in by members" value={usd2(closing.paidInCents)} hint={plural(closing.unitsSold, "share")} />}
          {closing && (
            <Stat
              label="The stable's fee"
              value={closing.feeBps > 0 ? `${pct(closing.feeBps)} a year` : "None"}
              // The monthly figure is a plain twelfth, to give an idea. What each month is charged is in the table below.
              hint={closing.feeBps > 0 ? `${usd2(closing.feeYearlyCents)} a year, ${usd2(closing.feeMonthlyCents)} a month` : undefined}
            />
          )}
        </div>
      </Panel>

      <div className="grid items-start gap-x-10 gap-y-10 lg:grid-cols-2">
        <section aria-labelledby="stable-fee-months" className="min-w-0">
          <h3 id="stable-fee-months" className="text-xl font-semibold">
            The stable's fee, month by month
          </h3>
          <div className="mt-3">
            <FeeMonths office={office} onCharge={setCharging} />
          </div>
        </section>
        <Receipt title="Totals" subtitle="Since the shares were issued, by kind" torn={false}>
          {entries.length > 0 ? <StableAccountTotals entries={entries} /> : <p className="text-sm text-ink-soft">Nothing has been posted yet.</p>}
          <ReceiptTotal label="In the account" amountCents={balanceCents} tone={balanceCents < 0 ? "cherry" : "turf"} />
        </Receipt>
      </div>

      <section aria-labelledby="stable-account-entries">
        <h3 id="stable-account-entries" className="text-xl font-semibold">
          Every entry
        </h3>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-ink-soft">
          Newest first, with the balance after each one. You can reverse the entries you posted and the monthly fee. Entries SodaPop posted as
          money moved are put right where they came from.
        </p>
        <div className="mt-4">
          <StableAccountTable
            entries={entries}
            balanceCents={balanceCents}
            action={(entry) =>
              entry.reversible && !entry.reversed ? (
                <Button size="sm" variant="ghost" onClick={() => setReversing(entry)} aria-label={`Reverse the entry: ${entry.memo}`}>
                  <Undo2 className="size-4" aria-hidden /> Reverse
                </Button>
              ) : null
            }
          />
        </div>
      </section>

      <Dialog open={adding} onClose={() => setAdding(false)} title="Add an entry" wide>
        <AddEntry office={office} onClose={() => setAdding(false)} onDone={done} />
      </Dialog>
      {reversing && <ReverseEntry entry={reversing} onClose={() => setReversing(null)} onDone={done} />}
      {charging && <ChargeFee office={office} month={charging} onClose={() => setCharging(null)} onDone={done} />}
    </div>
  );
}
