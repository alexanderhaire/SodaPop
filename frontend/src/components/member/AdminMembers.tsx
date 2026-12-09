/**
 * Members on the review desk. Staff set two things here: whether a member's
 * identity has been checked, and whether their accredited status has been
 * verified from documents. Each change says what it allows before it is made.
 */

import { useMemo, useState } from "react";
import {
  ACCREDITATION_STATUSES,
  KYC_STATUSES,
  type AccreditationStatus,
  type KycStatus,
  type UserDto,
} from "@sodapop/shared";
import { api } from "../../lib/api.ts";
import { formatDate, plural } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { Badge, Button, EmptyState, Notice, optionsFrom, Segmented, SelectField, TextField } from "../ui.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { placeLine } from "./places.ts";
import { AccreditationBadge, KycBadge } from "./status.tsx";

interface Change {
  user: UserDto;
  kycStatus: KycStatus;
  accreditationStatus: AccreditationStatus;
}

type Filter = "todo" | "all" | "verified";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "todo", label: "Identity check to do" },
  { value: "verified", label: "Verified" },
  { value: "all", label: "Everyone" },
];

const firstName = (user: UserDto) => user.fullName.split(" ")[0] || user.fullName;

/** What a new identity-check status allows, in one or two sentences. */
function kycEffect(user: UserDto, to: KycStatus): string {
  const name = firstName(user);
  const keeps = user.kycStatus === "verified" ? " Shares they already own are not affected." : "";
  switch (to) {
    case "verified":
      return `A stable can record a payment from ${name}, so their reservations can become shares. Set this only after checking their identity documents.`;
    case "pending":
      return `${name} is shown that their documents are being checked. A stable cannot record a payment from them until this reads Verified.${keeps}`;
    case "rejected":
      return `${name} is shown that the check could not be completed. A stable cannot record a payment from them.${keeps}`;
    case "not_started":
      return `The check goes back to the start. A stable cannot record a payment from ${name}.${keeps}`;
  }
}

/** What a new accredited status allows. */
function accreditationEffect(user: UserDto, to: AccreditationStatus): string {
  const name = firstName(user);
  switch (to) {
    case "verified":
      return `${name} can reserve shares in every offering, including those made under Rule 506(c). Set this only after checking their documents.`;
    case "self_certified":
      return `${name} can reserve shares in offerings limited to accredited members, except those made under Rule 506(c). This is normally the member's own statement, made from their account.`;
    case "not_provided":
      return `${name} can reserve shares only in offerings open to all members, and a stable cannot record their payment for one limited to accredited members. Shares they already own are not affected.`;
  }
}

function MemberRow({ user, onAsk }: { user: UserDto; onAsk: (change: Change) => void }) {
  const [kycStatus, setKycStatus] = useState<KycStatus>(user.kycStatus);
  const [accreditationStatus, setAccreditationStatus] = useState<AccreditationStatus>(user.accreditationStatus);
  const changed = kycStatus !== user.kycStatus || accreditationStatus !== user.accreditationStatus;
  const place = placeLine(user.country, user.region);

  return (
    <li className="grid items-end gap-x-5 gap-y-4 border-b border-rule-soft py-5 first:pt-0 md:grid-cols-[minmax(0,1fr)_11.5rem_11.5rem_auto]">
      <div className="min-w-0 md:self-center">
        <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="font-semibold">{user.fullName}</span>
          {user.role === "admin" && <Badge tone="ink">SodaPop staff</Badge>}
        </p>
        <p className="mt-0.5 text-sm break-all">
          <a href={`mailto:${user.email}`} className="text-turf hover:underline">
            {user.email}
          </a>
        </p>
        <p className="mt-0.5 text-sm text-ink-faint">
          {[place, `joined ${formatDate(user.createdAt)}`, user.phone].filter(Boolean).join(" · ")}
        </p>
      </div>
      <SelectField
        label="Identity check"
        aria-label={`Identity check for ${user.fullName}`}
        value={kycStatus}
        options={optionsFrom(KYC_STATUSES)}
        onChange={setKycStatus}
      />
      <SelectField
        label="Accredited status"
        aria-label={`Accredited status of ${user.fullName}`}
        value={accreditationStatus}
        options={optionsFrom(ACCREDITATION_STATUSES)}
        onChange={setAccreditationStatus}
      />
      <Button
        variant="secondary"
        disabled={!changed}
        onClick={() => onAsk({ user, kycStatus, accreditationStatus })}
        aria-label={`Change checks for ${user.fullName}`}
      >
        Change
      </Button>
    </li>
  );
}

export function MembersPanel({ users, total }: { users: UserDto[]; total: number }) {
  const todo = users.filter((user) => user.kycStatus !== "verified").length;
  const [filter, setFilter] = useState<Filter>(todo > 0 ? "todo" : "all");
  const [search, setSearch] = useState("");
  const [asking, setAsking] = useState<Change | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const save = useSave((change: Change) =>
    api.patch(`/admin/users/${change.user.id}`, {
      // Only what changed is sent, so the other check is left exactly as it is.
      ...(change.kycStatus !== change.user.kycStatus ? { kycStatus: change.kycStatus } : {}),
      ...(change.accreditationStatus !== change.user.accreditationStatus ? { accreditationStatus: change.accreditationStatus } : {}),
    }),
  );

  const shown = useMemo(() => {
    const words = search.trim().toLowerCase();
    return users.filter((user) => {
      if (filter === "todo" && user.kycStatus === "verified") return false;
      if (filter === "verified" && user.kycStatus !== "verified") return false;
      return words === "" || user.fullName.toLowerCase().includes(words) || user.email.toLowerCase().includes(words);
    });
  }, [users, filter, search]);

  const close = () => {
    setAsking(null);
    save.reset();
  };

  const kycChanged = asking !== null && asking.kycStatus !== asking.user.kycStatus;
  const accreditationChanged = asking !== null && asking.accreditationStatus !== asking.user.accreditationStatus;

  return (
    <div>
      <p className="max-w-3xl leading-relaxed text-ink-soft">
        The identity check has to read Verified before a stable can record a member's payment. Accredited status matters only
        for offerings limited to accredited members. Members can self-certify from their account; only staff can set Verified.
      </p>

      <div className="mt-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <Segmented label="Which members to show" value={filter} options={FILTERS} onChange={setFilter} size="sm" />
        <TextField
          className="w-full sm:w-72"
          label="Find a member"
          type="search"
          placeholder="Name or email"
          value={search}
          onChange={setSearch}
        />
      </div>

      <div role="status" className="mt-5">
        {done && <Notice tone="success">{done}</Notice>}
      </div>

      <p className="mt-5 text-sm text-ink-faint" aria-live="polite">
        Showing {plural(shown.length, "member")} of {total.toLocaleString("en-US")}.
        {todo > 0 ? ` ${plural(todo, "identity check")} still to do.` : " Every identity check is done."}
        {total > users.length ? ` Only the first ${users.length.toLocaleString("en-US")} are listed on this page.` : ""}
      </p>

      {shown.length === 0 ? (
        <div className="mt-5">
          <EmptyState title={filter === "todo" && search.trim() === "" ? "Every identity check is done" : "No members match"}>
            <p>
              {filter === "todo" && search.trim() === ""
                ? "New members appear here when they create an account."
                : "Try a different name, or show everyone."}
            </p>
          </EmptyState>
        </div>
      ) : (
        <ul className="mt-4 border-t border-ink/70 pt-5">
          {shown.map((user) => (
            // Keyed by the saved statuses too, so the choices start again from what was saved.
            <MemberRow
              key={`${user.id}:${user.kycStatus}:${user.accreditationStatus}`}
              user={user}
              onAsk={(change) => {
                setDone(null);
                setAsking(change);
              }}
            />
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={asking !== null}
        title={asking ? `Change the checks for ${asking.user.fullName}?` : ""}
        confirmLabel="Make the change"
        busy={save.isPending}
        error={save.error}
        onClose={close}
        onConfirm={() => {
          if (!asking) return;
          save.mutate(asking, {
            onSuccess: () => {
              const parts = [
                kycChanged ? `identity check now reads ${KYC_STATUSES[asking.kycStatus]}` : null,
                accreditationChanged ? `accredited status now reads ${ACCREDITATION_STATUSES[asking.accreditationStatus]}` : null,
              ].filter(Boolean);
              setDone(`${asking.user.fullName}: ${parts.join(", and ")}.`);
              close();
            },
          });
        }}
      >
        {asking && kycChanged && (
          <div>
            <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
              Identity check <KycBadge status={asking.user.kycStatus} />
              <span aria-hidden>→</span>
              <span className="sr-only">changes to</span>
              <KycBadge status={asking.kycStatus} />
            </p>
            <p className="mt-1.5 text-sm text-ink-soft">{kycEffect(asking.user, asking.kycStatus)}</p>
          </div>
        )}
        {asking && accreditationChanged && (
          <div>
            <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
              Accredited status <AccreditationBadge status={asking.user.accreditationStatus} />
              <span aria-hidden>→</span>
              <span className="sr-only">changes to</span>
              <AccreditationBadge status={asking.accreditationStatus} />
            </p>
            <p className="mt-1.5 text-sm text-ink-soft">{accreditationEffect(asking.user, asking.accreditationStatus)}</p>
          </div>
        )}
        <p className="text-sm text-ink-faint">The change is written to the audit log under your name.</p>
      </ConfirmDialog>
    </div>
  );
}
