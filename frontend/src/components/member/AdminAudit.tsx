/**
 * The audit log: who did what, and when. The server keeps the raw record;
 * this turns its codes and identifiers into words.
 */

import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  ACCREDITATION_STATUSES,
  AUDIENCES,
  DOCUMENT_KINDS,
  INVESTOR_ELIGIBILITY,
  KYC_STATUSES,
  LEDGER_CATEGORIES,
  OFFERING_STATUSES,
  ordinal,
  PAYMENT_METHODS,
  SECURITIES_PATHS,
  UPDATE_KINDS,
  WIND_UP_REASONS,
  type AdminOverviewDto,
  type AuditEntryDto,
  type OfferingSummaryDto,
} from "@sodapop/shared";
import { api } from "../../lib/api.ts";
import { formatDate, formatDateTime, pct, plural, usd2 } from "../../lib/format.ts";
import { EmptyState, ErrorNotice, Spinner, TextField } from "../ui.tsx";
import { STABLE_VERIFICATION } from "./status.tsx";

const ACTIONS: Record<string, string> = {
  "admin.bootstrap": "Set up the first staff account",
  "admin.promote": "Made a member SodaPop staff",
  "capital_call.create": "Made a capital call",
  "capital_call.cancel": "Cancelled a capital call",
  "capital_call.paid": "Recorded a capital call payment",
  "capital_call.waived": "Waived an owner's capital call",
  "distribution.declare": "Declared a payout",
  "distribution.cancel": "Cancelled a payout",
  "distribution.pay": "Marked a payout as sent",
  "document.add": "Added a document",
  "document.remove": "Removed a document",
  "horse.update": "Updated the horse's details",
  "ledger.post": "Posted an entry to the account",
  "ledger.reverse": "Reversed an entry",
  "listing.create": "Started a listing",
  "listing.invite_link_reset": "Replaced a listing's invitation link",
  "listing.submit": "Sent a listing for review",
  "listing.update": "Changed a listing",
  "listing.withdraw": "Withdrew a listing",
  "offering.close": "Closed the offering",
  "offering.wind_up": "Ended the partnership",
  "race.record": "Recorded a race",
  "race.void": "Voided a race",
  "reservation.create": "Reserved shares",
  "reservation.cancel": "Cancelled a reservation",
  "reservation.fund": "Recorded a payment for shares",
  "reservation.refund": "Refunded a payment",
  "review.approve": "Approved a listing",
  "review.request_changes": "Sent a listing back for changes",
  "stable.create": "Set up a stable",
  "stable.update": "Changed a stable's details",
  "stable.verify": "Changed a stable's verification",
  "update.post": "Posted an update",
  "upload.create": "Uploaded a file",
  "user.compliance": "Changed a member's checks",
  "user.password_change": "Changed their password",
  "user.password_reset": "Reset a password",
  "user.register": "Created an account",
};

const ENTITIES: Record<string, string> = {
  offering: "Listing",
  stable: "Stable",
  user: "Member",
  subscription: "Reservation",
  distribution: "Payout",
  capital_call: "Capital call",
  ledger_entry: "Account entry",
  race: "Race",
  upload: "File",
};

const KEY_LABELS: Record<string, string> = {
  unitPriceCents: "share price",
  totalCents: "total",
  amountCents: "amount",
  netCents: "net to the account",
  grossPurseCents: "purse money",
  grossRaisedCents: "raised",
  placementFeeCents: "placement fee",
  placementFeeBps: "placement fee",
  reserveFundedCents: "reserve funded",
  reserveFromBuyersCents: "reserve from buyers",
  reserveFromSellerCents: "reserve from the stable",
  setupFromBuyersCents: "setup from buyers",
  setupFromSellerCents: "setup from the stable",
  horseEquitySoldCents: "paid for the horse",
  netCashToSellerCents: "net to the stable",
  units: "shares",
  unitsSold: "shares sold",
  unitsHeldBySeller: "shares kept by the stable",
  owners: "owners",
  lines: "owners",
  entriesReversed: "entries reversed",
  securitiesPath: "offered as",
  investorEligibility: "open to",
  audience: "listed",
  runwayMonths: "months of costs covered",
  finishPosition: "finished",
  raceDate: "race date",
  effectiveOn: "from",
  method: "paid by",
  by: "by",
  kyc: "identity check",
  accreditation: "accredited status",
  verification: "verification",
  bytes: "size",
};

/** Label tables for values the server stores as codes, by the key they appear under. */
const VALUE_LABELS: Record<string, Record<string, string>> = {
  securitiesPath: SECURITIES_PATHS,
  investorEligibility: INVESTOR_ELIGIBILITY,
  audience: AUDIENCES,
  method: PAYMENT_METHODS,
  kyc: KYC_STATUSES,
  accreditation: ACCREDITATION_STATUSES,
  verification: STABLE_VERIFICATION,
  status: OFFERING_STATUSES,
};

const words = (code: string) => code.replace(/[._]/g, " ");
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const labelFor = (key: string) =>
  KEY_LABELS[key] ??
  key
    .replace(/(Cents|Bps)$/, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase();

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function showValue(key: string, value: unknown, entry: AuditEntryDto): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") {
    if (key.endsWith("Cents")) return usd2(value);
    if (key.endsWith("Bps")) return pct(value);
    if (key === "finishPosition") return ordinal(value);
    if (key === "bytes") return `${Math.max(Math.round(value / 1024), 1).toLocaleString("en-US")} KB`;
    return Number.isInteger(value) ? value.toLocaleString("en-US") : value.toFixed(1);
  }
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "string") {
    if (UUID.test(value)) return null;
    if (DATE_ONLY.test(value)) return formatDate(value);
    if (key === "category" && value in LEDGER_CATEGORIES) return LEDGER_CATEGORIES[value as keyof typeof LEDGER_CATEGORIES].label;
    if (key === "reason" && entry.action === "offering.wind_up" && value in WIND_UP_REASONS) {
      return WIND_UP_REASONS[value as keyof typeof WIND_UP_REASONS];
    }
    if (key === "kind") {
      if (entry.action.startsWith("document.") && value in DOCUMENT_KINDS) return DOCUMENT_KINDS[value as keyof typeof DOCUMENT_KINDS];
      if (entry.action === "update.post" && value in UPDATE_KINDS) return UPDATE_KINDS[value as keyof typeof UPDATE_KINDS];
    }
    const table = VALUE_LABELS[key];
    if (table && value in table) return table[value]!;
    return /^[a-z0-9]+(_[a-z0-9]+)+$/.test(value) ? words(value) : value;
  }
  return null;
}

/** The record's detail as short "label value" pairs, leaving out identifiers. */
function detailPairs(entry: AuditEntryDto): { label: string; value: string }[] {
  const pairs: { label: string; value: string }[] = [];
  const add = (key: string, value: unknown) => {
    if (key === "horse" || key.endsWith("Id")) return;
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      const inner = value as Record<string, unknown>;
      if ("from" in inner && "to" in inner) {
        if (inner.from === inner.to) return;
        const from = showValue(key, inner.from, entry) ?? "nothing";
        const to = showValue(key, inner.to, entry) ?? "nothing";
        pairs.push({ label: labelFor(key), value: `${from} → ${to}` });
        return;
      }
      for (const [innerKey, innerValue] of Object.entries(inner)) add(innerKey, innerValue);
      return;
    }
    const shown = showValue(key, value, entry);
    if (shown !== null) pairs.push({ label: labelFor(key), value: shown });
  };

  const detail = entry.detail ?? {};
  // A bare { from, to } describes the thing itself, as when a stable's verification changes.
  if ("from" in detail && "to" in detail) {
    add(entry.action === "stable.verify" ? "verification" : "status", detail);
    return pairs;
  }
  for (const [key, value] of Object.entries(detail)) {
    if (key === "from" && entry.entity === "offering") {
      const shown = showValue("status", value, entry);
      if (shown) pairs.push({ label: "was", value: shown });
      continue;
    }
    add(key, value);
  }
  return pairs;
}

const SHOWN_PAIRS = 4;
/** Figures are set in the ledger's numerals; words are not. */
const NUMERIC = /^[−+-]?\$?\d[\d,.]*(%| KB)?$/;

function Detail({ entry }: { entry: AuditEntryDto }) {
  const pairs = detailPairs(entry);
  if (pairs.length === 0) return <span className="hidden text-ink-faint lg:inline">–</span>;
  const pair = (item: { label: string; value: string }) => (
    <span key={`${item.label}:${item.value}`} className="mr-3 inline-block">
      <span className="text-ink-faint">{item.label}</span>{" "}
      <span className={NUMERIC.test(item.value) ? "figure text-[0.8rem]" : undefined}>{item.value}</span>
    </span>
  );
  return (
    <>
      {pairs.slice(0, SHOWN_PAIRS).map(pair)}
      {pairs.length > SHOWN_PAIRS && (
        <details className="mt-1">
          <summary className="cursor-pointer font-semibold text-turf">{pairs.length - SHOWN_PAIRS} more</summary>
          <div className="mt-1">{pairs.slice(SHOWN_PAIRS).map(pair)}</div>
        </details>
      )}
    </>
  );
}

export function AuditPanel({ overview }: { overview: AdminOverviewDto }) {
  const audit = useQuery({ queryKey: ["admin", "audit"], queryFn: () => api.get<AuditEntryDto[]>("/admin/audit") });
  // Only used to put a horse's name where the record has an identifier.
  const offerings = useQuery({ queryKey: ["offerings"], queryFn: () => api.get<OfferingSummaryDto[]>("/offerings") });
  const [search, setSearch] = useState("");

  const rows = useMemo(() => {
    const entries = audit.data ?? [];
    const users = new Map(overview.users.map((user) => [user.id, user.fullName]));
    const stables = new Map(overview.stables.map((stable) => [stable.id, stable.name]));
    const horses = new Map<string, string>();
    for (const offering of [...(offerings.data ?? []), ...overview.reviewQueue]) horses.set(offering.id, offering.horse.name);
    for (const entry of entries) {
      const name = entry.detail?.horse;
      if (entry.entity === "offering" && entry.entityId && typeof name === "string") horses.set(entry.entityId, name);
    }

    return entries.map((entry) => {
      const detail = entry.detail ?? {};
      const offeringId = entry.entity === "offering" ? entry.entityId : typeof detail.offeringId === "string" ? detail.offeringId : null;
      const horse = offeringId ? horses.get(offeringId) : undefined;
      let subject: string;
      if (entry.entity === "user") subject = (entry.entityId && users.get(entry.entityId)) || "A member";
      else if (entry.entity === "stable") subject = (entry.entityId && stables.get(entry.entityId)) || "A stable";
      else if (entry.entity === "offering") subject = horse ?? "A listing that is not public";
      // The action already says what kind of thing it was, so the horse's name is enough.
      else subject = horse ?? ENTITIES[entry.entity] ?? sentence(words(entry.entity));
      return {
        entry,
        actor: entry.actorName ?? "System",
        action: ACTIONS[entry.action] ?? sentence(words(entry.action)),
        subject,
      };
    });
  }, [audit.data, offerings.data, overview]);

  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (needle === "") return rows;
    return rows.filter((row) => `${row.actor} ${row.action} ${row.subject}`.toLowerCase().includes(needle));
  }, [rows, search]);

  if (audit.isPending) {
    return (
      <div className="flex justify-center py-16">
        <Spinner label="Loading the audit log" />
      </div>
    );
  }
  if (!audit.data) return <ErrorNotice error={audit.error} />;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <p className="max-w-2xl leading-relaxed text-ink-soft">
          The last {plural(audit.data.length, "change")} made on SodaPop, newest first. Nothing here can be edited.
        </p>
        <TextField
          className="w-full sm:w-72"
          label="Find in the log"
          type="search"
          placeholder="Person, action or horse"
          value={search}
          onChange={setSearch}
        />
      </div>

      {shown.length === 0 ? (
        <div className="mt-6">
          <EmptyState title={audit.data.length === 0 ? "Nothing has been recorded yet" : "Nothing in the log matches"} />
        </div>
      ) : (
        <div className="mt-6">
          <div
            aria-hidden
            className="hidden grid-cols-[10.5rem_10rem_minmax(0,15rem)_minmax(0,1fr)] gap-x-5 border-b border-ink/70 pb-2 text-xs font-semibold tracking-wide text-ink-faint uppercase lg:grid"
          >
            <span>When</span>
            <span>Who</span>
            <span>What they did</span>
            <span>Detail</span>
          </div>
          <ol aria-label="Audit log, newest first">
            {shown.map(({ entry, actor, action, subject }) => (
              <li
                key={entry.id}
                className="grid gap-x-5 gap-y-1 border-b border-rule-soft py-3 text-sm lg:grid-cols-[10.5rem_10rem_minmax(0,15rem)_minmax(0,1fr)]"
              >
                <time dateTime={entry.createdAt} className="text-ink-faint lg:text-ink-soft">
                  {formatDateTime(entry.createdAt)}
                </time>
                <span className="font-semibold lg:font-normal">{actor}</span>
                <span>
                  <span className="font-semibold">{action}</span>
                  <span className="block text-ink-soft">{subject}</span>
                </span>
                <span className="min-w-0 leading-relaxed">
                  <Detail entry={entry} />
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
