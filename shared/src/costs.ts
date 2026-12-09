/**
 * Cost of keeping a racehorse.
 *
 * A horse in training is billed a day rate by its trainer plus everything the
 * day rate does not cover: vet, farrier, vanning, insurance, supplies, and the
 * administrative cost of running a co-ownership. When the horse is resting at
 * a farm the training day rate is replaced by a (lower) lay-up rate.
 */

import { bpsOf, type Bps, type Cents } from "./money.ts";
import type { LedgerCategory } from "./ledger.ts";

export const MONTHS_PER_YEAR = 12;
export const DAYS_PER_YEAR = 365;

export interface CostProfile {
  /** Trainer's charge per day while in training. */
  trainingDayRateCents: Cents;
  /** Farm board per day while turned out or rehabbing. */
  layupDayRateCents: Cents;
  vetMonthlyCents: Cents;
  farrierMonthlyCents: Cents;
  /** Vanning averaged over the year. */
  transportMonthlyCents: Cents;
  /** Supplements, dentistry, bodywork, tack. */
  suppliesMonthlyCents: Cents;
  /** Mortality cover: the insured value and the annual premium rate. */
  insuredValueCents: Cents;
  insuranceRateBps: Bps;
  /** Accounting, legal, licences and registrations, averaged per month. */
  adminMonthlyCents: Cents;
  /** Managing owner's flat monthly fee, if any. */
  managementMonthlyCents: Cents;
  /** SodaPop servicing fee per horse per month. */
  platformMonthlyCents: Cents;
  /** Months per year the horse is expected to spend out of training. */
  expectedLayupMonthsPerYear: number;
}

export type StablingMode = "training" | "layup";

export interface CostLine {
  key: string;
  category: LedgerCategory;
  label: string;
  detail: string;
  amountCents: Cents;
}

export interface CostBreakdown {
  lines: CostLine[];
  totalCents: Cents;
}

/** A monthly amount from a day rate: rate × 365 ÷ 12, rounded to the cent. */
export function monthlyFromDayRate(dayRateCents: Cents): Cents {
  return Math.round((dayRateCents * DAYS_PER_YEAR) / MONTHS_PER_YEAR);
}

function perDay(cents: Cents): string {
  const whole = Math.trunc(cents / 100);
  const fraction = cents % 100;
  return fraction === 0 ? `$${whole}/day` : `$${whole}.${fraction.toString().padStart(2, "0")}/day`;
}

export function validateCostProfile(profile: CostProfile): void {
  const moneyFields: (keyof CostProfile)[] = [
    "trainingDayRateCents",
    "layupDayRateCents",
    "vetMonthlyCents",
    "farrierMonthlyCents",
    "transportMonthlyCents",
    "suppliesMonthlyCents",
    "insuredValueCents",
    "adminMonthlyCents",
    "managementMonthlyCents",
    "platformMonthlyCents",
  ];
  for (const field of moneyFields) {
    const value = profile[field];
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(`${field} must be a non-negative whole number of cents`);
    }
  }
  if (!Number.isInteger(profile.insuranceRateBps) || profile.insuranceRateBps < 0 || profile.insuranceRateBps > 2_500) {
    throw new RangeError("insurance rate must be between 0% and 25% a year");
  }
  if (profile.expectedLayupMonthsPerYear < 0 || profile.expectedLayupMonthsPerYear > MONTHS_PER_YEAR) {
    throw new RangeError("lay-up months must be between 0 and 12");
  }
}

/** What one month costs in a given stabling mode. */
export function monthlyCostBreakdown(profile: CostProfile, mode: StablingMode = "training"): CostBreakdown {
  validateCostProfile(profile);
  const lines: CostLine[] = [];
  const add = (line: CostLine) => {
    if (line.amountCents > 0) lines.push(line);
  };

  if (mode === "training") {
    add({
      key: "training",
      category: "training",
      label: "Training",
      detail: `${perDay(profile.trainingDayRateCents)} day rate`,
      amountCents: monthlyFromDayRate(profile.trainingDayRateCents),
    });
  } else {
    add({
      key: "layup",
      category: "boarding_layup",
      label: "Farm board & lay-up",
      detail: `${perDay(profile.layupDayRateCents)} farm rate`,
      amountCents: monthlyFromDayRate(profile.layupDayRateCents),
    });
  }
  add({
    key: "vet",
    category: "veterinary",
    label: "Veterinary",
    detail: "Routine care, averaged",
    amountCents: profile.vetMonthlyCents,
  });
  add({
    key: "farrier",
    category: "farrier",
    label: "Farrier",
    detail: "Shoeing, averaged",
    amountCents: profile.farrierMonthlyCents,
  });
  if (mode === "training") {
    add({
      key: "transport",
      category: "transport",
      label: "Transport",
      detail: "Vanning, averaged",
      amountCents: profile.transportMonthlyCents,
    });
  }
  add({
    key: "insurance",
    category: "insurance",
    label: "Insurance",
    detail: `${(profile.insuranceRateBps / 100).toFixed(2).replace(/\.?0+$/, "")}% a year on insured value`,
    amountCents: Math.round(bpsOf(profile.insuredValueCents, profile.insuranceRateBps) / MONTHS_PER_YEAR),
  });
  add({
    key: "supplies",
    category: "supplies",
    label: "Supplies & care extras",
    detail: "Supplements, dental, bodywork",
    amountCents: profile.suppliesMonthlyCents,
  });
  add({
    key: "admin",
    category: "professional_fees",
    label: "Accounting, legal & licences",
    detail: "Averaged over the year",
    amountCents: profile.adminMonthlyCents,
  });
  add({
    key: "management",
    category: "management_fee",
    label: "Management fee",
    detail: "Managing owner, flat monthly",
    amountCents: profile.managementMonthlyCents,
  });
  add({
    key: "platform",
    category: "platform_fee",
    label: "SodaPop servicing fee",
    detail: "Flat monthly",
    amountCents: profile.platformMonthlyCents,
  });

  return { lines, totalCents: lines.reduce((sum, line) => sum + line.amountCents, 0) };
}

export interface AnnualCostEstimate {
  trainingMonths: number;
  layupMonths: number;
  trainingMonthCents: Cents;
  layupMonthCents: Cents;
  /** Annual upkeep before any race-day costs. */
  totalCents: Cents;
  /** Average month across the year. */
  averageMonthCents: Cents;
}

/** A year of upkeep, mixing months in training and months on lay-up. */
export function annualCostEstimate(profile: CostProfile): AnnualCostEstimate {
  const layupMonths = profile.expectedLayupMonthsPerYear;
  const trainingMonths = MONTHS_PER_YEAR - layupMonths;
  const trainingMonthCents = monthlyCostBreakdown(profile, "training").totalCents;
  const layupMonthCents = monthlyCostBreakdown(profile, "layup").totalCents;
  const totalCents = Math.round(trainingMonthCents * trainingMonths + layupMonthCents * layupMonths);
  return {
    trainingMonths,
    layupMonths,
    trainingMonthCents,
    layupMonthCents,
    totalCents,
    averageMonthCents: Math.round(totalCents / MONTHS_PER_YEAR),
  };
}
