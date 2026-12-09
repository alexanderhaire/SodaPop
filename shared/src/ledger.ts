/**
 * Ledger vocabulary shared by the API and the UI.
 *
 * Each horse has one operating account. Every dollar in or out is a ledger
 * entry with one of these categories. Amounts are stored signed: money in is
 * positive, money out is negative.
 */

export type LedgerDirection = "in" | "out";

export type LedgerGroup =
  | "racing_income"
  | "race_costs"
  | "upkeep"
  | "administration"
  | "capital";

export interface LedgerCategoryInfo {
  label: string;
  direction: LedgerDirection;
  group: LedgerGroup;
  /** Short explanation shown next to the entry form. */
  hint: string;
}

export const LEDGER_CATEGORIES = {
  // --- racing income -------------------------------------------------------
  purse: {
    label: "Purse earnings",
    direction: "in",
    group: "racing_income",
    hint: "Gross purse money credited by the horsemen's bookkeeper.",
  },
  bonus_award: {
    label: "Owner awards & bonuses",
    direction: "in",
    group: "racing_income",
    hint: "State-bred owner awards, participation bonuses and similar payments.",
  },
  other_income: {
    label: "Other income",
    direction: "in",
    group: "racing_income",
    hint: "Anything else received by the horse's account.",
  },

  // --- costs that come out of a race ---------------------------------------
  jockey_fee: {
    label: "Jockey fee",
    direction: "out",
    group: "race_costs",
    hint: "Riding fee: a percentage of the purse share when placed, a flat mount fee otherwise.",
  },
  trainer_commission: {
    label: "Trainer commission",
    direction: "out",
    group: "race_costs",
    hint: "The trainer's percentage of purse earnings.",
  },
  barn_staff_bonus: {
    label: "Barn staff bonus",
    direction: "out",
    group: "race_costs",
    hint: "Customary bonus to grooms, hot walkers and exercise riders on purse earnings.",
  },
  bookkeeper_deduction: {
    label: "Track & horsemen deductions",
    direction: "out",
    group: "race_costs",
    hint: "Horsemen's association dues, aftercare and backstretch funds withheld from the purse.",
  },
  entry_fees: {
    label: "Nomination, entry & starting fees",
    direction: "out",
    group: "race_costs",
    hint: "Stakes payments. Ordinary overnight races usually have none.",
  },
  race_day: {
    label: "Race-day costs",
    direction: "out",
    group: "race_costs",
    hint: "Pony to post, race-day vet work, jockey insurance and shipping to the race.",
  },

  // --- monthly upkeep ------------------------------------------------------
  training: {
    label: "Training (day rate)",
    direction: "out",
    group: "upkeep",
    hint: "The trainer's daily charge for stabling, feed, staff and training.",
  },
  boarding_layup: {
    label: "Farm board & lay-up",
    direction: "out",
    group: "upkeep",
    hint: "Daily farm rate when the horse is resting or rehabilitating.",
  },
  veterinary: {
    label: "Veterinary",
    direction: "out",
    group: "upkeep",
    hint: "Routine and diagnostic vet work, medication, surgery.",
  },
  farrier: {
    label: "Farrier",
    direction: "out",
    group: "upkeep",
    hint: "Shoeing and trimming.",
  },
  transport: {
    label: "Transport",
    direction: "out",
    group: "upkeep",
    hint: "Vanning between tracks, farms and sales.",
  },
  insurance: {
    label: "Insurance",
    direction: "out",
    group: "upkeep",
    hint: "Mortality and medical cover.",
  },
  supplies: {
    label: "Supplies & care extras",
    direction: "out",
    group: "upkeep",
    hint: "Supplements, dentistry, bodywork, tack.",
  },

  // --- administration ------------------------------------------------------
  management_fee: {
    label: "Management fee",
    direction: "out",
    group: "administration",
    hint: "The managing owner's fee as set out in the offering terms.",
  },
  platform_fee: {
    label: "SodaPop servicing fee",
    direction: "out",
    group: "administration",
    hint: "Platform fee as set out in the offering terms.",
  },
  professional_fees: {
    label: "Legal & accounting",
    direction: "out",
    group: "administration",
    hint: "Entity filings, tax preparation, legal work.",
  },
  licensing: {
    label: "Licences & registrations",
    direction: "out",
    group: "administration",
    hint: "Owner licences, racing-authority registrations, silks, stable name.",
  },
  aftercare: {
    label: "Aftercare & retirement",
    direction: "out",
    group: "administration",
    hint: "Retirement placement and aftercare contributions beyond track deductions.",
  },
  other_expense: {
    label: "Other expense",
    direction: "out",
    group: "administration",
    hint: "Anything that does not fit another category.",
  },

  // --- capital -------------------------------------------------------------
  reserve_funding: {
    label: "Paid in at closing",
    direction: "in",
    group: "capital",
    hint: "The operating reserve, and the money for setup costs, put into the account when the offering closed.",
  },
  capital_call: {
    label: "Owner contributions",
    direction: "in",
    group: "capital",
    hint: "Each owner's share of a bill for running costs.",
  },
  sale_proceeds: {
    label: "Sale or claim proceeds",
    direction: "in",
    group: "capital",
    hint: "Money received when the horse is sold or claimed.",
  },
  insurance_proceeds: {
    label: "Insurance proceeds",
    direction: "in",
    group: "capital",
    hint: "Claim payments from the horse's insurance.",
  },
  distribution: {
    label: "Distribution to owners",
    direction: "out",
    group: "capital",
    hint: "Cash paid out to owners in proportion to their shares.",
  },
} as const satisfies Record<string, LedgerCategoryInfo>;

export type LedgerCategory = keyof typeof LEDGER_CATEGORIES;

export const LEDGER_CATEGORY_KEYS = Object.keys(LEDGER_CATEGORIES) as LedgerCategory[];

/** Categories a manager may post by hand. The rest are created by closing, calls and distributions. */
export const MANUAL_LEDGER_CATEGORIES: LedgerCategory[] = LEDGER_CATEGORY_KEYS.filter(
  (key) => !["reserve_funding", "capital_call", "distribution"].includes(key),
);

export const LEDGER_GROUP_LABELS: Record<LedgerGroup, string> = {
  racing_income: "Racing income",
  race_costs: "Race costs",
  upkeep: "Upkeep",
  administration: "Administration",
  capital: "Capital",
};

export function ledgerCategoryInfo(category: LedgerCategory): LedgerCategoryInfo {
  return LEDGER_CATEGORIES[category];
}

/** Convert a positive amount typed by a user into the signed amount stored on the ledger. */
export function signedLedgerAmount(category: LedgerCategory, positiveAmountCents: number): number {
  const magnitude = Math.abs(positiveAmountCents);
  return LEDGER_CATEGORIES[category].direction === "in" ? magnitude : -magnitude;
}
