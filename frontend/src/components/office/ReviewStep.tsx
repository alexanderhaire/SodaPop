/** The last step of the listing form: what is still wrong, what members will see, and sending it off. */

import type { ReactNode } from "react";
import { ArrowRight, Save, Send } from "lucide-react";
import { Link } from "react-router";
import { AUDIENCES, DEAL_STRUCTURES, HORSE_STATUSES, priceOffering, type StableDto } from "@sodapop/shared";
import { count, describeHorse, formatDate, pct, percentOfHorse, plural, usd, usd0 } from "../../lib/format.ts";
import { attempt, MonthlyCostSlip, PurseSlip, SharePriceSlip, YearOutlookSlip } from "../economics.tsx";
import { HorseArt, StableLine } from "../horse.tsx";
import { Button, ErrorNotice, Notice } from "../ui.tsx";
import { fieldLabel, priorRecordText, STEPS, stepOf, type ListingDraft, type ListingMath, type StepId } from "./listingDraft.ts";

function Term({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-rule-soft py-2.5 text-[0.95rem]">
      <dt className="shrink-0 text-ink-faint">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

function Quote({ title, text }: { title: string; text: string }) {
  if (!text.trim()) return null;
  return (
    <div>
      <h3 className="text-lg font-semibold">{title}</h3>
      <p className="prose-plain mt-1.5 text-ink-soft">{text.trim()}</p>
    </div>
  );
}

export function ReviewStep({
  draft,
  math,
  problems,
  stable,
  savedId,
  goTo,
  onSave,
  onSubmit,
  saving,
  submitting,
  error,
  savedNotSent,
}: {
  draft: ListingDraft;
  math: ListingMath;
  /** Every problem with the working copy, by field path. */
  problems: Record<string, string>;
  stable: StableDto | undefined;
  /** The listing's id once it has been saved at least once. */
  savedId: string | null;
  goTo: (step: StepId) => void;
  onSave: () => void;
  onSubmit: () => void;
  saving: boolean;
  submitting: boolean;
  /** A failure from the last attempt that is not about one particular field. */
  error: unknown;
  /** True when that attempt did save the draft and only failed to send it for review. */
  savedNotSent: boolean;
}) {
  const { horse, terms } = draft;
  const paths = Object.keys(problems);
  const byStep = STEPS.map((step) => ({ step, paths: paths.filter((path) => stepOf(path) === step.id) })).filter(
    (group) => group.paths.length > 0,
  );
  const pricing = math.engineTerms ? attempt(() => priceOffering(math.engineTerms!)) : null;
  const total = terms.unitsTotal ?? 0;
  const offered = Math.max(total - (terms.unitsRetained ?? 0), 0);
  const busy = saving || submitting;

  return (
    <div className="space-y-12">
      {paths.length > 0 ? (
        <section aria-labelledby="problems-heading" className="rounded-md border border-cherry/35 bg-cherry-soft/60 px-5 py-5">
          <h2 id="problems-heading" tabIndex={-1} className="text-xl font-semibold text-cherry-deep outline-none">
            {plural(paths.length, "thing")} to fix before this can be saved
          </h2>
          <div className="mt-4 space-y-5">
            {byStep.map(({ step, paths: stepPaths }) => (
              <div key={step.id}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="font-semibold">{step.label}</p>
                  <Button variant="secondary" size="sm" onClick={() => goTo(step.id)}>
                    Go to this step <ArrowRight className="size-4" aria-hidden />
                  </Button>
                </div>
                <ul className="mt-2 space-y-1 text-sm leading-relaxed">
                  {stepPaths.map((path) => (
                    <li key={path}>
                      <span className="font-semibold">{fieldLabel(path)}:</span> {problems[path]}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      ) : (
        <Notice tone="success" title="Everything needed is filled in">
          Read it through once more the way a member would. You can save it as a draft and come back, or send it to
          SodaPop now.
        </Notice>
      )}

      <section>
        <h2 className="text-2xl leading-tight font-semibold">What members will see</h2>
        <p className="mt-2 max-w-prose leading-relaxed text-ink-soft">
          The horse's page shows all of this, with the arithmetic laid out the same way. Nothing here is visible to
          anyone else until SodaPop has approved the listing.
        </p>

        <div className="mt-6 grid items-start gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          {stable && (
            <div className="sheet overflow-hidden shadow-sheet">
              <div className="aspect-[4/3]">
                <HorseArt horse={{ name: horse.name || "Your horse", photoUrl: horse.photoUrl }} stable={stable} />
              </div>
              <div className="px-5 py-4">
                <p className="font-display text-3xl leading-tight font-semibold">{horse.name.trim() || "No name yet"}</p>
                {horse.sex && horse.foaledYear !== null && (
                  <p className="mt-1 text-ink-soft first-letter:uppercase">
                    {describeHorse({ foaledYear: horse.foaledYear, color: horse.color || null, sex: horse.sex })}
                  </p>
                )}
                <div className="mt-3 border-t border-rule-soft pt-3">
                  <StableLine stable={stable} link={false} />
                </div>
              </div>
            </div>
          )}
          <dl>
            <Term label="Price of one share">
              {pricing ? <span className="figure text-lg font-medium">{usd(pricing.unitPriceCents)}</span> : "Not worked out yet"}
            </Term>
            <Term label="Value of the whole horse">
              {terms.valuationCents !== null ? <span className="figure">{usd0(terms.valuationCents)}</span> : "–"}
            </Term>
            <Term label="Shares">
              {total > 0 ? (
                <>
                  <span className="figure">{count(offered)}</span> offered of <span className="figure">{count(total)}</span>
                  <span className="block text-sm text-ink-faint">
                    {offered >= total
                      ? "The whole horse is offered"
                      : `${percentOfHorse((offered / total) * 100)} of the horse; the stable keeps ${percentOfHorse(((total - offered) / total) * 100)}`}
                  </span>
                </>
              ) : (
                "–"
              )}
            </Term>
            <Term label="How bills are paid">{DEAL_STRUCTURES[terms.structure].label}</Term>
            <Term label="Reserve at closing">
              {math.monthlyCostCents !== null ? (
                <>
                  <span className="figure">{usd0(Math.round(math.monthlyCostCents * (terms.reserveMonths ?? 0)))}</span>
                  <span className="block text-sm text-ink-faint">
                    {plural(terms.reserveMonths ?? 0, "month")} at {usd0(math.monthlyCostCents)} a month
                  </span>
                </>
              ) : (
                "–"
              )}
            </Term>
            <Term label="Needed to go ahead">
              {(terms.minUnitsToClose ?? 0) > 0 ? `${count(terms.minUnitsToClose ?? 0)} shares sold` : "No minimum"}
            </Term>
            <Term label="Limit for one member">
              {terms.maxUnitsPerMember !== null && total > 0
                ? `${count(terms.maxUnitsPerMember)} shares (${percentOfHorse((terms.maxUnitsPerMember / total) * 100)})`
                : "No limit"}
              {terms.maxUnitsPerMember !== null && terms.licensedMaxUnitsPerMember !== null && total > 0 && (
                <span className="block text-sm text-ink-faint">
                  {count(terms.licensedMaxUnitsPerMember)} shares (
                  {percentOfHorse((terms.licensedMaxUnitsPerMember / total) * 100)}) for an owner whose licences SodaPop has
                  checked
                </span>
              )}
            </Term>
            <Term label="Offering closes">{terms.closesOn ? formatDate(terms.closesOn) : "When the stable closes it"}</Term>
            <Term label="Who can find it">
              {AUDIENCES[draft.audience]}
              {draft.audience === "invited" && (
                <span className="block text-sm text-ink-faint">Only people you send the link to</span>
              )}
            </Term>
            <Term label="If the horse is sold at a gain">
              {(terms.saleCarryBps ?? 0) > 0 ? `The stable keeps ${pct(terms.saleCarryBps ?? 0)} of the gain` : "Shared by all owners, by shares"}
            </Term>
            <Term label="Racing in">{draft.jurisdictionLabel || "–"}</Term>
            <Term label="Trainer">
              {horse.trainerName || "–"}
              {horse.trainerBase && <span className="block text-sm text-ink-faint">{horse.trainerBase}</span>}
            </Term>
            <Term label="Now">{HORSE_STATUSES[horse.status]}</Term>
            <Term label="Record before listing">
              {priorRecordText(horse)}
              {(horse.priorStarts ?? 0) > 0 && (
                <span className="block text-sm text-ink-faint">
                  <span className="figure">{usd0(horse.priorEarningsCents ?? 0)}</span> earned
                </span>
              )}
            </Term>
          </dl>
        </div>

        <div className="mt-10 grid items-start gap-x-8 gap-y-8 md:grid-cols-2">
          {math.engineTerms && <SharePriceSlip terms={math.engineTerms} />}
          <MonthlyCostSlip profile={math.costProfile} mode="training" />
          <PurseSlip
            schedule={draft.purseSchedule}
            terms={math.raceTerms}
            purseCents={math.assumptions.averagePurseCents}
            fieldSize={math.assumptions.fieldSize}
            finishPosition={1}
            title="A win at the typical purse"
          />
          <YearOutlookSlip
            assumptions={math.assumptions}
            schedule={draft.purseSchedule}
            terms={math.raceTerms}
            costProfile={math.costProfile}
          />
        </div>

        <div className="mt-10 max-w-3xl space-y-7">
          <Quote title="About the horse" text={horse.story} />
          <Quote title="How the stable arrived at the value" text={terms.valuationBasis} />
          <Quote title="What owners get besides the horse" text={terms.perks} />
          <Quote title="Risks particular to this horse" text={terms.riskNotes} />
        </div>
      </section>

      <section className="rounded-md border border-rule bg-paper-deep/50 px-5 py-6">
        <h2 className="text-2xl leading-tight font-semibold">What happens next</h2>
        <ol className="mt-3 max-w-prose list-decimal space-y-2 pl-5 leading-relaxed text-ink-soft">
          <li>
            <strong className="text-ink">Save a draft</strong> to keep working. Only you can see it.
          </li>
          <li>
            <strong className="text-ink">Add the horse's papers:</strong> registration, proof that you own the horse, and a
            recent vet exam. Reviewers ask for them.{" "}
            {savedId ? (
              <Link to={`/office/horses/${savedId}?tab=documents`} className="font-semibold text-turf hover:underline">
                Add papers on the horse's office page
              </Link>
            ) : (
              "You can add them from the stable office once the draft is saved."
            )}
          </li>
          <li>
            <strong className="text-ink">Send it to SodaPop.</strong> We check the stable, the papers, the valuation and
            the terms, and decide how the shares can lawfully be offered and to whom. You cannot edit while it is being
            reviewed.
          </li>
          <li>
            We either open it for reservations or send it back with notes on what to change. The result shows in your
            stable office.
            {draft.audience === "invited" &&
              " Once it is open, the link to send to the people you are inviting is on the horse's office page."}
          </li>
        </ol>
        <ErrorNotice error={error} className="mt-5" />
        {savedNotSent && (
          <p className="mt-3 text-sm leading-relaxed text-ink-soft">
            Your draft is saved, but it has not gone to SodaPop for review. You can try sending it again.
          </p>
        )}
        <div className="mt-6 flex flex-wrap gap-3">
          <Button onClick={onSubmit} busy={submitting} disabled={busy} size="lg">
            <Send className="size-4" aria-hidden /> Send to SodaPop for review
          </Button>
          <Button variant="secondary" onClick={onSave} busy={saving} disabled={busy} size="lg">
            <Save className="size-4" aria-hidden /> Save draft
          </Button>
        </div>
      </section>
    </div>
  );
}
