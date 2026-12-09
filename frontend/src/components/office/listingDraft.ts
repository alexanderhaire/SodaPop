/**
 * The listing form's working copy.
 *
 * A form in progress has empty boxes, so numbers here may be null. This file
 * turns that working copy into exactly what the server accepts, says what is
 * still wrong with it in plain words, and builds a working copy back from a
 * saved listing.
 */

import {
  AUDIENCES,
  COST_TIER_PRESETS,
  costProfileFromTier,
  DEFAULT_RACING_ASSUMPTIONS,
  findJurisdictionPreset,
  JURISDICTION_PRESETS,
  listingInputSchema,
  OFFERING_LIMITS,
  PURSE_PRESETS,
  purseScheduleFromPreset,
  raceTermsFromPreset,
  runningCostBasis,
  type Audience,
  type Breed,
  type CostProfile,
  type CostTierId,
  type DealStructure,
  type HorseSex,
  type HorseStatus,
  type JurisdictionPreset,
  type ListingInput,
  type OfferingDetailDto,
  type OfferingTerms,
  type PursePresetId,
  type PurseSchedule,
  type RaceTerms,
  type RacingAssumptions,
} from "@sodapop/shared";
import { plural, todayIso } from "../../lib/format.ts";
import { issuesByPath } from "./validation.ts";

type MaybeNumber = number | null;

export interface HorseDraft {
  name: string;
  breed: Breed;
  sex: HorseSex | "";
  color: string;
  foaledYear: MaybeNumber;
  sire: string;
  dam: string;
  damSire: string;
  registrationNumber: string;
  trainerName: string;
  trainerBase: string;
  status: HorseStatus;
  story: string;
  photoUrl: string | null;
  priorStarts: MaybeNumber;
  priorWins: MaybeNumber;
  priorSeconds: MaybeNumber;
  priorThirds: MaybeNumber;
  priorEarningsCents: MaybeNumber;
}

export interface TermsDraft {
  structure: DealStructure;
  valuationCents: MaybeNumber;
  valuationBasis: string;
  acquisitionCostCents: MaybeNumber;
  acquisitionNote: string;
  unitsTotal: MaybeNumber;
  unitsRetained: MaybeNumber;
  reserveMonths: MaybeNumber;
  setupCostsCents: MaybeNumber;
  minUnitsToClose: MaybeNumber;
  maxUnitsPerMember: MaybeNumber;
  licensedMaxUnitsPerMember: MaybeNumber;
  closesOn: string;
  saleCarryBps: MaybeNumber;
  perks: string;
  riskNotes: string;
}

/** Everything in a cost profile except the servicing fee, which SodaPop sets. */
export type CostDraft = { [Key in Exclude<keyof CostProfile, "platformMonthlyCents">]: MaybeNumber };

export interface DeductionRow {
  /** Identity of the row on screen only. */
  id: number;
  key: string;
  label: string;
  bps: MaybeNumber;
}

export interface FeeRow {
  id: number;
  key: string;
  label: string;
  cents: MaybeNumber;
}

export interface RaceTermsDraft {
  jockeyBpsByPosition: MaybeNumber[];
  jockeyMountFeeCents: MaybeNumber;
  trainerBps: MaybeNumber;
  trainerThroughPosition: number | null;
  barnStaffBps: MaybeNumber;
  barnStaffThroughPosition: number | null;
  bookkeeperDeductions: DeductionRow[];
  perStartFees: FeeRow[];
  managementFeeBps: MaybeNumber;
  managementFeeBasis: RaceTerms["managementFeeBasis"];
}

export interface AssumptionsDraft {
  startsPerYear: MaybeNumber;
  averagePurseCents: MaybeNumber;
  fieldSize: MaybeNumber;
  finishRatesBps: MaybeNumber[];
}

export interface ListingDraft {
  stableId: string;
  /** Whether the listing goes on the public list once approved, or is reached only through the stable's link. */
  audience: Audience;
  horse: HorseDraft;
  /** Id of the jurisdiction preset the race-day terms started from; "" until one is chosen. */
  jurisdictionId: string;
  /** What is stored on the listing and shown to members, for example "New York". */
  jurisdictionLabel: string;
  /** Which cost tier the bills were last filled from, if any. */
  costTier: CostTierId | null;
  /** While true the insured value is kept equal to the valuation. */
  insuredFollowsValuation: boolean;
  cost: CostDraft;
  raceTerms: RaceTermsDraft;
  purseSchedule: PurseSchedule;
  assumptions: AssumptionsDraft;
  terms: TermsDraft;
}

// --- building a working copy ---------------------------------------------------------

let nextRowId = 1;
export const newRowId = () => nextRowId++;

const JOCKEY_PLACES_SHOWN = 3;
const FINISH_RATES_SHOWN = 5;

function pad<T>(values: readonly T[], length: number, fill: T): T[] {
  const padded = [...values];
  while (padded.length < length) padded.push(fill);
  return padded;
}

export function raceTermsDraftFrom(terms: RaceTerms): RaceTermsDraft {
  return {
    jockeyBpsByPosition: pad<MaybeNumber>(terms.jockeyBpsByPosition, JOCKEY_PLACES_SHOWN, null),
    jockeyMountFeeCents: terms.jockeyMountFeeCents,
    trainerBps: terms.trainerBps,
    trainerThroughPosition: terms.trainerThroughPosition,
    barnStaffBps: terms.barnStaffBps,
    barnStaffThroughPosition: terms.barnStaffThroughPosition,
    bookkeeperDeductions: terms.bookkeeperDeductions.map((row) => ({ id: newRowId(), ...row })),
    perStartFees: terms.perStartFees.map((row) => ({ id: newRowId(), ...row })),
    managementFeeBps: terms.managementFeeBps,
    managementFeeBasis: terms.managementFeeBasis,
  };
}

function costDraftFrom(profile: CostProfile): CostDraft {
  const { platformMonthlyCents: _servicingFee, ...rest } = profile;
  return rest;
}

function assumptionsDraftFrom(assumptions: RacingAssumptions): AssumptionsDraft {
  return {
    startsPerYear: assumptions.startsPerYear,
    averagePurseCents: assumptions.averagePurseCents,
    fieldSize: assumptions.fieldSize,
    finishRatesBps: pad<MaybeNumber>(assumptions.finishRatesBps, FINISH_RATES_SHOWN, null),
  };
}

const DEFAULT_TIER: CostTierId = "mid";
const FALLBACK_PRESET = findJurisdictionPreset("us-other") ?? JURISDICTION_PRESETS[0]!;

/** A blank listing with sensible starting figures, ready to be filled in. */
export function newDraft(stableId: string): ListingDraft {
  return {
    stableId,
    audience: "public",
    horse: {
      name: "",
      breed: "thoroughbred",
      sex: "",
      color: "",
      foaledYear: null,
      sire: "",
      dam: "",
      damSire: "",
      registrationNumber: "",
      trainerName: "",
      trainerBase: "",
      status: "in_training",
      story: "",
      photoUrl: null,
      priorStarts: null,
      priorWins: null,
      priorSeconds: null,
      priorThirds: null,
      priorEarningsCents: null,
    },
    jurisdictionId: "",
    jurisdictionLabel: "",
    costTier: DEFAULT_TIER,
    insuredFollowsValuation: true,
    cost: costDraftFrom(
      costProfileFromTier(DEFAULT_TIER, { insuredValueCents: 0, managementMonthlyCents: 0, platformMonthlyCents: 0 }),
    ),
    // Typical terms until the stable says where the horse races.
    raceTerms: raceTermsDraftFrom(raceTermsFromPreset(FALLBACK_PRESET)),
    purseSchedule: purseScheduleFromPreset(FALLBACK_PRESET.pursePreset),
    assumptions: assumptionsDraftFrom(DEFAULT_RACING_ASSUMPTIONS),
    terms: {
      structure: "prepaid",
      valuationCents: null,
      valuationBasis: "",
      acquisitionCostCents: null,
      acquisitionNote: "",
      unitsTotal: 1_000,
      unitsRetained: null,
      reserveMonths: 12,
      setupCostsCents: null,
      minUnitsToClose: null,
      maxUnitsPerMember: null,
      licensedMaxUnitsPerMember: null,
      closesOn: "",
      saleCarryBps: null,
      perks: "",
      riskNotes: "",
    },
  };
}

function tierMatching(profile: CostProfile): CostTierId | null {
  const match = COST_TIER_PRESETS.find(
    (tier) =>
      tier.profile.trainingDayRateCents === profile.trainingDayRateCents &&
      tier.profile.layupDayRateCents === profile.layupDayRateCents,
  );
  return match?.id ?? null;
}

/** The working copy of a listing that has already been saved. */
export function draftFromOffering(offering: OfferingDetailDto): ListingDraft {
  const { horse, terms } = offering;
  const preset = JURISDICTION_PRESETS.find((candidate) => candidate.label === terms.jurisdiction);
  return {
    stableId: offering.stable.id,
    audience: offering.compliance.audience ?? "public",
    horse: {
      name: horse.name,
      breed: horse.breed,
      sex: horse.sex,
      color: horse.color ?? "",
      foaledYear: horse.foaledYear,
      sire: horse.sire ?? "",
      dam: horse.dam ?? "",
      damSire: horse.damSire ?? "",
      registrationNumber: horse.registrationNumber ?? "",
      trainerName: horse.trainerName,
      trainerBase: horse.trainerBase,
      status: horse.status,
      story: horse.story,
      photoUrl: horse.photoUrl,
      priorStarts: horse.priorRecord.starts,
      priorWins: horse.priorRecord.wins,
      priorSeconds: horse.priorRecord.seconds,
      priorThirds: horse.priorRecord.thirds,
      priorEarningsCents: horse.priorRecord.earningsCents,
    },
    jurisdictionId: preset?.id ?? "",
    jurisdictionLabel: terms.jurisdiction,
    costTier: tierMatching(offering.costProfile),
    insuredFollowsValuation: offering.costProfile.insuredValueCents === terms.valuationCents,
    cost: costDraftFrom(offering.costProfile),
    raceTerms: raceTermsDraftFrom(offering.raceTerms),
    purseSchedule: { ...offering.purseSchedule, placeBps: [...offering.purseSchedule.placeBps] },
    assumptions: assumptionsDraftFrom(offering.racingAssumptions),
    terms: {
      structure: terms.structure,
      valuationCents: terms.valuationCents,
      valuationBasis: terms.valuationBasis,
      acquisitionCostCents: terms.acquisitionCostCents,
      acquisitionNote: terms.acquisitionNote ?? "",
      unitsTotal: terms.unitsTotal,
      unitsRetained: terms.unitsRetained,
      reserveMonths: terms.reserveMonths,
      setupCostsCents: terms.setupCostsCents,
      minUnitsToClose: terms.minUnitsToClose,
      maxUnitsPerMember: terms.maxUnitsPerMember,
      licensedMaxUnitsPerMember: terms.licensedMaxUnitsPerMember,
      closesOn: terms.closesOn ?? "",
      saleCarryBps: terms.saleCarryBps,
      perks: terms.perks ?? "",
      riskNotes: terms.riskNotes ?? "",
    },
  };
}

/** A copy that was kept in the browser is only trusted if it still has the right shape. */
export function reviveDraft(value: unknown, stableIds: readonly string[]): ListingDraft | null {
  if (typeof value !== "object" || value === null) return null;
  const candidate = value as Partial<ListingDraft>;
  const blank = newDraft(stableIds[0] ?? "");
  const isObject = (part: unknown): part is Record<string, unknown> => typeof part === "object" && part !== null;
  if (
    !isObject(candidate.horse) ||
    !isObject(candidate.terms) ||
    !isObject(candidate.cost) ||
    !isObject(candidate.raceTerms) ||
    !isObject(candidate.assumptions) ||
    !isObject(candidate.purseSchedule) ||
    !Array.isArray(candidate.raceTerms.bookkeeperDeductions) ||
    !Array.isArray(candidate.raceTerms.perStartFees) ||
    !Array.isArray(candidate.raceTerms.jockeyBpsByPosition) ||
    !Array.isArray(candidate.assumptions.finishRatesBps) ||
    !Array.isArray(candidate.purseSchedule.placeBps)
  ) {
    return null;
  }
  const revived: ListingDraft = {
    ...blank,
    ...candidate,
    stableId: candidate.stableId && stableIds.includes(candidate.stableId) ? candidate.stableId : blank.stableId,
    audience: typeof candidate.audience === "string" && candidate.audience in AUDIENCES ? candidate.audience : blank.audience,
    horse: { ...blank.horse, ...candidate.horse },
    terms: { ...blank.terms, ...candidate.terms },
    cost: { ...blank.cost, ...candidate.cost },
    raceTerms: {
      ...blank.raceTerms,
      ...candidate.raceTerms,
      // Row ids are only unique within one visit, so hand out fresh ones.
      bookkeeperDeductions: candidate.raceTerms.bookkeeperDeductions.map((row) => ({ ...row, id: newRowId() })),
      perStartFees: candidate.raceTerms.perStartFees.map((row) => ({ ...row, id: newRowId() })),
    },
    assumptions: { ...blank.assumptions, ...candidate.assumptions },
    purseSchedule: candidate.purseSchedule as PurseSchedule,
  };
  return revived;
}

/** The record the horse brings with it, in words: "6 starts: 2 wins, 1 second, 0 thirds". */
export function priorRecordText(horse: HorseDraft): string {
  const starts = horse.priorStarts ?? 0;
  if (starts === 0) return "No starts yet";
  return `${plural(starts, "start")}: ${plural(horse.priorWins ?? 0, "win")}, ${plural(horse.priorSeconds ?? 0, "second")}, ${plural(horse.priorThirds ?? 0, "third")}`;
}

// --- presets -------------------------------------------------------------------------

export function jurisdictionOf(draft: ListingDraft): JurisdictionPreset | undefined {
  return draft.jurisdictionId ? findJurisdictionPreset(draft.jurisdictionId) : undefined;
}

/** Fill the race-day terms and purse split with the usual ones for a jurisdiction. */
export function applyJurisdiction(draft: ListingDraft, preset: JurisdictionPreset): ListingDraft {
  return {
    ...draft,
    jurisdictionId: preset.id,
    jurisdictionLabel: preset.label,
    raceTerms: raceTermsDraftFrom(raceTermsFromPreset(preset)),
    purseSchedule: purseScheduleFromPreset(preset.pursePreset),
  };
}

export function pursePresetIdOf(schedule: PurseSchedule): PursePresetId | null {
  return schedule.id in PURSE_PRESETS ? (schedule.id as PursePresetId) : null;
}

/** Fill the day rates and allowances from a cost tier, keeping the insured value and the management fee. */
export function applyCostTier(draft: ListingDraft, tier: CostTierId): ListingDraft {
  const filled = costProfileFromTier(tier, {
    insuredValueCents: draft.cost.insuredValueCents ?? 0,
    managementMonthlyCents: draft.cost.managementMonthlyCents ?? 0,
    platformMonthlyCents: 0,
  });
  return {
    ...draft,
    costTier: tier,
    cost: { ...costDraftFrom(filled), insuredValueCents: draft.cost.insuredValueCents, managementMonthlyCents: draft.cost.managementMonthlyCents },
  };
}

// --- from the working copy to engine values ------------------------------------------

const or0 = (value: MaybeNumber) => value ?? 0;

export function costProfileOf(draft: ListingDraft, servicingFeeMonthlyCents: number): CostProfile {
  const { cost } = draft;
  return {
    trainingDayRateCents: or0(cost.trainingDayRateCents),
    layupDayRateCents: or0(cost.layupDayRateCents),
    vetMonthlyCents: or0(cost.vetMonthlyCents),
    farrierMonthlyCents: or0(cost.farrierMonthlyCents),
    transportMonthlyCents: or0(cost.transportMonthlyCents),
    suppliesMonthlyCents: or0(cost.suppliesMonthlyCents),
    insuredValueCents: draft.insuredFollowsValuation ? or0(draft.terms.valuationCents) : or0(cost.insuredValueCents),
    insuranceRateBps: or0(cost.insuranceRateBps),
    adminMonthlyCents: or0(cost.adminMonthlyCents),
    managementMonthlyCents: or0(cost.managementMonthlyCents),
    platformMonthlyCents: servicingFeeMonthlyCents,
    expectedLayupMonthsPerYear: or0(cost.expectedLayupMonthsPerYear),
  };
}

function trimTrailingZeros(values: readonly MaybeNumber[]): number[] {
  const numbers = values.map(or0);
  while (numbers.length > 0 && numbers[numbers.length - 1] === 0) numbers.pop();
  return numbers;
}

function keyFor(label: string, index: number, taken: Set<string>): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 32) || `item_${index + 1}`;
  let key = base;
  let suffix = 2;
  while (taken.has(key)) key = `${base}_${suffix++}`;
  taken.add(key);
  return key;
}

export function raceTermsOf(draft: ListingDraft): RaceTerms {
  const terms = draft.raceTerms;
  const deductionKeys = new Set<string>();
  const feeKeys = new Set<string>();
  return {
    jockeyBpsByPosition: trimTrailingZeros(terms.jockeyBpsByPosition),
    jockeyMountFeeCents: or0(terms.jockeyMountFeeCents),
    trainerBps: or0(terms.trainerBps),
    trainerThroughPosition: terms.trainerThroughPosition,
    barnStaffBps: or0(terms.barnStaffBps),
    barnStaffThroughPosition: terms.barnStaffThroughPosition,
    // A row left completely empty is dropped rather than reported.
    bookkeeperDeductions: terms.bookkeeperDeductions
      .filter((row) => row.label.trim() !== "" || or0(row.bps) > 0)
      .map((row, index) => ({ key: keyFor(row.key || row.label, index, deductionKeys), label: row.label.trim(), bps: or0(row.bps) })),
    perStartFees: terms.perStartFees
      .filter((row) => row.label.trim() !== "" || or0(row.cents) > 0)
      .map((row, index) => ({ key: keyFor(row.key || row.label, index, feeKeys), label: row.label.trim(), cents: or0(row.cents) })),
    managementFeeBps: or0(terms.managementFeeBps),
    managementFeeBasis: terms.managementFeeBasis,
  };
}

/** Assumptions the engine can always run on, for the live slips while the form is half filled in. */
export function assumptionsOf(draft: ListingDraft): RacingAssumptions {
  const { assumptions } = draft;
  return {
    startsPerYear: or0(assumptions.startsPerYear),
    averagePurseCents: or0(assumptions.averagePurseCents),
    fieldSize: Math.min(Math.max(assumptions.fieldSize ?? DEFAULT_RACING_ASSUMPTIONS.fieldSize, 2), 24),
    finishRatesBps: trimTrailingZeros(assumptions.finishRatesBps),
  };
}

export interface ListingMath {
  costProfile: CostProfile;
  raceTerms: RaceTerms;
  assumptions: RacingAssumptions;
  /** The average month the reserve is sized on, or null while the figures do not add up. */
  monthlyCostCents: number | null;
  upkeepMonthlyCents: number | null;
  raceDayMonthlyCents: number | null;
  /** Terms for the pricing engine, or null until there is a valuation and a number of shares. */
  engineTerms: OfferingTerms | null;
}

/** Everything the live slips need, worked out the same way the server will. */
export function listingMath(draft: ListingDraft, servicingFeeMonthlyCents: number, placementFeeBps: number): ListingMath {
  const costProfile = costProfileOf(draft, servicingFeeMonthlyCents);
  const raceTerms = raceTermsOf(draft);
  const assumptions = assumptionsOf(draft);
  let basis: ReturnType<typeof runningCostBasis> | null = null;
  try {
    basis = runningCostBasis({ costProfile, terms: raceTerms, startsPerYear: assumptions.startsPerYear });
  } catch {
    basis = null;
  }
  const { terms } = draft;
  const engineTerms: OfferingTerms | null =
    basis && terms.valuationCents !== null && terms.unitsTotal !== null
      ? {
          structure: terms.structure,
          valuationCents: terms.valuationCents,
          unitsTotal: terms.unitsTotal,
          unitsRetained: or0(terms.unitsRetained),
          reserveMonths: or0(terms.reserveMonths),
          monthlyCostCents: basis.totalMonthlyCents,
          setupCostsCents: or0(terms.setupCostsCents),
          placementFeeBps,
        }
      : null;
  return {
    costProfile,
    raceTerms,
    assumptions,
    monthlyCostCents: basis?.totalMonthlyCents ?? null,
    upkeepMonthlyCents: basis?.upkeepMonthlyCents ?? null,
    raceDayMonthlyCents: basis?.raceDayMonthlyCents ?? null,
    engineTerms,
  };
}

// --- checking it -----------------------------------------------------------------------

export const STEPS = [
  { id: "horse", label: "The horse" },
  { id: "bills", label: "The bills" },
  { id: "race", label: "Race day" },
  { id: "deal", label: "The deal" },
  { id: "review", label: "Review" },
] as const;
export type StepId = (typeof STEPS)[number]["id"];

export const isStepId = (value: string | null): value is StepId => STEPS.some((step) => step.id === value);

/** Which step a problem belongs to, from its field path. */
export function stepOf(path: string): StepId {
  if (path === "stableId" || path.startsWith("horse.")) return "horse";
  if (path.startsWith("costProfile.")) return "bills";
  if (
    path === "terms.jurisdiction" ||
    path.startsWith("raceTerms.") ||
    path.startsWith("purseSchedule") ||
    path.startsWith("racingAssumptions.")
  ) {
    return "race";
  }
  if (path === "audience" || path.startsWith("terms.")) return "deal";
  return "review";
}

const FIELD_LABELS: Record<string, string> = {
  stableId: "Stable",
  "horse.name": "Horse's name",
  "horse.breed": "Breed",
  "horse.sex": "Sex",
  "horse.color": "Colour",
  "horse.foaledYear": "Year foaled",
  "horse.sire": "Sire",
  "horse.dam": "Dam",
  "horse.damSire": "Dam's sire",
  "horse.registrationNumber": "Registration number",
  "horse.trainerName": "Trainer",
  "horse.trainerBase": "Where the horse is stabled",
  "horse.status": "What the horse is doing now",
  "horse.story": "About the horse",
  "horse.photoUrl": "Photo",
  "horse.priorStarts": "Record before listing",
  "horse.priorWins": "Wins before listing",
  "horse.priorSeconds": "Seconds before listing",
  "horse.priorThirds": "Thirds before listing",
  "horse.priorEarningsCents": "Earnings before listing",
  "costProfile.trainingDayRateCents": "Trainer's day rate",
  "costProfile.layupDayRateCents": "Farm rate when resting",
  "costProfile.expectedLayupMonthsPerYear": "Months a year resting",
  "costProfile.vetMonthlyCents": "Vet",
  "costProfile.farrierMonthlyCents": "Farrier",
  "costProfile.transportMonthlyCents": "Transport",
  "costProfile.suppliesMonthlyCents": "Supplies and extras",
  "costProfile.insuredValueCents": "Insured value",
  "costProfile.insuranceRateBps": "Insurance premium",
  "costProfile.adminMonthlyCents": "Accounting, legal and licences",
  "costProfile.managementMonthlyCents": "Management fee",
  "terms.jurisdiction": "Where the horse races",
  "raceTerms.jockeyMountFeeCents": "Jockey's mount fee",
  "raceTerms.jockeyBpsByPosition": "Jockey's share",
  "raceTerms.trainerBps": "Trainer's share",
  "raceTerms.barnStaffBps": "Barn staff bonus",
  "raceTerms.bookkeeperDeductions": "Taken out by the track",
  "raceTerms.perStartFees": "Charged every start",
  "raceTerms.managementFeeBps": "Management fee on purse money",
  "purseSchedule.placeBps": "Purse split",
  "racingAssumptions.startsPerYear": "Starts a year",
  "racingAssumptions.averagePurseCents": "Typical purse",
  "racingAssumptions.fieldSize": "Typical number of starters",
  "racingAssumptions.finishRatesBps": "How often the horse finishes where",
  "terms.structure": "How bills are paid",
  "terms.valuationCents": "Value of the whole horse",
  "terms.valuationBasis": "How you arrived at the value",
  "terms.acquisitionCostCents": "What you paid for the horse",
  "terms.acquisitionNote": "How you came to own the horse",
  "terms.unitsTotal": "Shares in the whole horse",
  "terms.unitsRetained": "Shares the stable keeps",
  "terms.reserveMonths": "Months of bills paid up front",
  "terms.setupCostsCents": "Setup costs",
  "terms.minUnitsToClose": "Fewest shares that must sell",
  "terms.maxUnitsPerMember": "Most shares one member may hold",
  "terms.licensedMaxUnitsPerMember": "Most shares a licensed owner may hold",
  audience: "Who can find the listing",
  "terms.closesOn": "Offering closes on",
  "terms.saleCarryBps": "Your part of a gain on sale",
  "terms.perks": "What owners get besides the horse",
  "terms.riskNotes": "Risks particular to this horse",
};

/** A name for a field path that a person can recognise on the form. */
export function fieldLabel(path: string): string {
  if (path in FIELD_LABELS) return FIELD_LABELS[path]!;
  // "raceTerms.bookkeeperDeductions.0.label" → the list it belongs to, and which row.
  const parts = path.split(".");
  for (let length = parts.length - 1; length > 0; length -= 1) {
    const parent = parts.slice(0, length).join(".");
    if (parent in FIELD_LABELS) {
      const row = parts[length];
      return row !== undefined && /^\d+$/.test(row) ? `${FIELD_LABELS[parent]}, row ${Number(row) + 1}` : FIELD_LABELS[parent]!;
    }
  }
  return "The listing";
}

/** The working copy in the shape the server expects, gaps included, so the schema can name them. */
function candidateOf(draft: ListingDraft, servicingFeeMonthlyCents: number): unknown {
  const { horse, terms, assumptions } = draft;
  return {
    stableId: draft.stableId,
    audience: draft.audience,
    horse: {
      name: horse.name,
      breed: horse.breed,
      sex: horse.sex,
      color: horse.color,
      foaledYear: horse.foaledYear ?? undefined,
      sire: horse.sire,
      dam: horse.dam,
      damSire: horse.damSire,
      registrationNumber: horse.registrationNumber,
      trainerName: horse.trainerName,
      trainerBase: horse.trainerBase,
      status: horse.status,
      story: horse.story,
      photoUrl: horse.photoUrl,
      priorStarts: or0(horse.priorStarts),
      priorWins: or0(horse.priorWins),
      priorSeconds: or0(horse.priorSeconds),
      priorThirds: or0(horse.priorThirds),
      priorEarningsCents: or0(horse.priorEarningsCents),
    },
    terms: {
      structure: terms.structure,
      valuationCents: terms.valuationCents ?? undefined,
      valuationBasis: terms.valuationBasis,
      acquisitionCostCents: terms.acquisitionCostCents,
      acquisitionNote: terms.acquisitionNote,
      unitsTotal: terms.unitsTotal ?? undefined,
      unitsRetained: or0(terms.unitsRetained),
      reserveMonths: or0(terms.reserveMonths),
      setupCostsCents: or0(terms.setupCostsCents),
      minUnitsToClose: or0(terms.minUnitsToClose),
      maxUnitsPerMember: terms.maxUnitsPerMember,
      licensedMaxUnitsPerMember: terms.licensedMaxUnitsPerMember,
      closesOn: terms.closesOn || null,
      saleCarryBps: or0(terms.saleCarryBps),
      perks: terms.perks,
      riskNotes: terms.riskNotes,
      jurisdiction: draft.jurisdictionLabel,
    },
    costProfile: costProfileOf(draft, servicingFeeMonthlyCents),
    raceTerms: raceTermsOf(draft),
    purseSchedule: draft.purseSchedule,
    racingAssumptions: {
      startsPerYear: or0(assumptions.startsPerYear),
      averagePurseCents: assumptions.averagePurseCents ?? undefined,
      fieldSize: assumptions.fieldSize ?? undefined,
      finishRatesBps: trimTrailingZeros(assumptions.finishRatesBps),
    },
  };
}

export interface Checked {
  /** What to send, when nothing is wrong. */
  input: ListingInput | null;
  /** Field path → what is wrong, in plain words. */
  problems: Record<string, string>;
}

export function checkDraft(draft: ListingDraft, servicingFeeMonthlyCents: number): Checked {
  const parsed = listingInputSchema.safeParse(candidateOf(draft, servicingFeeMonthlyCents));
  const problems: Record<string, string> = parsed.success ? {} : issuesByPath(parsed.error.issues);

  // Things the schema allows or words badly, said the way a person would ask for them.
  const { terms, assumptions, cost, horse } = draft;
  const say = (path: string, message: string) => {
    problems[path] = message;
  };
  if (!draft.stableId) say("stableId", "Choose the stable this horse is listed under");
  if (!horse.sex) say("horse.sex", "Choose one");
  if (horse.foaledYear === null) say("horse.foaledYear", "Enter the year the horse was born");
  if (!draft.jurisdictionLabel) say("terms.jurisdiction", "Choose where the horse races");
  if (terms.valuationCents === null) say("terms.valuationCents", "Enter what the whole horse is worth");
  if (terms.unitsTotal === null) say("terms.unitsTotal", "Enter the number of shares");
  if (terms.unitsRetained === null) {
    say("terms.unitsRetained", "Enter how many shares the stable keeps. Use 0 if it keeps none.");
  }
  if (terms.reserveMonths === null) say("terms.reserveMonths", "Enter a number of months. Use 0 for no reserve.");
  if (terms.closesOn && terms.closesOn < todayIso()) say("terms.closesOn", "Choose a date that has not passed");
  if (assumptions.startsPerYear === null) {
    say("racingAssumptions.startsPerYear", "Enter how many times a year you expect the horse to run");
  }
  if (assumptions.averagePurseCents === null) say("racingAssumptions.averagePurseCents", "Enter a typical purse");
  if (assumptions.fieldSize === null) say("racingAssumptions.fieldSize", "Enter the usual number of starters");
  if (or0(cost.trainingDayRateCents) === 0 && or0(cost.expectedLayupMonthsPerYear) < 12) {
    say("costProfile.trainingDayRateCents", "Enter the trainer's day rate");
  }
  // Limits the schema reports in its own shorthand.
  if (or0(cost.expectedLayupMonthsPerYear) > 12) say("costProfile.expectedLayupMonthsPerYear", "A year has 12 months");
  if (or0(assumptions.startsPerYear) > 40) say("racingAssumptions.startsPerYear", "Use 40 or fewer");
  if (assumptions.fieldSize !== null && (assumptions.fieldSize < 2 || assumptions.fieldSize > 24)) {
    say("racingAssumptions.fieldSize", "Use a number from 2 to 24");
  } else if (problems["racingAssumptions.fieldSize"]?.startsWith("Field size is smaller")) {
    say("racingAssumptions.fieldSize", "You gave finish rates for more positions than there are starters");
  }
  if (or0(terms.reserveMonths) > OFFERING_LIMITS.maxReserveMonths) {
    say("terms.reserveMonths", `Use ${OFFERING_LIMITS.maxReserveMonths} months or fewer`);
  }
  if (terms.maxUnitsPerMember === 0) say("terms.maxUnitsPerMember", "Use 1 or more, or leave it empty for no limit");
  if (terms.licensedMaxUnitsPerMember === 0) {
    say("terms.licensedMaxUnitsPerMember", "Use 1 or more, or leave it empty to give licensed owners the same limit");
  }

  const clean = Object.keys(problems).length === 0;
  return { input: clean && parsed.success ? parsed.data : null, problems };
}
