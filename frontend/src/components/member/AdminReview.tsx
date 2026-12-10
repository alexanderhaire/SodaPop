/**
 * The review queue: each listing waiting for a decision, with the terms the
 * stable sent, what one share would pay for, and the form that records how
 * the offering is being made before it can open.
 */

import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { Check, ExternalLink, Lock, X } from "lucide-react";
import { Link } from "react-router";
import {
  AUDIENCES,
  BREEDS,
  DEAL_STRUCTURES,
  describeLicences,
  DOCUMENT_KINDS,
  INVESTOR_ELIGIBILITY,
  licencesNeededFor,
  OFFERING_LIMITS,
  PATHS_WITHOUT_ADVERTISING,
  presetForJurisdiction,
  reviewDecisionSchema,
  SECURITIES_PATHS,
  unitPrice,
  unitsBelowThreshold,
  type Audience,
  type InvestorEligibility,
  type JurisdictionPreset,
  type OfferingDetailDto,
  type OfferingSummaryDto,
  type OfferingTerms,
  type PlatformInfoDto,
  type SecuritiesPath,
} from "@sodapop/shared";
import { api, fieldErrors } from "../../lib/api.ts";
import { count, describeHorse, formatDate, pct, percentOfHorse, plural, usd, usd0 } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { attempt, SharePriceSlip } from "../economics.tsx";
import { HorseArt, StableLine } from "../horse.tsx";
import {
  Badge,
  Button,
  cx,
  EmptyState,
  ErrorNotice,
  LinkButton,
  Notice,
  optionsFrom,
  PercentField,
  Segmented,
  SelectField,
  Spinner,
  TextAreaField,
} from "../ui.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { blankToNull, check, MARK_PROBLEMS, useFormErrors } from "./forms.ts";
import { StableVerificationBadge } from "./status.tsx";

export interface Decided {
  horseName: string;
  slug: string;
  stableName: string;
  decision: Decision;
  unitPriceCents: number;
  audience: Audience;
}

type Decision = "approve" | "request_changes";

const DECISIONS: { value: Decision; label: string }[] = [
  { value: "approve", label: "Approve" },
  { value: "request_changes", label: "Send back for changes" },
];

/** Regulation D offerings are limited to accredited members whatever the form says. */
const isRegD = (path: SecuritiesPath) => path === "reg_d_506c" || path === "reg_d_506b";

/** The listing stores the name of the place it races; presets are looked up by id or by that name. */
const presetFor = (jurisdiction: string): JurisdictionPreset | undefined => presetForJurisdiction(jurisdiction);

function engineTerms(terms: OfferingDetailDto["terms"], placementFeeBps: number): OfferingTerms {
  return {
    structure: terms.structure,
    valuationCents: terms.valuationCents,
    unitsTotal: terms.unitsTotal,
    unitsRetained: terms.unitsRetained,
    reserveMonths: terms.reserveMonths,
    monthlyCostCents: terms.monthlyCostCents,
    setupCostsCents: terms.setupCostsCents,
    placementFeeBps,
  };
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-4 gap-y-0.5 border-b border-rule-soft py-2.5 text-sm last:border-b-0 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
      <dt className="text-ink-faint">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

/** One of the things that has to be true before a listing can open. */
function Rule({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2.5">
      <span
        className={cx(
          "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full",
          ok ? "bg-turf text-card" : "bg-cherry-soft text-cherry-deep ring-1 ring-cherry/40",
        )}
      >
        {ok ? <Check className="size-3.5" aria-hidden /> : <X className="size-3.5" aria-hidden />}
      </span>
      <span>
        <span className="sr-only">{ok ? "Done: " : "Still needed: "}</span>
        {children}
      </span>
    </li>
  );
}

// --- what the stable sent ------------------------------------------------------------------

function Terms({ detail }: { detail: OfferingDetailDto }) {
  const { terms, horse } = detail;
  const offered = terms.unitsTotal - terms.unitsRetained;
  return (
    <div>
      <h4 className="text-lg font-semibold">What the stable is offering</h4>
      <dl className="mt-3">
        <Fact label="Value of the whole horse">
          <span className="figure font-medium">{usd0(terms.valuationCents)}</span>
          <span className="mt-0.5 block text-ink-soft">{terms.valuationBasis}</span>
        </Fact>
        {terms.acquisitionCostCents !== null && (
          <Fact label="What the stable paid">
            <span className="figure">{usd0(terms.acquisitionCostCents)}</span>
            {terms.acquisitionNote && <span className="block text-ink-soft">{terms.acquisitionNote}</span>}
          </Fact>
        )}
        <Fact label="Shares">
          <span className="figure">{count(terms.unitsTotal)}</span>
          <span className="block text-ink-soft">
            {count(offered)} offered ({percentOfHorse((offered / terms.unitsTotal) * 100)}); the stable keeps{" "}
            {count(terms.unitsRetained)} ({percentOfHorse((terms.unitsRetained / terms.unitsTotal) * 100)})
          </span>
        </Fact>
        <Fact label="How it is paid for">
          {DEAL_STRUCTURES[terms.structure].label}
          <span className="block text-ink-soft">
            {terms.reserveMonths > 0
              ? `${plural(terms.reserveMonths, "month")} of running costs at ${usd0(terms.monthlyCostCents)} a month, paid in up front`
              : `No reserve. Running costs of about ${usd0(terms.monthlyCostCents)} a month are billed as they fall due`}
            {terms.setupCostsCents > 0 ? `, plus ${usd0(terms.setupCostsCents)} of setup costs` : ""}.
          </span>
        </Fact>
        <Fact label="Needed to go ahead">
          {terms.minUnitsToClose > 0 ? `${count(terms.minUnitsToClose)} shares sold` : "No minimum"}
          <span className="block text-ink-soft">
            {terms.closesOn ? `Offering closes ${formatDate(terms.closesOn)}` : "No closing date set"}
          </span>
        </Fact>
        <Fact label="Limit for one member">
          {terms.maxUnitsPerMember !== null
            ? `${count(terms.maxUnitsPerMember)} shares (${percentOfHorse((terms.maxUnitsPerMember / terms.unitsTotal) * 100)})`
            : "No limit"}
          {terms.maxUnitsPerMember !== null && terms.licensedMaxUnitsPerMember !== null && (
            <span className="block text-ink-soft">
              {count(terms.licensedMaxUnitsPerMember)} shares (
              {percentOfHorse((terms.licensedMaxUnitsPerMember / terms.unitsTotal) * 100)}) for an owner whose licences
              SodaPop has checked
            </span>
          )}
        </Fact>
        <Fact label="Who can find it">
          {AUDIENCES[detail.compliance.audience]}
          <span className="block text-ink-soft">
            {detail.compliance.audience === "invited"
              ? "Left off the public list. People reach it through a link the stable sends them, and only they can reserve."
              : "Anyone can open the listing page."}
          </span>
        </Fact>
        <Fact label="If the horse is sold at a gain">
          {terms.saleCarryBps > 0 ? `The stable keeps ${pct(terms.saleCarryBps)} of the gain` : "Shared by all owners, by shares"}
        </Fact>
        <Fact label="Racing in">{terms.jurisdiction}</Fact>
        <Fact label="The horse">
          {BREEDS[horse.breed]}
          {horse.sire && horse.dam ? `, by ${horse.sire} out of ${horse.dam}` : ""}
          <span className="block text-ink-soft">
            Record declared by the stable: {plural(horse.priorRecord.starts, "start")}, {plural(horse.priorRecord.wins, "win")},{" "}
            {plural(horse.priorRecord.seconds, "second")}, {plural(horse.priorRecord.thirds, "third")},{" "}
            {usd0(horse.priorRecord.earningsCents)} earned
            {horse.registrationNumber ? `. Registration ${horse.registrationNumber}` : ". No registration number given"}
          </span>
        </Fact>
        {terms.riskNotes && <Fact label="Risks the stable names">{terms.riskNotes}</Fact>}
        {terms.perks && <Fact label="Besides the horse">{terms.perks}</Fact>}
      </dl>

      <h4 className="mt-7 text-lg font-semibold">Papers attached</h4>
      {detail.documents.length === 0 ? (
        <p className="mt-2 text-sm leading-relaxed text-ink-soft">
          None. Registration papers, proof of ownership and the co-ownership agreement are usually worth asking for.
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-rule-soft text-sm">
          {detail.documents.map((document) => (
            <li key={document.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
              <a
                href={document.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 font-semibold text-turf hover:underline"
              >
                {document.title}
                <ExternalLink className="size-3.5" aria-hidden />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
              <span className="text-ink-faint">
                {DOCUMENT_KINDS[document.kind]} · {document.visibility === "public" ? "anyone can see it" : "owners only"}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-5 text-sm leading-relaxed text-ink-faint">
        The purse split, the race-day deductions, the cost estimate and the horse's story are on the listing page, as a member
        will see them.
      </p>
    </div>
  );
}

// --- the decision ----------------------------------------------------------------------------

function ReviewBody({
  offering,
  detail,
  platform,
  onDecided,
  onOpenStables,
}: {
  offering: OfferingSummaryDto;
  detail: OfferingDetailDto;
  platform: PlatformInfoDto;
  onDecided: (decided: Decided) => void;
  onOpenStables: () => void;
}) {
  const { terms, horse, stable } = detail;
  const preset = presetFor(terms.jurisdiction);

  const [decision, setDecision] = useState<Decision>("approve");
  const [securitiesPath, setSecuritiesPath] = useState<SecuritiesPath>(detail.compliance.securitiesPath);
  const [eligibility, setEligibility] = useState<InvestorEligibility>(detail.compliance.investorEligibility);
  const [audience, setAudience] = useState<Audience>(detail.compliance.audience);
  const [thresholdBps, setThresholdBps] = useState<number | null>(
    detail.compliance.licensingThresholdBps ?? preset?.licensingThresholdBps ?? null,
  );
  const [feeBps, setFeeBps] = useState<number | null>(terms.placementFeeBps);
  const [notes, setNotes] = useState("");
  const [confirming, setConfirming] = useState(false);

  // The stable's verification comes from the queue, which is refreshed after every change on this desk.
  const stableVerified = offering.stable.verificationStatus === "verified";
  const forced = isRegD(securitiesPath);
  const shownEligibility: InvestorEligibility = forced ? "accredited_only" : eligibility;
  // Some routes forbid advertising, and a page anyone can open is advertising.
  const noAdvertising = PATHS_WITHOUT_ADVERTISING.includes(securitiesPath);
  const shownAudience: Audience = noAdvertising ? "invited" : audience;
  const stableAudience = detail.compliance.audience;
  const feeInRange = feeBps !== null && feeBps <= OFFERING_LIMITS.maxPlacementFeeBps;
  const priceTerms = engineTerms(terms, feeInRange ? feeBps : terms.placementFeeBps);
  const newPrice = attempt(() => unitPrice(priceTerms));
  const offered = terms.unitsTotal - terms.unitsRetained;

  const payload = () =>
    decision === "approve"
      ? {
          decision,
          notes: blankToNull(notes),
          securitiesPath,
          investorEligibility: shownEligibility,
          // Always sent: left out, the server would clear the threshold.
          licensingThresholdBps: thresholdBps,
          placementFeeBps: feeBps,
          audience: shownAudience,
        }
      : { decision, notes: blankToNull(notes) };

  const review = useSave(async (input: ReturnType<typeof payload>) => {
    await api.post(`/admin/offerings/${offering.id}/review`, input);
    setConfirming(false);
    // Told to the desk before the queue refreshes and this card goes away.
    onDecided({
      horseName: horse.name,
      slug: horse.slug,
      stableName: stable.name,
      decision: input.decision,
      unitPriceCents: input.decision === "approve" && newPrice !== null ? newPrice : detail.unitPriceCents,
      audience: shownAudience,
    });
  });
  const { form, errors, begin, touch } = useFormErrors(review.error);

  function submit(event: FormEvent) {
    event.preventDefault();
    const checked = check(reviewDecisionSchema, payload());
    const fields: Record<string, string> = checked.ok ? {} : { ...checked.fields };
    if (decision === "approve" && feeBps === null && !fields.placementFeeBps) fields.placementFeeBps = "Enter a percentage";
    begin(fields);
    if (Object.keys(fields).length > 0) return;
    if (decision === "approve") {
      if (stableVerified) setConfirming(true);
      return;
    }
    review.mutate(payload());
  }

  // --- licensing: does the listing's own cap keep every member below the threshold? ---
  const below = unitsBelowThreshold(terms.unitsTotal, thresholdBps);
  const cap = terms.maxUnitsPerMember;
  let capNote: ReactNode = null;
  if (thresholdBps !== null && below !== null) {
    if (cap === null) {
      capNote = (
        <span className="font-medium text-cherry-deep">
          The listing sets no limit for one member, so a member could reach {pct(thresholdBps)} and need a licence.
        </span>
      );
    } else if (cap <= below) {
      capNote = `The listing limits a member to ${plural(cap, "share")}, which stays below ${pct(thresholdBps)} (${plural(below, "share")} at most).${
        preset && preset.licensingOwnersOver !== null
          ? ` In ${preset.label} that spares members a licence only while the horse has more than ${count(preset.licensingOwnersOver)} owners.`
          : ""
      }`;
    } else {
      capNote = (
        <span className="font-medium text-cherry-deep">
          The listing lets a member hold {plural(cap, "share")} ({percentOfHorse((cap / terms.unitsTotal) * 100)}), which
          reaches {pct(thresholdBps)}. Staying below it means {plural(below, "share")} at most.
        </span>
      );
    }
  }
  // A higher limit for licensed owners: who gets it, or why nobody can.
  const licensedCap = cap !== null ? terms.licensedMaxUnitsPerMember : null;
  if (licensedCap !== null) {
    const needed = licencesNeededFor(terms.jurisdiction, horse.breed);
    const licensedNote = needed
      ? ` Members with ${describeLicences(needed)}, checked on the Licences tab, may hold up to ${plural(licensedCap, "share")} (${percentOfHorse((licensedCap / terms.unitsTotal) * 100)}).`
      : ` The stable also set ${plural(licensedCap, "share")} for licensed owners, but SodaPop has no licence guide for ${terms.jurisdiction}, so the usual limit applies to everyone.`;
    capNote = (
      <>
        {capNote}
        {licensedNote}
      </>
    );
  }

  const eligibilityHint = forced
    ? securitiesPath === "reg_d_506c"
      ? "Fixed by Rule 506(c). Only members whose accredited status SodaPop has verified from documents can reserve."
      : "Fixed by Rule 506(b). Members who have self-certified or been verified as accredited can reserve."
    : eligibility === "accredited_only"
      ? "Members who have self-certified or been verified as accredited can reserve."
      : "Any member can reserve.";

  const audienceHint = (
    <>
      {noAdvertising
        ? `Fixed by ${SECURITIES_PATHS[securitiesPath]}, which does not allow advertising. A page anyone can open counts as advertising.`
        : shownAudience === "invited"
          ? "Left off the public list. Only people who open the stable's invitation link can see the page or reserve."
          : "Anyone can open the listing page."}
      {shownAudience !== stableAudience && (
        <span className="mt-1.5 block font-medium text-ink">
          {stable.name} asked for: {AUDIENCES[stableAudience]}. Tell them in the note that you changed it.
        </span>
      )}
    </>
  );

  const houseFee = platform.placementFeeBps;

  return (
    <>
      <div className="grid items-start gap-x-10 gap-y-8 p-5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,23rem)]">
        <Terms detail={detail} />
        <div className="space-y-4">
          <SharePriceSlip terms={priceTerms} />
          <p className="text-sm leading-relaxed text-ink-faint">
            {newPrice !== null && newPrice !== detail.unitPriceCents
              ? `With the fee below, a share costs ${usd(newPrice)}. The stable priced the listing at ${usd(detail.unitPriceCents)}.`
              : `${count(offered)} shares on offer at ${usd(detail.unitPriceCents)} each would raise ${usd0(offered * detail.unitPriceCents)}.`}
          </p>
        </div>
      </div>

      {detail.review?.reviewedAt && detail.review.notes && (
        <div className="border-t border-rule px-5 py-4 text-sm leading-relaxed sm:px-6">
          <p className="font-semibold">Sent back before, on {formatDate(detail.review.reviewedAt)}, with this note</p>
          <p className="prose-plain mt-1">{detail.review.notes}</p>
        </div>
      )}

      <form ref={form} onSubmit={submit} noValidate className={`border-t border-rule bg-paper/70 p-5 sm:p-6 ${MARK_PROBLEMS}`}>
        <h4 className="text-lg font-semibold">Your decision</h4>
        <div className="mt-3">
          <Segmented
            label={`Decision on ${horse.name}`}
            value={decision}
            options={DECISIONS}
            onChange={(value) => {
              setDecision(value);
              begin();
              review.reset();
            }}
          />
        </div>

        {decision === "approve" ? (
          <>
            <div className="mt-5 rounded-md border border-rule bg-card px-4 py-3.5 text-sm leading-relaxed">
              <p className="font-semibold">Needed before the listing can open</p>
              <ul className="mt-2 space-y-1.5">
                <Rule ok={stableVerified}>
                  {stable.name} is a verified stable.
                  {!stableVerified && (
                    <>
                      {" "}
                      <button type="button" onClick={onOpenStables} className="cursor-pointer font-semibold text-turf underline">
                        Go to stables
                      </button>
                    </>
                  )}
                </Rule>
                <Rule ok={securitiesPath !== "undetermined"}>How the offering is being made is recorded.</Rule>
                <Rule ok={feeInRange}>
                  The placement fee is between 0% and {pct(OFFERING_LIMITS.maxPlacementFeeBps)}.
                </Rule>
              </ul>
              <p className="mt-3 text-ink-soft">
                Approving opens the listing for reservations at once. From then on its terms are fixed.
              </p>
            </div>

            <div className="mt-5 grid gap-x-6 gap-y-5 md:grid-cols-2">
              <SelectField
                className="md:col-span-2"
                label="How the offering is being made"
                value={securitiesPath}
                error={errors.securitiesPath}
                options={optionsFrom(SECURITIES_PATHS)}
                hint="The legal route, as agreed with counsel. A listing cannot open while this reads Not yet determined."
                onChange={(value) => {
                  setSecuritiesPath(value);
                  touch("securitiesPath");
                }}
              />
              <SelectField
                label="Who can reserve"
                value={shownEligibility}
                error={errors.investorEligibility}
                options={optionsFrom(INVESTOR_ELIGIBILITY)}
                disabled={forced}
                hint={eligibilityHint}
                onChange={(value) => {
                  setEligibility(value);
                  touch("investorEligibility");
                }}
              />
              <SelectField
                label="Who can find the listing"
                value={shownAudience}
                error={errors.audience}
                options={optionsFrom(AUDIENCES)}
                disabled={noAdvertising}
                hint={audienceHint}
                onChange={(value) => {
                  setAudience(value);
                  touch("audience");
                }}
              />
              <PercentField
                label="Share of the horse at which an owner needs a licence"
                optional
                value={thresholdBps}
                error={errors.licensingThresholdBps}
                placeholder="None"
                hint={
                  <>
                    {preset ? `${preset.label}: ${preset.licensing}` : "Set by the racing commission where the horse runs."} Leave
                    empty if there is none.
                    {capNote && <span className="mt-1.5 block">{capNote}</span>}
                  </>
                }
                onChange={(value) => {
                  setThresholdBps(value);
                  touch("licensingThresholdBps");
                }}
              />
              <PercentField
                label="SodaPop placement fee"
                value={feeBps}
                error={errors.placementFeeBps}
                hint={
                  <>
                    Taken from what buyers pay, {pct(OFFERING_LIMITS.maxPlacementFeeBps)} at most. The share price is worked out
                    again with this fee.
                    {houseFee !== terms.placementFeeBps && (
                      <span className="mt-1.5 block">
                        The standard fee is now {pct(houseFee)}; this listing was priced with {pct(terms.placementFeeBps)}.{" "}
                        {feeBps !== houseFee && (
                          <button
                            type="button"
                            className="cursor-pointer font-semibold text-turf underline"
                            onClick={() => {
                              setFeeBps(houseFee);
                              touch("placementFeeBps");
                            }}
                          >
                            Use {pct(houseFee)}
                          </button>
                        )}
                      </span>
                    )}
                  </>
                }
                onChange={(value) => {
                  setFeeBps(value);
                  touch("placementFeeBps");
                }}
              />
            </div>
            <TextAreaField
              className="mt-5"
              label="Note for the file"
              optional
              rows={3}
              maxLength={4000}
              value={notes}
              error={errors.notes}
              hint="Kept with the record of this review."
              onChange={(value) => {
                setNotes(value);
                touch("notes");
              }}
            />
          </>
        ) : (
          <TextAreaField
            className="mt-5"
            label="What needs to change"
            rows={5}
            maxLength={4000}
            value={notes}
            error={errors.notes}
            hint={`${stable.name} sees this at the top of the listing, and can then edit it and send it again.`}
            onChange={(value) => {
              setNotes(value);
              touch("notes");
            }}
          />
        )}

        {review.error && !confirming && Object.keys(fieldErrors(review.error)).length === 0 ? (
          <ErrorNotice error={review.error} className="mt-5" />
        ) : null}
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
          {decision === "approve" ? (
            <Button type="submit" disabled={!stableVerified}>
              Approve {horse.name}
            </Button>
          ) : (
            <Button type="submit" variant="accent" busy={review.isPending}>
              Send back to {stable.name}
            </Button>
          )}
          {decision === "approve" && !stableVerified && (
            <p className="text-sm text-cherry-deep">Verify {stable.name} first.</p>
          )}
        </div>
      </form>

      <ConfirmDialog
        open={confirming}
        title={`Open ${horse.name} for reservations?`}
        confirmLabel="Approve and open"
        busy={review.isPending}
        error={review.error}
        onClose={() => {
          setConfirming(false);
          review.reset();
        }}
        onConfirm={() => review.mutate(payload())}
      >
        <p>
          {shownAudience === "invited"
            ? "The people the stable invites will be able to reserve shares straight away, on these terms."
            : "Members will be able to reserve shares straight away, on these terms."}
        </p>
        <dl className="rounded-md bg-paper px-4 py-1 text-sm">
          <Fact label="Offered as">{SECURITIES_PATHS[securitiesPath]}</Fact>
          <Fact label="Who can reserve">{INVESTOR_ELIGIBILITY[shownEligibility]}</Fact>
          <Fact label="Who can find it">{AUDIENCES[shownAudience]}</Fact>
          <Fact label="Share price">
            <span className="figure">{newPrice !== null ? usd(newPrice) : "–"}</span>, {count(offered)} shares on offer
          </Fact>
          <Fact label="Placement fee">{feeBps !== null ? pct(feeBps) : "–"}</Fact>
          <Fact label="Licence needed from">{thresholdBps !== null ? `${pct(thresholdBps)} of the horse` : "No threshold recorded"}</Fact>
        </dl>
        <p className="text-sm text-ink-soft">
          Once it is open the terms are fixed, because members reserve on them as published.
          {shownAudience === "invited" && ` ${stable.name} finds the link to send on the horse's office page.`}
        </p>
      </ConfirmDialog>
    </>
  );
}

function ReviewCard({
  offering,
  platform,
  onDecided,
  onOpenStables,
}: {
  offering: OfferingSummaryDto;
  platform: PlatformInfoDto;
  onDecided: (decided: Decided) => void;
  onOpenStables: () => void;
}) {
  const { horse, stable } = offering;
  // Staff can read a listing before it is public; the detail has the terms the summary leaves out.
  const detail = useQuery({
    queryKey: ["offering", horse.slug],
    queryFn: () => api.get<OfferingDetailDto>(`/offerings/${horse.slug}`),
  });

  return (
    <article className="sheet overflow-hidden" aria-labelledby={`review-${offering.id}`}>
      <header className="flex flex-col gap-5 border-b border-rule p-5 sm:flex-row sm:p-6">
        <div className="aspect-[5/2] shrink-0 overflow-hidden rounded-md border border-rule sm:aspect-auto sm:h-28 sm:w-40">
          <HorseArt horse={horse} stable={stable} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
            <div className="min-w-0">
              <h3 id={`review-${offering.id}`} className="text-3xl leading-tight font-semibold">
                {horse.name}
              </h3>
              <p className="mt-1 text-ink-soft">
                {describeHorse(horse)}, trained by {horse.trainerName} at {horse.trainerBase}
              </p>
            </div>
            <LinkButton to={`/horses/${horse.slug}`} variant="secondary" size="sm">
              Open the listing page
            </LinkButton>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <StableLine stable={stable} />
            <StableVerificationBadge status={stable.verificationStatus} />
            {offering.compliance.audience === "invited" && (
              <Badge tone="ink">
                <Lock className="size-3" aria-hidden /> By invitation
              </Badge>
            )}
            <span className="text-sm text-ink-faint">
              {usd(offering.unitPriceCents)} a share · {count(offering.unitsTotal)} shares
            </span>
          </div>
        </div>
      </header>

      {detail.isPending ? (
        <div className="flex justify-center p-10">
          <Spinner label="Loading the terms" />
        </div>
      ) : detail.data ? (
        // Keyed so the form starts again from the saved terms if the stable's listing changes underneath it.
        <ReviewBody
          key={`${detail.data.id}:${detail.data.terms.placementFeeBps}:${detail.data.terms.jurisdiction}:${detail.data.compliance.audience}`}
          offering={offering}
          detail={detail.data}
          platform={platform}
          onDecided={onDecided}
          onOpenStables={onOpenStables}
        />
      ) : (
        <div className="p-5 sm:p-6">
          <ErrorNotice error={detail.error} />
        </div>
      )}
    </article>
  );
}

export function ReviewQueue({
  queue,
  platform,
  decided,
  onDecided,
  onOpenStables,
}: {
  queue: OfferingSummaryDto[];
  platform: PlatformInfoDto;
  decided: Decided | null;
  onDecided: (decided: Decided) => void;
  onOpenStables: () => void;
}) {
  return (
    <div className="space-y-8">
      <div role="status">
        {decided && (
          <Notice
            tone="success"
            title={
              decided.decision === "approve"
                ? decided.audience === "invited"
                  ? `${decided.horseName} is open for reservations, by invitation`
                  : `${decided.horseName} is open for reservations`
                : `${decided.horseName} was sent back to ${decided.stableName}`
            }
          >
            {decided.decision === "approve" ? (
              <>
                Shares are {usd(decided.unitPriceCents)} each.{" "}
                {decided.audience === "invited" &&
                  `It is not on the public list; ${decided.stableName} finds the link to send on the horse's office page. `}
                <Link to={`/horses/${decided.slug}`} className="font-semibold underline">
                  {decided.audience === "invited" ? "See the listing page" : "See the listing as members do"}
                </Link>
                .
              </>
            ) : (
              "The stable sees your note at the top of the listing and can send it again."
            )}
          </Notice>
        )}
      </div>

      {queue.length === 0 ? (
        <EmptyState title="Nothing is waiting for review">
          <p>When a stable sends a listing for review it appears here, with its terms and the form to decide on it.</p>
        </EmptyState>
      ) : (
        queue.map((offering) => (
          <ReviewCard key={offering.id} offering={offering} platform={platform} onDecided={onDecided} onOpenStables={onOpenStables} />
        ))
      )}
    </div>
  );
}
