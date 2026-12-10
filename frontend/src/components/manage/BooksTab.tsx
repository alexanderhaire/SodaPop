/**
 * The ledger: every dollar in or out of the horse's account. Entries are
 * added and reversed here; nothing is ever edited or deleted.
 */

import { useMemo, useState, type ReactNode } from "react";
import { FileText, Plus, Undo2 } from "lucide-react";
import {
  LEDGER_CATEGORIES,
  LEDGER_GROUP_LABELS,
  ledgerEntryInputSchema,
  MANUAL_LEDGER_CATEGORIES,
  signedLedgerAmount,
  type LedgerCategory,
  type LedgerEntryDto,
  type LedgerEntryInput,
  type LedgerGroup,
  type OfferingDetailDto,
} from "@sodapop/shared";
import { api, fieldErrors } from "../../lib/api.ts";
import { formatDate, usd2 } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { LedgerTable } from "../books.tsx";
import { UploadField } from "../Upload.tsx";
import { Button, cx, Dialog, ErrorNotice, MoneyField, SelectField, Stat, TextField, useHoldDialogOpen } from "../ui.tsx";
import {
  bookStart,
  bookToday,
  check,
  ConfirmDialog,
  DateField,
  DialogActions,
  GroupedSelectField,
  Panel,
  StackedList,
  SummaryRow,
  useArrivalAction,
  useFormErrors,
  WideOnly,
  type TabProps,
} from "./shared.tsx";

const GROUP_ORDER: LedgerGroup[] = ["upkeep", "race_costs", "administration", "racing_income", "capital"];

const CATEGORY_GROUPS = GROUP_ORDER.map((group) => ({
  label: LEDGER_GROUP_LABELS[group],
  options: MANUAL_LEDGER_CATEGORIES.filter((category) => LEDGER_CATEGORIES[category].group === group).map((category) => ({
    value: category,
    label: LEDGER_CATEGORIES[category].label,
  })),
})).filter((group) => group.options.length > 0);

/** Whether the server will accept a reversal of this entry. */
export function canReverse(entry: LedgerEntryDto): boolean {
  return (
    entry.reversesEntryId === null &&
    entry.reversedByEntryId === null &&
    entry.raceId === null &&
    entry.distributionId === null &&
    entry.capitalCallId === null &&
    entry.category !== "reserve_funding"
  );
}

function AddEntry({ offering, onClose, onDone }: { offering: OfferingDetailDto; onClose: () => void; onDone: (message: string) => void }) {
  const today = bookToday();
  const start = bookStart(offering);
  const [entryDate, setEntryDate] = useState(today);
  const [category, setCategory] = useState<LedgerCategory>("training");
  const [amountCents, setAmountCents] = useState<number | null>(null);
  const [memo, setMemo] = useState("");
  const [payee, setPayee] = useState("");
  const [documentUrl, setDocumentUrl] = useState<string | null>(null);
  const save = useSave((input: LedgerEntryInput) => api.post<{ id: string }>(`/manage/offerings/${offering.id}/ledger`, input));
  useHoldDialogOpen(save.isPending);
  const { errors, setErrors, edit } = useFormErrors(save);

  const info = LEDGER_CATEGORIES[category];
  const moneyIn = info.direction === "in";
  const balance = offering.books?.balanceCents ?? 0;
  const signed = amountCents !== null && amountCents > 0 ? signedLedgerAmount(category, amountCents) : null;
  const shown = { ...errors, ...fieldErrors(save.error) };

  function submit() {
    const problems: Record<string, string> = {};
    if (entryDate > today) problems.entryDate = "Use today's date or earlier";
    else if (start && entryDate < start) problems.entryDate = `The books open on ${formatDate(start)}, the day the offering closed`;
    const checked = check(ledgerEntryInputSchema, {
      entryDate,
      category,
      amountCents,
      memo,
      payee: payee.trim() || null,
      documentUrl,
    });
    if (checked.fields || Object.keys(problems).length > 0) {
      setErrors({ ...checked.fields, ...problems });
      return;
    }
    setErrors({});
    save.mutate(checked.value, {
      onSuccess: () =>
        onDone(
          `Entry posted: ${usd2(signedLedgerAmount(checked.value.category, checked.value.amountCents))} for ${LEDGER_CATEGORIES[checked.value.category].label.toLowerCase()}.`,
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
      <div className="grid gap-4 sm:grid-cols-2">
        <GroupedSelectField
          label="What it is"
          value={category}
          onChange={edit(setCategory, "category")}
          groups={CATEGORY_GROUPS}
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
          hint="Between the day the offering closed and today."
        />
        <TextField
          label="Description"
          value={memo}
          onChange={edit(setMemo, "memo")}
          maxLength={300}
          error={shown.memo}
          className="sm:col-span-2"
          placeholder={moneyIn ? "State-bred owner award, November" : "Training, 30 days at $100"}
          hint="Owners read this on their statement."
        />
        <TextField
          label={moneyIn ? "Received from" : "Paid to"}
          optional
          value={payee}
          onChange={edit(setPayee, "payee")}
          maxLength={120}
          error={shown.payee}
          className="sm:col-span-2"
        />
        <UploadField
          label="Receipt or invoice"
          optional
          value={documentUrl}
          onChange={edit(setDocumentUrl, "documentUrl")}
          accept="any"
          error={shown.documentUrl}
          className="sm:col-span-2"
          hint="PDF or photo, up to 10 MB. Owners can open it from the ledger."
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

function ReverseEntry({ entry, onClose, onDone }: { entry: LedgerEntryDto; onClose: () => void; onDone: (message: string) => void }) {
  const reverse = useSave((_: void) => api.post<{ id: string }>(`/manage/ledger/${entry.id}/reverse`));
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
      <div className="space-y-1.5 rounded-md bg-paper px-4 py-3 text-ink">
        <SummaryRow label={formatDate(entry.entryDate)}>{usd2(entry.amountCents)}</SummaryRow>
        <p className="text-sm">{entry.memo}</p>
        <p className="text-xs text-ink-faint">
          {LEDGER_CATEGORIES[entry.category].label}
          {entry.payee ? ` · ${entry.payee}` : ""}
        </p>
      </div>
      <p>
        A new entry dated today, for the opposite amount, is added to the ledger. Both entries stay on the record and owners can see them
        both.
      </p>
      <p>A reversal cannot itself be reversed. If you reverse the wrong entry, post it again as a new one.</p>
    </ConfirmDialog>
  );
}

/**
 * The ledger as a stacked list, for a phone, where the table's last columns
 * and the Reverse button would sit off the side of the screen.
 */
export function LedgerList({
  entries,
  balanceCents,
  action,
}: {
  entries: LedgerEntryDto[];
  /** Balance after the newest entry. When given, each entry shows the balance after it. */
  balanceCents?: number;
  action?: (entry: LedgerEntryDto) => ReactNode;
}) {
  // Newest first, as in the table: the balance after each entry is found by walking down from the top.
  let running = balanceCents ?? 0;
  const rows = entries.map((entry) => {
    const after = running;
    running -= entry.amountCents;
    return { entry, after };
  });

  return (
    <StackedList>
      {rows.map(({ entry, after }) => {
        const undone = entry.reversedByEntryId !== null;
        const faded = undone || entry.reversesEntryId !== null;
        const button = action?.(entry);
        return (
          <li key={entry.id} className={cx("py-3.5", faded && "text-ink-faint")}>
            <div className="flex items-baseline justify-between gap-4">
              <p className="text-sm text-ink-faint">{formatDate(entry.entryDate)}</p>
              <p className={cx("figure shrink-0", entry.amountCents < 0 ? "text-cherry-deep" : "text-turf", faded && "opacity-60")}>
                {usd2(entry.amountCents)}
              </p>
            </div>
            <p className={cx("mt-0.5", undone && "line-through decoration-ink-faint")}>{entry.memo}</p>
            <p className="text-xs text-ink-faint">
              {LEDGER_CATEGORIES[entry.category].label}
              {entry.payee ? ` · ${entry.payee}` : ""}
              {undone ? " · reversed" : ""}
            </p>
            {(balanceCents !== undefined || entry.documentUrl || button) && (
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                {balanceCents !== undefined && (
                  <p className="text-xs text-ink-faint">
                    Balance afterwards <span className="figure text-ink-soft">{usd2(after)}</span>
                  </p>
                )}
                {entry.documentUrl && (
                  <a
                    href={entry.documentUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-turf hover:underline"
                  >
                    <FileText className="size-3.5" aria-hidden /> Receipt
                  </a>
                )}
                {button && <div className="ml-auto">{button}</div>}
              </div>
            )}
          </li>
        );
      })}
    </StackedList>
  );
}

type Filter = "all" | LedgerGroup;

const PAGE = 40;

export function BooksTab({ data, notify }: TabProps) {
  const { offering } = data;
  const books = offering.books;
  const active = offering.status === "active";
  const arrivedToAdd = useArrivalAction("add");
  const [adding, setAdding] = useState(arrivedToAdd && active);
  const [reversing, setReversing] = useState<LedgerEntryDto | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [limit, setLimit] = useState(PAGE);

  const filtered = useMemo(
    () => (books ? (filter === "all" ? books.entries : books.entries.filter((entry) => LEDGER_CATEGORIES[entry.category].group === filter)) : []),
    [books, filter],
  );
  if (!books) return null;

  const visible = filtered.slice(0, limit);
  const filterOptions: { value: Filter; label: string }[] = [
    { value: "all", label: "Everything" },
    ...(["racing_income", "race_costs", "upkeep", "administration", "capital"] as const).map((group) => ({
      value: group,
      label: LEDGER_GROUP_LABELS[group],
    })),
  ];
  const done = (message: string) => {
    setAdding(false);
    setReversing(null);
    notify(message);
  };
  // A running balance only makes sense when no entry is filtered out.
  const runningFrom = filter === "all" ? books.balanceCents : undefined;
  const reverseButton = (entry: LedgerEntryDto, variant: "ghost" | "secondary") =>
    canReverse(entry) ? (
      <Button size="sm" variant={variant} onClick={() => setReversing(entry)} aria-label={`Reverse the entry: ${entry.memo}`}>
        <Undo2 className="size-4" aria-hidden /> Reverse
      </Button>
    ) : null;

  return (
    <div className="space-y-8">
      <Panel
        title="The books"
        intro={
          active
            ? "Every bill paid and every dollar received for this horse is posted here, and every owner can read it. Race results, payouts and owners' contributions post their own entries from their tabs."
            : "The books are closed. This is the full record of the horse's account."
        }
        action={
          active && (
            <Button onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden /> Add an entry
            </Button>
          )
        }
      >
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
          <Stat label="In the account" value={usd2(books.balanceCents)} tone={books.balanceCents < 0 ? "cherry" : "turf"} />
          <SelectField label="Show" value={filter} onChange={(next) => { setFilter(next); setLimit(PAGE); }} options={filterOptions} className="w-56" />
        </div>
      </Panel>

      {filtered.length === 0 ? (
        <p className="text-ink-soft">{filter === "all" ? "Nothing has been posted yet." : "Nothing has been posted in this group."}</p>
      ) : (
        <>
          <LedgerList entries={visible} balanceCents={runningFrom} action={active ? (entry) => reverseButton(entry, "secondary") : undefined} />
          <WideOnly>
            <LedgerTable entries={visible} balanceCents={runningFrom} action={active ? (entry) => reverseButton(entry, "ghost") : undefined} />
          </WideOnly>
          {filtered.length > visible.length && (
            <div className="text-center">
              <Button variant="secondary" onClick={() => setLimit(filtered.length)}>
                Show all {filtered.length.toLocaleString("en-US")} entries
              </Button>
            </div>
          )}
        </>
      )}

      <Dialog open={adding} onClose={() => setAdding(false)} title="Add an entry" wide>
        <AddEntry offering={offering} onClose={() => setAdding(false)} onDone={done} />
      </Dialog>
      {reversing && <ReverseEntry entry={reversing} onClose={() => setReversing(null)} onDone={done} />}
    </div>
  );
}
