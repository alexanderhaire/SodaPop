/**
 * Input validation shared by the API and the forms that call it.
 */

import { z } from "zod";
import {
  ACCREDITATION_STATUSES,
  AUDIENCES,
  BREEDS,
  CLAIMING_RACE_CLASSES,
  canBeOwnersOnly,
  DOCUMENT_KINDS,
  HORSE_SEXES,
  HORSE_STATUSES,
  INSIDER_ROLES,
  INVESTOR_ELIGIBILITY,
  KYC_STATUSES,
  PATHS_WITHOUT_ADVERTISING,
  RACE_CLASSES,
  RISK_ACKNOWLEDGEMENT_KEYS,
  SECURITIES_PATHS,
  SURFACES,
  UPDATE_KINDS,
  WIND_UP_REASONS,
} from "./domain.ts";
import { LEDGER_CATEGORY_KEYS, MANUAL_LEDGER_CATEGORIES, type LedgerCategory } from "./ledger.ts";
import { MAX_CENTS } from "./money.ts";
import { OFFERING_LIMITS } from "./offering.ts";
import { purseRuleProblem } from "./purse.ts";
import { claimRule, RACE_VOTE_LIMITS } from "./raceVotes.ts";
import { purseTakeBps } from "./settlement.ts";
import {
  isFeeMonth,
  MANUAL_STABLE_ACCOUNT_CATEGORIES,
  STABLE_SHARE_ACKNOWLEDGEMENT_KEYS,
  STABLE_SHARE_LIMITS,
} from "./stableShares.ts";
import { SILK_BODY_PATTERNS, SILK_CAP_PATTERNS, SILK_SLEEVE_PATTERNS } from "./silks.ts";

const keysOf = <T extends Record<string, unknown>>(record: T) =>
  Object.keys(record) as [keyof T & string, ...(keyof T & string)[]];

const cents = (max: number = MAX_CENTS) =>
  z.number({ error: "Enter an amount" }).int("Use whole cents").min(0, "Cannot be negative").max(max, "Amount is too large");
const positiveCents = (max: number = MAX_CENTS) => cents(max).min(1, "Enter an amount greater than zero");
const bps = (max = 10_000) =>
  z.number({ error: "Enter a percentage" }).int().min(0, "Cannot be negative").max(max, `Cannot be more than ${max / 100}%`);
const text = (max: number) => z.string().trim().max(max, `Keep this under ${max} characters`);
const requiredText = (min: number, max: number, what: string) =>
  z.string({ error: `${what} is required` }).trim().min(min, `${what} is required`).max(max, `Keep this under ${max} characters`);
const optionalText = (max: number) =>
  text(max)
    .nullish()
    .transform((value) => (value ? value : null));

const isoDate = z
  .string({ error: "Enter a date" })
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the format YYYY-MM-DD")
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, "That date does not exist")
  // JavaScript has a year 0 and Postgres does not; nothing on SodaPop is dated outside these years.
  .refine((value) => value >= "1900-01-01" && value <= "2999-12-31", "Use a date between 1900 and 2999");

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Pick a colour");

/** A link to an uploaded file or an external https URL. */
const assetUrl = z
  .string()
  .trim()
  .max(500)
  .refine((value) => value.startsWith("/uploads/") || value.startsWith("/images/") || /^https:\/\//.test(value), {
    message: "Use an uploaded file or an https:// link",
  });

// --- accounts ---------------------------------------------------------------

export const registerSchema = z.object({
  email: z.email("Enter a valid email address").trim().toLowerCase().max(254),
  password: z
    .string({ error: "Choose a password" })
    .min(10, "Use at least 10 characters")
    .max(200, "Keep the password under 200 characters"),
  fullName: requiredText(2, 120, "Your name"),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: z.email("Enter a valid email address").trim().toLowerCase(),
  password: z.string({ error: "Enter your password" }).min(1, "Enter your password").max(200),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string({ error: "Enter your current password" }).min(1, "Enter your current password").max(200),
  newPassword: z
    .string({ error: "Choose a new password" })
    .min(10, "Use at least 10 characters")
    .max(200, "Keep the password under 200 characters"),
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const profileSchema = z.object({
  fullName: requiredText(2, 120, "Your name"),
  country: optionalText(2),
  region: optionalText(60),
  phone: optionalText(30),
  accreditationSelfCertified: z.boolean().optional(),
});
export type ProfileInput = z.infer<typeof profileSchema>;

// --- stables ----------------------------------------------------------------

export const silksSchema = z.object({
  body: hexColor,
  bodyPattern: z.enum(SILK_BODY_PATTERNS),
  bodyAccent: hexColor,
  sleeves: hexColor,
  sleevePattern: z.enum(SILK_SLEEVE_PATTERNS),
  sleeveAccent: hexColor,
  cap: hexColor,
  capPattern: z.enum(SILK_CAP_PATTERNS),
  capAccent: hexColor,
});

export const stableInputSchema = z.object({
  name: requiredText(2, 80, "Stable name"),
  location: optionalText(120),
  about: optionalText(2_000),
  licenseInfo: optionalText(500),
  silks: silksSchema,
});
export type StableInput = z.infer<typeof stableInputSchema>;

// --- economics inputs ---------------------------------------------------------

export const costProfileSchema = z.object({
  trainingDayRateCents: cents(100_000),
  layupDayRateCents: cents(100_000),
  vetMonthlyCents: cents(5_000_000),
  farrierMonthlyCents: cents(1_000_000),
  transportMonthlyCents: cents(5_000_000),
  suppliesMonthlyCents: cents(1_000_000),
  insuredValueCents: cents(),
  insuranceRateBps: bps(2_500),
  adminMonthlyCents: cents(5_000_000),
  managementMonthlyCents: cents(5_000_000),
  platformMonthlyCents: cents(5_000_000),
  expectedLayupMonthsPerYear: z.number().min(0).max(12),
});

const alsoRanSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }),
  z.object({ kind: z.literal("bps_each"), bps: bps(2_000) }),
  z.object({ kind: z.literal("bps_each_off_top"), bps: bps(500) }),
  z.object({ kind: z.literal("flat_each"), cents: cents(100_000_00) }),
  z.object({ kind: z.literal("split_remainder") }),
]);

export const purseScheduleSchema = z
  .object({
    id: text(60),
    label: text(120),
    placeBps: z.array(bps()).min(1).max(12).readonly(),
    alsoRan: alsoRanSchema,
    note: text(500).optional(),
  })
  .superRefine((schedule, ctx) => {
    // Shown beside the purse split, which is the one field the listing form has for it.
    const problem = purseRuleProblem(schedule);
    if (problem) ctx.addIssue({ code: "custom", path: ["placeBps"], message: problem });
  });

export const raceTermsSchema = z.object({
  jockeyBpsByPosition: z.array(bps(3_000)).max(6).readonly(),
  jockeyMountFeeCents: cents(1_000_000),
  trainerBps: bps(3_000),
  trainerThroughPosition: z.number().int().min(1).max(20).nullable(),
  barnStaffBps: bps(1_000),
  barnStaffThroughPosition: z.number().int().min(1).max(20).nullable(),
  bookkeeperDeductions: z
    .array(z.object({ key: requiredText(1, 40, "Key"), label: requiredText(1, 80, "Label"), bps: bps(1_000) }))
    .max(8)
    .readonly(),
  perStartFees: z
    .array(z.object({ key: requiredText(1, 40, "Key"), label: requiredText(1, 80, "Label"), cents: cents(1_000_000) }))
    .max(8)
    .readonly(),
  managementFeeBps: bps(2_500),
  managementFeeBasis: z.enum(["gross_purse", "net_of_race_costs"]),
}).refine((terms) => purseTakeBps(terms) <= 10_000, {
  message: "Together, the jockey, trainer, barn staff, track and management percentages take more than all of the purse",
  path: ["bookkeeperDeductions"],
});

export const racingAssumptionsSchema = z
  .object({
    startsPerYear: z.number().min(0).max(40),
    averagePurseCents: cents(),
    fieldSize: z.number().int().min(2).max(24),
    finishRatesBps: z.array(z.number().min(0).max(10_000)).max(6).readonly(),
  })
  .refine((a) => a.finishRatesBps.reduce((sum, value) => sum + value, 0) <= 10_000, {
    message: "Finish rates add up to more than 100%",
    path: ["finishRatesBps"],
  });

// --- listings ---------------------------------------------------------------

const currentYear = () => new Date().getUTCFullYear();

export const horseInputSchema = z.object({
  name: requiredText(2, 60, "Horse name"),
  breed: z.enum(keysOf(BREEDS)),
  sex: z.enum(keysOf(HORSE_SEXES)),
  color: optionalText(40),
  foaledYear: z
    .number({ error: "Enter the year foaled" })
    .int()
    .min(1995, "Check the year foaled")
    .refine((year) => year <= currentYear(), "Year foaled cannot be in the future"),
  sire: optionalText(60),
  dam: optionalText(60),
  damSire: optionalText(60),
  registrationNumber: optionalText(40),
  trainerName: requiredText(2, 80, "Trainer"),
  trainerBase: requiredText(2, 120, "Where the horse is stabled"),
  status: z.enum(keysOf(HORSE_STATUSES)),
  story: requiredText(40, 6_000, "A description of at least a few sentences"),
  photoUrl: assetUrl.nullish().transform((value) => value ?? null),
  priorStarts: z.number().int().min(0).max(300),
  priorWins: z.number().int().min(0).max(300),
  priorSeconds: z.number().int().min(0).max(300),
  priorThirds: z.number().int().min(0).max(300),
  priorEarningsCents: cents(),
});
export type HorseInput = z.infer<typeof horseInputSchema>;

export const offeringTermsInputSchema = z.object({
  structure: z.enum(["prepaid", "pay_as_you_go"]),
  valuationCents: positiveCents(),
  valuationBasis: requiredText(20, 2_000, "An explanation of how you arrived at the valuation"),
  acquisitionCostCents: cents().nullable(),
  acquisitionNote: optionalText(500),
  unitsTotal: z
    .number({ error: "Enter the number of shares" })
    .int()
    .min(OFFERING_LIMITS.minUnitsTotal, `Use at least ${OFFERING_LIMITS.minUnitsTotal} shares`)
    .max(OFFERING_LIMITS.maxUnitsTotal, `Use at most ${OFFERING_LIMITS.maxUnitsTotal} shares`),
  unitsRetained: z.number().int().min(0),
  reserveMonths: z.number().int().min(0).max(OFFERING_LIMITS.maxReserveMonths),
  setupCostsCents: cents(),
  minUnitsToClose: z.number().int().min(0),
  maxUnitsPerMember: z.number().int().min(1).nullable(),
  licensedMaxUnitsPerMember: z
    .number()
    .int()
    .min(1)
    .nullish()
    .transform((value) => value ?? null),
  closesOn: isoDate.nullable(),
  saleCarryBps: bps(3_000),
  perks: optionalText(2_000),
  riskNotes: optionalText(4_000),
  jurisdiction: requiredText(2, 40, "Racing jurisdiction"),
});

export const listingInputSchema = z
  .object({
    stableId: z.uuid(),
    /** Who can find the listing. Left out, a new listing is public and an existing one keeps what it had. */
    audience: z.enum(keysOf(AUDIENCES)).optional(),
    horse: horseInputSchema,
    terms: offeringTermsInputSchema,
    costProfile: costProfileSchema,
    raceTerms: raceTermsSchema,
    purseSchedule: purseScheduleSchema,
    racingAssumptions: racingAssumptionsSchema,
  })
  .superRefine((listing, ctx) => {
    const { terms } = listing;
    if (terms.unitsRetained >= terms.unitsTotal) {
      ctx.addIssue({ code: "custom", path: ["terms", "unitsRetained"], message: "You must offer at least one share" });
    }
    const offered = terms.unitsTotal - terms.unitsRetained;
    if (terms.minUnitsToClose > offered) {
      ctx.addIssue({
        code: "custom",
        path: ["terms", "minUnitsToClose"],
        message: "The minimum to close cannot exceed the shares on offer",
      });
    }
    if (terms.maxUnitsPerMember !== null && terms.maxUnitsPerMember > offered) {
      ctx.addIssue({
        code: "custom",
        path: ["terms", "maxUnitsPerMember"],
        message: "The per-member limit cannot exceed the shares on offer",
      });
    }
    if (terms.licensedMaxUnitsPerMember !== null) {
      const path = ["terms", "licensedMaxUnitsPerMember"];
      if (terms.maxUnitsPerMember === null) {
        ctx.addIssue({ code: "custom", path, message: "Set a limit for each member first. Without one, nobody is limited" });
      } else if (terms.licensedMaxUnitsPerMember <= terms.maxUnitsPerMember) {
        ctx.addIssue({ code: "custom", path, message: "Make this more than the limit for each member" });
      } else if (terms.licensedMaxUnitsPerMember > offered) {
        ctx.addIssue({ code: "custom", path, message: "This cannot exceed the shares on offer" });
      }
    }
    const { horse } = listing;
    if (horse.priorWins + horse.priorSeconds + horse.priorThirds > horse.priorStarts) {
      ctx.addIssue({
        code: "custom",
        path: ["horse", "priorStarts"],
        message: "Wins, seconds and thirds add up to more than the number of starts",
      });
    }
    const { finishRatesBps, fieldSize } = listing.racingAssumptions;
    if (finishRatesBps.length > fieldSize) {
      ctx.addIssue({
        code: "custom",
        path: ["racingAssumptions", "fieldSize"],
        message: "Field size is smaller than the number of finish rates",
      });
    } else if (finishRatesBps.length === fieldSize && finishRatesBps.reduce((sum, rate) => sum + rate, 0) !== 10_000) {
      ctx.addIssue({
        code: "custom",
        path: ["racingAssumptions", "finishRatesBps"],
        message: "With a rate for every starter, the rates must add up to 100%",
      });
    }
  });
export type ListingInput = z.infer<typeof listingInputSchema>;

/** Day-to-day facts about the horse the manager keeps current after listing. */
export const horseCareInputSchema = z.object({
  status: z.enum(["unraced", "in_training", "racing", "layup"]),
  trainerName: requiredText(2, 80, "Trainer"),
  trainerBase: requiredText(2, 120, "Where the horse is stabled"),
  photoUrl: assetUrl.nullish().transform((value) => value ?? null),
});
export type HorseCareInput = z.infer<typeof horseCareInputSchema>;

export const documentInputSchema = z.object({
  kind: z.enum(keysOf(DOCUMENT_KINDS)),
  title: requiredText(2, 120, "Title"),
  url: assetUrl,
  visibility: z.enum(["public", "owners"]),
});
export type DocumentInput = z.infer<typeof documentInputSchema>;

export const reviewDecisionSchema = z
  .object({
    decision: z.enum(["approve", "request_changes"]),
    notes: optionalText(4_000),
    securitiesPath: z.enum(keysOf(SECURITIES_PATHS)).optional(),
    investorEligibility: z.enum(keysOf(INVESTOR_ELIGIBILITY)).optional(),
    licensingThresholdBps: bps().nullable().optional(),
    placementFeeBps: bps(OFFERING_LIMITS.maxPlacementFeeBps).optional(),
    /** Change who can find the listing. Left out, it stays as the stable set it. */
    audience: z.enum(keysOf(AUDIENCES)).optional(),
  })
  .superRefine((review, ctx) => {
    if (review.decision === "approve" && (!review.securitiesPath || review.securitiesPath === "undetermined")) {
      ctx.addIssue({
        code: "custom",
        path: ["securitiesPath"],
        message: "Choose how this offering is being made before approving it",
      });
    }
    if (
      review.decision === "approve" &&
      review.audience === "public" &&
      review.securitiesPath &&
      PATHS_WITHOUT_ADVERTISING.includes(review.securitiesPath)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["audience"],
        message: "An offering on this route may not be advertised, so its listing has to be by invitation",
      });
    }
    if (review.decision === "request_changes" && !review.notes) {
      ctx.addIssue({ code: "custom", path: ["notes"], message: "Tell the stable what needs to change" });
    }
  });
export type ReviewDecisionInput = z.infer<typeof reviewDecisionSchema>;

// --- owning shares ------------------------------------------------------------

export const subscriptionInputSchema = z.object({
  units: z.number({ error: "Enter the number of shares" }).int().min(1, "Reserve at least one share").max(100_000),
  /** How the member works with the horse, if they do. Left out or null: they do not. */
  insiderRole: z
    .enum(keysOf(INSIDER_ROLES))
    .nullish()
    .transform((value) => value ?? null),
  acknowledgements: z
    .array(z.string())
    .refine((accepted) => RISK_ACKNOWLEDGEMENT_KEYS.every((key) => accepted.includes(key)), {
      message: "Please confirm each statement before reserving",
    }),
});
export type SubscriptionInput = z.infer<typeof subscriptionInputSchema>;

export const PAYMENT_METHODS = {
  wire: "Wire transfer",
  ach: "ACH / bank transfer",
  check: "Cheque",
  card: "Card",
  other: "Other",
} as const;
export type PaymentMethod = keyof typeof PAYMENT_METHODS;

export const paymentReferenceSchema = z.object({
  paymentMethod: z.enum(keysOf(PAYMENT_METHODS)),
  paymentReference: optionalText(120),
});
export type PaymentReferenceInput = z.infer<typeof paymentReferenceSchema>;

export const cancelReasonSchema = z.object({
  reason: optionalText(300),
});

/** Mark one owner's distribution payment as sent, or all outstanding ones when `lineId` is omitted. */
export const distributionPaymentSchema = paymentReferenceSchema.extend({
  lineId: z.uuid().nullish().transform((value) => value ?? null),
});
export type DistributionPaymentInput = z.infer<typeof distributionPaymentSchema>;

/** Settle one owner's part of a capital call. */
export const callLineActionSchema = z.discriminatedUnion("action", [
  paymentReferenceSchema.extend({ action: z.literal("paid") }),
  z.object({ action: z.literal("waived") }),
]);
export type CallLineActionInput = z.infer<typeof callLineActionSchema>;

// --- running the horse ----------------------------------------------------------

export const ledgerEntryInputSchema = z.object({
  entryDate: isoDate,
  category: z.enum(MANUAL_LEDGER_CATEGORIES as [LedgerCategory, ...LedgerCategory[]]),
  amountCents: positiveCents(),
  memo: requiredText(3, 300, "A description"),
  payee: optionalText(120),
  documentUrl: assetUrl.nullish().transform((value) => value ?? null),
});
export type LedgerEntryInput = z.infer<typeof ledgerEntryInputSchema>;

const settlementLineSchema = z.object({
  key: requiredText(1, 60, "Key"),
  category: z.enum(LEDGER_CATEGORY_KEYS as [LedgerCategory, ...LedgerCategory[]]),
  label: requiredText(1, 120, "Label"),
  /** Positive magnitude of the deduction. */
  amountCents: cents(),
});

export const raceResultInputSchema = z
  .object({
    raceDate: isoDate,
    track: requiredText(2, 80, "Track"),
    raceName: optionalText(160),
    raceClass: z.enum(keysOf(RACE_CLASSES)),
    surface: z.enum(keysOf(SURFACES)).nullable(),
    distance: optionalText(40),
    purseCents: cents(),
    fieldSize: z.number({ error: "Enter the number of starters" }).int().min(1).max(30),
    finishPosition: z.number().int().min(1).max(30).nullable(),
    deadHeatCount: z.number().int().min(1).max(6).default(1),
    jockeyName: optionalText(80),
    /** In a claiming race, the price the horse ran for. The value on the books counts the horse at it. */
    claimingPriceCents: positiveCents()
      .nullish()
      .transform((value) => value ?? null),
    /** Gross purse actually credited. Omit to use the schedule estimate. */
    grossPurseCents: cents().nullish(),
    /** Deductions as they appear on the bookkeeper statement. Omit to use the offering's terms. */
    deductions: z.array(settlementLineSchema).max(20).optional(),
    notes: optionalText(2_000),
  })
  .superRefine((race, ctx) => {
    if (race.finishPosition !== null && race.finishPosition > race.fieldSize) {
      ctx.addIssue({ code: "custom", path: ["finishPosition"], message: "Finish cannot be worse than the field size" });
    }
    if (race.claimingPriceCents !== null && !(CLAIMING_RACE_CLASSES as readonly string[]).includes(race.raceClass)) {
      ctx.addIssue({ code: "custom", path: ["claimingPriceCents"], message: "Only a claiming race has a claiming price" });
    }
  });
export type RaceResultInput = z.infer<typeof raceResultInputSchema>;

export const distributionInputSchema = z.object({
  declaredOn: isoDate,
  totalCents: positiveCents(),
  memo: requiredText(3, 300, "A note for owners"),
  kind: z.enum(["earnings", "final"]),
});
export type DistributionInput = z.infer<typeof distributionInputSchema>;

export const capitalCallInputSchema = z
  .object({
    calledOn: isoDate,
    dueOn: isoDate,
    totalCents: positiveCents(),
    purpose: requiredText(3, 300, "What the money is for"),
  })
  .refine((call) => call.dueOn >= call.calledOn, { message: "Due date cannot be before the call date", path: ["dueOn"] });
export type CapitalCallInput = z.infer<typeof capitalCallInputSchema>;

export const updateInputSchema = z
  .object({
    kind: z.enum(keysOf(UPDATE_KINDS)),
    title: requiredText(3, 140, "A headline"),
    body: requiredText(10, 6_000, "The update"),
    visibility: z.enum(["public", "owners"]),
  })
  .superRefine((update, ctx) => {
    if (update.visibility === "owners" && !canBeOwnersOnly(update.kind)) {
      ctx.addIssue({
        code: "custom",
        path: ["visibility"],
        message:
          "News about the horse goes to everyone at the same moment. Only a note for owners, such as a visit or a meeting, can be kept to owners.",
      });
    }
    if (update.visibility === "public" && canBeOwnersOnly(update.kind)) {
      ctx.addIssue({
        code: "custom",
        path: ["kind"],
        message: "A note for owners stays with the owners. To tell everyone, choose another kind of news.",
      });
    }
  });
export type UpdateInput = z.infer<typeof updateInputSchema>;

// --- owners' race votes ------------------------------------------------------------

export const raceOptionInputSchema = z
  .object({
    raceDate: isoDate,
    track: requiredText(2, 80, "Track"),
    raceNumber: z
      .number({ error: "Enter the race number" })
      .int()
      .min(1, "Race numbers start at 1")
      .max(20, "Race numbers stop at 20")
      .nullish()
      .transform((value) => value ?? null),
    raceName: optionalText(160),
    raceClass: z.enum(keysOf(RACE_CLASSES)),
    surface: z.enum(keysOf(SURFACES)),
    distance: requiredText(2, 40, "Distance"),
    purseCents: positiveCents(),
    claimingPriceCents: positiveCents()
      .nullish()
      .transform((value) => value ?? null),
    conditions: optionalText(600),
  })
  .superRefine((option, ctx) => {
    const rule = claimRule(option.raceClass);
    if (rule === "required" && option.claimingPriceCents === null) {
      ctx.addIssue({ code: "custom", path: ["claimingPriceCents"], message: "Enter the claiming price: owners need to see it" });
    }
    if (rule === "none" && option.claimingPriceCents !== null) {
      ctx.addIssue({ code: "custom", path: ["claimingPriceCents"], message: "A horse cannot be claimed in this kind of race" });
    }
  });
export type RaceOptionInput = z.infer<typeof raceOptionInputSchema>;

/** The same race twice: same day and track, and the same race number, or the same race if there is no number. */
const raceKey = (option: RaceOptionInput) =>
  [
    option.raceDate,
    option.track.toLowerCase(),
    option.raceNumber ?? `${option.raceClass}|${option.distance.toLowerCase()}|${option.surface}|${option.purseCents}`,
  ].join("|");

export const raceVoteInputSchema = z
  .object({
    options: z
      .array(raceOptionInputSchema)
      .min(RACE_VOTE_LIMITS.minOptions, `List at least ${RACE_VOTE_LIMITS.minOptions} races`)
      .max(RACE_VOTE_LIMITS.maxOptions, `List at most ${RACE_VOTE_LIMITS.maxOptions} races`),
    /** Index into `options` of the race the trainer recommends. It wins a tie, and stands if nobody votes. */
    trainerPick: z.number({ error: "Mark the trainer's pick" }).int().min(0),
    closesAt: z.iso.datetime({ offset: true, error: "Pick when the vote closes" }),
    note: optionalText(2_000),
    /** The stable confirms the horse is eligible for every race on the list and fit to run in it. */
    eligibleAndFit: z.literal(true, { error: "Confirm the horse is eligible for each race and fit to run" }),
  })
  .superRefine((vote, ctx) => {
    if (vote.trainerPick >= vote.options.length) {
      ctx.addIssue({ code: "custom", path: ["trainerPick"], message: "Mark one of the races as the trainer's pick" });
    }
    const seen = new Set<string>();
    vote.options.forEach((option, index) => {
      const key = raceKey(option);
      if (seen.has(key)) ctx.addIssue({ code: "custom", path: ["options", index], message: "This race is on the list twice" });
      seen.add(key);
    });
  });
export type RaceVoteInput = z.infer<typeof raceVoteInputSchema>;

export const raceBallotInputSchema = z.object({
  optionId: z.uuid({ error: "Pick one of the races" }),
});
export type RaceBallotInput = z.infer<typeof raceBallotInputSchema>;

/** Calling off an open vote, or keeping the horse out of the race owners chose. The reason is posted for everyone. */
export const raceVoteStopSchema = z.object({
  reason: requiredText(10, 2_000, "The reason"),
});
export type RaceVoteStopInput = z.infer<typeof raceVoteStopSchema>;

export const windUpInputSchema = z.object({
  reason: z.enum(keysOf(WIND_UP_REASONS)),
  note: requiredText(10, 2_000, "An explanation for owners"),
  effectiveOn: isoDate,
});
export type WindUpInput = z.infer<typeof windUpInputSchema>;

// --- owner's licences -------------------------------------------------------------

export const licenceProgressSchema = z.object({
  stepsDone: z.array(z.string().max(40)).max(12),
  helpRequested: z.boolean(),
});
export type LicenceProgressInput = z.infer<typeof licenceProgressSchema>;

export const licenceSubmissionSchema = z.object({
  licenceNumber: requiredText(2, 40, "The licence or registration number"),
  expiresOn: isoDate.nullish().transform((value) => value ?? null),
});
export type LicenceSubmissionInput = z.infer<typeof licenceSubmissionSchema>;

export const licenceDecisionSchema = z
  .object({
    decision: z.enum(["verify", "reject"]),
    note: optionalText(500),
    // The number and expiry staff looked at. The decision stands only if the
    // member has not changed them since.
    licenceNumber: z.string().max(100).nullable(),
    expiresOn: z.string().max(10).nullable(),
  })
  .superRefine((decision, ctx) => {
    if (decision.decision === "reject" && !decision.note) {
      ctx.addIssue({ code: "custom", path: ["note"], message: "Tell the member what is wrong" });
    }
  });
export type LicenceDecisionInput = z.infer<typeof licenceDecisionSchema>;

// --- admin ----------------------------------------------------------------------

export const adminUserUpdateSchema = z.object({
  kycStatus: z.enum(keysOf(KYC_STATUSES)).optional(),
  accreditationStatus: z.enum(keysOf(ACCREDITATION_STATUSES)).optional(),
});

export const stableVerificationSchema = z
  .object({
    verificationStatus: z.enum(["unverified", "pending", "verified"]),
    // What staff looked at. Verifying stands only if the stable has not changed
    // its name or licence details since.
    name: z.string().max(200).optional(),
    licenseInfo: z.string().max(2000).nullable().optional(),
  })
  .superRefine((input, ctx) => {
    if (input.verificationStatus === "verified" && (input.name === undefined || input.licenseInfo === undefined)) {
      ctx.addIssue({ code: "custom", path: ["name"], message: "Send the name and licence details you checked" });
    }
  });
export type StableVerificationInput = z.infer<typeof stableVerificationSchema>;

// --- shares in a stable ---------------------------------------------------------

const wholeShares = (what: string) => z.number({ error: what }).int("Use a whole number").min(0, "Cannot be negative");

export const stableFundInputSchema = z
  .object({
    unitsTotal: wholeShares("Enter the number of shares")
      .min(STABLE_SHARE_LIMITS.minUnits, `Make at least ${STABLE_SHARE_LIMITS.minUnits} shares`)
      .max(STABLE_SHARE_LIMITS.maxUnits, "That is too many shares"),
    unitsRetained: wholeShares("Enter how many shares the stable keeps"),
    unitPriceCents: positiveCents(),
    feeBps: bps(STABLE_SHARE_LIMITS.maxFeeBps),
    priceBasis: requiredText(20, 2_000, "How you set the price"),
    useOfMoney: requiredText(20, 2_000, "What the money is for"),
    minUnitsToClose: wholeShares("Enter the fewest shares that must sell"),
    maxUnitsPerMember: z.number({ error: "Enter a number" }).int("Use a whole number").min(1, "Allow at least one share").nullable(),
    closesOn: isoDate.nullable(),
    riskNotes: optionalText(4_000),
  })
  .superRefine((input, ctx) => {
    if (input.unitsRetained >= input.unitsTotal) {
      ctx.addIssue({ code: "custom", path: ["unitsRetained"], message: "Keep fewer shares than there are in total" });
      return;
    }
    const offered = input.unitsTotal - input.unitsRetained;
    if (input.minUnitsToClose > offered) {
      ctx.addIssue({ code: "custom", path: ["minUnitsToClose"], message: `Cannot be more than the ${offered} shares offered` });
    }
    if (input.maxUnitsPerMember !== null && input.maxUnitsPerMember > offered) {
      ctx.addIssue({ code: "custom", path: ["maxUnitsPerMember"], message: `Cannot be more than the ${offered} shares offered` });
    }
    if (offered * input.unitPriceCents > MAX_CENTS) {
      ctx.addIssue({ code: "custom", path: ["unitPriceCents"], message: "The amount raised would be too large" });
    }
  });
export type StableFundInput = z.infer<typeof stableFundInputSchema>;

export const stableFundReviewSchema = z
  .object({
    decision: z.enum(["approve", "request_changes"]),
    notes: optionalText(4_000),
    securitiesPath: z.enum(keysOf(SECURITIES_PATHS)).optional(),
    investorEligibility: z.enum(keysOf(INVESTOR_ELIGIBILITY)).optional(),
    /** Left out, the stable's own limit stands. */
    maxUnitsPerMember: z.number().int("Use a whole number").min(1, "Allow at least one share").nullable().optional(),
  })
  .superRefine((review, ctx) => {
    if (review.decision === "approve" && (!review.securitiesPath || review.securitiesPath === "undetermined")) {
      ctx.addIssue({ code: "custom", path: ["securitiesPath"], message: "Choose how these shares are being offered before approving" });
    }
    if (review.decision === "request_changes" && !review.notes) {
      ctx.addIssue({ code: "custom", path: ["notes"], message: "Tell the stable what needs to change" });
    }
  });
export type StableFundReviewInput = z.infer<typeof stableFundReviewSchema>;

export const stableShareReservationSchema = z.object({
  units: z
    .number({ error: "Enter the number of shares" })
    .int("Use a whole number")
    .min(1, "Reserve at least one share")
    .max(STABLE_SHARE_LIMITS.maxUnits, "That is more shares than there are"),
  acknowledgements: z
    .array(z.string())
    .refine((accepted) => STABLE_SHARE_ACKNOWLEDGEMENT_KEYS.every((key) => accepted.includes(key)), {
      message: "Please confirm each statement before reserving",
    }),
});
export type StableShareReservationInput = z.infer<typeof stableShareReservationSchema>;

export const stableAccountEntryInputSchema = z.object({
  entryDate: isoDate,
  category: z.enum(MANUAL_STABLE_ACCOUNT_CATEGORIES),
  amountCents: positiveCents(),
  memo: requiredText(3, 300, "A description"),
});
export type StableAccountEntryInput = z.infer<typeof stableAccountEntryInputSchema>;

export const stableFeeInputSchema = z.object({
  month: z.string({ error: "Pick a month" }).refine(isFeeMonth, "Pick a month"),
});
export type StableFeeInput = z.infer<typeof stableFeeInputSchema>;

export const stablePayoutInputSchema = z.object({
  declaredOn: isoDate,
  totalCents: positiveCents(),
  memo: requiredText(3, 300, "A note for owners"),
});
export type StablePayoutInput = z.infer<typeof stablePayoutInputSchema>;

// --- the practice market ------------------------------------------------------------

/** The most a share may be offered or bid at: $1,000,000. */
export const MAX_SHARE_PRICE_CENTS = 100_000_000;

export const orderInputSchema = z
  .object({
    side: z.enum(["buy", "sell"]),
    /** Limit (the default) or market: see ORDER_TYPES in market.ts. */
    type: z.enum(["limit", "market"]).optional(),
    units: z
      .number({ error: "Enter how many shares" })
      .int("Shares are whole numbers")
      .min(1, "At least one share")
      .max(1_000_000, "More shares than any horse has"),
    /** The worst price a share the member will take. A market order has none: the server sets its band. */
    limitPriceCents: positiveCents(MAX_SHARE_PRICE_CENTS).optional(),
    /** A buyer says whether they work with the horse, as at a reservation. Null means they do not. */
    insiderRole: z.enum(keysOf(INSIDER_ROLES)).nullable().optional(),
  })
  .superRefine((order, ctx) => {
    if (order.side === "buy" && order.insiderRole === undefined) {
      ctx.addIssue({ code: "custom", path: ["insiderRole"], message: "Say whether you work with this horse" });
    }
    if (order.type !== "market" && order.limitPriceCents === undefined) {
      ctx.addIssue({ code: "custom", path: ["limitPriceCents"], message: "Enter a price" });
    }
  });
export type OrderInput = z.infer<typeof orderInputSchema>;

/** A stable pausing trading because news is coming; the note is public. */
export const marketPauseInputSchema = z.object({
  note: requiredText(10, 500, "What is coming"),
});
export type MarketPauseInput = z.infer<typeof marketPauseInputSchema>;

// --- programs acting for a member ---------------------------------------------------

/**
 * What a program signed in as a member may do. Every key and every connected
 * app can read; trading is the member's choice for each one.
 */
export const API_KEY_SCOPES = {
  read: "See your shares and your orders",
  trade: "Place and cancel practice orders for you",
} as const;
export type ApiKeyScope = keyof typeof API_KEY_SCOPES;

export const apiKeyInputSchema = z.object({
  name: requiredText(2, 60, "A name for the key"),
  /** Let the key place and cancel orders, as well as read. */
  trade: z.boolean({ error: "Say whether the key may trade" }),
});
export type ApiKeyInput = z.infer<typeof apiKeyInputSchema>;

/** A member's answer to a program asking for access through OAuth. */
export const oauthApprovalSchema = z.object({
  trade: z.boolean({ error: "Say whether the program may trade" }),
});
export type OAuthApproval = z.infer<typeof oauthApprovalSchema>;
