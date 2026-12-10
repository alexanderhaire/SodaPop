/**
 * Database rows → API shapes. Keeping every conversion here means column
 * names appear in exactly one place outside the SQL that selects them.
 */

import type {
  CapitalCallDto,
  CapitalCallLineDto,
  DistributionDto,
  DistributionLineDto,
  DocumentDto,
  HorseDto,
  HorseRecordDto,
  LedgerEntryDto,
  OfferingComplianceDto,
  OfferingProgressDto,
  OfferingSummaryDto,
  OfferingTerms,
  OfferingTermsDto,
  RaceDto,
  SettlementLineDto,
  StableDto,
  SubscriptionDto,
  UpdateDto,
} from "@sodapop/shared";
import type { Row } from "../db/index.ts";
import { iso, isoRequired } from "../lib/dates.ts";

export function toStableDto(row: Row): StableDto {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    location: row.location ?? null,
    about: row.about ?? null,
    licenseInfo: row.license_info ?? null,
    silks: row.silks,
    verificationStatus: row.verification_status,
    createdAt: isoRequired(row.created_at),
  };
}

export interface RaceTotals {
  starts: number;
  wins: number;
  seconds: number;
  thirds: number;
  earningsCents: number;
}

export function toHorseDto(row: Row, recorded: RaceTotals): HorseDto {
  const priorRecord: HorseRecordDto = {
    starts: row.prior_starts,
    wins: row.prior_wins,
    seconds: row.prior_seconds,
    thirds: row.prior_thirds,
    earningsCents: Number(row.prior_earnings_cents),
  };
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    breed: row.breed,
    sex: row.sex,
    color: row.color ?? null,
    foaledYear: row.foaled_year,
    sire: row.sire ?? null,
    dam: row.dam ?? null,
    damSire: row.dam_sire ?? null,
    registrationNumber: row.registration_number ?? null,
    trainerName: row.trainer_name,
    trainerBase: row.trainer_base,
    status: row.status,
    story: row.story,
    photoUrl: row.photo_url ?? null,
    priorRecord,
    record: {
      starts: priorRecord.starts + recorded.starts,
      wins: priorRecord.wins + recorded.wins,
      seconds: priorRecord.seconds + recorded.seconds,
      thirds: priorRecord.thirds + recorded.thirds,
      earningsCents: priorRecord.earningsCents + recorded.earningsCents,
    },
  };
}

/** The terms the pricing engine works from. */
export function toEngineTerms(offering: Row): OfferingTerms {
  return {
    structure: offering.structure,
    valuationCents: Number(offering.valuation_cents),
    unitsTotal: offering.units_total,
    unitsRetained: offering.units_retained,
    reserveMonths: offering.reserve_months,
    monthlyCostCents: Number(offering.monthly_cost_cents),
    setupCostsCents: Number(offering.setup_costs_cents),
    placementFeeBps: offering.placement_fee_bps,
  };
}

export function toTermsDto(offering: Row): OfferingTermsDto {
  return {
    ...toEngineTerms(offering),
    valuationBasis: offering.valuation_basis,
    acquisitionCostCents: offering.acquisition_cost_cents === null ? null : Number(offering.acquisition_cost_cents),
    acquisitionNote: offering.acquisition_note ?? null,
    minUnitsToClose: offering.min_units_to_close,
    maxUnitsPerMember: offering.max_units_per_member ?? null,
    licensedMaxUnitsPerMember: offering.licensed_max_units_per_member ?? null,
    closesOn: offering.closes_on ?? null,
    saleCarryBps: offering.sale_carry_bps,
    perks: offering.perks ?? null,
    riskNotes: offering.risk_notes ?? null,
    jurisdiction: offering.jurisdiction,
  };
}

export function toComplianceDto(offering: Row): OfferingComplianceDto {
  return {
    audience: offering.audience,
    securitiesPath: offering.securities_path,
    investorEligibility: offering.investor_eligibility,
    licensingThresholdBps: offering.licensing_threshold_bps ?? null,
  };
}

export function toProgressDto(offering: Row): OfferingProgressDto {
  const unitsOffered = offering.units_total - offering.units_retained;
  const unitsReserved = Number(offering.units_reserved ?? 0);
  const unitsFunded = Number(offering.units_funded ?? 0);
  return {
    unitsOffered,
    unitsReserved,
    unitsFunded,
    unitsAvailable: offering.status === "live" ? Math.max(unitsOffered - unitsReserved - unitsFunded, 0) : 0,
    ownersCount: Number(offering.owners_count ?? 0),
  };
}

/**
 * Expects a row from `OFFERING_SELECT` (see read.ts): offering columns plus
 * `horse` and `stable` JSON objects and the aggregate columns.
 */
export function toSummaryDto(row: Row): OfferingSummaryDto {
  return {
    id: row.id,
    status: row.status,
    horse: toHorseDto(row.horse, {
      starts: Number(row.race_starts ?? 0),
      wins: Number(row.race_wins ?? 0),
      seconds: Number(row.race_seconds ?? 0),
      thirds: Number(row.race_thirds ?? 0),
      earningsCents: Number(row.race_earnings_cents ?? 0),
    }),
    stable: toStableDto(row.stable),
    structure: row.structure,
    unitPriceCents: Number(row.unit_price_cents),
    unitsTotal: row.units_total,
    valuationCents: Number(row.valuation_cents),
    monthlyCostCents: Number(row.monthly_cost_cents),
    reserveMonths: row.reserve_months,
    closesOn: row.closes_on ?? null,
    progress: toProgressDto(row),
    compliance: toComplianceDto(row),
    wentLiveAt: iso(row.went_live_at),
    closedAt: iso(row.closed_at),
  };
}

export function toDocumentDto(row: Row): DocumentDto {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    url: row.url,
    visibility: row.visibility,
    createdAt: isoRequired(row.created_at),
  };
}

export function toUpdateDto(row: Row): UpdateDto {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    visibility: row.visibility,
    authorName: row.author_name,
    createdAt: isoRequired(row.created_at),
  };
}

export function toRaceDto(row: Row, includeDeductions: boolean): RaceDto {
  const gross = Number(row.gross_purse_cents);
  const deductions = Number(row.deductions_cents);
  const lines: SettlementLineDto[] = (row.settlement?.deductions ?? []).map((line: Row) => ({
    key: line.key,
    category: line.category,
    label: line.label,
    amountCents: Number(line.amountCents),
  }));
  return {
    id: row.id,
    raceDate: row.race_date,
    track: row.track,
    raceName: row.race_name ?? null,
    raceClass: row.race_class,
    surface: row.surface ?? null,
    distance: row.distance ?? null,
    purseCents: Number(row.purse_cents),
    claimingPriceCents: row.claiming_price_cents === null || row.claiming_price_cents === undefined ? null : Number(row.claiming_price_cents),
    fieldSize: row.field_size,
    finishPosition: row.finish_position ?? null,
    deadHeatCount: row.dead_heat_count,
    jockeyName: row.jockey_name ?? null,
    grossPurseCents: gross,
    deductionsCents: deductions,
    netCents: gross - deductions,
    deductions: includeDeductions ? lines : null,
    notes: row.notes ?? null,
  };
}

export function toLedgerEntryDto(row: Row): LedgerEntryDto {
  return {
    id: row.id,
    entryDate: row.entry_date,
    category: row.category,
    amountCents: Number(row.amount_cents),
    memo: row.memo,
    payee: row.payee ?? null,
    raceId: row.race_id ?? null,
    distributionId: row.distribution_id ?? null,
    capitalCallId: row.capital_call_id ?? null,
    reversesEntryId: row.reverses_entry_id ?? null,
    reversedByEntryId: row.reversed_by_entry_id ?? null,
    documentUrl: row.document_url ?? null,
    createdAt: isoRequired(row.created_at),
  };
}

export function toSubscriptionDto(row: Row, includeMember: boolean): SubscriptionDto {
  return {
    id: row.id,
    offeringId: row.offering_id,
    horseName: row.horse_name,
    horseSlug: row.horse_slug,
    units: row.units,
    unitPriceCents: Number(row.unit_price_cents),
    totalCents: Number(row.total_cents),
    status: row.status,
    paymentMethod: row.payment_method ?? null,
    paymentReference: row.payment_reference ?? null,
    createdAt: isoRequired(row.created_at),
    fundedAt: iso(row.funded_at),
    cancelledAt: iso(row.cancelled_at),
    member: includeMember
      ? {
          id: row.user_id,
          fullName: row.member_name,
          email: row.member_email,
          kycStatus: row.member_kyc_status,
          accreditationStatus: row.member_accreditation_status,
        }
      : null,
  };
}

export function toDistributionLineDto(row: Row): DistributionLineDto {
  return {
    id: row.id,
    userId: row.user_id,
    fullName: row.full_name,
    units: row.units,
    amountCents: Number(row.amount_cents),
    status: row.status,
    paidAt: iso(row.paid_at),
    paymentReference: row.payment_reference ?? null,
  };
}

export function toDistributionDto(row: Row, lines: DistributionLineDto[]): DistributionDto {
  return {
    id: row.id,
    offeringId: row.offering_id,
    declaredOn: row.declared_on,
    kind: row.kind,
    totalCents: Number(row.total_cents),
    memo: row.memo,
    status: row.status,
    lines,
  };
}

export function toCapitalCallLineDto(row: Row): CapitalCallLineDto {
  return {
    id: row.id,
    userId: row.user_id,
    fullName: row.full_name,
    units: row.units,
    amountCents: Number(row.amount_cents),
    status: row.status,
    paidAt: iso(row.paid_at),
    paymentReference: row.payment_reference ?? null,
  };
}

export function toCapitalCallDto(row: Row, lines: CapitalCallLineDto[]): CapitalCallDto {
  return {
    id: row.id,
    offeringId: row.offering_id,
    calledOn: row.called_on,
    dueOn: row.due_on,
    totalCents: Number(row.total_cents),
    purpose: row.purpose,
    status: row.status,
    lines,
  };
}
