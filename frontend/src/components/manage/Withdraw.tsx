/**
 * Taking a listing down before it closes.
 */

import { useState } from "react";
import type { ManageOfferingDto } from "@sodapop/shared";
import { api } from "../../lib/api.ts";
import { plural } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { Button, TextAreaField } from "../ui.tsx";
import { ConfirmDialog } from "./shared.tsx";

export function WithdrawPanel({ data, notify }: { data: ManageOfferingDto; notify: (message: string) => void }) {
  const { offering, subscriptions } = data;
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const withdraw = useSave((input: { reason: string | null }) => api.post(`/manage/listings/${offering.id}/withdraw`, input));

  const paid = subscriptions.filter((subscription) => subscription.status === "funded");
  const unpaid = subscriptions.filter((subscription) => subscription.status === "reserved");
  const live = offering.status === "live";
  const blocked = live && paid.length > 0;

  const close = () => {
    setOpen(false);
    withdraw.reset();
  };

  return (
    <div className="rounded-lg border border-cherry/25 bg-cherry-soft/40 p-5">
      <h3 className="text-lg font-semibold">Withdraw this listing</h3>
      <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-ink-soft">
        {live
          ? "Takes the horse off the site and ends the offering without a sale. Every reservation that has not been paid is cancelled."
          : "Ends this listing before it opens. Nothing has been offered to members yet."}{" "}
        A withdrawn listing cannot be reopened. To offer the horse later you would start a new listing.
      </p>
      {blocked && (
        <p className="mt-3 text-sm font-medium text-cherry-deep">
          {plural(paid.length, "member has", "members have")} already paid. Refund {paid.length === 1 ? "that reservation" : "those reservations"} on
          the Reservations tab before you withdraw.
        </p>
      )}
      <Button variant="danger" size="sm" className="mt-4" disabled={blocked} onClick={() => setOpen(true)}>
        Withdraw the listing
      </Button>

      <ConfirmDialog
        open={open}
        onClose={close}
        title={`Withdraw ${offering.horse.name}?`}
        confirmLabel="Withdraw the listing"
        danger
        busy={withdraw.isPending}
        error={withdraw.error}
        onConfirm={() =>
          withdraw.mutate(
            { reason: reason.trim() || null },
            {
              onSuccess: () => {
                setOpen(false);
                notify(`${offering.horse.name}'s listing has been withdrawn.`);
              },
            },
          )
        }
      >
        <p>
          The listing comes off the site for good.
          {live && unpaid.length > 0 && ` ${plural(unpaid.length, "unpaid reservation")} will be cancelled and those members will see that.`}
          {live && unpaid.length === 0 && " There are no reservations to cancel."}
        </p>
        <p>This cannot be undone.</p>
        <TextAreaField
          label="Reason"
          optional
          rows={2}
          value={reason}
          onChange={setReason}
          maxLength={300}
          hint="Kept on the record for SodaPop. Members do not see it."
        />
      </ConfirmDialog>
    </div>
  );
}
