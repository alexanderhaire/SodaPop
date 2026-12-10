/**
 * The link a stable sends to the people it offers its shares to, with a way to
 * copy it and to replace it if it has gone further than it should.
 */

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Lock } from "lucide-react";
import type { ManageStableFundDto } from "@sodapop/shared";
import { api } from "../../lib/api.ts";
import { useSave } from "../../lib/session.tsx";
import { ConfirmDialog } from "../manage/shared.tsx";
import { Button } from "../ui.tsx";
import { HoldOpen } from "./parts.tsx";

export function InviteLink({ office, notify }: { office: ManageStableFundDto; notify: (message: string) => void }) {
  const { fund, inviteCode } = office;
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const replace = useSave(() => api.post<{ inviteCode: string }>(`/manage/stable-shares/${fund.id}/invite-link`));

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  if (fund.status !== "live" || !inviteCode) return null;

  const link = `${window.location.origin}/stables/${fund.stable.slug}/shares?invite=${inviteCode}`;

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
    <section aria-labelledby="stable-invitation-link" className="rounded-lg border border-rule bg-card p-5">
      <h2 id="stable-invitation-link" className="flex items-center gap-2 text-lg font-semibold">
        <Lock className="size-4" aria-hidden /> Invitation link
      </h2>
      <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-ink-soft">
        Shares in {fund.stable.name} are offered by invitation only, so they are not listed anywhere on SodaPop. Only people who open this
        link can see the offering or reserve shares. Send it only to the people you mean to offer shares to, and ask them not to pass it on.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label htmlFor="stable-invitation-link-field" className="sr-only">
          Invitation link for shares in {fund.stable.name}
        </label>
        <input
          id="stable-invitation-link-field"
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
        <HoldOpen saving={replace.isPending} />
        <p>Do this if the link has reached people it was not meant for. The old link stops working straight away.</p>
        <p>
          Members who already opened it while signed in keep their access, and so does anyone holding or reserving shares. Everyone else
          needs the new link.
        </p>
      </ConfirmDialog>
    </section>
  );
}
