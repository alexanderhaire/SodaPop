/**
 * The link a stable sends for a listing by invitation, with a way to copy it
 * and to replace it if it has gone further than it should.
 */

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Lock } from "lucide-react";
import type { ManageOfferingDto } from "@sodapop/shared";
import { api } from "../../lib/api.ts";
import { useSave } from "../../lib/session.tsx";
import { Button } from "../ui.tsx";
import { ConfirmDialog } from "./shared.tsx";

/** Statuses in which the link still matters: before the listing opens, and while shares are on offer. */
const SHOWN_WHILE = new Set(["draft", "in_review", "changes_requested", "live"]);

export function InvitationLink({ data, notify }: { data: ManageOfferingDto; notify: (message: string) => void }) {
  const { offering, inviteCode } = data;
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const replace = useSave(() => api.post<{ inviteCode: string }>(`/manage/offerings/${offering.id}/invite-link`));

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  if (offering.compliance.audience !== "invited" || !inviteCode || !SHOWN_WHILE.has(offering.status)) return null;

  const link = `${window.location.origin}/horses/${offering.horse.slug}?invite=${inviteCode}`;
  const live = offering.status === "live";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      // Without clipboard access, select the text so it can be copied by hand.
      field.current?.select();
    }
  };

  return (
    <section aria-labelledby="invitation-link" className="mt-6 rounded-lg border border-rule bg-card p-5">
      <h2 id="invitation-link" className="flex items-center gap-2 text-lg font-semibold">
        <Lock className="size-4" aria-hidden /> Invitation link
      </h2>
      <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-ink-soft">
        {offering.horse.name} is offered by invitation, so it is not on the public list. Only people who open this link can see
        its page or reserve shares. Send it only to the people you mean to offer shares to, and ask them not to pass it on.
        {!live && " The link starts working once SodaPop approves the listing."}
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label htmlFor="invitation-link-field" className="sr-only">
          Invitation link for {offering.horse.name}
        </label>
        <input
          id="invitation-link-field"
          ref={field}
          readOnly
          value={link}
          onFocus={(event) => event.currentTarget.select()}
          className="figure min-w-0 flex-1 basis-72 rounded-md border border-rule bg-paper px-3 py-2 text-sm text-ink"
        />
        <Button size="sm" onClick={() => void copy()}>
          {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
          {copied ? "Copied" : "Copy the link"}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setConfirming(true)}>
          Replace the link
        </Button>
      </div>
      <p className="sr-only" aria-live="polite">
        {copied ? "The link is copied." : ""}
      </p>

      <ConfirmDialog
        open={confirming}
        onClose={() => {
          setConfirming(false);
          replace.reset();
        }}
        title="Replace the invitation link?"
        confirmLabel="Replace the link"
        busy={replace.isPending}
        error={replace.error}
        onConfirm={() =>
          replace.mutate(undefined, {
            onSuccess: () => {
              setConfirming(false);
              notify("The invitation link was replaced. The old one no longer works.");
            },
          })
        }
      >
        <p>Do this if the link has reached people it was not meant for. The old link stops working straight away.</p>
        <p>
          Members who already opened it while signed in keep their access, and so does anyone holding or reserving shares. Everyone
          else needs the new link.
        </p>
      </ConfirmDialog>
    </section>
  );
}
