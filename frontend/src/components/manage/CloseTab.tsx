/**
 * Closing an offering: the sale ends, paid members become owners and the
 * horse's operating account opens.
 */

import { useState } from "react";
import { closingStatement, type ClosingStatement } from "@sodapop/shared";
import { api } from "../../lib/api.ts";
import { count, percentOfHorse, plural, usd0, usd2 } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { ClosingSlip } from "../books.tsx";
import { attempt } from "../economics.tsx";
import { Receipt, ReceiptLine, ReceiptTotal } from "../Receipt.tsx";
import { Button, Checkbox, Notice } from "../ui.tsx";
import { ConfirmDialog, engineTerms, Panel, type TabProps } from "./shared.tsx";
import { WithdrawPanel } from "./Withdraw.tsx";

/** The stable's own side of the closing: what it is paid and what it pays in. */
function StableSlip({ statement, setupCostsCents }: { statement: ClosingStatement; setupCostsCents: number }) {
  const net = statement.netCashToSellerCents;
  return (
    <Receipt title="The stable's side" subtitle={`Keeping ${plural(statement.unitsHeldBySeller, "share")}`} torn={false}>
      <ReceiptLine label="For the part of the horse it sold" amountCents={statement.horseEquitySoldCents} />
      <ReceiptLine
        label="Its part of the operating reserve"
        detail="The same amount per share as the new owners paid"
        amountCents={-statement.reserveFromSellerCents}
      />
      {setupCostsCents > 0 && <ReceiptLine label="Its part of the setup costs" amountCents={-statement.setupFromSellerCents} />}
      <ReceiptTotal
        label={net >= 0 ? "Left with the stable" : "The stable pays in"}
        amountCents={net}
        tone={net >= 0 ? "turf" : "cherry"}
        detail={
          net >= 0
            ? "What the stable keeps from the sale after funding its own shares."
            : "The stable keeps more of the horse than it sold, so its part of the reserve is larger than what it is paid."
        }
      />
    </Receipt>
  );
}

export function CloseTab({ data, notify }: TabProps) {
  const { offering, subscriptions } = data;
  const { progress, terms } = offering;
  const [confirming, setConfirming] = useState(false);
  const [moneyIn, setMoneyIn] = useState(false);
  const close = useSave((_: void) => api.post<ClosingStatement>(`/manage/offerings/${offering.id}/close`));

  const unpaid = subscriptions.filter((subscription) => subscription.status === "reserved");
  const unpaidUnits = unpaid.reduce((sum, subscription) => sum + subscription.units, 0);
  const statement = attempt(() => closingStatement(engineTerms(offering), progress.unitsFunded));

  const blockers: string[] = [];
  if (progress.unitsFunded < 1) {
    blockers.push("No shares have been paid for yet. Record members' payments on the Reservations tab first.");
  } else if (progress.unitsFunded < terms.minUnitsToClose) {
    blockers.push(
      `This offering needs at least ${plural(terms.minUnitsToClose, "share")} paid for before it can close. ${count(progress.unitsFunded)} are paid so far, so ${count(terms.minUnitsToClose - progress.unitsFunded)} more are needed.`,
    );
  }
  const unsold = statement ? statement.unitsHeldBySeller - terms.unitsRetained : 0;
  const openingBalance = statement ? statement.reserveFundedCents + terms.setupCostsCents : 0;

  const dismiss = () => {
    setConfirming(false);
    setMoneyIn(false);
    close.reset();
  };

  return (
    <div className="space-y-12">
      <Panel
        title="Close the offering"
        intro="Closing ends the sale. Members who have paid become owners, the stable keeps every share that did not sell, and the horse's operating account opens with the reserve. From then on every bill and every purse goes on a ledger the owners can read."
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
                <strong className="text-ink">{plural(progress.unitsFunded, "share")}</strong>{" "}
                {progress.unitsFunded === 1 ? "paid for becomes an owned share" : "paid for become owned shares"}:{" "}
                {percentOfHorse((progress.unitsFunded / terms.unitsTotal) * 100)} of the horse, held by{" "}
                {plural(progress.ownersCount, "member")}.
              </li>
              <li>
                {unpaid.length > 0 ? (
                  <>
                    <strong className="text-ink">{plural(unpaid.length, "unpaid reservation")}</strong> ({plural(unpaidUnits, "share")}){" "}
                    {unpaid.length === 1 ? "lapses" : "lapse"}. {unpaid.length === 1 ? "That member is" : "Those members are"} told the offering
                    closed before their payment arrived.
                  </>
                ) : (
                  "There are no unpaid reservations to lapse."
                )}
              </li>
              {statement && (
                <li>
                  The stable keeps <strong className="text-ink">{plural(statement.unitsHeldBySeller, "share")}</strong> (
                  {percentOfHorse((statement.unitsHeldBySeller / terms.unitsTotal) * 100)}): the {count(terms.unitsRetained)} it set aside
                  {unsold > 0 ? ` and ${count(unsold)} that did not sell` : ""}. It pays into the reserve for every one of them.
                </li>
              )}
              {statement && (
                <li>
                  The horse's account opens with <strong className="figure text-ink">{usd2(openingBalance)}</strong>
                  {terms.setupCostsCents > 0 ? `, which includes ${usd0(terms.setupCostsCents)} for setup costs` : ""}. Have that amount in
                  the account you run the horse from on the day you close.
                </li>
              )}
              <li>Closing cannot be undone, and shares in a closed offering cannot be refunded here.</li>
            </ol>
            <Button className="mt-6" size="lg" disabled={blockers.length > 0 || !statement} onClick={() => setConfirming(true)}>
              Close the offering
            </Button>
          </div>

          {statement && progress.unitsFunded > 0 ? (
            <div className="space-y-6">
              <ClosingSlip
                statement={statement}
                unitPriceCents={offering.unitPriceCents}
                setupCostsCents={terms.setupCostsCents}
                title="Closing statement, as it stands"
              />
              <StableSlip statement={statement} setupCostsCents={terms.setupCostsCents} />
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-rule px-6 py-10 text-center text-sm leading-relaxed text-ink-soft">
              The closing statement appears here once at least one reservation has been paid.
            </div>
          )}
        </div>
      </Panel>

      <WithdrawPanel data={data} notify={notify} />

      <ConfirmDialog
        open={confirming}
        onClose={dismiss}
        title={`Close ${offering.horse.name}'s offering?`}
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
                `The offering is closed. ${offering.horse.name}'s account opened with ${usd2(result.reserveFundedCents + terms.setupCostsCents)}.`,
              );
            },
          })
        }
      >
        {statement && (
          <ul className="list-disc space-y-1.5 pl-4">
            <li>
              {plural(statement.unitsSold, "share")} {statement.unitsSold === 1 ? "is" : "are"} sold for {usd2(statement.grossRaisedCents)}.
            </li>
            <li>
              The stable keeps the other {plural(statement.unitsHeldBySeller, "share")}
              {unsold > 0 ? `, the ${count(unsold)} that did not sell included,` : ""} and pays {usd2(statement.reserveFromSellerCents)} into
              the reserve for them.
            </li>
            {unpaid.length > 0 && (
              <li>
                {plural(unpaid.length, "unpaid reservation")} ({plural(unpaidUnits, "share")}) {unpaid.length === 1 ? "lapses" : "lapse"}.
              </li>
            )}
            <li>The horse's account opens with {usd2(openingBalance)} and the books open to the owners.</li>
            <li>This cannot be undone.</li>
          </ul>
        )}
        <Checkbox checked={moneyIn} onChange={setMoneyIn}>
          <span className="text-ink">
            Every payment marked as paid has arrived, and the stable has its own part of the reserve ready.
          </span>
        </Checkbox>
      </ConfirmDialog>
    </div>
  );
}
