/**
 * Stables' offerings of shares in themselves, waiting for SodaPop: the terms,
 * what one member could own of each horse through the stable, and the form
 * that records how the shares are being offered before they can open.
 */

import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import {
  formatShareCount,
  INVESTOR_ELIGIBILITY,
  SECURITIES_PATHS,
  stableFundReviewSchema,
  type InvestorEligibility,
  type SecuritiesPath,
  type StableFundReviewItemDto,
} from "@sodapop/shared";
import { api } from "../../lib/api.ts";
import { count, formatDate, percentOfHorse, plural } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { StableLine } from "../horse.tsx";
import { StableHorsesTable, TermsSlip } from "../stableShares.tsx";
import { EmptyState, ErrorNotice, Notice, NumberField, optionsFrom, Segmented, SelectField, TextAreaField, Button } from "../ui.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { blankToNull, check, MARK_PROBLEMS, useFormErrors } from "./forms.ts";

type Decision = "approve" | "request_changes";

const DECISIONS: { value: Decision; label: string }[] = [
  { value: "approve", label: "Approve" },
  { value: "request_changes", label: "Send back for changes" },
];

const isRegD = (path: SecuritiesPath) => path === "reg_d_506c" || path === "reg_d_506b";

export interface StableShareDecided {
  stableName: string;
  stableSlug: string;
  decision: Decision;
}

/** The most one member could own of each horse through the stable, at the stable's limit per member. */
function MostThroughStable({ item, maxUnitsPerMember }: { item: StableFundReviewItemDto; maxUnitsPerMember: number | null }) {
  if (item.horses.length === 0) return null;
  if (maxUnitsPerMember === null) {
    return (
      <p className="text-sm leading-relaxed font-medium text-cherry-deep">
        There is no limit on shares per member, so one member could own a large part of each horse through the stable. Each
        horse's own limit still applies when they reserve.
      </p>
    );
  }
  return (
    <ul className="space-y-1 text-sm leading-relaxed">
      {item.horses.map((horse) => {
        const most = (maxUnitsPerMember * horse.stableUnits) / item.terms.unitsTotal;
        return (
          <li key={horse.offeringId}>
            <strong>{horse.name}</strong>: up to {formatShareCount(most)} of its {count(horse.unitsTotal)} shares (
            {percentOfHorse((most / horse.unitsTotal) * 100)}).
          </li>
        );
      })}
    </ul>
  );
}

function ReviewCard({ item, onDecided }: { item: StableFundReviewItemDto; onDecided: (decided: StableShareDecided) => void }) {
  const { stable, terms } = item;
  const [decision, setDecision] = useState<Decision>("approve");
  const [securitiesPath, setSecuritiesPath] = useState<SecuritiesPath>("undetermined");
  const [eligibility, setEligibility] = useState<InvestorEligibility>("accredited_only");
  const [maxUnits, setMaxUnits] = useState<number | null>(terms.maxUnitsPerMember);
  const [notes, setNotes] = useState("");
  const [confirming, setConfirming] = useState(false);

  const stableVerified = stable.verificationStatus === "verified";
  const forced = isRegD(securitiesPath);
  const shownEligibility: InvestorEligibility = forced ? "accredited_only" : eligibility;

  const payload = () =>
    decision === "approve"
      ? { decision, notes: blankToNull(notes), securitiesPath, investorEligibility: shownEligibility, maxUnitsPerMember: maxUnits }
      : { decision, notes: blankToNull(notes) };

  const review = useSave(async (input: ReturnType<typeof payload>) => {
    await api.post(`/admin/stable-shares/${item.id}/review`, input);
    setConfirming(false);
    onDecided({ stableName: stable.name, stableSlug: stable.slug, decision: input.decision });
  });
  const { form, errors, begin, touch } = useFormErrors(review.error);

  function submit(event: FormEvent) {
    event.preventDefault();
    const checked = check(stableFundReviewSchema, payload());
    const fields: Record<string, string> = checked.ok ? {} : { ...checked.fields };
    if (decision === "approve" && maxUnits !== null && maxUnits > terms.unitsOffered) {
      fields.maxUnitsPerMember = `Cannot be more than the ${count(terms.unitsOffered)} shares offered`;
    }
    begin(fields);
    if (Object.keys(fields).length > 0) return;
    if (decision === "approve") {
      if (stableVerified) setConfirming(true);
      return;
    }
    review.mutate(payload());
  }

  return (
    <article className="sheet overflow-hidden" aria-labelledby={`fund-${item.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-rule px-5 py-4 sm:px-6">
        <div>
          <p className="eyebrow text-cherry">Shares in the stable</p>
          <h3 id={`fund-${item.id}`} className="mt-1 text-2xl font-semibold">
            {stable.name}
          </h3>
          <StableLine stable={stable} className="mt-1.5" />
        </div>
        <p className="text-sm text-ink-faint">{item.submittedAt ? `Sent ${formatDate(item.submittedAt)}` : "Sent for review"}</p>
      </div>

      <div className="grid items-start gap-x-10 gap-y-8 p-5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,23rem)]">
        <div className="min-w-0 space-y-6">
          <div>
            <h4 className="text-lg font-semibold">What a share would be a share of</h4>
            <div className="mt-3">
              <StableHorsesTable horses={item.horses} fundUnitsTotal={terms.unitsTotal} />
            </div>
          </div>
          <div className="space-y-4 text-[0.95rem] leading-relaxed">
            <div>
              <p className="font-semibold">How the stable set the price</p>
              <p className="prose-plain mt-1 text-ink-soft">{terms.priceBasis}</p>
            </div>
            <div>
              <p className="font-semibold">What the money is for</p>
              <p className="prose-plain mt-1 text-ink-soft">{terms.useOfMoney}</p>
            </div>
            {terms.riskNotes && (
              <div>
                <p className="font-semibold">Risks the stable points out</p>
                <p className="prose-plain mt-1 text-ink-soft">{terms.riskNotes}</p>
              </div>
            )}
          </div>
        </div>
        <TermsSlip terms={terms} />
      </div>

      <form ref={form} onSubmit={submit} noValidate className={`border-t border-rule bg-paper/70 p-5 sm:p-6 ${MARK_PROBLEMS}`}>
        <h4 className="text-lg font-semibold">Your decision</h4>
        <div className="mt-3">
          <Segmented
            label={`Decision on shares in ${stable.name}`}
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
            <Notice tone="warning" className="mt-5" title="Check the structure with counsel first">
              A company whose assets are mostly shares in horse partnerships can be an investment company, which cannot use
              Regulation A or Regulation Crowdfunding. Record the route counsel chose for this stable, and the structure that keeps
              it a racing business, in the note. Its shares stay off the public list whatever you choose.
            </Notice>
            {!stableVerified && (
              <Notice tone="warning" className="mt-4">
                {stable.name} is not a verified stable yet. Verify it on the Stables tab before approving.
              </Notice>
            )}
            <div className="mt-5 grid gap-x-6 gap-y-5 md:grid-cols-2">
              <SelectField
                className="md:col-span-2"
                label="How the shares are being offered"
                value={securitiesPath}
                error={errors.securitiesPath}
                options={optionsFrom(SECURITIES_PATHS)}
                hint="The legal route, as agreed with counsel. The offering cannot open while this reads Not yet determined."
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
                hint={
                  forced
                    ? securitiesPath === "reg_d_506c"
                      ? "Fixed by Rule 506(c). Only members whose accredited status SodaPop has verified from documents can reserve."
                      : "Fixed by Rule 506(b). Members who have self-certified or been verified as accredited can reserve."
                    : "Invited members only, whichever you choose."
                }
                onChange={(value) => {
                  setEligibility(value);
                  touch("investorEligibility");
                }}
              />
              <NumberField
                label="Most shares one member may hold"
                optional
                value={maxUnits}
                error={errors.maxUnitsPerMember}
                suffix="shares"
                hint={
                  terms.maxUnitsPerMember === null
                    ? "The stable set no limit. Leave it blank to keep it that way."
                    : `The stable asked for ${plural(terms.maxUnitsPerMember, "share")}.`
                }
                onChange={(value) => {
                  setMaxUnits(value);
                  touch("maxUnitsPerMember");
                }}
              />
            </div>
            <div className="mt-5 rounded-md border border-rule bg-card px-4 py-3.5">
              <p className="text-sm font-semibold">At that limit, one member would own through the stable</p>
              <div className="mt-2">
                <MostThroughStable item={item} maxUnitsPerMember={maxUnits} />
              </div>
              <p className="mt-2 text-xs leading-relaxed text-ink-faint">
                While a horse's own shares are on sale, this uses the most the stable could end up with. Each horse's limit is
                checked again whenever a member reserves shares in the stable or in the horse.
              </p>
            </div>
          </>
        ) : null}

        <TextAreaField
          className="mt-5"
          label={decision === "approve" ? "Note for the stable" : "What needs to change"}
          optional={decision === "approve"}
          rows={4}
          maxLength={4_000}
          value={notes}
          error={errors.notes}
          hint={decision === "approve" ? "Shown to the stable in its office." : "The stable sees this at the top of its offering."}
          onChange={(value) => {
            setNotes(value);
            touch("notes");
          }}
        />
        <ErrorNotice error={decision === "request_changes" ? review.error : null} className="mt-4" />
        <div className="mt-5 flex justify-end">
          <Button type="submit" variant={decision === "approve" ? "primary" : "secondary"} busy={decision === "request_changes" && review.isPending}>
            {decision === "approve" ? "Approve and open by invitation" : "Send back to the stable"}
          </Button>
        </div>
      </form>

      <ConfirmDialog
        open={confirming}
        title={`Open shares in ${stable.name}?`}
        confirmLabel="Approve"
        busy={review.isPending}
        error={review.error}
        onConfirm={() => review.mutate(payload())}
        onClose={() => {
          setConfirming(false);
          review.reset();
        }}
      >
        <p>
          {count(terms.unitsOffered)} shares at the price the stable set, offered under {SECURITIES_PATHS[securitiesPath]} to{" "}
          {INVESTOR_ELIGIBILITY[shownEligibility].toLowerCase()}, by invitation only.
        </p>
        <p>The offering opens for reservations at once, and from then on its terms are fixed.</p>
      </ConfirmDialog>
    </article>
  );
}

export function StableSharesQueue({
  queue,
  decided,
  onDecided,
}: {
  queue: StableFundReviewItemDto[];
  decided: StableShareDecided | null;
  onDecided: (decided: StableShareDecided) => void;
}) {
  return (
    <div className="space-y-8">
      <div role="status">
        {decided && (
          <Notice
            tone="success"
            title={
              decided.decision === "approve"
                ? `Shares in ${decided.stableName} are open, by invitation`
                : `The offering was sent back to ${decided.stableName}`
            }
          >
            {decided.decision === "approve" ? (
              <>
                The stable finds the invitation link in its office.{" "}
                <Link to={`/stables/${decided.stableSlug}/shares`} className="font-semibold underline">
                  See the offering page
                </Link>
                .
              </>
            ) : (
              "The stable sees your note at the top of its offering and can send it again."
            )}
          </Notice>
        )}
      </div>
      {queue.length === 0 ? (
        <EmptyState title="No stable is waiting">
          <p>
            When a stable asks to sell shares in itself, its offering appears here with its terms and what one member could own of
            each horse through it.
          </p>
        </EmptyState>
      ) : (
        queue.map((item) => <ReviewCard key={item.id} item={item} onDecided={onDecided} />)
      )}
    </div>
  );
}
