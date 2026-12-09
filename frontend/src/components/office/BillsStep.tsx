/** Step two of the listing form: what the horse costs to keep. */

import { useState } from "react";
import {
  annualCostEstimate,
  COST_NOTES,
  COST_SOURCES,
  COST_TIER_PRESETS,
  type StablingMode,
} from "@sodapop/shared";
import { usd, usd0 } from "../../lib/format.ts";
import { attempt, MonthlyCostSlip, SourceList } from "../economics.tsx";
import { Checkbox, cx, MoneyField, NumberField, PercentField, Segmented } from "../ui.tsx";
import { applyCostTier, type CostDraft } from "./listingDraft.ts";
import { FormSection, Pair, StepColumns, Tally, type StepProps } from "./StepLayout.tsx";

export function BillsStep({
  draft,
  setDraft,
  errors,
  math,
  servicingFeeMonthlyCents,
}: StepProps & { servicingFeeMonthlyCents: number }) {
  const [mode, setMode] = useState<StablingMode>("training");
  const { cost } = draft;
  // Typing a figure by hand means the bills no longer match a tier exactly.
  const set = (patch: Partial<CostDraft>) =>
    setDraft((current) => ({ ...current, costTier: null, cost: { ...current.cost, ...patch } }));
  const setKeepingTier = (patch: Partial<CostDraft>) =>
    setDraft((current) => ({ ...current, cost: { ...current.cost, ...patch } }));
  const annual = attempt(() => annualCostEstimate(math.costProfile));

  return (
    <StepColumns
      aside={
        <>
          <Segmented
            label="Where the horse is"
            value={mode}
            onChange={setMode}
            options={[
              { value: "training", label: "In training" },
              { value: "layup", label: "Resting at the farm" },
            ]}
          />
          <MonthlyCostSlip profile={math.costProfile} mode={mode} />
          <dl>
            {annual && (
              <Tally
                label="A year of upkeep"
                value={usd0(annual.totalCents)}
                detail={`${annual.trainingMonths} months in training, ${annual.layupMonths} resting`}
              />
            )}
            {math.raceDayMonthlyCents !== null && (
              <Tally label="Race-day costs" value={`${usd0(math.raceDayMonthlyCents)} a month`} detail="Mount fees and charges per start, averaged. Set in the next step." />
            )}
            {math.monthlyCostCents !== null && (
              <Tally label="An average month, all in" value={usd0(math.monthlyCostCents)} detail="The reserve in the share price is sized on this figure." />
            )}
          </dl>
        </>
      }
    >
      <FormSection
        title="Start from a typical barn"
        intro="Pick the kind of circuit the horse runs on to fill in usual figures, then replace each one with the number from your own training agreement and invoices. Members see every line."
      >
        <div className="grid gap-3 sm:grid-cols-3">
          {COST_TIER_PRESETS.map((tier) => {
            const active = draft.costTier === tier.id;
            return (
              <button
                key={tier.id}
                type="button"
                aria-pressed={active}
                onClick={() => setDraft((current) => applyCostTier(current, tier.id))}
                className={cx(
                  "flex cursor-pointer flex-col rounded-md border p-4 text-left transition-colors",
                  active ? "border-turf bg-turf-soft/60 ring-1 ring-turf" : "border-ink/25 bg-card hover:border-ink/60",
                )}
              >
                <span className="block font-semibold">{tier.label}</span>
                <span className="figure mt-1 block text-sm">{usd(tier.profile.trainingDayRateCents)} a day</span>
                <span className="mt-2 block text-sm leading-snug text-ink-soft">{tier.description}</span>
              </button>
            );
          })}
        </div>
      </FormSection>

      <FormSection
        title="Training and rest"
        intro="A trainer charges a day rate that covers stabling, feed, exercise and staff. When the horse rests at a farm (a lay-up), the farm's lower rate replaces it."
      >
        <Pair>
          <MoneyField
            label="Trainer's day rate"
            value={cost.trainingDayRateCents}
            onChange={(trainingDayRateCents) => set({ trainingDayRateCents })}
            error={errors["costProfile.trainingDayRateCents"]}
            hint="Per day while the horse is in training."
          />
          <MoneyField
            label="Farm rate when resting"
            value={cost.layupDayRateCents}
            onChange={(layupDayRateCents) => set({ layupDayRateCents })}
            error={errors["costProfile.layupDayRateCents"]}
            hint="Per day when turned out or recovering."
          />
        </Pair>
        <NumberField
          label="Months a year resting"
          value={cost.expectedLayupMonthsPerYear}
          onChange={(expectedLayupMonthsPerYear) => setKeepingTier({ expectedLayupMonthsPerYear })}
          error={errors["costProfile.expectedLayupMonthsPerYear"]}
          suffix="months"
          decimals={1}
          className="sm:max-w-xs"
          hint="Most horses spend a month or two a year out of training."
        />
      </FormSection>

      <FormSection title="Everything the day rate does not cover" intro="Monthly averages over a year.">
        <Pair>
          <MoneyField
            label="Vet"
            value={cost.vetMonthlyCents}
            onChange={(vetMonthlyCents) => setKeepingTier({ vetMonthlyCents })}
            error={errors["costProfile.vetMonthlyCents"]}
            hint="Routine care. Surgery and diagnostics come on top."
          />
          <MoneyField
            label="Farrier"
            value={cost.farrierMonthlyCents}
            onChange={(farrierMonthlyCents) => setKeepingTier({ farrierMonthlyCents })}
            error={errors["costProfile.farrierMonthlyCents"]}
            hint="Shoeing, about every five weeks."
          />
        </Pair>
        <Pair>
          <MoneyField
            label="Transport"
            value={cost.transportMonthlyCents}
            onChange={(transportMonthlyCents) => setKeepingTier({ transportMonthlyCents })}
            error={errors["costProfile.transportMonthlyCents"]}
            hint="Vanning to races and between barns."
          />
          <MoneyField
            label="Supplies and extras"
            value={cost.suppliesMonthlyCents}
            onChange={(suppliesMonthlyCents) => setKeepingTier({ suppliesMonthlyCents })}
            error={errors["costProfile.suppliesMonthlyCents"]}
            hint="Supplements, dentistry, bodywork, tack."
          />
        </Pair>
        <MoneyField
          label="Accounting, legal and licences"
          value={cost.adminMonthlyCents}
          onChange={(adminMonthlyCents) => setKeepingTier({ adminMonthlyCents })}
          error={errors["costProfile.adminMonthlyCents"]}
          className="sm:max-w-xs"
          hint="The cost of running the co-ownership itself."
        />
      </FormSection>

      <FormSection
        title="Insurance"
        intro="Mortality insurance pays out if the horse dies. The premium is a percentage of the insured value each year, usually between 4% and 7% for a horse in training."
      >
        <Checkbox
          checked={draft.insuredFollowsValuation}
          onChange={(insuredFollowsValuation) =>
            setDraft((current) => ({
              ...current,
              insuredFollowsValuation,
              cost: insuredFollowsValuation ? current.cost : { ...current.cost, insuredValueCents: current.terms.valuationCents },
            }))
          }
        >
          Insure the horse for the value you put on it in the deal step
        </Checkbox>
        <Pair>
          <MoneyField
            label="Insured value"
            value={draft.insuredFollowsValuation ? draft.terms.valuationCents : cost.insuredValueCents}
            onChange={(insuredValueCents) => setKeepingTier({ insuredValueCents })}
            error={errors["costProfile.insuredValueCents"]}
            disabled={draft.insuredFollowsValuation}
            hint={draft.insuredFollowsValuation ? "Follows the valuation." : undefined}
          />
          <PercentField
            label="Premium, per year"
            value={cost.insuranceRateBps}
            onChange={(insuranceRateBps) => setKeepingTier({ insuranceRateBps })}
            error={errors["costProfile.insuranceRateBps"]}
            hint="Use 0 if the horse is not insured, and say so under risks."
          />
        </Pair>
      </FormSection>

      <FormSection title="Fees">
        <MoneyField
          label="Your management fee, per month"
          value={cost.managementMonthlyCents}
          onChange={(managementMonthlyCents) => setKeepingTier({ managementMonthlyCents })}
          error={errors["costProfile.managementMonthlyCents"]}
          className="sm:max-w-xs"
          optional
          hint="A flat monthly fee to the managing stable, if you charge one. Members see it as its own line."
        />
        <div className="rounded-md border border-rule bg-paper-deep/50 px-4 py-3 text-sm leading-relaxed">
          <p className="flex flex-wrap items-baseline justify-between gap-x-4">
            <span className="font-semibold">SodaPop servicing fee</span>
            <span className="figure">{usd(servicingFeeMonthlyCents)} a month</span>
          </p>
          <p className="mt-1 text-ink-soft">
            Set by SodaPop, per horse. It is paid from the horse's account like any other bill once the horse has
            owners, and members see it on the same statement.
          </p>
        </div>
      </FormSection>

      <details className="rounded-md border border-rule px-4 py-3 text-sm">
        <summary className="cursor-pointer font-semibold">Where the starting figures come from</summary>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 leading-relaxed text-ink-soft">
          {COST_NOTES.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
        <SourceList sources={COST_SOURCES} className="mt-3" />
      </details>
    </StepColumns>
  );
}
