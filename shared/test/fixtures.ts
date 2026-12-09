import { dollars } from "../src/money.ts";
import type { CostProfile } from "../src/costs.ts";
import type { PurseSchedule } from "../src/purse.ts";
import type { RaceTerms } from "../src/settlement.ts";

export const standardSchedule: PurseSchedule = {
  id: "test-standard",
  label: "60/20/10/5/3, remainder split",
  placeBps: [6_000, 2_000, 1_000, 500, 300],
  alsoRan: { kind: "split_remainder" },
};

export const terms: RaceTerms = {
  jockeyBpsByPosition: [1_000, 500, 500],
  jockeyMountFeeCents: dollars(125),
  trainerBps: 1_000,
  trainerThroughPosition: null,
  barnStaffBps: 100,
  barnStaffThroughPosition: 1,
  bookkeeperDeductions: [
    { key: "dues", label: "Horsemen's association dues", bps: 100 },
    { key: "aftercare", label: "Aftercare", bps: 50 },
  ],
  perStartFees: [
    { key: "pony", label: "Pony to post", cents: dollars(30) },
    { key: "vet", label: "Race-day vet", cents: dollars(35) },
  ],
  managementFeeBps: 1_000,
  managementFeeBasis: "net_of_race_costs",
};

export const costProfile: CostProfile = {
  trainingDayRateCents: dollars(95),
  layupDayRateCents: dollars(40),
  vetMonthlyCents: dollars(450),
  farrierMonthlyCents: dollars(160),
  transportMonthlyCents: dollars(150),
  suppliesMonthlyCents: dollars(100),
  insuredValueCents: dollars(60_000),
  insuranceRateBps: 500,
  adminMonthlyCents: dollars(150),
  managementMonthlyCents: 0,
  platformMonthlyCents: dollars(50),
  expectedLayupMonthsPerYear: 2,
};
