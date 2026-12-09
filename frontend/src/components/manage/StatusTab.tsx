/**
 * Before a listing is live, and after one has been withdrawn: where it
 * stands and what the stable can do next.
 */

import { count, formatDate, percentOfHorse, usd, usd0 } from "../../lib/format.ts";
import { LinkButton, Notice, Stat } from "../ui.tsx";
import { ReservationHistory } from "./ReservationsTab.tsx";
import type { TabProps } from "./shared.tsx";
import { WithdrawPanel } from "./Withdraw.tsx";

export function StatusTab({ data, notify }: TabProps) {
  const { offering, subscriptions } = data;
  const { status, terms, horse, review } = offering;
  const editPath = `/office/listings/${offering.id}/edit`;
  const offered = terms.unitsTotal - terms.unitsRetained;

  return (
    <div className="space-y-10">
      {status === "draft" && (
        <Notice tone="info" title="This listing is a draft">
          <p>
            Only you can see it. Finish the listing and send it to SodaPop for review. Nothing is offered to members until SodaPop has approved
            it.
          </p>
          <LinkButton to={editPath} size="sm" className="mt-3">
            Continue the listing
          </LinkButton>
        </Notice>
      )}

      {status === "changes_requested" && (
        <Notice tone="warning" title="SodaPop has asked for changes">
          {review?.notes ? (
            <p className="mt-1 leading-relaxed whitespace-pre-line">{review.notes}</p>
          ) : (
            <p>SodaPop reviewed the listing and sent it back without a note. Write to SodaPop if it is not clear what to change.</p>
          )}
          {review?.reviewedAt && <p className="mt-2 text-ink-soft">Reviewed {formatDate(review.reviewedAt)}.</p>}
          <p className="mt-2">Make the changes, then send the listing back for review.</p>
          <LinkButton to={editPath} size="sm" className="mt-3">
            Edit the listing
          </LinkButton>
        </Notice>
      )}

      {status === "in_review" && (
        <Notice tone="info" title="With SodaPop for review">
          <p>
            SodaPop is checking the horse, the terms and the paperwork. The listing cannot be edited while that happens, but you can still add
            documents. The result will show on this page.
          </p>
          <p className="mt-2">If the terms need to change, withdraw the listing and start a new one.</p>
        </Notice>
      )}

      {status === "withdrawn" && (
        <Notice tone="info" title="This listing was withdrawn">
          <p>It is off the site and cannot be reopened. To offer {horse.name} again, start a new listing.</p>
          <LinkButton to="/office/list" size="sm" variant="secondary" className="mt-3">
            Start a new listing
          </LinkButton>
        </Notice>
      )}

      <section>
        <h2 className="text-2xl leading-tight font-semibold">{status === "withdrawn" ? "What was offered" : "The listing at a glance"}</h2>
        <div className="sheet mt-4 grid gap-x-8 gap-y-6 p-5 sm:grid-cols-2 sm:p-6 lg:grid-cols-3">
          <Stat
            label="Price of one share"
            value={usd(offering.unitPriceCents)}
            hint={`${percentOfHorse(100 / terms.unitsTotal)} of the horse`}
          />
          <Stat
            label="Shares on offer"
            value={count(offered)}
            hint={`of ${count(terms.unitsTotal)}; the stable keeps ${count(terms.unitsRetained)}`}
          />
          <Stat label="The horse is valued at" value={usd0(terms.valuationCents)} />
          <Stat
            label="Running costs"
            value={`${usd0(terms.monthlyCostCents)} a month`}
            hint={
              terms.reserveMonths > 0
                ? `${count(terms.reserveMonths)} months paid up front into the reserve`
                : "No reserve: owners are billed as costs fall due"
            }
          />
          <Stat
            label="Needed to close"
            value={terms.minUnitsToClose > 0 ? `${count(terms.minUnitsToClose)} shares` : "No minimum"}
            hint="Shares paid for before the sale can close"
          />
          <Stat label="Reservations end" value={terms.closesOn ? formatDate(terms.closesOn) : "When you close"} />
        </div>
      </section>

      {status === "withdrawn" && subscriptions.length > 0 && (
        <section>
          <h2 className="text-2xl leading-tight font-semibold">Reservations made before it was withdrawn</h2>
          <div className="mt-4">
            <ReservationHistory offering={offering} subscriptions={subscriptions} />
          </div>
        </section>
      )}

      {(status === "draft" || status === "changes_requested" || status === "in_review") && <WithdrawPanel data={data} notify={notify} />}
    </div>
  );
}
