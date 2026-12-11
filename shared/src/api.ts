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
import type { CandleInterval, MarketBuyers, OrderSide, OrderSource, OrderStatus, OrderType, PauseKind } from "./market.ts";
import type { PriceTag, ValuePoint } from "./value.ts";
import type { ApiKeyScope } from "./schemas.ts";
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
  /** True while members can practise buying and selling shares with each other: only on a site holding sample data. */
  practiceMarket: boolean;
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
  /** In a claiming race, the price the horse ran for. */
  claimingPriceCents: number | null;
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
  /**
   * Books of the horse's operating account. Null unless the viewer owns shares or manages the offering,
   * or the horse's shares trade, when everyone who can buy them sees what the sellers see.
   */
  books: OfferingBooksDto | null;
  /** What a share is worth on the books, from the closing on. Shown wherever the books are. */
  value: ValueHistoryDto | null;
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
  /** What a share is worth on the books today, while the horse races (shared/src/value.ts). */
  bookValuePerShareCents: number | null;
  /** The last practice trade's price, where the practice market runs. */
  lastTradePriceCents: number | null;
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
  /** The member's practice orders still waiting, in every horse. */
  orders: MarketOrderDto[];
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

/** A month whose fee the stable can charge: one that has ended since its shares were issued. */
export interface StableFeeMonthDto {
  month: string;
  label: string;
  /** What the month's fee comes to, or what was charged once it is on the books. */
  amountCents: number;
  charged: boolean;
  /** For the month the shares were issued in, when that was not its first day: the days the fee is charged for. */
  days: { charged: number; inMonth: number } | null;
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

// --- the value of a share ------------------------------------------------------

export interface ValueEventDto {
  date: string;
  kind: "race" | "payout" | "call" | "sale" | "left";
  /** In plain words, for the chart, the table under it and assistants: "2nd of 9 at Oaklawn Park". */
  text: string;
  /** What it did to each share on the books, signed: a race's net purse, a payout, a call, a sale. */
  perShareCents: number | null;
}

export interface ValueHistoryDto {
  /** The value holds from each point's date until the next point. */
  points: ValuePoint[];
  /** What the horse itself was counted at, and why. */
  priceTags: PriceTag[];
  /** The last day covered: today, or the day the books closed. */
  through: string;
  events: ValueEventDto[];
  unitsTotal: number;
  /** What a share cost in the offering. */
  offeringPriceCents: number;
}

// --- the practice market ----------------------------------------------------------

/** Who traded, by insider group. Members are never named. */
export type InsiderKind = InsiderHoldingDto["kind"];

export interface MarketPauseDto {
  kind: PauseKind;
  since: string;
  /** Why, in the words of whoever paused it, or the race for a race-day pause. */
  note: string;
  /** For a stable's or SodaPop's pause: its id, to lift it. */
  id: string | null;
}

export interface MarketLevelDto {
  priceCents: number;
  units: number;
  orders: number;
}

export interface MarketTradeDto {
  id: string;
  tradedAt: string;
  priceCents: number;
  units: number;
  buyerInsider: InsiderKind | null;
  sellerInsider: InsiderKind | null;
  /** Made at the one price that reopened a paused market. */
  auction: boolean;
  /** The side whose order arrived and took a waiting one; null for an auction. */
  takerSide: OrderSide | null;
}

/** One calendar day's trades, for the chart. */
export interface MarketDayDto {
  date: string;
  lastPriceCents: number;
  lowPriceCents: number;
  highPriceCents: number;
  units: number;
  trades: number;
}

export interface MarketOrderDto {
  id: string;
  offeringId: string;
  horseName: string;
  horseSlug: string;
  side: OrderSide;
  type: OrderType;
  /** For a market order, the band the server set: the worst price it could trade at. */
  limitPriceCents: number;
  units: number;
  unitsFilled: number;
  /** What the shares traded so far went for, on average; null until some have. */
  averagePriceCents: number | null;
  status: OrderStatus;
  source: OrderSource;
  createdAt: string;
  closedAt: string | null;
  cancelReason: string | null;
}

/** The last price and the last 24 hours, for the top of the trading screen. */
export interface MarketStatsDto {
  lastPriceCents: number | null;
  lastTradedAt: string | null;
  /** The last price 24 hours ago, to measure the change against; null when nothing had traded by then. */
  priceDayAgoCents: number | null;
  high24hCents: number | null;
  low24hCents: number | null;
  volume24hUnits: number;
  volume24hCents: number;
  trades24h: number;
}

/** One candle on the price chart: the trades in one span of time. */
export interface MarketCandleDto {
  /** When the span starts. */
  start: string;
  openCents: number;
  highCents: number;
  lowCents: number;
  closeCents: number;
  units: number;
  valueCents: number;
  trades: number;
}

export interface MarketCandlesDto {
  interval: CandleInterval;
  /** Oldest first. Spans with no trade have no candle. */
  candles: MarketCandleDto[];
}

/** One horse in the list of markets. */
export interface MarketSummaryDto {
  offeringId: string;
  slug: string;
  horseName: string;
  stableName: string;
  state: "open" | "paused";
  bestBidCents: number | null;
  bestAskCents: number | null;
  bookValuePerShareCents: number | null;
  stats: MarketStatsDto;
}

export interface MarketViewerDto {
  signedIn: boolean;
  unitsOwned: number;
  /** Shares already offered in the viewer's open sell orders. */
  unitsOffered: number;
  /** Shares still wanted in the viewer's open buy orders. */
  unitsBid: number;
  /** The most more the viewer may buy under the per-member limit; null when there is none. */
  roomToBuy: number | null;
  /** Why the viewer cannot buy or sell now, if they cannot. */
  buyBlocked: string | null;
  sellBlocked: string | null;
  insider: InsiderKind | null;
  /** Waiting orders first, then the latest finished ones. */
  orders: MarketOrderDto[];
}

export interface MarketDto {
  /** Always true for now: sample accounts, no money, and no real shares. */
  practice: true;
  /** "off": the horse's shares do not trade here; "paused": orders wait for the auction that reopens it. */
  state: "off" | "open" | "paused";
  /** Why the shares do not trade here, when they do not. */
  offReason: string | null;
  pause: MarketPauseDto | null;
  /** Who may buy now, under the route the shares were sold by. */
  buyers: MarketBuyers | null;
  rule: string | null;
  /** Best first, up to twenty-five prices a side. */
  bids: MarketLevelDto[];
  asks: MarketLevelDto[];
  /** Newest first, up to two hundred. */
  trades: MarketTradeDto[];
  stats: MarketStatsDto;
  /** The latest 300 days with a trade, oldest first. */
  days: MarketDayDto[];
  bookValuePerShareCents: number | null;
  /** While a race the owners chose is pending, people who work with the horse cannot trade. */
  insiderWindowClosed: { raceDate: string; track: string } | null;
  viewer: MarketViewerDto;
}

// --- programs acting for a member ---------------------------------------------------

/** A key a member made for a program, such as Claude Code. The key itself is shown once, when made. */
export interface ApiKeyDto {
  id: string;
  name: string;
  /** The key's first characters, so the member can tell keys apart. */
  prefix: string;
  scopes: ApiKeyScope[];
  createdAt: string;
  lastUsedAt: string | null;
}

export interface NewApiKeyDto {
  key: ApiKeyDto;
  /** The whole key. SodaPop keeps only a hash of it, so this is the only time it can be seen. */
  secret: string;
}

/** A program the member let in through OAuth, such as Claude on the web or on a phone. */
export interface ConnectedAppDto {
  id: string;
  /** The name the program gave itself. Programs name themselves, so this is not proof of who made it. */
  name: string;
  /** Where the program sends people back to after they approve it, such as claude.ai. */
  sites: string[];
  scopes: ApiKeyScope[];
  connectedAt: string;
  lastUsedAt: string | null;
}

export interface ProgramAccessDto {
  /** The address an assistant connects to, to act for a member. */
  memberMcpUrl: string;
  /** The address of the public MCP server, which needs no sign-in and reads only the public list. */
  publicMcpUrl: string;
  keys: ApiKeyDto[];
  apps: ConnectedAppDto[];
}

/** A program asking a member for access, as the approval page shows it. */
export interface OAuthRequestDto {
  id: string;
  program: {
    name: string | null;
    /** Its own web address, if it gave one. */
    website: string | null;
  };
  /** Where the member is sent after answering: the host, or the app's own scheme. */
  returnsTo: string;
  /** What it asked for. Reading is always included; trading only if it asked. */
  scopes: ApiKeyScope[];
  expiresAt: string;
}

/** Where to send the member's browser after they answer a program. */
export interface OAuthAnswerDto {
  redirectTo: string;
}
