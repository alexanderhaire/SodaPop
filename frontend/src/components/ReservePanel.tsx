/**
 * The box beside a listing where a member reserves shares, and the
 * confirmation step where they accept what they are getting into and say
 * whether they work with the horse.
 */

import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { Link, useLocation } from "react-router";
import {
  describeLicences,
  formatShareCount,
  INSIDER_ROLES,
  licencesNeededFor,
  RISK_ACKNOWLEDGEMENTS,
  type InsiderRole,
  type LicensingAuthorityId,
  type OfferingDetailDto,
  stakeSummary,
  type SubscriptionInput,
} from "@sodapop/shared";
import { api } from "../lib/api.ts";
import { count, daysUntil, formatDate, percentOfHorse, plural, usd, usd2 } from "../lib/format.ts";
import { engineTerms } from "../lib/offering.ts";
import { useSave, useSession } from "../lib/session.tsx";
import { ProgressBar } from "./horse.tsx";
import { ReceiptLine, ReceiptTotal } from "./Receipt.tsx";
import { Button, buttonClass, Checkbox, cx, Dialog, ErrorNotice, LinkButton, Notice } from "./ui.tsx";

/**
 * The most shares this viewer could still reserve, counting any licences
 * SodaPop has checked for them and what they own of the horse through shares
 * in its stable.
 */
export function maxReservable(offering: OfferingDetailDto): number {
  const { viewer } = offering;
  const mine = viewer.unitsOwned + viewer.unitsReserved;
  const cap = viewer.maxUnits;
  let room = cap === null ? Infinity : Math.max(cap - mine, 0);
  if (viewer.throughStable?.room != null) room = Math.min(room, viewer.throughStable.room);
  return Math.max(Math.min(offering.progress.unitsAvailable, room), 0);
}

/** "Through your 30 shares in Cherry Fizz Racing you own the same as 2.4 of this horse's shares." */
function throughStableNote(offering: OfferingDetailDto): string | null {
  const through = offering.viewer.throughStable;
  if (!through) return null;
  const settled = offering.status !== "live";
  return (
    `Through your ${plural(through.stableUnits, "share")} in ${through.stableName} you own ` +
    `${settled ? "the same as" : "up to the same as"} ${formatShareCount(through.shares)} of this horse's shares` +
    (offering.viewer.maxUnits !== null ? ", and they count toward its limit." : ".")
  );
}

/**
 * The licences that would let this viewer hold more of the horse, when the
 * stable allows licensed owners more and the viewer does not yet qualify.
 */
export function licencesToHoldMore(offering: OfferingDetailDto): LicensingAuthorityId[] | null {
  const { terms, viewer, horse } = offering;
  if (viewer.hasLicences || viewer.canManage || terms.maxUnitsPerMember === null || terms.licensedMaxUnitsPerMember === null) {
    return null;
  }
  return licencesNeededFor(terms.jurisdiction, horse.breed);
}

export function defaultUnits(offering: OfferingDetailDto): number {
  const max = maxReservable(offering);
  if (max <= 0) return 1;
  // Half a percent of the horse is a sensible place to start.
  return Math.max(1, Math.min(max, Math.round(offering.unitsTotal / 200)));
}

function Quantity({ value, max, onChange }: { value: number; max: number; onChange: (value: number) => void }) {
  const clamp = (next: number) => Math.max(1, Math.min(max, Math.round(next) || 1));
  const stepper = "flex size-11 cursor-pointer items-center justify-center text-ink hover:bg-paper-deep disabled:cursor-not-allowed disabled:opacity-40";
  return (
    <div className="flex items-stretch overflow-hidden rounded-md border border-ink/30 bg-card">
      <button type="button" className={stepper} onClick={() => onChange(clamp(value - 1))} disabled={value <= 1} aria-label="One share fewer">
        <Minus className="size-4" aria-hidden />
      </button>
      <input
        aria-label="Number of shares"
        inputMode="numeric"
        className="figure w-full min-w-0 border-x border-rule bg-transparent text-center text-lg font-medium outline-none focus:bg-paper"
        value={value}
        onChange={(event) => {
          const digits = event.target.value.replace(/\D/g, "");
          onChange(digits === "" ? 1 : clamp(Number(digits)));
        }}
      />
      <button type="button" className={stepper} onClick={() => onChange(clamp(value + 1))} disabled={value >= max} aria-label="One share more">
        <Plus className="size-4" aria-hidden />
      </button>
    </div>
  );
}

const INSIDER_CHOICES: { value: InsiderRole | "no"; label: string }[] = [
  { value: "no", label: "No" },
  ...Object.entries(INSIDER_ROLES).map(([value, label]) => ({ value: value as InsiderRole, label })),
];

/** The question every member answers before reserving: do they work with the horse? */
function InsiderQuestion({
  offering,
  value,
  onChange,
}: {
  offering: OfferingDetailDto;
  value: InsiderRole | "no" | null;
  onChange: (value: InsiderRole | "no") => void;
}) {
  return (
    <fieldset className="mt-5">
      <legend className="text-sm font-semibold">Do you work with {offering.horse.name}?</legend>
      <p className="mt-1 text-sm leading-snug text-ink-faint">
        {offering.stable.name} sees your answer. The horse&rsquo;s page shows how much of it belongs to people who work with it,
        without their names.
      </p>
      <div className="mt-3 space-y-2.5">
        {INSIDER_CHOICES.map((choice) => (
          <label key={choice.value} className="flex cursor-pointer items-start gap-3 text-sm leading-snug">
            <input
              type="radio"
              name="insider-role"
              className="mt-0.5 size-4.5 shrink-0 accent-turf"
              checked={value === choice.value}
              onChange={() => onChange(choice.value)}
            />
            <span>{choice.label}</span>
          </label>
        ))}
      </div>
      {value !== null && value !== "no" && (
        <p className="mt-3 rounded-md bg-gold-soft/60 px-3 py-2 text-sm leading-snug">
          People who work with a horse often hear news first. Reserve or cancel only once everything you know about{" "}
          {offering.horse.name} has been posted for everyone.
        </p>
      )}
    </fieldset>
  );
}

function ConfirmDialog({
  offering,
  units,
  open,
  onClose,
}: {
  offering: OfferingDetailDto;
  units: number;
  open: boolean;
  onClose: () => void;
}) {
  const { user, platform } = useSession();
  const [accepted, setAccepted] = useState<ReadonlySet<string>>(new Set());
  const [insider, setInsider] = useState<InsiderRole | "no" | null>(null);
  const [done, setDone] = useState<{ totalCents: number; units: number } | null>(null);
  const reserve = useSave((input: SubscriptionInput) =>
    api.post<{ id: string; totalCents: number }>(`/offerings/${offering.id}/reservations`, input),
  );
  const allAccepted = RISK_ACKNOWLEDGEMENTS.every((statement) => accepted.has(statement.key));
  const stake = stakeSummary(engineTerms(offering), units);
  const totalCents = stake.costCents;

  const close = () => {
    onClose();
    // Start clean the next time the dialog opens.
    setAccepted(new Set());
    setInsider(null);
    setDone(null);
    reserve.reset();
  };

  if (done) {
    return (
      <Dialog open={open} onClose={close} title="Your shares are reserved">
        <p className="leading-relaxed">
          {plural(done.units, "share")} in <strong>{offering.horse.name}</strong> {done.units === 1 ? "is" : "are"} held for you:{" "}
          <span className="figure font-medium">{usd2(done.totalCents)}</span>.
        </p>
        <p className="mt-3 leading-relaxed text-ink-soft">
          Nothing has been charged. {offering.stable.name} will send you payment instructions, and the shares become yours
          when your payment is confirmed. You can cancel the reservation any time before that.
        </p>
        {user && user.kycStatus !== "verified" && platform.requireKycToFund && (
          <Notice tone="warning" className="mt-4" title="One more thing">
            SodaPop has to verify your identity before a payment can be confirmed. See your account for where that stands.
          </Notice>
        )}
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={close}>
            Stay on this page
          </Button>
          <LinkButton to="/portfolio">See my shares</LinkButton>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onClose={close} title="Before you reserve">
      <div className="rounded-md bg-paper px-4 py-3">
        <ReceiptLine
          label={`${plural(units, "share")} in ${offering.horse.name}`}
          detail={`${percentOfHorse(stake.percent)} of the horse, at ${usd(offering.unitPriceCents)} a share`}
          amountCents={totalCents}
          strong
        />
      </div>
      <InsiderQuestion offering={offering} value={insider} onChange={setInsider} />
      <p className="mt-5 text-sm font-semibold">Please confirm each of these. They are true of every racehorse.</p>
      <div className="mt-3 space-y-3">
        {RISK_ACKNOWLEDGEMENTS.map((statement) => (
          <Checkbox
            key={statement.key}
            checked={accepted.has(statement.key)}
            onChange={(checked) => {
              const next = new Set(accepted);
              if (checked) next.add(statement.key);
              else next.delete(statement.key);
              setAccepted(next);
            }}
          >
            {statement.text}
          </Checkbox>
        ))}
      </div>
      <p className="mt-5 text-sm leading-relaxed text-ink-faint">
        Reserving does not charge you. {offering.stable.name} will send payment instructions, and the shares are yours when
        your payment is confirmed.
      </p>
      <ErrorNotice error={reserve.error} className="mt-4" />
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <Button variant="secondary" onClick={close}>
          Not now
        </Button>
        <Button
          disabled={!allAccepted || insider === null}
          busy={reserve.isPending}
          onClick={() =>
            reserve.mutate(
              { units, insiderRole: insider === "no" || insider === null ? null : insider, acknowledgements: [...accepted] },
              { onSuccess: (result) => setDone({ totalCents: result.totalCents, units }) },
            )
          }
        >
          Reserve {plural(units, "share")}
        </Button>
      </div>
    </Dialog>
  );
}

export function ReservePanel({
  offering,
  units,
  onUnits,
}: {
  offering: OfferingDetailDto;
  units: number;
  onUnits: (units: number) => void;
}) {
  const { ready, user } = useSession();
  const location = useLocation();
  const [confirming, setConfirming] = useState(false);
  const { progress, terms, viewer, compliance } = offering;
  const max = maxReservable(offering);
  const toHoldMore = licencesToHoldMore(offering);
  const licencePage = `/licences?for=${encodeURIComponent(offering.horse.slug)}`;
  const taken = progress.unitsReserved + progress.unitsFunded;
  const closesIn = terms.closesOn ? daysUntil(terms.closesOn) : null;
  const expired = closesIn !== null && closesIn < 0;
  // What the box shows and the button reserves: never more than this viewer may take now,
  // even after someone else's reservation, or their own, shrank what is left.
  const chosen = Math.max(Math.min(units, max), 0);
  const stake = stakeSummary(engineTerms(offering), chosen);

  // Why this viewer cannot reserve right now, if they cannot.
  let blocked: { title: string; body: string; link?: { to: string; label: string } } | null = null;
  if (viewer.canManage) {
    blocked = {
      title: viewer.isAdmin ? "You are viewing this as SodaPop staff" : "This is your listing",
      body: "Reservations, owners and the books are in the stable office.",
      link: { to: `/office/horses/${offering.id}`, label: "Open the stable office" },
    };
  } else if (expired) {
    blocked = { title: "Reservations have closed", body: "The stable is completing this offering." };
  } else if (progress.unitsAvailable <= 0) {
    blocked = { title: "Every share is reserved", body: "Shares can come free if a reservation is cancelled before it is paid." };
  } else if (max <= 0) {
    const through = throughStableNote(offering);
    blocked = {
      title: "You have reached the limit",
      body:
        (viewer.hasLicences
          ? `This offering is limited to ${plural(viewer.maxUnits ?? 0, "share")} for a licensed owner.`
          : `This offering is limited to ${plural(terms.maxUnitsPerMember ?? 0, "share")} for each member.`) +
        (through ? ` ${through}` : "") +
        (!viewer.hasLicences && toHoldMore
          ? ` Owners with ${describeLicences(toHoldMore)}, checked by SodaPop, can hold up to ${count(terms.licensedMaxUnitsPerMember ?? 0)}.`
          : ""),
      link: toHoldMore ? { to: licencePage, label: "How to get licensed" } : undefined,
    };
  } else if (user && compliance.investorEligibility === "accredited_only") {
    if (compliance.securitiesPath === "reg_d_506c" && user.accreditationStatus !== "verified") {
      blocked = {
        title: "Verified accredited investors only",
        body: "The law this offering is made under requires SodaPop to verify that you are an accredited investor before you can take part.",
        link: { to: "/account", label: "See my account" },
      };
    } else if (user.accreditationStatus === "not_provided") {
      blocked = {
        title: "Accredited investors only",
        body: "Confirm in your account that you are an accredited investor to reserve shares in this horse.",
        link: { to: "/account", label: "Go to my account" },
      };
    }
  }

  return (
    <aside className="sheet overflow-hidden shadow-sheet" aria-label="Reserve shares">
      <div className="border-b border-rule bg-paper/60 px-5 py-4">
        <p className="eyebrow text-turf">Shares available</p>
        <p className="mt-1.5">
          <span className="figure text-3xl font-medium">{usd(offering.unitPriceCents)}</span>
          <span className="text-ink-faint"> a share · {percentOfHorse(100 / offering.unitsTotal)} of the horse</span>
        </p>
        <ProgressBar taken={taken} funded={progress.unitsFunded} total={progress.unitsOffered} className="mt-4" />
        <p className="mt-2 flex justify-between gap-3 text-sm text-ink-faint">
          <span>
            {count(taken)} of {count(progress.unitsOffered)} taken
          </span>
          {terms.closesOn && closesIn !== null && closesIn >= 0 && (
            <span title={formatDate(terms.closesOn)}>{closesIn === 0 ? "closes today" : `${closesIn} days left`}</span>
          )}
        </p>
      </div>

      {/* Said before any shares are chosen, not after. */}
      {compliance.investorEligibility === "accredited_only" && !blocked && (
        <p className="border-b border-rule bg-gold-soft/60 px-5 py-3 text-xs leading-relaxed">
          This offering is open to accredited investors only.
        </p>
      )}

      <div className="px-5 py-5">
        {(viewer.unitsOwned > 0 || viewer.unitsReserved > 0) && (
          <Notice tone="success" className="mb-4">
            You have {viewer.unitsOwned > 0 && <strong>{plural(viewer.unitsOwned, "share")} paid for</strong>}
            {viewer.unitsOwned > 0 && viewer.unitsReserved > 0 && " and "}
            {viewer.unitsReserved > 0 && <strong>{plural(viewer.unitsReserved, "share")} reserved</strong>}.{" "}
            <Link to="/portfolio" className="font-semibold underline">
              My shares
            </Link>
          </Notice>
        )}

        {blocked ? (
          <div>
            <p className="font-display text-lg font-semibold">{blocked.title}</p>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">{blocked.body}</p>
            {blocked.link && (
              <LinkButton to={blocked.link.to} variant="secondary" className="mt-4 w-full">
                {blocked.link.label}
              </LinkButton>
            )}
          </div>
        ) : (
          <>
            <div className="flex items-end justify-between gap-3">
              <label className="text-sm font-semibold">How many shares?</label>
              {viewer.maxUnits !== null && (
                <span className="text-xs text-ink-faint">up to {count(max)} for you</span>
              )}
            </div>
            <div className="mt-2">
              <Quantity value={chosen} max={max} onChange={onUnits} />
            </div>
            {viewer.throughStable && (
              <p className="mt-2 text-xs leading-relaxed text-ink-faint">
                {throughStableNote(offering)}{" "}
                <Link to={`/stables/${viewer.throughStable.stableSlug}/shares`} className="font-semibold text-turf underline">
                  Your shares in the stable
                </Link>
              </p>
            )}
            {toHoldMore && (
              <p className="mt-2 text-xs leading-relaxed text-ink-faint">
                Owners with {describeLicences(toHoldMore)}, checked by SodaPop, can hold up to{" "}
                {count(terms.licensedMaxUnitsPerMember ?? 0)}.{" "}
                <Link to={licencePage} className="font-semibold text-turf underline">
                  How to get licensed
                </Link>
              </p>
            )}

            <div className="mt-5 space-y-2.5">
              <ReceiptLine label="Part of the horse" value={percentOfHorse(stake.percent)} />
              <ReceiptLine
                label="An average month's bills"
                detail={
                  terms.structure === "prepaid"
                    ? `Your part. Paid from the reserve for about the first ${plural(terms.reserveMonths, "month")}`
                    : `Your part. Billed to you after the first ${plural(terms.reserveMonths, "month")}`
                }
                value={usd2(stake.monthlyCostShareCents)}
              />
              <ReceiptTotal label="To pay now" amountCents={stake.costCents} />
            </div>

            <div className="mt-5">
              {!ready ? (
                <div className={cx(buttonClass("primary", "lg", "w-full"), "opacity-50")}>&nbsp;</div>
              ) : user ? (
                <Button size="lg" className="w-full" onClick={() => setConfirming(true)}>
                  Reserve {plural(chosen, "share")}
                </Button>
              ) : (
                <LinkButton size="lg" className="w-full" to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`}>
                  Sign in to reserve
                </LinkButton>
              )}
            </div>
            <p className="mt-3 text-center text-xs leading-relaxed text-ink-faint">
              A reservation holds your shares. Nothing is charged until the stable confirms your payment.
            </p>
          </>
        )}
      </div>

      <ConfirmDialog offering={offering} units={Math.max(chosen, 1)} open={confirming} onClose={() => setConfirming(false)} />
    </aside>
  );
}
