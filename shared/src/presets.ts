/**
 * Starting points for a listing, taken from published condition books, racing
 * commission rules and industry figures (researched December 2026).
 *
 * Presets pre-fill the listing form; they are never applied silently. Every
 * value can be edited, because the real numbers come from the horse's own
 * training agreement and the track's current condition book. Each preset
 * names its source, and anything that is an estimate rather than a published
 * rule says so in `notes`.
 */

import type { CostProfile } from "./costs.ts";
import type { Breed } from "./domain.ts";
import { dollars } from "./money.ts";
import type { RacingAssumptions } from "./projection.ts";
import type { PurseSchedule } from "./purse.ts";
import type { RaceTerms } from "./settlement.ts";

export interface SourceRef {
  label: string;
  url: string;
  /** Year the figure describes or the rule took effect. */
  asOf: string;
}

// --- purse schedules --------------------------------------------------------------

export interface PursePreset extends PurseSchedule {
  sources: SourceRef[];
}

const CHURCHILL_BOOK: SourceRef = {
  label: "Churchill Downs condition book, spring 2026",
  url: "https://www.churchilldowns.com/wp-content/uploads/sites/3/2026/04/RACE-2116_Spring-2026-Condition-Book-Vol.-1_FINAL3_nc.pdf",
  asOf: "2026",
};
const GULFSTREAM_RULES: SourceRef = {
  label: "Gulfstream Park condition book rules",
  url: "https://www.gulfstreampark.com/assets/71tzd15sgbj0/Re4kgdOOtvldEUSc1k6sb/22d347ec0b6d6675ba0c98f1450d5192/CB_GSP_CONDITION_BOOK_RULES-11-8-26.pdf",
  asOf: "2026",
};

export const PURSE_PRESETS = {
  standard: {
    id: "standard",
    label: "Common U.S. split",
    placeBps: [6_000, 2_000, 1_000, 500, 300],
    alsoRan: { kind: "split_remainder" },
    note: "60 / 20 / 10 / 5 / 3, with the last 2% shared by everyone who finished sixth or worse. There is no national rule; check the track's condition book.",
    sources: [CHURCHILL_BOOK],
  },
  churchill: {
    id: "churchill",
    label: "Churchill Downs (non-stakes)",
    placeBps: [5_600, 2_000, 1_000, 500, 300],
    alsoRan: { kind: "bps_each", bps: 150 },
    note: "56 / 20 / 10 / 5 / 3, and 1.5% to each horse from sixth down, so the total paid depends on the size of the field.",
    sources: [CHURCHILL_BOOK],
  },
  keeneland: {
    id: "keeneland",
    label: "Keeneland",
    placeBps: [6_200, 2_000, 1_000, 500, 300],
    alsoRan: { kind: "bps_each_off_top", bps: 125 },
    note: "Each horse from sixth down receives 1.25% of the purse; the first five divide what is left 62 / 20 / 10 / 5 / 3.",
    sources: [
      { label: "Keeneland horsemen's bookkeeper", url: "https://www.keeneland.com/racing/horsemens-bookkeeper", asOf: "2026" },
    ],
  },
  stakes: {
    id: "stakes",
    label: "Stakes race (Churchill Downs, Gulfstream)",
    placeBps: [6_200, 2_000, 1_000, 500, 300],
    alsoRan: { kind: "bps_each_off_top", bps: 100 },
    note: "Each horse from sixth down receives 1% of the purse; the first five divide what is left 62 / 20 / 10 / 5 / 3. Some stakes list fixed dollar awards instead.",
    sources: [CHURCHILL_BOOK],
  },
  nyra: {
    id: "nyra",
    label: "New York (NYRA tracks)",
    placeBps: [5_500, 2_000, 1_200, 600, 400],
    alsoRan: { kind: "split_remainder" },
    note: "55 / 20 / 12 / 6 / 4, with the last 3% shared equally by the remaining finishers. Stakes with stated awards differ.",
    sources: [
      {
        label: "NYRA purse distribution announcement",
        url: "https://nyra.com/saratoga/news/increased-purses,-new-purse-distribution-announced-for-2018-saratoga-meet",
        asOf: "2018, confirmed against 2026 charts",
      },
    ],
  },
  california: {
    id: "california",
    label: "California (Santa Anita, Del Mar)",
    placeBps: [6_000, 2_000, 1_200, 600, 200],
    alsoRan: { kind: "flat_each", cents: dollars(500) },
    note: "60 / 20 / 12 / 6 / 2, plus a flat $500 to each horse from sixth down, paid on top of the purse.",
    sources: [
      { label: "Equibase chart, Santa Anita", url: "https://tvg.equibase.com/static/chart/pdf/SA110126USA.pdf", asOf: "2026" },
    ],
  },
  gulfstream: {
    id: "gulfstream",
    label: "Gulfstream Park (overnight races)",
    placeBps: [6_000, 2_100, 1_000, 500],
    alsoRan: { kind: "bps_each", bps: 100 },
    note: "Shown for an eight-horse field: 60 / 21 / 10 / 5 and 1% to each horse from fifth down. Second to fourth shrink slightly as the field grows (20 / 10 / 4 with ten starters).",
    sources: [GULFSTREAM_RULES],
  },
  harness: {
    id: "harness",
    label: "Harness racing (USTA rules)",
    placeBps: [5_000, 2_500, 1_200, 800, 500],
    alsoRan: { kind: "none" },
    note: "50 / 25 / 12 / 8 / 5 with five or more starters. Nothing is paid below fifth.",
    sources: [
      {
        label: "U.S. Trotting Association rule book",
        url: "https://www.chrb.ca.gov/rule_law/Scientific_Material/USTA_RuleBook_ADA_OK.pdf",
        asOf: "2026",
      },
    ],
  },
} as const satisfies Record<string, PursePreset>;

export type PursePresetId = keyof typeof PURSE_PRESETS;

/** A plain schedule (no source list) ready to store on a listing. */
export function purseScheduleFromPreset(id: PursePresetId): PurseSchedule {
  const { sources: _sources, ...schedule } = PURSE_PRESETS[id];
  return { ...schedule, placeBps: [...schedule.placeBps] };
}

// --- race terms by jurisdiction -----------------------------------------------------

export interface JurisdictionPreset {
  id: string;
  label: string;
  /** Tracks the figures were taken from. */
  tracks: string;
  breed: Breed;
  pursePreset: PursePresetId;
  raceTerms: RaceTerms;
  /**
   * Ownership share, in basis points, from which an individual owner has to be
   * licensed or registered. Used to suggest a per-member cap just below it.
   */
  licensingThresholdBps: number | null;
  /**
   * Where the threshold applies only to horses with more than this many owners
   * (New York: 35). With that many or fewer, every owner must be licensed.
   */
  licensingOwnersOver: number | null;
  licensing: string;
  /** What in this preset is a published rule and what is an estimate. */
  notes: string[];
  sources: SourceRef[];
}

const HISA_REGISTRATION: SourceRef = {
  label: "HISA registration rule (owners below 5% need not register)",
  url: "https://www.govinfo.gov/content/pkg/FR-2024-02-20/html/2024-03301.htm",
  asOf: "2024",
};
const TRAINER_COMMISSION: SourceRef = {
  label: "Maryland Thoroughbred Horsemen's Association trainer commission programme",
  url: "https://mdhorsemen.com/programs/trainer-commission-program",
  asOf: "2026",
};

const PER_START_ESTIMATE = {
  key: "race_day",
  label: "Pony to post and race-day charges",
  cents: dollars(50),
} as const;
const PER_START_NOTE =
  "The $50 per start for a lead pony and race-day charges is an estimate; ask your trainer what the barn actually bills.";
const BARN_NOTE =
  "The 1% barn staff bonus on wins is a common custom (1–3% is quoted), not a rule. Use whatever your training agreement says.";

export const JURISDICTION_PRESETS: JurisdictionPreset[] = [
  {
    id: "us-ky",
    label: "Kentucky",
    tracks: "Churchill Downs, Keeneland",
    breed: "thoroughbred",
    pursePreset: "churchill",
    raceTerms: {
      jockeyBpsByPosition: [1_000, 500, 500],
      jockeyMountFeeCents: dollars(125),
      trainerBps: 1_000,
      trainerThroughPosition: 3,
      barnStaffBps: 100,
      barnStaffThroughPosition: 1,
      bookkeeperDeductions: [],
      perStartFees: [PER_START_ESTIMATE, { key: "aftercare", label: "Aftercare contribution", cents: dollars(5) }],
      managementFeeBps: 0,
      managementFeeBasis: "net_of_race_costs",
    },
    licensingThresholdBps: 500,
    licensingOwnersOver: null,
    licensing:
      "Kentucky does not require a licence from a person owning 5% or less of a horse. A group names a licensed principal owner and discloses every interest to the stewards.",
    notes: [
      "Jockey: 10% of the winner's share and 5% for second and third (with dollar minimums of $140 and $135 below $100,000 purses); $125 for any other mount.",
      "Trainer: the customary 10% of purse money for first to third. Some agreements pay 10% of all earnings.",
      "Kentucky HBPA dues could not be confirmed and are not included. The $5 aftercare contribution per start is voluntary.",
      BARN_NOTE,
      PER_START_NOTE,
    ],
    sources: [
      {
        label: "810 KAR 4:070, jockey fees",
        url: "https://apps.legislature.ky.gov/law/kar/titles/810/004/070/",
        asOf: "2024",
      },
      {
        label: "810 KAR 4:090, owners and licensing",
        url: "https://apps.legislature.ky.gov/law/kar/titles/810/004/090/",
        asOf: "2024",
      },
      TRAINER_COMMISSION,
      HISA_REGISTRATION,
    ],
  },
  {
    id: "us-ny",
    label: "New York",
    tracks: "Aqueduct, Belmont, Saratoga",
    breed: "thoroughbred",
    pursePreset: "nyra",
    raceTerms: {
      jockeyBpsByPosition: [1_000, 500, 500],
      jockeyMountFeeCents: dollars(135),
      trainerBps: 1_000,
      trainerThroughPosition: 3,
      barnStaffBps: 100,
      barnStaffThroughPosition: 1,
      bookkeeperDeductions: [
        { key: "nytha", label: "Horsemen's association (NYTHA)", bps: 200 },
        { key: "jockey_injury_fund", label: "Jockey injury compensation fund", bps: 100 },
      ],
      perStartFees: [PER_START_ESTIMATE, { key: "aftercare", label: "Aftercare contribution", cents: dollars(10) }],
      managementFeeBps: 0,
      managementFeeBasis: "net_of_race_costs",
    },
    licensingThresholdBps: 300,
    licensingOwnersOver: 35,
    licensing:
      "When a horse has more than 35 owners, New York licenses only those holding 3% or more. A change to 20 owners and 5% was proposed in 2026; check the current rule.",
    notes: [
      "Jockey: 10% of the winner's share, 5% for second and third; losing mounts $125 to $150 depending on the purse ($135 used here).",
      "NYRA withholds 2% of purses for the horsemen's association until 31 August 2027 (1% elsewhere in the state). The jockey injury fund may take up to 2% of the owner's share, capped at 1% from 1 April 2027; 1% is used here.",
      "Aftercare is $10 per start, and 1.5% is added to every claiming price.",
      BARN_NOTE,
      PER_START_NOTE,
    ],
    sources: [
      {
        label: "NYTHA and Jockeys' Guild mount fee agreement",
        url: "https://www.thoroughbreddailynews.com/wp-content/uploads/2025/01/NYTHA-JOCKEYS-GUILD-AGREE-ON-NEW-MOUNT-FEES-FOR-NYRA-JOCKEYS-1_28_2025-ATTACHMENT.pdf",
        asOf: "2025",
      },
      {
        label: "N.Y. Racing Law § 228, horsemen's association withholding",
        url: "https://www.nysenate.gov/legislation/laws/PML/228",
        asOf: "current",
      },
      {
        label: "N.Y. Racing Law § 221, jockey injury compensation fund",
        url: "https://www.nysenate.gov/legislation/laws/PML/221",
        asOf: "current",
      },
      {
        label: "NYRA and NYTHA aftercare funding",
        url: "https://www.nyra.com/aqueduct/news/nyra-and-nytha-announce-new-initiative-for-thoroughbred-aftercare-funding",
        asOf: "2019",
      },
      {
        label: "New York owner licensing thresholds (Thoroughbred Daily News)",
        url: "https://www.thoroughbreddailynews.com/new-york-commission-again-takes-aim-at-reducing-mutuel-couplings/",
        asOf: "2026",
      },
      TRAINER_COMMISSION,
    ],
  },
  {
    id: "us-ca",
    label: "California",
    tracks: "Santa Anita, Del Mar",
    breed: "thoroughbred",
    pursePreset: "california",
    raceTerms: {
      jockeyBpsByPosition: [1_000, 500, 500],
      jockeyMountFeeCents: dollars(200),
      trainerBps: 1_000,
      trainerThroughPosition: null,
      barnStaffBps: 100,
      barnStaffThroughPosition: 1,
      bookkeeperDeductions: [{ key: "aftercare", label: "Aftercare (CARMA)", bps: 30 }],
      perStartFees: [
        PER_START_ESTIMATE,
        { key: "workers_comp", label: "Workers' compensation, per start", cents: dollars(174) },
      ],
      managementFeeBps: 0,
      managementFeeBasis: "net_of_race_costs",
    },
    licensingThresholdBps: 500,
    licensingOwnersOver: null,
    licensing:
      "California has no percentage threshold: a company that owns a horse appoints a licensed managing employee and discloses every interest by name and percentage. The 5% shown here is the HISA registration threshold.",
    notes: [
      "Jockey: 10% of the winner's share and 5% of the place or show share plus $10; losing mounts follow a scale from about $158 to $285 by purse, re-indexed each January ($200 used here).",
      "The paymaster deducts 10% of purse money for the trainer unless the owner opts out, so the commission applies to every placing.",
      "Aftercare is 0.3% of the owner's net purse unless the owner opts out. Owners pay $174 per start towards workers' compensation in 2026.",
      BARN_NOTE,
      PER_START_NOTE,
    ],
    sources: [
      {
        label: "CHRB Rule 1632, jockey riding fees",
        url: "https://www.chrb.ca.gov/rule_law/1632/Rule_1632_Explanation_Changes_2025.pdf",
        asOf: "2026",
      },
      {
        label: "CHRB paymaster authorisation (trainer's 10%)",
        url: "https://www.chrb.ca.gov/forms/chrb_134_access-0825.pdf",
        asOf: "2022",
      },
      {
        label: "4 CCR § 1467, aftercare deduction",
        url: "https://www.law.cornell.edu/regulations/california/4-CCR-1467",
        asOf: "current",
      },
      {
        label: "Thoroughbred Owners of California, workers' compensation rates",
        url: "https://toconline.com/toc-general-news/workers-comp-rates-to-increase-10-percent-in-2026/",
        asOf: "2026",
      },
      HISA_REGISTRATION,
    ],
  },
  {
    id: "us-fl",
    label: "Florida",
    tracks: "Gulfstream Park",
    breed: "thoroughbred",
    pursePreset: "gulfstream",
    raceTerms: {
      jockeyBpsByPosition: [1_000, 500, 500],
      jockeyMountFeeCents: dollars(125),
      trainerBps: 1_000,
      trainerThroughPosition: 3,
      barnStaffBps: 100,
      barnStaffThroughPosition: 1,
      bookkeeperDeductions: [],
      perStartFees: [PER_START_ESTIMATE],
      managementFeeBps: 0,
      managementFeeBasis: "net_of_race_costs",
    },
    licensingThresholdBps: 500,
    licensingOwnersOver: null,
    licensing:
      "Florida individually licenses the officers, managers and 10%-or-greater holders of a company that owns a horse. The 5% shown here is the HISA registration threshold.",
    notes: [
      "Jockey: 10% of the winner's share; 5% for second and third when the purse is $25,000 or more (a flat $125 below that); $125 for a losing mount, $130 at $100,000 and up.",
      "The horsemen's association is funded from the purse pool before purses are paid, so no owner-level deduction is included.",
      BARN_NOTE,
      PER_START_NOTE,
    ],
    sources: [
      GULFSTREAM_RULES,
      {
        label: "Fla. Admin. Code R. 75-5.001, licensing",
        url: "https://www.law.cornell.edu/regulations/florida/Fla-Admin-Code-Ann-R-75-5-001",
        asOf: "current",
      },
      TRAINER_COMMISSION,
      HISA_REGISTRATION,
    ],
  },
  {
    id: "us-other",
    label: "Another U.S. track",
    tracks: "Typical Thoroughbred terms",
    breed: "thoroughbred",
    pursePreset: "standard",
    raceTerms: {
      jockeyBpsByPosition: [1_000, 500, 500],
      jockeyMountFeeCents: dollars(125),
      trainerBps: 1_000,
      trainerThroughPosition: 3,
      barnStaffBps: 100,
      barnStaffThroughPosition: 1,
      bookkeeperDeductions: [
        { key: "horsemen", label: "Horsemen's association dues", bps: 100 },
        { key: "aftercare", label: "Aftercare", bps: 30 },
      ],
      perStartFees: [PER_START_ESTIMATE],
      managementFeeBps: 0,
      managementFeeBasis: "net_of_race_costs",
    },
    licensingThresholdBps: 500,
    licensingOwnersOver: null,
    licensing:
      "Rules differ by state. HISA does not require owners below 5% to register, and several states use a similar threshold; confirm with the racing commission where the horse will run.",
    notes: [
      "A reasonable starting point where the track's own figures are not to hand: jockey 10 / 5 / 5 with a $125 mount fee, trainer 10% of first to third, 1% horsemen's dues and 0.3% aftercare.",
      BARN_NOTE,
      PER_START_NOTE,
    ],
    sources: [TRAINER_COMMISSION, HISA_REGISTRATION],
  },
  {
    id: "us-harness",
    label: "Harness racing (Standardbred)",
    tracks: "U.S. Trotting Association rules",
    breed: "standardbred",
    pursePreset: "harness",
    raceTerms: {
      jockeyBpsByPosition: [500, 500, 500, 500, 500],
      jockeyMountFeeCents: 0,
      trainerBps: 500,
      trainerThroughPosition: null,
      barnStaffBps: 0,
      barnStaffThroughPosition: null,
      bookkeeperDeductions: [],
      perStartFees: [],
      managementFeeBps: 0,
      managementFeeBasis: "net_of_race_costs",
    },
    licensingThresholdBps: null,
    licensingOwnersOver: null,
    licensing: "Licensing depends on the state racing commission; confirm before listing.",
    notes: [
      "Trainer and driver customarily take 5% of earnings each. The driver's 5% comes from a single trade article; confirm with your trainer.",
      "Harness day rates are lower than Thoroughbred rates (about $40 to $75 a day).",
    ],
    sources: [
      {
        label: "Daily Racing Form, harness ownership costs",
        url: "https://www.drf.com/news/harness-so-you-want-be-horse-owner",
        asOf: "2026",
      },
    ],
  },
];

export function findJurisdictionPreset(id: string): JurisdictionPreset | undefined {
  return JURISDICTION_PRESETS.find((preset) => preset.id === id);
}

/** The preset an offering's jurisdiction names, by id or by label. */
export function presetForJurisdiction(jurisdiction: string): JurisdictionPreset | undefined {
  return findJurisdictionPreset(jurisdiction) ?? JURISDICTION_PRESETS.find((preset) => preset.label === jurisdiction);
}

/**
 * Whether an owner of this many shares has to hold a racing licence: from the
 * threshold up, and, where the threshold applies only to horses with many
 * owners, every owner of a horse with fewer.
 */
export function needsRacingLicence(input: {
  units: number;
  unitsTotal: number;
  thresholdBps: number | null;
  owners: number;
  ownersOver: number | null;
}): boolean {
  if (input.thresholdBps === null || input.units <= 0) return false;
  if (input.ownersOver !== null && input.owners <= input.ownersOver) return true;
  return input.units * 10_000 >= input.thresholdBps * input.unitsTotal;
}

/** A copy of the preset's race terms, safe to edit. */
export function raceTermsFromPreset(preset: JurisdictionPreset): RaceTerms {
  return {
    ...preset.raceTerms,
    jockeyBpsByPosition: [...preset.raceTerms.jockeyBpsByPosition],
    bookkeeperDeductions: preset.raceTerms.bookkeeperDeductions.map((deduction) => ({ ...deduction })),
    perStartFees: preset.raceTerms.perStartFees.map((fee) => ({ ...fee })),
  };
}

/**
 * The largest holding that stays below a licensing threshold, for suggesting a
 * per-member cap. Returns null when there is no threshold.
 */
export function unitsBelowThreshold(unitsTotal: number, thresholdBps: number | null): number | null {
  if (thresholdBps === null) return null;
  return Math.max(Math.ceil((thresholdBps * unitsTotal) / 10_000) - 1, 0);
}

// --- running costs ------------------------------------------------------------------

export type CostTierId = "major" | "mid" | "regional";

export interface CostTierPreset {
  id: CostTierId;
  label: string;
  description: string;
  profile: Omit<CostProfile, "insuredValueCents" | "managementMonthlyCents" | "platformMonthlyCents">;
}

const COMMON_COSTS = {
  vetMonthlyCents: dollars(400),
  farrierMonthlyCents: dollars(150),
  transportMonthlyCents: dollars(200),
  suppliesMonthlyCents: dollars(150),
  insuranceRateBps: 600,
  adminMonthlyCents: dollars(100),
  expectedLayupMonthsPerYear: 2,
} as const;

export const COST_TIER_PRESETS: CostTierPreset[] = [
  {
    id: "major",
    label: "Major circuit",
    description: "New York, Southern California, Kentucky, South Florida. Day rates of $120 to $200 are quoted.",
    profile: { ...COMMON_COSTS, trainingDayRateCents: dollars(135), layupDayRateCents: dollars(55) },
  },
  {
    id: "mid",
    label: "Mid-level circuit",
    description: "Most regional meets with solid purses. Day rates around $90 to $120.",
    profile: { ...COMMON_COSTS, trainingDayRateCents: dollars(100), layupDayRateCents: dollars(50) },
  },
  {
    id: "regional",
    label: "Smaller track",
    description: "Smaller tracks and training centres. Day rates around $50 to $95.",
    profile: { ...COMMON_COSTS, trainingDayRateCents: dollars(70), layupDayRateCents: dollars(40) },
  },
];

export const COST_NOTES: string[] = [
  "Day rates are estimates: published guidance gives $65 to $125 a day in 2023 and no authoritative survey by circuit exists. Use the rate in your training agreement.",
  "Routine vet work is 'a couple of hundred dollars a month'; diagnostics and treatment come on top. $400 is a mid-range allowance.",
  "Mortality insurance for horses in training starts at about 6.5% of the insured value a year; 4% to 6% was quoted in older guidance. 6% is used here.",
  "Shoeing, vanning, supplies, bookkeeping and the two months of lay-up a year are allowances, not published figures.",
];

export const COST_SOURCES: SourceRef[] = [
  {
    label: "BloodHorse: panel on owners' expected expenses ($50,000 to $60,000 a year)",
    url: "https://www.bloodhorse.com/horse-racing/articles/292993/panel-provides-insights-for-owners-on-expected-expenses",
    asOf: "2026",
  },
  {
    label: "OwnerView conference panel on costs and tax (day rates $65 to $125)",
    url: "https://pastthewire.com/ownerview-thoroughbred-owner-conference-virtual-series-begins-with-panel-on-accounting-and-tax-considerations",
    asOf: "2023",
  },
  {
    label: "Marshall+Sterling: insurance for race horses (from about 6.5%)",
    url: "https://marshallsterling.com/equine-insurance-coverages-for-race-horses/",
    asOf: "2023",
  },
];

export function costProfileFromTier(
  tier: CostTierId,
  extra: Pick<CostProfile, "insuredValueCents" | "managementMonthlyCents" | "platformMonthlyCents">,
): CostProfile {
  const preset = COST_TIER_PRESETS.find((candidate) => candidate.id === tier);
  if (!preset) throw new RangeError(`unknown cost tier "${tier}"`);
  return { ...preset.profile, ...extra };
}

// --- what the average horse actually does ---------------------------------------------

export interface Benchmark {
  key: string;
  /** The figure, formatted for display. */
  figure: string;
  label: string;
  detail: string;
  source: SourceRef;
}

const FACT_BOOK_PURSES: SourceRef = {
  label: "The Jockey Club Fact Book: gross purses and starters",
  url: "https://www.jockeyclub.com/default.asp?section=FB&area=12",
  asOf: "2025",
};
const FACT_BOOK_FIELDS: SourceRef = {
  label: "The Jockey Club Fact Book: field size and starts per runner",
  url: "https://www.jockeyclub.com/default.asp?section=FB&area=10",
  asOf: "2025",
};
const DRF_DISTRIBUTION: SourceRef = {
  label: "Daily Racing Form: how earnings are spread across runners",
  url: "https://www.drf.com/news/higher-purses-going-fewer-runners",
  asOf: "2015",
};

export const BENCHMARKS: Benchmark[] = [
  {
    key: "average_earnings",
    figure: "$32,959",
    label: "average purse earnings per U.S. starter",
    detail: "Before the jockey, trainer and any other deduction. $1.28 billion in purses was shared by 38,857 starters in 2025.",
    source: FACT_BOOK_PURSES,
  },
  {
    key: "annual_cost",
    figure: "$50,000–$60,000",
    label: "a year to keep a horse in training",
    detail: "The starting estimate owners were given at an industry panel in 2026. Major circuits cost more.",
    source: COST_SOURCES[0]!,
  },
  {
    key: "median_earnings",
    figure: "$9,225",
    label: "median earnings per runner",
    detail: "Half of all runners earned less than this in the most recent year with a published median (2015), when the average was $21,632. A few big earners pull the average up.",
    source: DRF_DISTRIBUTION,
  },
  {
    key: "no_win",
    figure: "52%",
    label: "of runners did not win a race all year",
    detail: "Almost one in five earned less than $1,000, and 3% earned $100,000 or more (2015).",
    source: DRF_DISTRIBUTION,
  },
  {
    key: "break_even",
    figure: "about 1 in 9",
    label: "horses earn enough to cover their costs",
    detail: "A Yale study put the share of horses that break even at just over 11% in 2022, up from under 8% in 2003.",
    source: {
      label: "Thoroughbred Daily News: Yale study of the racing business",
      url: "https://www.thoroughbreddailynews.com/yale-study-of-racing-biz-areas-of-surprising-strength-amid-sharp-declines/",
      asOf: "2022",
    },
  },
  {
    key: "starts",
    figure: "5.79",
    label: "starts per runner per year",
    detail: "In fields averaging 7.4 horses. A typical career is about 16 starts, a little under three seasons.",
    source: FACT_BOOK_FIELDS,
  },
  {
    key: "aftercare",
    figure: "$615",
    label: "a month to care for a retired racehorse",
    detail: "Average cost per horse at accredited aftercare organisations. Plan for the horse's retirement before you sell a share.",
    source: {
      label: "Thoroughbred Aftercare Alliance annual report",
      url: "https://www.thoroughbredaftercare.org/wp-content/uploads/2026/04/TAA-2025-Annual-Report-Digital-Version.pdf",
      asOf: "2024",
    },
  },
];

/**
 * A neutral starting point for the illustration on a listing: an average
 * number of starts, an average-sized field, and a horse that finishes in each
 * of the first five positions as often as chance alone would put it there.
 * The $40,000 purse is roughly the 2025 U.S. average per race (gross purses
 * divided by the number of races implied by starters, starts and field size).
 */
export const DEFAULT_RACING_ASSUMPTIONS: RacingAssumptions = {
  startsPerYear: 6,
  averagePurseCents: dollars(40_000),
  fieldSize: 8,
  finishRatesBps: [1_250, 1_250, 1_250, 1_250, 1_250],
};
