/** Step four of the listing form: what the horse is worth, how it is divided, and on what terms. */

import {
  AUDIENCES,
  DEAL_STRUCTURES,
  describeLicences,
  licencesNeededFor,
  OFFERING_LIMITS,
  priceOffering,
  unitsBelowThreshold,
  type Audience,
  type DealStructure,
  type OfferingTerms,
} from "@sodapop/shared";
import { count, pct, percentOfHorse, plural, todayIso, usd, usd0 } from "../../lib/format.ts";
import { ClosingSlip } from "../books.tsx";
import { attempt, SharePriceSlip } from "../economics.tsx";
import { Button, cx, MoneyField, NumberField, PercentField, TextAreaField, TextField } from "../ui.tsx";
import { jurisdictionOf, type TermsDraft } from "./listingDraft.ts";
import { FormSection, Pair, StepColumns, type StepProps } from "./StepLayout.tsx";

const STRUCTURES: DealStructure[] = ["prepaid", "pay_as_you_go"];

const AUDIENCE_CHOICES: { id: Audience; summary: string }[] = [
  {
    id: "public",
    summary: "Anyone can find the horse on SodaPop and read its page. Use this to reach new owners.",
  },
  {
    id: "invited",
    summary:
      "The horse stays off every public page. You get a link to send, and only the people who open it can see the listing and reserve shares. Use this for partners you already know.",
  },
];

/** Terms the pricing engine turns down, so the slip shows its "fill this in" state until there is a valuation. */
const NOT_YET_PRICED: OfferingTerms = {
  structure: "prepaid",
  valuationCents: -1,
  unitsTotal: 0,
  unitsRetained: 0,
  reserveMonths: 0,
  monthlyCostCents: 0,
  setupCostsCents: 0,
  placementFeeBps: 0,
};

export function DealStep({ draft, setDraft, errors, math }: StepProps) {
  const { terms } = draft;
  const set = (patch: Partial<TermsDraft>) => setDraft((current) => ({ ...current, terms: { ...current.terms, ...patch } }));

  const total = terms.unitsTotal;
  const retained = terms.unitsRetained ?? 0;
  const offered = total !== null ? Math.max(total - retained, 0) : null;
  const pricing = math.engineTerms ? attempt(() => priceOffering(math.engineTerms!)) : null;
  const closing = pricing?.fullySubscribed ?? null;

  const preset = jurisdictionOf(draft);
  const thresholdBps = preset?.licensingThresholdBps ?? null;
  const belowThreshold = total !== null ? unitsBelowThreshold(total, thresholdBps) : null;
  const suggestedCap = belowThreshold !== null && offered !== null ? Math.min(belowThreshold, offered) : null;
  // Licensed owners may be allowed more, where SodaPop knows which licences the horse needs.
  const needed = preset ? licencesNeededFor(preset.id, draft.horse.breed) : null;

  const reserveMonths = terms.reserveMonths ?? 0;
  const reserveCents = math.monthlyCostCents !== null ? Math.round(math.monthlyCostCents * reserveMonths) : null;

  return (
    <StepColumns
      aside={
        <>
          <SharePriceSlip terms={math.engineTerms ?? NOT_YET_PRICED} />
          {pricing && closing && (
            <>
              <ClosingSlip
                statement={closing}
                unitPriceCents={pricing.unitPriceCents}
                setupCostsCents={terms.setupCostsCents ?? 0}
                title="If every share sells"
              />
              <p className="text-sm leading-relaxed text-ink-soft">
                {closing.netCashToSellerCents >= 0 ? (
                  <>
                    You would receive <span className="figure font-medium text-ink">{usd0(closing.netCashToSellerCents)}</span> at closing:
                    the price of the part of the horse you sold, less what you pay into the horse's account for the shares you keep.
                  </>
                ) : (
                  <>
                    You would pay in <span className="figure font-medium text-cherry-deep">{usd0(-closing.netCashToSellerCents)}</span> at
                    closing: your part of the reserve and setup costs is more than the price of the part of the horse you sold.
                  </>
                )}{" "}
                If fewer shares sell, you keep the rest and fund the reserve for them too.
              </p>
            </>
          )}
        </>
      }
    >
      <FormSection title="How the bills are paid" intro="Members choose a horse partly on this. It cannot be changed after the listing opens.">
        <div role="radiogroup" aria-label="How the bills are paid" className="grid gap-3 sm:grid-cols-2">
          {STRUCTURES.map((structure) => {
            const active = terms.structure === structure;
            return (
              <button
                key={structure}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => set({ structure })}
                className={cx(
                  "flex cursor-pointer flex-col rounded-md border p-4 text-left transition-colors",
                  active ? "border-turf bg-turf-soft/60 ring-1 ring-turf" : "border-ink/25 bg-card hover:border-ink/60",
                )}
              >
                <span className="block font-semibold">{DEAL_STRUCTURES[structure].label}</span>
                <span className="mt-1.5 block text-sm leading-snug text-ink-soft">{DEAL_STRUCTURES[structure].summary}</span>
              </button>
            );
          })}
        </div>
      </FormSection>

      <FormSection title="What the horse is worth" intro="You set the value. SodaPop checks that it is explained and supported, and members see your reasoning word for word.">
        <Pair>
          <MoneyField
            label="Value of the whole horse"
            value={terms.valuationCents}
            onChange={(valuationCents) => set({ valuationCents })}
            error={errors["terms.valuationCents"]}
          />
          <MoneyField
            label="What you paid for the horse"
            value={terms.acquisitionCostCents}
            onChange={(acquisitionCostCents) => set({ acquisitionCostCents })}
            error={errors["terms.acquisitionCostCents"]}
            optional
            placeholder=""
            hint="Shown next to the valuation. Leave empty if you bred the horse."
          />
        </Pair>
        <TextField
          label="How you came to own the horse"
          value={terms.acquisitionNote}
          onChange={(acquisitionNote) => set({ acquisitionNote })}
          error={errors["terms.acquisitionNote"]}
          optional
          maxLength={500}
          placeholder="Bought at a yearling sale, claimed, bred at home"
        />
        <TextAreaField
          label="How you arrived at the value"
          value={terms.valuationBasis}
          onChange={(valuationBasis) => set({ valuationBasis })}
          error={errors["terms.valuationBasis"]}
          rows={4}
          maxLength={2000}
          hint="Name the sale, the claim, the appraisal or the comparable horses. If the value is above what you paid, say why."
        />
      </FormSection>

      <FormSection title="Shares" intro="The whole horse is divided into equal shares. You keep some and offer the rest.">
        <Pair>
          <NumberField
            label="Shares in the whole horse"
            value={terms.unitsTotal}
            onChange={(unitsTotal) => set({ unitsTotal })}
            error={errors["terms.unitsTotal"]}
            hint={
              total !== null && total > 0
                ? `One share is ${percentOfHorse(100 / total)} of the horse.`
                : `Between ${count(OFFERING_LIMITS.minUnitsTotal)} and ${count(OFFERING_LIMITS.maxUnitsTotal)}.`
            }
          />
          <NumberField
            label="Shares the stable keeps"
            value={terms.unitsRetained}
            onChange={(unitsRetained) => set({ unitsRetained })}
            error={errors["terms.unitsRetained"]}
            hint={
              total !== null && total > 0 && terms.unitsRetained !== null && offered !== null && offered > 0
                ? `You keep ${percentOfHorse((retained / total) * 100)} and offer ${plural(offered, "share")}, ${percentOfHorse((offered / total) * 100)} of the horse.`
                : "Use 0 if you are offering the whole horse."
            }
          />
        </Pair>
        <Pair>
          <NumberField
            label="Fewest shares that must sell"
            value={terms.minUnitsToClose}
            onChange={(minUnitsToClose) => set({ minUnitsToClose })}
            error={errors["terms.minUnitsToClose"]}
            optional
            placeholder="0"
            hint="The offering can only close once this many shares are paid for. Empty means any number will do."
          />
          <NumberField
            label="Most shares one member may hold"
            value={terms.maxUnitsPerMember}
            onChange={(maxUnitsPerMember) => set({ maxUnitsPerMember })}
            error={errors["terms.maxUnitsPerMember"]}
            optional
            placeholder="No limit"
          />
        </Pair>
        {preset && thresholdBps !== null && suggestedCap !== null && suggestedCap > 0 && total !== null && (
          <div className="rounded-md border border-rule bg-paper-deep/50 px-4 py-3 text-sm leading-relaxed">
            <p>
              Racing in {preset.label}, an owner with {pct(thresholdBps)} of a horse or more has to be licensed or
              registered. A limit of <span className="figure font-medium">{count(suggestedCap)}</span> shares (
              {percentOfHorse((suggestedCap / total) * 100)}) keeps every member below that
              {preset.licensingOwnersOver === null
                ? ", so nobody needs a licence to own a share."
                : `. That spares members a licence only while the horse has more than ${count(preset.licensingOwnersOver)} owners: with ${count(preset.licensingOwnersOver)} or fewer, every owner needs one, whatever their share.`}
            </p>
            {terms.maxUnitsPerMember !== suggestedCap && (
              <Button variant="secondary" size="sm" className="mt-2.5" onClick={() => set({ maxUnitsPerMember: suggestedCap })}>
                Use {count(suggestedCap)}
              </Button>
            )}
          </div>
        )}
        {needed && (terms.maxUnitsPerMember !== null || terms.licensedMaxUnitsPerMember !== null) && (
          <Pair>
            <NumberField
              label="Most shares a licensed owner may hold"
              value={terms.licensedMaxUnitsPerMember}
              onChange={(licensedMaxUnitsPerMember) => set({ licensedMaxUnitsPerMember })}
              error={errors["terms.licensedMaxUnitsPerMember"]}
              optional
              placeholder="Same as everyone"
              hint={`For a member with ${describeLicences(needed)}, checked by SodaPop. They can follow the steps on SodaPop's licence page.`}
            />
            {terms.licensedMaxUnitsPerMember !== null && total !== null && total > 0 && (
              <p className="self-center text-sm leading-relaxed text-ink-soft">
                A licensed owner could hold up to {percentOfHorse((terms.licensedMaxUnitsPerMember / total) * 100)} of the
                horse. Every owner above the line is named to the racing commission.
              </p>
            )}
          </Pair>
        )}
        {!preset && (
          <p className="text-sm text-ink-faint">
            Choose where the horse races in the Race day step to see the licensing threshold there and a suggested limit.
          </p>
        )}
        {preset && thresholdBps === null && <p className="text-sm text-ink-faint">{preset.licensing}</p>}
      </FormSection>

      <FormSection
        title="The reserve and one-off costs"
        intro="Every share, including the ones you keep, pays the same amount into the horse's account at closing. That account pays the bills."
      >
        <Pair>
          <NumberField
            label="Months of bills paid up front"
            value={terms.reserveMonths}
            onChange={(reserveMonths) => set({ reserveMonths })}
            error={errors["terms.reserveMonths"]}
            suffix="months"
            hint={
              reserveCents !== null && math.monthlyCostCents !== null && reserveMonths > 0
                ? `${plural(reserveMonths, "month")} at ${usd0(math.monthlyCostCents)} a month is ${usd0(reserveCents)}. Rounding the share price up to the dollar adds a little.`
                : terms.structure === "prepaid"
                  ? `Twelve months is usual for an all-in price. At most ${OFFERING_LIMITS.maxReserveMonths}.`
                  : "Two or three months is usual as a starting float."
            }
          />
          <MoneyField
            label="One-off setup costs"
            value={terms.setupCostsCents}
            onChange={(setupCostsCents) => set({ setupCostsCents })}
            error={errors["terms.setupCostsCents"]}
            optional
            hint="Legal work, filings and the pre-sale vet exam, shared by every share."
          />
        </Pair>
        {terms.structure === "pay_as_you_go" && reserveMonths > 6 && (
          <p className="text-sm text-ink-faint">
            With bills as they come, members expect a small float. A reserve this long makes the share price closer to an
            all-in price.
          </p>
        )}
      </FormSection>

      <FormSection
        title="Who can find the listing"
        intro="Once SodaPop has approved the listing, it either goes on the public list of horses or stays off it."
      >
        <div role="radiogroup" aria-label="Who can find the listing" className="grid gap-3 sm:grid-cols-2">
          {AUDIENCE_CHOICES.map((choice) => {
            const active = draft.audience === choice.id;
            return (
              <button
                key={choice.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setDraft((current) => ({ ...current, audience: choice.id }))}
                className={cx(
                  "flex cursor-pointer flex-col rounded-md border p-4 text-left transition-colors",
                  active ? "border-turf bg-turf-soft/60 ring-1 ring-turf" : "border-ink/25 bg-card hover:border-ink/60",
                )}
              >
                <span className="block font-semibold">{AUDIENCES[choice.id]}</span>
                <span className="mt-1.5 block text-sm leading-snug text-ink-soft">{choice.summary}</span>
              </button>
            );
          })}
        </div>
        {errors.audience && <p className="text-sm font-medium text-cherry-deep">{errors.audience}</p>}
        <p className="text-sm leading-relaxed text-ink-faint">
          SodaPop can change this when it reviews the listing. Some ways of selling shares may not be advertised, and a
          listing sold that way has to be by invitation.
        </p>
      </FormSection>

      <FormSection title="Closing and selling">
        <Pair>
          <TextField
            label="Offering closes on"
            type="date"
            min={todayIso()}
            value={terms.closesOn}
            onChange={(closesOn) => set({ closesOn })}
            error={errors["terms.closesOn"]}
            optional
            hint="The last day members can reserve. Leave empty to keep it open until you close it."
          />
          <PercentField
            label="Your part of a gain on sale"
            value={terms.saleCarryBps}
            onChange={(saleCarryBps) => set({ saleCarryBps })}
            error={errors["terms.saleCarryBps"]}
            optional
            hint="If the horse is later sold for more than this valuation, the share of the gain the managing stable keeps before the rest is divided. Empty means none."
          />
        </Pair>
        {(terms.saleCarryBps ?? 0) > 0 && (
          <p className="text-sm leading-relaxed text-ink-faint">
            This is a term members agree to when they buy. SodaPop does not apply it for you: when the horse is sold, you
            record your {pct(terms.saleCarryBps ?? 0)} of the gain as an entry in the horse's books before the final payout.
          </p>
        )}
      </FormSection>

      <FormSection title="In your words">
        <TextAreaField
          label="What owners get besides the horse"
          value={terms.perks}
          onChange={(perks) => set({ perks })}
          error={errors["terms.perks"]}
          optional
          rows={3}
          maxLength={2000}
          hint="Paddock and winner's circle access, barn visits, how often you send updates. Only promise what you will do."
        />
        <TextAreaField
          label="Risks particular to this horse"
          value={terms.riskNotes}
          onChange={(riskNotes) => set({ riskNotes })}
          error={errors["terms.riskNotes"]}
          optional
          rows={4}
          maxLength={4000}
          hint="What a careful buyer would want to know: an old injury, a claiming tag, an untried distance, no insurance. Members also see the general risks of owning a racehorse."
        />
      </FormSection>

      {pricing && (
        <p className="text-sm text-ink-faint">
          The share price of <span className="figure text-ink">{usd(pricing.unitPriceCents)}</span> is worked out by
          SodaPop from the figures above and the bills, and rounded up to the dollar. You cannot set it directly.
        </p>
      )}
    </StepColumns>
  );
}
