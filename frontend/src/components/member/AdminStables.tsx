/**
 * Stables on the review desk: who runs each one, how many listings it has,
 * and whether SodaPop has verified it. A listing can only be approved once
 * its stable is verified.
 */

import { useState } from "react";
import { Link } from "react-router";
import type { AdminOverviewDto } from "@sodapop/shared";
import { api } from "../../lib/api.ts";
import { formatDate, plural } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { SilksIcon } from "../Silks.tsx";
import { Button, EmptyState, Notice, SelectField } from "../ui.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { STABLE_VERIFICATION, StableVerificationBadge, type StableVerification } from "./status.tsx";

type AdminStable = AdminOverviewDto["stables"][number];

const OPTIONS: { value: StableVerification; label: string }[] = [
  { value: "unverified", label: STABLE_VERIFICATION.unverified },
  { value: "pending", label: STABLE_VERIFICATION.pending },
  { value: "verified", label: STABLE_VERIFICATION.verified },
];

/** What a change of verification means, said before it is made. */
function describeChange(stable: AdminStable, to: StableVerification): { title: string; body: string[]; confirm: string; danger: boolean } {
  const wasVerified = stable.verificationStatus === "verified";
  const losing = wasVerified
    ? [
        `${stable.name} stops showing as verified on its page and its listings.`,
        "Its listings cannot be approved until it is verified again. Listings that are already open stay open, and the horses it manages are not affected.",
      ]
    : ["Its listings cannot be approved until it is verified. Nothing else changes."];
  switch (to) {
    case "verified":
      return {
        title: `Verify ${stable.name}?`,
        body: [
          "Its listings can then be approved and opened for reservations, and its page shows it as verified by SodaPop.",
          `Do this only after checking who runs the stable (${stable.ownerName}) and the racing licence it gave.`,
        ],
        confirm: "Verify the stable",
        danger: false,
      };
    case "pending":
      return {
        title: `Mark ${stable.name} as being checked?`,
        body: losing,
        confirm: "Mark as being checked",
        danger: wasVerified,
      };
    case "unverified":
      return {
        title: wasVerified ? `Remove verification from ${stable.name}?` : `Mark ${stable.name} as not verified?`,
        body: losing,
        confirm: wasVerified ? "Remove verification" : "Mark as not verified",
        danger: wasVerified,
      };
  }
}

function StableRow({ stable, onAsk }: { stable: AdminStable; onAsk: (to: StableVerification) => void }) {
  const [choice, setChoice] = useState<StableVerification>(stable.verificationStatus);
  return (
    <li className="sheet p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-center gap-3">
          <SilksIcon silks={stable.silks} className="h-11 w-auto shrink-0" />
          <div className="min-w-0">
            <h3 className="text-xl leading-tight font-semibold">
              <Link to={`/stables/${stable.slug}`} className="decoration-cherry underline-offset-4 hover:underline">
                {stable.name}
              </Link>
            </h3>
            <p className="mt-0.5 text-sm text-ink-faint">
              {[stable.location, plural(stable.listings, "listing"), `since ${formatDate(stable.createdAt)}`].filter(Boolean).join(" · ")}
            </p>
          </div>
        </div>
        <StableVerificationBadge status={stable.verificationStatus} />
      </div>

      <dl className="mt-4 grid gap-x-8 gap-y-3 border-t border-dashed border-rule pt-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-ink-faint">Run by</dt>
          <dd className="mt-0.5 font-semibold">{stable.ownerName}</dd>
          <dd className="break-all">
            <a href={`mailto:${stable.ownerEmail}`} className="text-turf hover:underline">
              {stable.ownerEmail}
            </a>
          </dd>
        </div>
        <div>
          <dt className="text-ink-faint">Racing licence, as the stable gave it</dt>
          <dd className="mt-0.5">{stable.licenseInfo ?? <span className="text-cherry-deep">Nothing given</span>}</dd>
        </div>
      </dl>

      <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-dashed border-rule pt-4">
        <SelectField
          className="w-full sm:w-56"
          label={`Verification of ${stable.name}`}
          value={choice}
          options={OPTIONS}
          onChange={setChoice}
        />
        <Button variant="secondary" disabled={choice === stable.verificationStatus} onClick={() => onAsk(choice)}>
          Change
        </Button>
      </div>
    </li>
  );
}

export function StablesPanel({ stables }: { stables: AdminStable[] }) {
  const [asking, setAsking] = useState<{ stable: AdminStable; to: StableVerification } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const save = useSave((input: { stable: AdminStable; verificationStatus: StableVerification }) =>
    api.patch(`/admin/stables/${input.stable.id}`, {
      verificationStatus: input.verificationStatus,
      // What was on screen: verifying applies only if the stable has not changed it since.
      name: input.stable.name,
      licenseInfo: input.stable.licenseInfo,
    }),
  );

  const close = () => {
    setAsking(null);
    save.reset();
  };
  const change = asking ? describeChange(asking.stable, asking.to) : null;

  if (stables.length === 0) {
    return (
      <EmptyState title="No stables yet">
        <p>A stable appears here when a member sets one up to list a horse.</p>
      </EmptyState>
    );
  }

  return (
    <div>
      <p className="max-w-3xl leading-relaxed text-ink-soft">
        A stable is verified by SodaPop staff, after checking who runs it and its racing licence. A listing cannot be approved
        until its stable is verified.
      </p>
      <div role="status" className="mt-5">
        {done && <Notice tone="success">{done}</Notice>}
      </div>
      <ul className="mt-5 space-y-5">
        {stables.map((stable) => (
          // Keyed by status too, so the choice starts again from what was saved.
          <StableRow
            key={`${stable.id}:${stable.verificationStatus}`}
            stable={stable}
            onAsk={(to) => {
              setDone(null);
              setAsking({ stable, to });
            }}
          />
        ))}
      </ul>

      <ConfirmDialog
        open={asking !== null}
        title={change?.title ?? ""}
        confirmLabel={change?.confirm ?? "Change"}
        danger={change?.danger}
        busy={save.isPending}
        error={save.error}
        onClose={close}
        onConfirm={() => {
          if (!asking) return;
          save.mutate(
            { stable: asking.stable, verificationStatus: asking.to },
            {
              onSuccess: () => {
                setDone(`${asking.stable.name} now reads ${STABLE_VERIFICATION[asking.to]}.`);
                close();
              },
            },
          );
        }}
      >
        {change?.body.map((line) => <p key={line}>{line}</p>)}
      </ConfirmDialog>
    </div>
  );
}
