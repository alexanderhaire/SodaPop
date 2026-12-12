/**
 * Domain vocabulary: the fixed lists the API validates against and the UI
 * shows labels for.
 */

export const BREEDS = {
  thoroughbred: "Thoroughbred",
  standardbred: "Standardbred",
  quarter_horse: "Quarter Horse",
} as const;
export type Breed = keyof typeof BREEDS;

export const HORSE_SEXES = {
  colt: "Colt",
  filly: "Filly",
  gelding: "Gelding",
  mare: "Mare",
  horse: "Horse",
  ridgling: "Ridgling",
} as const;
export type HorseSex = keyof typeof HORSE_SEXES;

export const HORSE_STATUSES = {
  unraced: "Unraced",
  in_training: "In training",
  racing: "Racing",
  layup: "Resting / lay-up",
  retired: "Retired",
  sold: "Sold",
  claimed: "Claimed",
  deceased: "Deceased",
} as const;
export type HorseStatus = keyof typeof HORSE_STATUSES;

export const RACE_CLASSES = {
  maiden_special_weight: "Maiden special weight",
  maiden_claiming: "Maiden claiming",
  claiming: "Claiming",
  starter_allowance: "Starter allowance",
  allowance: "Allowance",
  allowance_optional_claiming: "Allowance optional claiming",
  stakes: "Stakes",
  graded_stakes: "Graded stakes",
  other: "Other",
} as const;
export type RaceClass = keyof typeof RACE_CLASSES;

/** Races in which the horse runs for a price: anyone with a licence may claim it for that sum. */
export const CLAIMING_RACE_CLASSES = ["maiden_claiming", "claiming", "allowance_optional_claiming"] as const satisfies readonly RaceClass[];

export const SURFACES = {
  dirt: "Dirt",
  turf: "Turf",
  synthetic: "Synthetic",
} as const;
export type Surface = keyof typeof SURFACES;

/**
 * Offering lifecycle.
 *   draft → in_review → (changes_requested → in_review) → live → active → wound_up
 * `live` means shares can be reserved. `active` means the offering has closed
 * and the horse is being run for its owners. `withdrawn` ends a listing that
 * never closed.
 */
export const OFFERING_STATUSES = {
  draft: "Draft",
  in_review: "In review",
  changes_requested: "Changes requested",
  live: "Open for reservations",
  active: "Closed – racing",
  wound_up: "Wound up",
  withdrawn: "Withdrawn",
} as const;
export type OfferingStatus = keyof typeof OFFERING_STATUSES;

export const SUBSCRIPTION_STATUSES = {
  reserved: "Reserved – awaiting funds",
  funded: "Funded",
  cancelled: "Cancelled",
  refunded: "Refunded",
} as const;
export type SubscriptionStatus = keyof typeof SUBSCRIPTION_STATUSES;

export const WIND_UP_REASONS = {
  sold: "Horse sold",
  claimed: "Horse claimed",
  retired: "Horse retired",
  deceased: "Horse died",
  other: "Other",
} as const;
export type WindUpReason = keyof typeof WIND_UP_REASONS;

/**
 * How the offering is being made under securities law. Set by SodaPop at
 * review, on advice of counsel – a listing cannot go live while this is
 * `undetermined`.
 */
export const SECURITIES_PATHS = {
  undetermined: "Not yet determined",
  reg_cf: "Regulation Crowdfunding",
  reg_a: "Regulation A (Tier 2)",
  reg_d_506c: "Regulation D, Rule 506(c)",
  reg_d_506b: "Regulation D, Rule 506(b)",
  registered: "Registered offering",
  not_a_security: "Structured so that it is not a security",
  outside_us: "Offered outside the United States",
} as const;
export type SecuritiesPath = keyof typeof SECURITIES_PATHS;

/**
 * Who can find a listing. A listing "by invitation" is left off the public
 * pages; people reach it through a link the stable sends them, and only they
 * can reserve shares. It is how a stable brings in partners it already knows,
 * and the only way an offering that may not be advertised (Rule 506(b)) can
 * be listed at all.
 */
export const AUDIENCES = {
  public: "On the public list",
  invited: "By invitation only",
} as const;
export type Audience = keyof typeof AUDIENCES;

/** Securities routes that forbid advertising, so the listing must be by invitation. */
export const PATHS_WITHOUT_ADVERTISING: readonly SecuritiesPath[] = ["reg_d_506b"];

export const INVESTOR_ELIGIBILITY = {
  all: "Open to all members",
  accredited_only: "Accredited investors only",
} as const;
export type InvestorEligibility = keyof typeof INVESTOR_ELIGIBILITY;

export const KYC_STATUSES = {
  not_started: "Not started",
  pending: "In review",
  verified: "Verified",
  rejected: "Could not verify",
} as const;
export type KycStatus = keyof typeof KYC_STATUSES;

export const ACCREDITATION_STATUSES = {
  not_provided: "Not provided",
  self_certified: "Self-certified",
  verified: "Verified",
} as const;
export type AccreditationStatus = keyof typeof ACCREDITATION_STATUSES;

export const UPDATE_KINDS = {
  general: "News",
  training: "Training",
  race_entry: "Race entry",
  race_result: "Race result",
  health: "Health",
  financial: "Financial",
  owners_note: "For owners",
} as const;
export type UpdateKind = keyof typeof UPDATE_KINDS;

/**
 * News that could change what a share is worth goes to everyone at the same
 * moment, owners or not. Only a note for owners (a visit, a meeting,
 * paperwork) can be kept to owners.
 */
export const canBeOwnersOnly = (kind: UpdateKind): boolean => kind === "owners_note";

/** How a member who reserves shares works with the horse, if they do. Their holding is then shown as an insider's. */
export const INSIDER_ROLES = {
  trainer: "I train the horse, or work for its trainer",
  stable_staff: "I work for the stable that manages it",
  vet: "I am the horse's vet",
  rider: "I ride the horse or book its rides",
  other: "I work with the horse some other way",
} as const;
export type InsiderRole = keyof typeof INSIDER_ROLES;

/** The same roles, as the horse's page names them. Members are never named. */
export const INSIDER_LABELS: Record<InsiderRole, string> = {
  trainer: "Its trainer and the trainer's staff",
  stable_staff: "The stable's staff",
  vet: "Its vet",
  rider: "Its riders and their agents",
  other: "Others who work with the horse",
};

export const DOCUMENT_KINDS = {
  registration: "Registration papers",
  bill_of_sale: "Bill of sale / proof of ownership",
  vet_exam: "Veterinary examination",
  insurance: "Insurance binder",
  trainer_agreement: "Training agreement",
  operating_agreement: "Co-ownership / operating agreement",
  offering_document: "Offering document",
  other: "Other",
} as const;
export type DocumentKind = keyof typeof DOCUMENT_KINDS;

/**
 * The statements a member must accept before reserving shares. Versioned so
 * the acknowledgement stored with each reservation says exactly what was
 * agreed to.
 */
export const RISK_ACKNOWLEDGEMENT_VERSION = "2026-12-11";
export const RISK_ACKNOWLEDGEMENTS = [
  {
    key: "can_lose_all",
    text: "I can lose everything I put in. Most racehorses earn less in purses than they cost to keep.",
    plain: "You can lose everything you put in. Most racehorses earn less in purses than they cost to keep.",
  },
  {
    key: "illiquid",
    text: "I may not be able to sell or transfer my shares, and there is no market for them. Any practice market here trades sample shares and moves no money.",
    plain: "You may not be able to sell or transfer your shares, and there is no market for them. Any practice market here trades sample shares and moves no money.",
  },
  {
    key: "horse_risk",
    text: "Horses get injured, fall ill, can be claimed away in a claiming race, and may never race or win.",
    plain: "Horses get injured, fall ill, can be claimed away in a claiming race, and may never race or win.",
  },
  {
    key: "manager_decides",
    text: "The managing owner makes the training, veterinary and sale decisions and decides when the horse is fit to run. At most, owners vote between races it puts forward.",
    plain: "The managing owner makes the training, veterinary and sale decisions and decides when the horse is fit to run. At most, owners vote between races it puts forward.",
  },
  {
    key: "more_money",
    text: "If the reserve runs out, owners can be asked for more money or the horse may be sold.",
    plain: "If the reserve runs out, owners can be asked for more money or the horse may be sold.",
  },
  {
    key: "not_advice",
    text: "Figures on this page are illustrations and estimates, not promises or advice. I have read the offering terms.",
    plain: "Figures on this site are illustrations and estimates, not promises or advice. The offering terms are what count.",
  },
] as const;
export const RISK_ACKNOWLEDGEMENT_KEYS = RISK_ACKNOWLEDGEMENTS.map((a) => a.key);
