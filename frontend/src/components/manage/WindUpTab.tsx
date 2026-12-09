/**
 * Winding up: the horse has been sold, claimed, retired or has died, the last
 * money has gone out, and the books close for good.
 */

import { useState, type ReactNode } from "react";
import { Circle, CircleAlert, CircleCheck } from "lucide-react";
import { bpsOf, WIND_UP_REASONS, windUpInputSchema, type WindUpInput, type WindUpReason } from "@sodapop/shared";
import { api, fieldErrors } from "../../lib/api.ts";
import { count, formatDate, pct, plural, usd0, usd2 } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { Button, Checkbox, cx, Notice, optionsFrom, SelectField, TextAreaField } from "../ui.tsx";
import { bookStart, bookToday, check, ConfirmDialog, DateField, Panel, useFormErrors, type TabProps } from "./shared.tsx";

const REASON_HINTS: Record<WindUpReason, string> = {
  sold: "The horse was sold privately or at auction. Its page will show it as sold.",
  claimed:
    "Another stable bought the horse out of a claiming race, where every runner is for sale at a set price. Its page will show it as claimed.",
  retired: "The horse has finished racing. Its page will show it as retired.",
  deceased: "The horse has died. Its page will say so.",
  other: "Anything else that ends the partnership. Say what in the note.",
};

type StepState = "done" | "todo" | "note";

function Step({ state, title, children, action }: { state: StepState; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 shrink-0">
        {state === "done" ? (
          <CircleCheck className="size-5 text-turf" aria-hidden />
        ) : state === "todo" ? (
          <CircleAlert className="size-5 text-cherry" aria-hidden />
        ) : (
          <Circle className="size-5 text-ink-faint" aria-hidden />
        )}
      </span>
      <div className="min-w-0">
        <p className="font-semibold">
          {title}
          <span className="sr-only">{state === "done" ? " (done)" : state === "todo" ? " (still to do)" : " (for you to check)"}</span>
        </p>
        <div className={cx("mt-0.5 text-sm leading-relaxed", state === "todo" ? "text-ink" : "text-ink-soft")}>{children}</div>
        {action && <div className="mt-2">{action}</div>}
      </div>
    </li>
  );
}

export function WindUpTab({ data, notify, goTo }: TabProps) {
  const { offering, holders, distributions, capitalCalls } = data;
  const { terms, horse } = offering;
  const books = offering.books;
  const balance = books?.balanceCents ?? 0;
  const today = bookToday();
  const start = bookStart(offering);

  const openCall = capitalCalls.find((call) => call.status === "open");
  const unsent = distributions.flatMap((distribution) => distribution.lines.filter((line) => line.status === "pending"));
  const unsentCents = unsent.reduce((sum, line) => sum + line.amountCents, 0);
  const ready = balance === 0 && !openCall && unsent.length === 0;

  // The stable's part of a gain on sale is a term of the listing that nobody applies automatically.
  const saleCents = books?.totalsByCategory.find((line) => line.category === "sale_proceeds")?.totalCents ?? 0;
  const gainCents = Math.max(saleCents - terms.valuationCents, 0);

  const [reason, setReason] = useState<WindUpReason>("sold");
  const [effectiveOn, setEffectiveOn] = useState(today);
  const [note, setNote] = useState("");
  const { errors, setErrors, edit } = useFormErrors();
  const [confirming, setConfirming] = useState<WindUpInput | null>(null);
  const [settled, setSettled] = useState(false);
  const save = useSave((input: WindUpInput) => api.post(`/manage/offerings/${offering.id}/wind-up`, input));
  const shown = { ...errors, ...fieldErrors(save.error) };

  function review() {
    const problems: Record<string, string> = {};
    if (effectiveOn > today) problems.effectiveOn = "Use today's date or earlier";
    else if (start && effectiveOn < start) problems.effectiveOn = `The partnership began on ${formatDate(start)}`;
    const checked = check(windUpInputSchema, { reason, note, effectiveOn });
    if (checked.fields || Object.keys(problems).length > 0) {
      setErrors({ ...checked.fields, ...problems });
      return;
    }
    setErrors({});
    save.reset();
    setSettled(false);
    setConfirming(checked.value);
  }

  return (
    <div className="space-y-10">
      <Panel
        title="Wind up the partnership"
        intro={`Winding up ends the partnership, the arrangement between ${horse.name}'s owners. You do it once the horse has been sold, claimed, retired or has died, and the last money has gone out. The books then close for good, and the owners keep the full record.`}
      >
        <h3 className="text-lg font-semibold">Before you can wind up</h3>
        <ol className="mt-4 max-w-3xl space-y-5">
          <Step
            state="note"
            title="Post the last bills and any money received"
            action={
              <Button size="sm" variant="secondary" onClick={() => goTo("books", "add")}>
                Add an entry
              </Button>
            }
          >
            The final training and vet bills, and any money from a sale, a claim or the insurer, all go on the ledger first. Only you know
            whether anything is still to come.
          </Step>

          {terms.saleCarryBps > 0 && (
            <Step state="note" title="Take the stable's part of a gain on sale, if there was one">
              The listing gives the stable {pct(terms.saleCarryBps)} of any gain over the {usd0(terms.valuationCents)} the horse was valued at.
              SodaPop does not work this out or post it for you. If the horse sold for more than that, post your part as a management fee before
              the final payout.{" "}
              {saleCents > 0 &&
                (gainCents > 0
                  ? `The ledger shows ${usd2(saleCents)} of sale money, which is ${usd2(gainCents)} over the valuation, so the stable's part comes to ${usd2(bpsOf(gainCents, terms.saleCarryBps))}.`
                  : `The ledger shows ${usd2(saleCents)} of sale money, which is not more than the valuation, so nothing is due to the stable.`)}
            </Step>
          )}

          <Step
            state={openCall ? "todo" : "done"}
            title="No call for money is open"
            action={
              openCall && (
                <Button size="sm" variant="secondary" onClick={() => goTo("calls")}>
                  Open capital calls
                </Button>
              )
            }
          >
            {openCall
              ? `The call of ${formatDate(openCall.calledOn)} is still open. Record or waive what is owed on it, or cancel it.`
              : "Nothing is owed by the owners."}
          </Step>

          <Step
            state={balance === 0 ? "done" : "todo"}
            title="The account is at exactly zero"
            action={
              balance > 0 ? (
                <Button size="sm" variant="secondary" onClick={() => goTo("payouts", "final")}>
                  Declare the final payout
                </Button>
              ) : balance < 0 ? (
                <Button size="sm" variant="secondary" onClick={() => goTo(openCall ? "calls" : "books")}>
                  {openCall ? "Open capital calls" : "Open the books"}
                </Button>
              ) : undefined
            }
          >
            {balance > 0
              ? `The account holds ${usd2(balance)}. Once the last bills are posted, declare a final payout. It sends the whole balance to the owners, by shares.`
              : balance < 0
                ? `The account is overdrawn by ${usd2(-balance)}. Ask the owners for the shortfall with a capital call, or correct the entry that caused it.`
                : "Nothing is left in the account."}
          </Step>

          <Step
            state={unsent.length > 0 ? "todo" : "done"}
            title="Every payout payment is marked as sent"
            action={
              unsent.length > 0 && (
                <Button size="sm" variant="secondary" onClick={() => goTo("payouts")}>
                  Open payouts
                </Button>
              )
            }
          >
            {unsent.length > 0
              ? `${plural(unsent.length, "payment")} totalling ${usd2(unsentCents)} ${unsent.length === 1 ? "is" : "are"} declared but not marked as sent. Send the money, then mark each one.`
              : "No owner is waiting for a payment."}
          </Step>
        </ol>
      </Panel>

      <section>
        <h2 className="text-2xl leading-tight font-semibold">End the partnership</h2>
        {!ready && (
          <Notice tone="info" className="mt-4 max-w-3xl">
            The steps above that are still to do come first. The form below opens once they are done.
          </Notice>
        )}
        <form
          className={cx("sheet mt-4 max-w-3xl p-5 sm:p-6", !ready && "opacity-60")}
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) review();
          }}
          noValidate
        >
          <fieldset disabled={!ready} className="grid gap-4 sm:grid-cols-2">
            <legend className="sr-only">End the partnership</legend>
            <SelectField
              label="What happened"
              value={reason}
              onChange={edit(setReason, "reason")}
              options={optionsFrom(WIND_UP_REASONS)}
              error={shown.reason}
              hint={REASON_HINTS[reason]}
            />
            <DateField
              label="The day it happened"
              value={effectiveOn}
              onChange={edit(setEffectiveOn, "effectiveOn")}
              min={start}
              max={today}
              error={shown.effectiveOn}
              hint="The sale, the claim, the retirement."
            />
            <TextAreaField
              label="A note for the owners"
              value={note}
              onChange={edit(setNote, "note")}
              rows={4}
              maxLength={2000}
              error={shown.note}
              className="sm:col-span-2"
              hint="What happened and how it ended, in a few sentences. It stays at the top of the horse's record."
            />
          </fieldset>
          <div className="mt-5 flex justify-end">
            <Button type="submit" variant="accent" disabled={!ready}>
              Wind up the partnership
            </Button>
          </div>
        </form>
      </section>

      {confirming && (
        <ConfirmDialog
          open
          onClose={() => setConfirming(null)}
          title={`Wind up ${horse.name}'s partnership?`}
          confirmLabel="Wind up for good"
          danger
          disabled={!settled}
          busy={save.isPending}
          error={save.error}
          onConfirm={() =>
            save.mutate(confirming, {
              onSuccess: () => {
                setConfirming(null);
                notify(`${horse.name}'s partnership has been wound up. The books are closed.`);
              },
            })
          }
        >
          <ul className="list-disc space-y-1.5 pl-4">
            <li>
              The partnership ends as of {formatDate(confirming.effectiveOn)}: {WIND_UP_REASONS[confirming.reason].toLowerCase()}.
            </li>
            <li>The books close. No more entries, race results, payouts or calls for money can be recorded.</li>
            <li>
              {holders.length === 1 ? "The one owner keeps" : `All ${count(holders.length)} owners keep`} access to the whole record, and the
              horse's public page shows that the partnership has ended.
            </li>
            <li>This cannot be undone.</li>
          </ul>
          <Checkbox checked={settled} onChange={setSettled}>
            <span className="text-ink">Every bill is on the ledger and every owner has been sent what they are owed.</span>
          </Checkbox>
        </ConfirmDialog>
      )}
    </div>
  );
}
