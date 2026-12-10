/**
 * Taking an offering of the stable's shares down before any are issued.
 */

import { useState } from "react";
import type { ManageStableFundDto } from "@sodapop/shared";
import { api } from "../../lib/api.ts";
import { plural } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { ConfirmDialog } from "../manage/shared.tsx";
import { Button, TextAreaField } from "../ui.tsx";
import { HoldOpen } from "./parts.tsx";

export function WithdrawFund({ office, notify }: { office: ManageStableFundDto; notify: (message: string) => void }) {
  const { fund, reservations } = office;
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const withdraw = useSave((input: { reason: string | null }) => api.post(`/manage/stable-shares/${fund.id}/withdraw`, input));

  const paid = reservations.filter((reservation) => reservation.status === "funded");
  const unpaid = reservations.filter((reservation) => reservation.status === "reserved");
  const live = fund.status === "live";
  const blocked = live && paid.length > 0;

  const close = () => {
    setOpen(false);
    withdraw.reset();
  };

  return (
    <div className="rounded-lg border border-cherry/25 bg-cherry-soft/40 p-5">
      <h3 className="text-lg font-semibold">Withdraw the offering</h3>
      <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-ink-soft">
        {live
          ? "Ends the offering without issuing any shares. Every reservation that has not been paid is cancelled."
          : "Ends this offering before it opens. Nothing has been offered to members yet."}{" "}
        A withdrawn offering cannot be reopened. To offer shares later you would write new terms.
      </p>
      {blocked && (
        <p className="mt-3 text-sm font-medium text-cherry-deep">
          {plural(paid.length, "member has", "members have")} already paid. Return their money and mark{" "}
          {paid.length === 1 ? "that reservation" : "those reservations"} refunded before you withdraw.
        </p>
      )}
      <Button variant="danger" size="sm" className="mt-4" disabled={blocked} onClick={() => setOpen(true)}>
        Withdraw the offering
      </Button>

      <ConfirmDialog
        open={open}
        onClose={close}
        title="Withdraw the offering?"
        confirmLabel="Withdraw the offering"
        danger
        busy={withdraw.isPending}
        error={withdraw.error}
        onConfirm={() =>
          withdraw.mutate(
            { reason: reason.trim() || null },
            {
              onSuccess: () => {
                setOpen(false);
                notify("The offering was withdrawn. You can write new terms whenever you are ready.");
              },
            },
          )
        }
      >
        <HoldOpen saving={withdraw.isPending} />
        <p>
          {live
            ? unpaid.length > 0
              ? `The offering ends and the link stops working. ${plural(unpaid.length, "unpaid reservation")} will be cancelled, and those members will see that.`
              : "The offering ends and the link stops working. There are no reservations to cancel."
            : "The terms are set aside and SodaPop stops reviewing them."}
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
