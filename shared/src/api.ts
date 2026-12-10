/**
 * Shapes of what the API returns. The server builds these; the web app
 * consumes them. Dates are ISO strings; money is integer cents.
 */

import type { CostProfile } from "./costs.ts";
import type {
  AccreditationStatus,
  Audience,
  Breed,
  DocumentKind,
  HorseSex,
  HorseStatus,
  InsiderRole,
  InvestorEligibility,
  KycStatus,
  OfferingStatus,
  RaceClass,
  SecuritiesPath,
  SubscriptionStatus,
  Surface,
  UpdateKind,
  WindUpReason,
} from "./domain.ts";
import type { LedgerCategory } from "./ledger.ts";
import type { LicenceStatus, LicensingAuthorityId } from "./licensing.ts";
import type { ClosingStatement, DealStructure } from "./offering.ts";
import type { RacingAssumptions } from "./projection.ts";
import type { PurseSchedule } from "./purse.ts";
import type { RaceVoteDecision, RaceVoteStatus } from "./raceVotes.ts";
import type { RaceTerms } from "./settlement.ts";
import type { Silks } from "./silks.ts";
import type { StableAccountCategory, StableFundClosing, StableFundStatus } from "./stableShares.ts";

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    /** Field path → message, for validation errors. */
    fields?: Record<string, string>;
  };
}

export interface UserDto {
  id: string;
  email: string;
  fullName: string;
  role: "member" | "admin";
  country: string | null;
  region: string | null;
  phone: string | null;
  kycStatus: KycStatus;
  accreditationStatus: AccreditationStatus;
  createdAt: string;
}

export interface SessionDto {
  user: UserDto | null;
  /** True when the signed-in user manages at least one stable. */
  managesStable: boolean;
  platform: PlatformInfoDto;
}

export interface PlatformInfoDto {
  /** True when the database holds seeded sample data rather than real offerings. */
  demoMode: boolean;
  /** Sample accounts a visitor can try while the site shows sample data. */
  demoLogins: { email: string; label: string }[];
  /** Their shared password. Sent in development only; null when it was set privately. */
  demoPassword: string | null;
  placementFeeBps: number;
  servicingFeeMonthlyCents: number;
  /** Whether a member's identity must be verified before the stable may record their payment. */
  requireKycToFund: boolean;
  /** The time zone SodaPop's calendar days are in, such as America/New_York. */
  timeZone: string;
}

export interface StableDto {
  id: string;
  slug: string;
  name: string;
  location: string | null;
  about: string | null;
  licenseInfo: string | null;
  silks: Silks;
  verificationStatus: "unverified" | "pending" | "verified";
  createdAt: string;
}

export interface HorseRecordDto {
  starts: number;
  wins: number;
  seconds: number;
  thirds: number;
  earningsCents: number;
}

export interface HorseDto {
  id: string;
  slug: string;
  name: string;
  breed: Breed;
  sex: HorseSex;
  color: string | null;
  foaledYear: number;
  sire: string | null;
  dam: string | null;
  damSire: string | null;
  registrationNumber: string | null;
  trainerName: string;
  trainerBase: string;
  status: HorseStatus;
  story: string;
  photoUrl: string | null;
  /** Career record: what the stable declared before listing plus results recorded here. */
  record: HorseRecordDto;
  /** The record declared at listing, before any result recorded on SodaPop. */
  priorRecord: HorseRecordDto;
}

export interface OfferingTermsDto {
  structure: DealStructure;
  valuationCents: number;
  valuationBasis: string;
  acquisitionCostCents: number | null;
  acquisitionNote: string | null;
  unitsTotal: number;
  unitsRetained: number;
  reserveMonths: number;
  monthlyCostCents: number;
  setupCostsCents: number;
  placementFeeBps: number;
  minUnitsToClose: number;
  maxUnitsPerMember: number | null;
  /**
   * The most shares a member may hold once SodaPop has checked the licences the
   * horse needs (see licencesNeededFor). Null: licensed members have the same
   * limit as everyone else.
   */
  licensedMaxUnitsPerMember: number | null;
  closesOn: string | null;
  saleCarryBps: number;
  perks: string | null;
  riskNotes: string | null;
  jurisdiction: string;
}

export interface OfferingComplianceDto {
  /** Whether the listing is on the public pages or reached only through the stable's invitation link. */
  audience: Audience;
  securitiesPath: SecuritiesPath;
  investorEligibility: InvestorEligibility;
  /** Ownership share (bps) at which the racing regulator requires an owner's licence. */
  licensingThresholdBps: number | null;
}

export interface OfferingProgressDto {
  unitsOffered: number;
  unitsReserved: number;
  unitsFunded: number;
  unitsAvailable: number;
  ownersCount: number;
}

export interface OfferingSummaryDto {
  id: string;
  status: OfferingStatus;
  horse: HorseDto;
  stable: StableDto;
  structure: DealStructure;
  unitPriceCents: number;
  unitsTotal: number;
  valuationCents: number;
  monthlyCostCents: number;
  reserveMonths: number;
  closesOn: string | null;
  progress: OfferingProgressDto;
  compliance: OfferingComplianceDto;
  wentLiveAt: string | null;
  closedAt: string | null;
}

export interface DocumentDto {
  id: string;
  kind: DocumentKind;
  title: string;
  url: string;
  visibility: "public" | "owners";
  createdAt: string;
}

export interface UpdateDto {
  id: string;
  kind: UpdateKind;
  title: string;
  body: string;
  visibility: "public" | "owners";
  authorName: string;
  createdAt: string;
}

export interface SettlementLineDto {
  key: string;
  category: LedgerCategory;
  label: string;
  /** Signed: deductions are negative. */
  amountCents: number;
}

export interface RaceVoteOptionDto {
  id: string;
  raceDate: string;
  track: string;
  raceNumber: number | null;
  raceName: string | null;
  raceClass: RaceClass;
  surface: Surface;
  distance: string;
  purseCents: number;
  /** Anyone licensed to claim can buy the horse for this price in this race. Null: it cannot be claimed here. */
  claimingPriceCents: number | null;
  conditions: string | null;
  isTrainerPick: boolean;
  /** Shares voted for this race. Null until the vote closes: nobody sees the count before then. */
  units: number | null;
}

/** Owners choosing the horse's next race from the stable's shortlist. */
export interface RaceVoteDto {
  id: string;
  status: RaceVoteStatus;
  openedAt: string;
  closesAt: string;
  /** When the count was made and posted. */
  closedAt: string | null;
  /** The stable's note to owners, such as why the trainer picked a race. */
  note: string | null;
  options: RaceVoteOptionDto[];
  /** Owners' shares when the vote opened, and how many people held them. The stable's own shares do not vote. */
  sharesEligible: number;
  peopleEligible: number;
  sharesVoted: number;
  peopleVoted: number;
  /** Null until the vote closes. */
  result: { optionId: string; decidedBy: RaceVoteDecision } | null;
  /** The stable called the vote off, or kept the horse out of the race owners chose, and said why in public. */
  stopped: { reason: string; at: string } | null;
  /** The viewer's own vote. Null unless the viewer held shares when the vote opened. */
  ballot: { units: number; optionId: string | null } | null;
}

export interface RaceDto {
  id: string;
  raceDate: string;
  track: string;
  raceName: string | null;
  raceClass: RaceClass;
  surface: Surface | null;
  distance: string | null;
  purseCents: number;
  fieldSize: number;
  finishPosition: number | null;
  deadHeatCount: number;
  jockeyName: string | null;
  grossPurseCents: number;
  deductionsCents: number;
  netCents: number;
  /** Line-by-line deductions. Only sent to owners and managers. */
  deductions: SettlementLineDto[] | null;
  notes: string | null;
}

export interface ViewerDto {
  signedIn: boolean;
  canManage: boolean;
  isAdmin: boolean;
  /** For a listing by invitation: this viewer came through the stable's link, now or earlier. */
  invited: boolean;
  unitsOwned: number;
  unitsReserved: number;
  /** The most shares this viewer may hold in the horse, counting their licences. Null: no limit per member. */
  maxUnits: number | null;
  /** SodaPop has checked every licence this horse needs for this viewer, and none has expired. */
  hasLicences: boolean;
  /** What the viewer owns of this horse through shares in its stable. Null when they own none. */
  throughStable: ViewerThroughStableDto | null;
}

export interface ViewerThroughStableDto {
  stableName: string;
  stableSlug: string;
  /** Shares of the stable the viewer holds or has reserved. */
  stableUnits: number;
  /** The same as this many of the horse's shares; while the horse's shares are on sale, the most it could come to. */
  shares: number;
  /** How many more shares of the horse the viewer may reserve in their own name, under its limit. Null: the horse has no limit. */
  room: number | null;
}

/**
 * Shares held by people closest to the horse: the stable that manages it,
 * SodaPop staff, and members who said they work with it when they reserved.
 * Grouped by what they do; members are never named.
 */
export interface InsiderHoldingDto {
  kind: "stable" | "sodapop_staff" | InsiderRole;
  /** "Root Beer Stables, which manages the horse", "Its trainer and the trainer's staff". */
  label: string;
  /** People in the group who hold or have reserved shares. */
  people: number;
  /** Shares paid for. For a stable whose offering is still open, the shares it will keep at closing. */
  units: number;
  /** Shares reserved and not yet paid for. */
  unitsReserved: number;
  /** Part of the horse paid for, as a percentage. */
  percent: number;
  /** When the group's earliest holding or reservation began. Null for shares a stable keeps at a closing still to come. */
  since: string | null;
}

/** One item of news on the board, from a horse on the public list. */
export interface BoardItemDto {
  id: string;
  postedAt: string;
  kind: UpdateKind;
  title: string;
  body: string;
  horse: { slug: string; name: string; breed: Breed; status: HorseStatus };
  stable: { slug: string; name: string };
  offeringStatus: OfferingStatus;
}

export interface BoardPageDto {
  items: BoardItemDto[];
  /** Pass as `before` for the next, older page. Null when there is none. */
  next: string | null;
}

export interface OfferingDetailDto extends OfferingSummaryDto {
  terms: OfferingTermsDto;
  insiders: InsiderHoldingDto[];
  costProfile: CostProfile;
  raceTerms: RaceTerms;
  purseSchedule: PurseSchedule;
  racingAssumptions: RacingAssumptions;
  documents: DocumentDto[];
  updates: UpdateDto[];
  races: RaceDto[];
  /** The most recent votes on the horse's next race, newest first. */
  raceVotes: RaceVoteDto[];
  closingStatement: ClosingStatement | null;
  /** The note is the stable's word to the owners: null for everyone else. */
  windUp: { reason: WindUpReason; note: string | null; effectiveOn: string } | null;
  review: { notes: string | null; reviewedAt: string | null } | null;
  /** Books of the horse's operating account. Null unless the viewer owns shares or manages the offering. */
  books: OfferingBooksDto | null;
  viewer: ViewerDto;
}

export interface LedgerEntryDto {
  id: string;
  entryDate: string;
  category: LedgerCategory;
  amountCents: number;
  memo: string;
  payee: string | null;
  raceId: string | null;
  distributionId: string | null;
  capitalCallId: string | null;
  reversesEntryId: string | null;
  reversedByEntryId: string | null;
  documentUrl: string | null;
  createdAt: string;
}

export interface CategoryTotalDto {
  category: LedgerCategory;
  totalCents: number;
}

export interface OfferingBooksDto {
  balanceCents: number;
  totalsByCategory: CategoryTotalDto[];
  entries: LedgerEntryDto[];
  /** Average monthly spend on upkeep and administration over the last three full months, if known. */
  recentMonthlyBurnCents: number | null;
}

export interface SubscriptionDto {
  id: string;
  offeringId: string;
  horseName: string;
  horseSlug: string;
  units: number;
  unitPriceCents: number;
  totalCents: number;
  status: SubscriptionStatus;
  paymentMethod: string | null;
  paymentReference: string | null;
  createdAt: string;
  fundedAt: string | null;
  cancelledAt: string | null;
  /** Only populated on manager views. */
  member: { id: string; fullName: string; email: string; kycStatus: KycStatus; accreditationStatus: AccreditationStatus } | null;
}

export interface HolderDto {
  userId: string;
  fullName: string;
  email: string;
  units: number;
  percent: number;
  isStable: boolean;
  /** True when this owner's share is at or above the licensing threshold. */
  needsRacingLicence: boolean;
  /** SodaPop has checked every licence this horse needs for this owner, and none has expired. */
  licensed: boolean;
  /** How this member said they work with the horse when they reserved, if they do. */
  insiderRole: InsiderRole | null;
  acquiredAt: string;
}

export interface DistributionLineDto {
  id: string;
  userId: string;
  fullName: string;
  units: number;
  amountCents: number;
  status: "pending" | "paid";
  paidAt: string | null;
  paymentReference: string | null;
}

export interface DistributionDto {
  id: string;
  offeringId: string;
  declaredOn: string;
  kind: "earnings" | "final";
  totalCents: number;
  memo: string;
  status: "declared" | "paid";
  lines: DistributionLineDto[];
}

export interface CapitalCallLineDto {
  id: string;
  userId: string;
  fullName: string;
  units: number;
  amountCents: number;
  status: "due" | "paid" | "waived";
  paidAt: string | null;
  paymentReference: string | null;
}

export interface CapitalCallDto {
  id: string;
  offeringId: string;
  calledOn: string;
  dueOn: string;
  totalCents: number;
  purpose: string;
  status: "open" | "settled" | "cancelled";
  lines: CapitalCallLineDto[];
}

/** Everything a manager needs to run one horse. */
export interface ManageOfferingDto {
  offering: OfferingDetailDto;
  /** For a listing by invitation, the code that goes in the link: /horses/<slug>?invite=<code>. Otherwise null. */
  inviteCode: string | null;
  subscriptions: SubscriptionDto[];
  holders: HolderDto[];
  distributions: DistributionDto[];
  capitalCalls: CapitalCallDto[];
}

export interface PortfolioHoldingDto {
  offering: OfferingSummaryDto;
  units: number;
  percent: number;
  /** What the member paid for the shares (funded reservations). Zero for a stable's retained shares. */
  paidInCents: number;
  /** Capital-call contributions paid after closing. */
  contributedCents: number;
  distributionsPaidCents: number;
  distributionsPendingCents: number;
  callsDueCents: number;
  /** This holding's pro-rata share of the operating balance. */
  shareOfBalanceCents: number;
}

export interface PortfolioDto {
  holdings: PortfolioHoldingDto[];
  reservations: SubscriptionDto[];
  /**
   * Listings by invitation this member was let into and has not reserved in yet,
   * while they are still open. They appear nowhere else on the site.
   */
  invitations: OfferingSummaryDto[];
  /** Shares in stables the member holds or has reserved. */
  stableShares: PortfolioStableShareDto[];
  totals: {
    paidInCents: number;
    contributedCents: number;
    distributionsPaidCents: number;
    callsDueCents: number;
  };
}

export interface StatementLineDto {
  category: LedgerCategory;
  totalCents: number;
  /** The owner's pro-rata share, rounded to the cent for display. */
  shareCents: number;
}

/** One owner's view of one horse. */
export interface StatementDto {
  offering: OfferingSummaryDto;
  units: number;
  percent: number;
  balanceCents: number;
  shareOfBalanceCents: number;
  lines: StatementLineDto[];
  entries: LedgerEntryDto[];
  distributions: { id: string; declaredOn: string; memo: string; amountCents: number; status: "pending" | "paid" }[];
  capitalCalls: { id: string; calledOn: string; dueOn: string; purpose: string; amountCents: number; status: "due" | "paid" | "waived" }[];
  races: RaceDto[];
}

export interface AdminOverviewDto {
  reviewQueue: OfferingSummaryDto[];
  /** Stables' offerings of shares in themselves, waiting for review. */
  stableFundsToReview: StableFundReviewItemDto[];
  stables: (StableDto & { ownerName: string; ownerEmail: string; listings: number })[];
  users: UserDto[];
  counts: {
    users: number;
    stables: number;
    liveOfferings: number;
    activeOfferings: number;
    /** Licences waiting for a check, plus members who asked for help getting one. */
    licencesToCheck: number;
  };
}

export interface AuditEntryDto {
  id: string;
  actorName: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  detail: Record<string, unknown> | null;
  createdAt: string;
}

/** One member's licence or registration with one authority, and how far they have got with it. */
export interface OwnerLicenceDto {
  authority: LicensingAuthorityId;
  status: LicenceStatus;
  /** Keys of the guide's steps the member has ticked off. */
  stepsDone: string[];
  helpRequested: boolean;
  licenceNumber: string | null;
  expiresOn: string | null;
  /** Checked by SodaPop and not past its expiry date, so it counts towards a higher limit. */
  current: boolean;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  updatedAt: string;
}

export interface LicenceReviewDto extends OwnerLicenceDto {
  id: string;
  member: { id: string; fullName: string; email: string };
}

// --- shares in a stable -----------------------------------------------------------

export interface StableFundTermsDto {
  unitsTotal: number;
  unitsRetained: number;
  unitsOffered: number;
  unitPriceCents: number;
  feeBps: number;
  priceBasis: string;
  useOfMoney: string;
  minUnitsToClose: number;
  maxUnitsPerMember: number | null;
  closesOn: string | null;
  riskNotes: string | null;
  raiseIfSoldCents: number;
  feeYearlyIfSoldCents: number;
  feeMonthlyIfSoldCents: number;
}

/** One horse the stable keeps part of, as a share in the stable sees it. */
export interface StableFundHorseDto {
  offeringId: string;
  slug: string;
  name: string;
  /** The listing's status: live (shares still on sale) or active (racing). */
  offeringStatus: OfferingStatus;
  horseStatus: HorseStatus;
  unitsTotal: number;
  /** The stable's shares in the horse. While the horse's shares are on sale, the most it could end up with. */
  stableUnits: number;
  stableUnitsSettled: boolean;
  record: HorseRecordDto & { pursesCents: number; billsCents: number };
}

/** The stable's record across every horse it has run through SodaPop, wound up ones included. */
export interface StableRecordDto {
  horses: number;
  starts: number;
  wins: number;
  seconds: number;
  thirds: number;
  pursesCents: number;
  billsCents: number;
}

export interface StableFundViewerDto {
  canManage: boolean;
  /** Signed in, invited, the offering is open and the viewer is not the stable. */
  canReserve: boolean;
  unitsHeld: number;
  unitsReserved: number;
  /** How many more shares the viewer could reserve, and what limits it. Null when nothing does. */
  room: { units: number; reason: string } | null;
}

export interface StableFundDto {
  id: string;
  status: StableFundStatus;
  stable: StableDto;
  terms: StableFundTermsDto;
  horses: StableFundHorseDto[];
  record: StableRecordDto;
  /** Members' shares reserved or paid for. */
  unitsTaken: number;
  unitsFunded: number;
  members: number;
  wentLiveAt: string | null;
  closedAt: string | null;
  closing: StableFundClosing | null;
  securitiesPath: SecuritiesPath;
  investorEligibility: InvestorEligibility;
  viewer: StableFundViewerDto;
}

export interface StableAccountEntryDto {
  id: string;
  entryDate: string;
  category: StableAccountCategory;
  amountCents: number;
  memo: string;
  horseName: string | null;
  horseSlug: string | null;
  reversesEntryId: string | null;
  reversed: boolean;
  /** The stable may reverse this entry by hand. */
  reversible: boolean;
  createdAt: string;
}

export interface StablePaymentLineDto {
  id: string;
  name: string;
  isPrincipal: boolean;
  units: number;
  amountCents: number;
  status: string;
  paidAt: string | null;
}

export interface StablePayoutDto {
  id: string;
  declaredOn: string;
  totalCents: number;
  memo: string;
  status: "declared" | "paid" | "cancelled";
  lines: StablePaymentLineDto[];
}

export interface StableCallDto {
  id: string;
  calledOn: string;
  dueOn: string;
  totalCents: number;
  purpose: string;
  status: "open" | "settled" | "cancelled";
  lines: StablePaymentLineDto[];
}

export interface StableOwnerDto {
  userId: string;
  name: string;
  email: string;
  units: number;
  isPrincipal: boolean;
  since: string;
}

export interface StableReservationDto {
  id: string;
  userId: string;
  name: string;
  email: string;
  units: number;
  totalCents: number;
  status: "reserved" | "funded" | "cancelled" | "refunded";
  paymentReference: string | null;
  cancelledReason: string | null;
  createdAt: string;
  fundedAt: string | null;
}

export interface StableFeeMonthDto {
  month: string;
  label: string;
  amountCents: number;
  charged: boolean;
}

/** Everything the stable sees in its office. */
export interface ManageStableFundDto {
  fund: StableFundDto;
  inviteCode: string | null;
  reviewNotes: string | null;
  reservations: StableReservationDto[];
  owners: StableOwnerDto[];
  balanceCents: number;
  entries: StableAccountEntryDto[];
  payouts: StablePayoutDto[];
  calls: StableCallDto[];
  feeMonths: StableFeeMonthDto[];
}

/** The stable's office: its offering of its own shares, and what a share would be a share of today. */
export interface ManageStableSharesDto {
  stable: StableDto;
  /** The offering that is not withdrawn, if the stable has one. */
  current: ManageStableFundDto | null;
  horses: StableFundHorseDto[];
  record: StableRecordDto;
}

/** A horse as one owner of the stable sees it: their part, through the stable. */
export interface StatementHorseDto extends StableFundHorseDto {
  /** The owner's part of the horse, counted in the horse's shares. */
  shares: number;
  fraction: number;
  /** Since the stable's shares were issued: the horse's purses and bills, and the owner's part of each. */
  pursesSinceCents: number;
  billsSinceCents: number;
  myPursesCents: number;
  myBillsCents: number;
}

export interface StableShareStatementDto {
  fund: StableFundDto;
  units: number;
  fraction: number;
  balanceCents: number;
  /** The owner's part of the balance, rounded to the cent for display. */
  myBalanceCents: number;
  entries: StableAccountEntryDto[];
  horses: StatementHorseDto[];
  payouts: (StablePaymentLineDto & { payoutId: string; declaredOn: string; memo: string })[];
  calls: (StablePaymentLineDto & { callId: string; calledOn: string; dueOn: string; purpose: string })[];
}

export interface PortfolioStableShareDto {
  fundId: string;
  stable: Pick<StableDto, "name" | "slug" | "silks">;
  status: StableFundStatus;
  unitsHeld: number;
  unitsTotal: number;
  unitPriceCents: number;
  reservations: { id: string; units: number; totalCents: number; status: "reserved" | "funded" | "cancelled"; createdAt: string }[];
}

export interface StableFundReviewItemDto {
  id: string;
  stable: StableDto;
  terms: StableFundTermsDto;
  horses: StableFundHorseDto[];
  submittedAt: string | null;
}
