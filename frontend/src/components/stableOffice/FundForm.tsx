/**
 * The terms of an offering of shares in the stable: the form the stable fills
 * in, checked against the same rules the server applies, and the slip members
 * will see, drawn from what has been typed so far.
 */

import { useState } from "react";
import {
  priceStableFund,
  STABLE_SHARE_LIMITS,
  stableFundInputSchema,
  type StableFundInput,
  type StableFundTermsDto,
} from "@sodapop/shared";
import { fieldErrors } from "../../lib/api.ts";
import { count, formatDate, pct, todayIso, usd, usd2 } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { attempt } from "../economics.tsx";
import { check, useFormErrors } from "../manage/shared.tsx";
import { TermsSlip } from "../stableShares.tsx";
import { MoneyField, NumberField, PercentField, TextAreaField, TextField } from "../ui.tsx";

export interface FundValues {
  unitsTotal: number | null;
  unitsRetained: number | null;
  unitPriceCents: number | null;
  feeBps: number | null;
  minUnitsToClose: number | null;
  maxUnitsPerMember: number | null;
  /** Empty for none. */
  closesOn: string;
  priceBasis: string;
  useOfMoney: string;
  riskNotes: string;
}

export const EMPTY_FUND: FundValues = {
  unitsTotal: null,
  unitsRetained: null,
  unitPriceCents: null,
  feeBps: null,
  minUnitsToClose: null,
  maxUnitsPerMember: null,
  closesOn: "",
  priceBasis: "",
  useOfMoney: "",
  riskNotes: "",
};

export function valuesFrom(terms: StableFundTermsDto): FundValues {
  return {
    unitsTotal: terms.unitsTotal,
    unitsRetained: terms.unitsRetained,
    unitPriceCents: terms.unitPriceCents,
    feeBps: terms.feeBps,
    minUnitsToClose: terms.minUnitsToClose,
    maxUnitsPerMember: terms.maxUnitsPerMember,
    closesOn: terms.closesOn ?? "",
    priceBasis: terms.priceBasis,
    useOfMoney: terms.useOfMoney,
    riskNotes: terms.riskNotes ?? "",
  };
}

/** What would be sent, before the server's rules are checked. */
function inputFrom(values: FundValues) {
  return {
    unitsTotal: values.unitsTotal,
    unitsRetained: values.unitsRetained,
    unitPriceCents: values.unitPriceCents,
    feeBps: values.feeBps,
    priceBasis: values.priceBasis,
    useOfMoney: values.useOfMoney,
    minUnitsToClose: values.minUnitsToClose,
    maxUnitsPerMember: values.maxUnitsPerMember,
    closesOn: values.closesOn || null,
    riskNotes: values.riskNotes.trim() || null,
  };
}

/** Whether two sets of values would send the same terms. */
export function sameTerms(a: FundValues, b: FundValues): boolean {
  const left = inputFrom(a);
  const right = inputFrom(b);
  return (Object.keys(left) as (keyof typeof left)[]).every((key) => {
    const x = left[key];
    const y = right[key];
    return typeof x === "string" && typeof y === "string" ? x.trim() === y.trim() : x === y;
  });
}

/**
 * The terms as members would see them, worked out by the shared engine, once
 * the numbers make sense together. Null until then.
 */
export function previewTerms(values: FundValues): StableFundTermsDto | null {
  const { unitsTotal, unitsRetained, unitPriceCents, feeBps, minUnitsToClose, maxUnitsPerMember } = values;
  if (unitsTotal === null || unitsRetained === null || unitPriceCents === null || feeBps === null) return null;
  const terms = { unitsTotal, unitsRetained, unitPriceCents, feeBps, minUnitsToClose: minUnitsToClose ?? 0, maxUnitsPerMember };
  const pricing = attempt(() => priceStableFund(terms));
  if (!pricing) return null;
  return {
    ...terms,
    ...pricing,
    priceBasis: values.priceBasis.trim(),
    useOfMoney: values.useOfMoney.trim(),
    closesOn: values.closesOn || null,
    riskNotes: values.riskNotes.trim() || null,
  };
}

/** Changing any of these can make another one's message wrong, so their messages go together. */
const NUMBERS: (keyof FundValues)[] = ["unitsTotal", "unitsRetained", "unitPriceCents", "feeBps", "minUnitsToClose", "maxUnitsPerMember"];

export type FundForm = ReturnType<typeof useFundForm>;

/** The form's values, its messages and the call that saves it. */
export function useFundForm(initial: FundValues, send: (input: StableFundInput) => Promise<unknown>) {
  const [values, setValues] = useState<FundValues>(initial);
  const save = useSave(send);
  const { errors, setErrors, forget } = useFormErrors(save);
  const shown = { ...errors, ...fieldErrors(save.error) };

  function set<Key extends keyof FundValues>(key: Key, value: FundValues[Key]) {
    setValues((current) => ({ ...current, [key]: value }));
    forget((field) => field === key || (NUMBERS.includes(key) && NUMBERS.includes(field as keyof FundValues)));
  }

  /** Check the form, then save it. Returns false when there is something to put right first. */
  function submit(onSuccess: (input: StableFundInput) => void): boolean {
    const problems: Record<string, string> = {};
    if (values.closesOn && values.closesOn < todayIso()) problems.closesOn = "Pick a date that has not passed";
    const checked = check(stableFundInputSchema, inputFrom(values));
    if (checked.fields || Object.keys(problems).length > 0) {
      setErrors({ ...checked.fields, ...problems });
      return false;
    }
    setErrors({});
    const input = checked.value;
    save.mutate(input, { onSuccess: () => onSuccess(input) });
    return true;
  }

  /** Put the values back as they were saved. */
  function reset(to: FundValues) {
    setValues(to);
    setErrors({});
    save.reset();
  }

  return { values, set, shown, save, submit, reset };
}

/** Every field of the terms, in the order a stable would think them through. */
export function FundFields({ form }: { form: FundForm }) {
  const { values, set, shown } = form;
  const preview = previewTerms(values);
  const today = todayIso();

  return (
    <div className="space-y-8">
      <fieldset>
        <legend className="text-lg font-semibold">The shares</legend>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <NumberField
            label="Shares in the stable"
            suffix="shares"
            value={values.unitsTotal}
            onChange={(value) => set("unitsTotal", value)}
            error={shown.unitsTotal}
            hint={`Between ${count(STABLE_SHARE_LIMITS.minUnits)} and ${count(STABLE_SHARE_LIMITS.maxUnits)}. Each is an equal part of everything the stable owns on SodaPop.`}
          />
          <NumberField
            label="Kept by the stable's principals"
            suffix="shares"
            value={values.unitsRetained}
            onChange={(value) => set("unitsRetained", value)}
            error={shown.unitsRetained}
            hint={
              preview
                ? `That leaves ${count(preview.unitsOffered)} offered to members. Any that do not sell stay with the principals.`
                : "The rest are offered to members. Any that do not sell stay with the principals."
            }
          />
          <MoneyField
            label="Price of a share"
            value={values.unitPriceCents}
            onChange={(value) => set("unitPriceCents", value)}
            error={shown.unitPriceCents}
            hint={preview ? `${usd(preview.raiseIfSoldCents)} if every share offered sells.` : "Say below how you set it."}
          />
          <PercentField
            label="The stable's yearly fee"
            value={values.feeBps}
            onChange={(value) => set("feeBps", value)}
            error={shown.feeBps}
            hint={
              preview && preview.feeBps > 0
                ? `${usd2(preview.feeYearlyIfSoldCents)} a year if every share sells, charged a month at a time. Up to ${pct(STABLE_SHARE_LIMITS.maxFeeBps)}.`
                : `A percentage of what members paid in, each year, charged a month at a time. Up to ${pct(STABLE_SHARE_LIMITS.maxFeeBps)}; 0 for none.`
            }
          />
          <NumberField
            label="Fewest shares that must sell"
            suffix="shares"
            value={values.minUnitsToClose}
            onChange={(value) => set("minUnitsToClose", value)}
            error={shown.minUnitsToClose}
            hint="Counted in shares paid for. If fewer are paid for, the offering cannot close and you return what was paid."
          />
          <NumberField
            label="Most one member may hold"
            suffix="shares"
            optional
            value={values.maxUnitsPerMember}
            onChange={(value) => set("maxUnitsPerMember", value)}
            error={shown.maxUnitsPerMember}
            hint="Leave it empty for no limit. SodaPop may set a lower one when it reviews the terms."
          />
          <TextField
            type="date"
            label="Reservations close"
            optional
            value={values.closesOn}
            onChange={(value) => set("closesOn", value)}
            min={today}
            error={shown.closesOn}
            hint={
              values.closesOn
                ? `Members can reserve until the end of ${formatDate(values.closesOn)}.`
                : "Leave it empty to take reservations until you close the offering."
            }
          />
        </div>
      </fieldset>

      <fieldset>
        <legend className="text-lg font-semibold">What members read</legend>
        <div className="mt-4 space-y-4">
          <TextAreaField
            label="How you set the price"
            rows={5}
            maxLength={2_000}
            value={values.priceBasis}
            onChange={(value) => set("priceBasis", value)}
            error={shown.priceBasis}
            hint="What the stable's part of each horse is worth, what is in its account, and how that comes to this price a share."
          />
          <TextAreaField
            label="What the money is for"
            rows={4}
            maxLength={2_000}
            value={values.useOfMoney}
            onChange={(value) => set("useOfMoney", value)}
            error={shown.useOfMoney}
            hint="What the stable will do with what members pay in: buying into horses, paying its part of their bills, keeping some in reserve."
          />
          <TextAreaField
            label="Risks to point out"
            optional
            rows={3}
            maxLength={4_000}
            value={values.riskNotes}
            onChange={(value) => set("riskNotes", value)}
            error={shown.riskNotes}
            hint="Anything about this stable a member should weigh, such as one horse making up most of what it owns."
          />
        </div>
      </fieldset>
    </div>
  );
}

/** The slip members would see, drawn from the form as it stands. */
export function FundPreview({ values }: { values: FundValues }) {
  const terms = previewTerms(values);
  if (!terms) {
    return (
      <div className="rounded-lg border border-dashed border-rule px-6 py-10 text-center text-sm leading-relaxed text-ink-soft">
        The terms appear here as members will see them once the number of shares, the shares kept, the price and the fee are filled in and
        add up.
      </div>
    );
  }
  return <TermsSlip terms={terms} title="The terms, as members will see them" subtitle="Worked out from the form as it stands" />;
}
