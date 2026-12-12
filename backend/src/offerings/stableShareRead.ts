/**
 * Shares in a stable: the read side.
 *
 * Who can see a stable's offering of its own shares (only by invitation), and
 * the shapes the pages read: the offering itself, the stable's office, an
 * owner's statement, the portfolio and SodaPop's review queue.
 */

import {
  formatFeeMonth,
  horseSharesThroughStable,
  LEDGER_CATEGORIES,
  moneyThroughStable,
  priceStableFund,
  REVERSIBLE_STABLE_ACCOUNT_CATEGORIES,
  type ManageStableFundDto,
  type ManageStableSharesDto,
  type PortfolioStableShareDto,
  type StableAccountCategory,
  type StableAccountEntryDto,
  type StableCallDto,
  type StableFundDto,
  type StableFundHorseDto,
  type StableFundReviewItemDto,
  type StableFundTermsDto,
  type StableFundViewerDto,
  type StableOwnerDto,
  type StablePaymentLineDto,
  type StablePayoutDto,
  type StableRecordDto,
  type StableReservationDto,
  type StableShareStatementDto,
  type StatementHorseDto,
} from "@sodapop/shared";
import type { AuthUser } from "../auth.ts";
import { one, type Queryable, type Row } from "../db/index.ts";
import { iso, isoRequired, today } from "../lib/dates.ts";
import { notFound } from "../lib/errors.ts";
import { sameSecret } from "../lib/security.ts";
import { isSlug } from "../lib/slug.ts";
import { sharesIssuedOn, stableBalance } from "../services/stableAccount.ts";
import {
  canManageFund,
  closingOf,
  feeMonthsFor,
  isoDate,
  stableHorseParts,
  stableRoomFor,
  termsOf,
  type StableHorsePart,
} from "../services/stableShares.ts";
import { toStableDto } from "./mappers.ts";

const categoriesIn = (groups: readonly string[]) =>
  Object.entries(LEDGER_CATEGORIES)
    .filter(([, info]) => groups.includes(info.group))
    .map(([key]) => key);

/** Purse money and awards a horse earned. */
const PURSE_CATEGORIES = categoriesIn(["racing_income"]);
/** Everything a horse cost to run: race-day costs, upkeep and administration. Payouts and capital are not bills. */
const BILL_CATEGORIES = categoriesIn(["race_costs", "upkeep", "administration"]);

const FUND_SELECT = /* sql */ `
  SELECT f.*, s.owner_user_id, s.name AS stable_name, s.slug AS stable_slug, to_jsonb(s.*) AS stable
    FROM stable_funds f
    JOIN stables s ON s.id = f.stable_id`;

/** A part of an amount by shares, rounded down to the cent, in whole numbers. A part of a debt rounds to the larger debt. */
function partRoundedDown(amountCents: number, units: number, unitsTotal: number): number {
  const product = BigInt(amountCents) * BigInt(units);
  const total = BigInt(unitsTotal);
  const quotient = product / total;
  return Number(product < 0n && product % total !== 0n ? quotient - 1n : quotient);
}

/** The stable's current offering of its own shares: the one not withdrawn, if any. */
export async function currentFundOf(db: Queryable, stableId: string): Promise<Row | null> {
  return one(db, `${FUND_SELECT} WHERE f.stable_id = $1 AND f.status <> 'withdrawn'`, [stableId]);
}

export async function findFundRow(db: Queryable, fundId: string): Promise<Row | null> {
  return one(db, `${FUND_SELECT} WHERE f.id = $1`, [fundId]);
}

/** Whether a member has been let in: they opened the stable's link, or they hold or have reserved shares. */
async function isLetIn(db: Queryable, fundId: string, userId: string): Promise<boolean> {
  const rows = await db.query(
    `SELECT 1 FROM stable_fund_invites WHERE fund_id = $1 AND user_id = $2
     UNION ALL
     SELECT 1 FROM stable_fund_holdings WHERE fund_id = $1 AND user_id = $2
     UNION ALL
     SELECT 1 FROM stable_fund_reservations WHERE fund_id = $1 AND user_id = $2 AND status IN ('reserved', 'funded')
     LIMIT 1`,
    [fundId, userId],
  );
  return rows.length > 0;
}

/**
 * A stable's offering of its own shares, if this viewer may know it exists;
 * otherwise a 404. Shares in a stable are offered only by invitation: the
 * stable, SodaPop staff, members already let in, and whoever holds the
 * stable's link while the offering is open. A signed-in member who arrives
 * with the link is remembered, so the link is needed only once.
 */
export async function resolveStableFund(
  db: Queryable,
  stableSlug: string,
  user: AuthUser | null | undefined,
  inviteCode: string | null,
): Promise<Row> {
  const stable = isSlug(stableSlug) ? await one(db, `SELECT id FROM stables WHERE slug = $1`, [stableSlug]) : null;
  if (!stable) throw notFound("That stable");
  const fund = await currentFundOf(db, stable.id);
  if (!fund) throw notFound("That offering of shares");
  if (canManageFund(fund, user)) return fund;
  if (fund.status !== "live" && fund.status !== "active") throw notFound("That offering of shares");
  if (user && (await isLetIn(db, fund.id, user.id))) return fund;
  if (inviteCode && fund.status === "live" && fund.invite_code && sameSecret(inviteCode, fund.invite_code)) {
    if (user) {
      await db.query(`INSERT INTO stable_fund_invites (fund_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [fund.id, user.id]);
    }
    return fund;
  }
  throw notFound("That offering of shares");
}

// --- what the shares are shares of ------------------------------------------------------------

function toTermsDto(fund: Row): StableFundTermsDto {
  const terms = termsOf(fund);
  const pricing = priceStableFund(terms);
  return {
    unitsTotal: terms.unitsTotal,
    unitsRetained: terms.unitsRetained,
    unitsOffered: pricing.unitsOffered,
    unitPriceCents: terms.unitPriceCents,
    feeBps: terms.feeBps,
    priceBasis: fund.price_basis,
    useOfMoney: fund.use_of_money,
    minUnitsToClose: terms.minUnitsToClose,
    maxUnitsPerMember: terms.maxUnitsPerMember,
    closesOn: fund.closes_on ? isoDate(fund.closes_on) : null,
    riskNotes: fund.risk_notes ?? null,
    raiseIfSoldCents: pricing.raiseIfSoldCents,
    feeYearlyIfSoldCents: pricing.feeYearlyIfSoldCents,
    feeMonthlyIfSoldCents: pricing.feeMonthlyIfSoldCents,
  };
}

interface HorseMoney {
  pursesCents: number;
  billsCents: number;
}

/**
 * Purses earned and bills paid on SodaPop, by horse, from a date on if one is given.
 *
 * A reversal carries the day it was made, so it is counted by the date of the entry it reverses: the two always
 * fall on the same side of the date and cancel. Otherwise correcting a bill from before the date would show as
 * money the horse got back after it.
 */
async function horseMoney(db: Queryable, offeringIds: string[], since: string | null = null): Promise<Map<string, HorseMoney>> {
  if (offeringIds.length === 0) return new Map();
  const rows = await db.query(
    `SELECT e.offering_id,
            COALESCE(SUM(e.amount_cents) FILTER (WHERE e.category = ANY($2)), 0)  AS purses_cents,
            COALESCE(-SUM(e.amount_cents) FILTER (WHERE e.category = ANY($3)), 0) AS bills_cents
       FROM ledger_entries e
       LEFT JOIN ledger_entries reversed ON reversed.id = e.reverses_entry_id
      WHERE e.offering_id = ANY($1) AND ($4::date IS NULL OR COALESCE(reversed.entry_date, e.entry_date) >= $4::date)
      GROUP BY e.offering_id`,
    [offeringIds, PURSE_CATEGORIES, BILL_CATEGORIES, since],
  );
  return new Map(
    rows.map((row) => [row.offering_id as string, { pursesCents: Number(row.purses_cents), billsCents: Number(row.bills_cents) }]),
  );
}

async function horsesOf(db: Queryable, stableId: string): Promise<{ parts: StableHorsePart[]; horses: StableFundHorseDto[] }> {
  const parts = await stableHorseParts(db, stableId);
  const ids = parts.map((part) => part.offeringId);
  const [records, money] = await Promise.all([
    ids.length === 0
      ? Promise.resolve([] as Row[])
      : db.query(
          `SELECT o.id AS offering_id, h.prior_starts, h.prior_wins, h.prior_seconds, h.prior_thirds, h.prior_earnings_cents,
                  COUNT(r.id)                                       AS starts,
                  COUNT(r.id) FILTER (WHERE r.finish_position = 1)  AS wins,
                  COUNT(r.id) FILTER (WHERE r.finish_position = 2)  AS seconds,
                  COUNT(r.id) FILTER (WHERE r.finish_position = 3)  AS thirds,
                  COALESCE(SUM(r.gross_purse_cents), 0)             AS earnings_cents
             FROM offerings o
             JOIN horses h ON h.id = o.horse_id
             LEFT JOIN races r ON r.offering_id = o.id AND r.voided_at IS NULL
            WHERE o.id = ANY($1)
            GROUP BY o.id, h.id`,
          [ids],
        ),
    horseMoney(db, ids),
  ]);
  const recordBy = new Map(records.map((row) => [row.offering_id as string, row]));
  const horses = parts.map((part): StableFundHorseDto => {
    const record = recordBy.get(part.offeringId);
    const spent = money.get(part.offeringId) ?? { pursesCents: 0, billsCents: 0 };
    return {
      offeringId: part.offeringId,
      slug: part.slug,
      name: part.name,
      offeringStatus: part.offeringStatus,
      horseStatus: part.horseStatus as StableFundHorseDto["horseStatus"],
      unitsTotal: part.unitsTotal,
      stableUnits: part.stableUnits,
      stableUnitsSettled: part.settled,
      record: {
        starts: Number(record?.prior_starts ?? 0) + Number(record?.starts ?? 0),
        wins: Number(record?.prior_wins ?? 0) + Number(record?.wins ?? 0),
        seconds: Number(record?.prior_seconds ?? 0) + Number(record?.seconds ?? 0),
        thirds: Number(record?.prior_thirds ?? 0) + Number(record?.thirds ?? 0),
        earningsCents: Number(record?.prior_earnings_cents ?? 0) + Number(record?.earnings_cents ?? 0),
        pursesCents: spent.pursesCents,
        billsCents: spent.billsCents,
      },
    };
  });
  return { parts, horses };
}

/** The stable's record on SodaPop: every horse whose offering closed, wound up ones included. */
async function stableRecord(db: Queryable, stableId: string): Promise<StableRecordDto> {
  const offerings = await db.query(`SELECT id FROM offerings WHERE stable_id = $1 AND status IN ('active', 'wound_up')`, [stableId]);
  const ids = offerings.map((row) => row.id as string);
  if (ids.length === 0) return { horses: 0, starts: 0, wins: 0, seconds: 0, thirds: 0, pursesCents: 0, billsCents: 0 };
  const [races, money] = await Promise.all([
    one(
      db,
      `SELECT COUNT(*)                                    AS starts,
              COUNT(*) FILTER (WHERE finish_position = 1) AS wins,
              COUNT(*) FILTER (WHERE finish_position = 2) AS seconds,
              COUNT(*) FILTER (WHERE finish_position = 3) AS thirds
         FROM races WHERE offering_id = ANY($1) AND voided_at IS NULL`,
      [ids],
    ),
    horseMoney(db, ids),
  ]);
  let pursesCents = 0;
  let billsCents = 0;
  for (const spent of money.values()) {
    pursesCents += spent.pursesCents;
    billsCents += spent.billsCents;
  }
  return {
    horses: ids.length,
    starts: Number(races?.starts ?? 0),
    wins: Number(races?.wins ?? 0),
    seconds: Number(races?.seconds ?? 0),
    thirds: Number(races?.thirds ?? 0),
    pursesCents,
    billsCents,
  };
}

// --- the offering, as a viewer sees it --------------------------------------------------------

async function viewerOf(db: Queryable, fund: Row, user: AuthUser | null | undefined): Promise<StableFundViewerDto> {
  const canManage = canManageFund(fund, user);
  if (!user) return { canManage, canReserve: false, unitsHeld: 0, unitsReserved: 0, room: null };
  const [held, reserved] = await Promise.all([
    one(db, `SELECT units FROM stable_fund_holdings WHERE fund_id = $1 AND user_id = $2`, [fund.id, user.id]),
    one(
      db,
      `SELECT COALESCE(SUM(units), 0) AS units FROM stable_fund_reservations
        WHERE fund_id = $1 AND user_id = $2 AND status IN ('reserved', 'funded')`,
      [fund.id, user.id],
    ),
  ]);
  const open = fund.status === "live" && !(fund.closes_on && isoDate(fund.closes_on) < today());
  const canReserve = open && fund.owner_user_id !== user.id && (canManage || (await isLetIn(db, fund.id, user.id)));
  return {
    canManage,
    canReserve,
    unitsHeld: Number(held?.units ?? 0),
    unitsReserved: fund.status === "live" ? Number(reserved?.units ?? 0) : 0,
    room: canReserve ? await stableRoomFor(db, fund, user.id) : null,
  };
}

export async function buildStableFundDto(db: Queryable, fund: Row, user: AuthUser | null | undefined): Promise<StableFundDto> {
  const [{ horses }, record, taken, owners, viewer] = await Promise.all([
    horsesOf(db, fund.stable_id),
    stableRecord(db, fund.stable_id),
    one(
      db,
      `SELECT COALESCE(SUM(units) FILTER (WHERE status IN ('reserved', 'funded')), 0) AS taken,
              COALESCE(SUM(units) FILTER (WHERE status = 'funded'), 0)                AS funded,
              COUNT(DISTINCT user_id) FILTER (WHERE status IN ('reserved', 'funded')) AS members
         FROM stable_fund_reservations WHERE fund_id = $1`,
      [fund.id],
    ),
    one(db, `SELECT COUNT(*) AS members FROM stable_fund_holdings WHERE fund_id = $1 AND NOT is_principal`, [fund.id]),
    viewerOf(db, fund, user),
  ]);
  const closing = closingOf(fund);
  return {
    id: fund.id,
    status: fund.status,
    stable: toStableDto(fund.stable),
    terms: toTermsDto(fund),
    horses,
    record,
    unitsTaken: closing ? closing.unitsSold : Number(taken?.taken ?? 0),
    unitsFunded: closing ? closing.unitsSold : Number(taken?.funded ?? 0),
    members: closing ? Number(owners?.members ?? 0) : Number(taken?.members ?? 0),
    wentLiveAt: iso(fund.went_live_at),
    closedAt: iso(fund.closed_at),
    closing,
    securitiesPath: fund.securities_path,
    investorEligibility: fund.investor_eligibility,
    viewer,
  };
}

// --- the stable's account ----------------------------------------------------------------------

async function accountEntries(db: Queryable, fundId: string): Promise<StableAccountEntryDto[]> {
  const rows = await db.query(
    `SELECT e.*, h.name AS horse_name, h.slug AS horse_slug,
            EXISTS (SELECT 1 FROM stable_fund_entries r WHERE r.reverses_entry_id = e.id) AS reversed
       FROM stable_fund_entries e
       LEFT JOIN offerings o ON o.id = e.offering_id
       LEFT JOIN horses h ON h.id = o.horse_id
      WHERE e.fund_id = $1
      ORDER BY e.entry_date DESC, e.seq DESC`,
    [fundId],
  );
  return rows.map((row) => {
    const category = row.category as StableAccountCategory;
    return {
      id: row.id,
      entryDate: isoDate(row.entry_date),
      category,
      amountCents: Number(row.amount_cents),
      memo: row.memo,
      horseName: row.horse_name ?? null,
      horseSlug: row.horse_slug ?? null,
      reversesEntryId: row.reverses_entry_id ?? null,
      reversed: !!row.reversed,
      reversible: REVERSIBLE_STABLE_ACCOUNT_CATEGORIES.includes(category) && !row.reverses_entry_id && !row.reversed,
      createdAt: isoRequired(row.created_at),
    };
  });
}

function toLine(row: Row, ownerUserId: string): StablePaymentLineDto {
  return {
    id: row.id,
    name: row.full_name,
    isPrincipal: row.user_id === ownerUserId,
    units: Number(row.units),
    amountCents: Number(row.amount_cents),
    status: row.status,
    paidAt: iso(row.paid_at),
  };
}

async function payoutsOf(db: Queryable, fund: Row): Promise<StablePayoutDto[]> {
  const [payouts, lines] = await Promise.all([
    db.query(`SELECT * FROM stable_fund_payouts WHERE fund_id = $1 ORDER BY declared_on DESC, created_at DESC, id`, [fund.id]),
    db.query(
      `SELECT l.*, u.full_name FROM stable_fund_payout_lines l
         JOIN stable_fund_payouts p ON p.id = l.payout_id
         JOIN users u ON u.id = l.user_id
        WHERE p.fund_id = $1
        ORDER BY l.units DESC, u.full_name, l.id`,
      [fund.id],
    ),
  ]);
  return payouts.map((payout) => ({
    id: payout.id,
    declaredOn: isoDate(payout.declared_on),
    totalCents: Number(payout.total_cents),
    memo: payout.memo,
    status: payout.status,
    lines: lines.filter((line) => line.payout_id === payout.id).map((line) => toLine(line, fund.owner_user_id)),
  }));
}

async function callsOf(db: Queryable, fund: Row): Promise<StableCallDto[]> {
  const [calls, lines] = await Promise.all([
    db.query(`SELECT * FROM stable_fund_calls WHERE fund_id = $1 ORDER BY called_on DESC, created_at DESC, id`, [fund.id]),
    db.query(
      `SELECT l.*, u.full_name FROM stable_fund_call_lines l
         JOIN stable_fund_calls c ON c.id = l.call_id
         JOIN users u ON u.id = l.user_id
        WHERE c.fund_id = $1
        ORDER BY l.units DESC, u.full_name, l.id`,
      [fund.id],
    ),
  ]);
  return calls.map((call) => ({
    id: call.id,
    calledOn: isoDate(call.called_on),
    dueOn: isoDate(call.due_on),
    totalCents: Number(call.total_cents),
    purpose: call.purpose,
    status: call.status,
    lines: lines.filter((line) => line.call_id === call.id).map((line) => toLine(line, fund.owner_user_id)),
  }));
}

// --- the stable's office ------------------------------------------------------------------------

async function buildManageFund(db: Queryable, fund: Row, user: AuthUser): Promise<ManageStableFundDto> {
  const [dto, reservations, owners, balanceCents, entries, payouts, calls, feeMonths] = await Promise.all([
    buildStableFundDto(db, fund, user),
    db.query(
      `SELECT r.*, u.full_name, u.email FROM stable_fund_reservations r
         JOIN users u ON u.id = r.user_id
        WHERE r.fund_id = $1
        ORDER BY r.created_at DESC, r.id`,
      [fund.id],
    ),
    db.query(
      `SELECT hd.*, u.full_name, u.email FROM stable_fund_holdings hd
         JOIN users u ON u.id = hd.user_id
        WHERE hd.fund_id = $1
        ORDER BY hd.is_principal DESC, hd.units DESC, u.full_name, hd.user_id`,
      [fund.id],
    ),
    fund.status === "active" ? stableBalance(db, fund.id) : Promise.resolve(0),
    accountEntries(db, fund.id),
    payoutsOf(db, fund),
    callsOf(db, fund),
    feeMonthsFor(db, fund),
  ]);
  return {
    fund: dto,
    inviteCode: fund.status === "live" ? (fund.invite_code ?? null) : null,
    reviewNotes: fund.review_notes ?? null,
    reservations: reservations.map(
      (row): StableReservationDto => ({
        id: row.id,
        userId: row.user_id,
        name: row.full_name,
        email: row.email,
        units: Number(row.units),
        totalCents: Number(row.total_cents),
        status: row.status,
        paymentReference: row.payment_reference ?? null,
        cancelledReason: row.cancelled_reason ?? null,
        createdAt: isoRequired(row.created_at),
        fundedAt: iso(row.funded_at),
      }),
    ),
    owners: owners.map(
      (row): StableOwnerDto => ({
        userId: row.user_id,
        name: row.full_name,
        email: row.email,
        units: Number(row.units),
        isPrincipal: !!row.is_principal,
        since: isoRequired(row.acquired_at),
      }),
    ),
    balanceCents,
    entries,
    payouts,
    calls,
    feeMonths: feeMonths.map((month) => ({ ...month, label: formatFeeMonth(month.month) })),
  };
}

/** The stable's office: its offering of shares if it has one, and what a share would be a share of. */
export async function buildManageStableShares(db: Queryable, stableId: string, user: AuthUser): Promise<ManageStableSharesDto> {
  const stable = await one(db, `SELECT * FROM stables WHERE id = $1`, [stableId]);
  if (!stable || (user.role !== "admin" && stable.owner_user_id !== user.id)) throw notFound("That stable");
  const fund = await currentFundOf(db, stableId);
  const [{ horses }, record, current] = await Promise.all([
    horsesOf(db, stableId),
    stableRecord(db, stableId),
    fund ? buildManageFund(db, fund, user) : Promise.resolve(null),
  ]);
  return { stable: toStableDto(stable), current, horses, record };
}

// --- an owner's statement ----------------------------------------------------------------------

export async function buildStableShareStatement(db: Queryable, fundId: string, user: AuthUser): Promise<StableShareStatementDto> {
  const fund = await findFundRow(db, fundId);
  if (!fund || fund.status !== "active") throw notFound("That statement");
  const holding = await one(db, `SELECT units FROM stable_fund_holdings WHERE fund_id = $1 AND user_id = $2`, [fundId, user.id]);
  if (!holding) throw notFound("That statement");
  const units = Number(holding.units);
  const unitsTotal = Number(fund.units_total);
  const fraction = units / unitsTotal;
  const issuedOn = sharesIssuedOn(fund);

  const [dto, balanceCents, entries, parts, payoutLines, callLines] = await Promise.all([
    buildStableFundDto(db, fund, user),
    stableBalance(db, fundId),
    accountEntries(db, fundId),
    horsesOf(db, fund.stable_id),
    db.query(
      `SELECT l.*, u.full_name, p.declared_on, p.memo FROM stable_fund_payout_lines l
         JOIN stable_fund_payouts p ON p.id = l.payout_id
         JOIN users u ON u.id = l.user_id
        WHERE p.fund_id = $1 AND l.user_id = $2
        ORDER BY p.declared_on DESC, p.created_at DESC`,
      [fundId, user.id],
    ),
    db.query(
      `SELECT l.*, u.full_name, c.called_on, c.due_on, c.purpose FROM stable_fund_call_lines l
         JOIN stable_fund_calls c ON c.id = l.call_id
         JOIN users u ON u.id = l.user_id
        WHERE c.fund_id = $1 AND l.user_id = $2
        ORDER BY c.called_on DESC, c.created_at DESC`,
      [fundId, user.id],
    ),
  ]);
  const since = await horseMoney(
    db,
    parts.horses.map((horse) => horse.offeringId),
    issuedOn,
  );
  const horses = parts.horses.map((horse): StatementHorseDto => {
    const shares = horseSharesThroughStable(units, unitsTotal, horse.stableUnits);
    const part = horse.unitsTotal > 0 ? shares / horse.unitsTotal : 0;
    const money = since.get(horse.offeringId) ?? { pursesCents: 0, billsCents: 0 };
    return {
      ...horse,
      shares,
      fraction: part,
      pursesSinceCents: money.pursesCents,
      billsSinceCents: money.billsCents,
      // Whole-number arithmetic: the same fractions multiplied together can land a cent off.
      myPursesCents: moneyThroughStable(money.pursesCents, units, unitsTotal, horse.stableUnits, horse.unitsTotal),
      myBillsCents: moneyThroughStable(money.billsCents, units, unitsTotal, horse.stableUnits, horse.unitsTotal),
    };
  });
  return {
    fund: dto,
    units,
    fraction,
    balanceCents,
    // In whole numbers, rounded down: the product can pass what a floating-point number holds exactly.
    myBalanceCents: partRoundedDown(balanceCents, units, unitsTotal),
    entries,
    horses,
    payouts: payoutLines.map((row) => ({
      ...toLine(row, fund.owner_user_id),
      payoutId: row.payout_id,
      declaredOn: isoDate(row.declared_on),
      memo: row.memo,
    })),
    calls: callLines.map((row) => ({
      ...toLine(row, fund.owner_user_id),
      callId: row.call_id,
      calledOn: isoDate(row.called_on),
      dueOn: isoDate(row.due_on),
      purpose: row.purpose,
    })),
  };
}

// --- the portfolio and the review queue -------------------------------------------------------

/** Stables a member owns part of, has reserved shares in, or has been invited to while the offering is open. */
export async function loadPortfolioStableShares(db: Queryable, userId: string): Promise<PortfolioStableShareDto[]> {
  const funds = await db.query(
    `${FUND_SELECT}
      WHERE f.id IN (SELECT fund_id FROM stable_fund_holdings WHERE user_id = $1)
         OR (f.status = 'live' AND f.id IN (SELECT fund_id FROM stable_fund_reservations
                                             WHERE user_id = $1 AND status IN ('reserved', 'funded')))
         OR (f.status = 'live' AND f.id IN (SELECT fund_id FROM stable_fund_invites WHERE user_id = $1))
      ORDER BY s.name, f.id`,
    [userId],
  );
  if (funds.length === 0) return [];
  const ids = funds.map((fund) => fund.id as string);
  const [holdings, reservations] = await Promise.all([
    db.query(`SELECT fund_id, units FROM stable_fund_holdings WHERE user_id = $1 AND fund_id = ANY($2)`, [userId, ids]),
    db.query(
      `SELECT * FROM stable_fund_reservations
        WHERE user_id = $1 AND fund_id = ANY($2) AND status IN ('reserved', 'funded')
        ORDER BY created_at DESC, id`,
      [userId, ids],
    ),
  ]);
  return funds
    .filter((fund) => fund.owner_user_id !== userId)
    .map((fund) => ({
      fundId: fund.id,
      stable: { name: fund.stable.name, slug: fund.stable.slug, silks: fund.stable.silks },
      status: fund.status,
      unitsHeld: Number(holdings.find((row) => row.fund_id === fund.id)?.units ?? 0),
      unitsTotal: Number(fund.units_total),
      unitPriceCents: Number(fund.unit_price_cents),
      reservations:
        fund.status === "live"
          ? reservations
              .filter((row) => row.fund_id === fund.id)
              .map((row) => ({
                id: row.id,
                units: Number(row.units),
                totalCents: Number(row.total_cents),
                status: row.status,
                createdAt: isoRequired(row.created_at),
              }))
          : [],
    }));
}

export async function listStableFundsForReview(db: Queryable): Promise<StableFundReviewItemDto[]> {
  const funds = await db.query(`${FUND_SELECT} WHERE f.status = 'in_review' ORDER BY f.submitted_at, f.id`);
  return Promise.all(
    funds.map(async (fund) => ({
      id: fund.id,
      stable: toStableDto(fund.stable),
      terms: toTermsDto(fund),
      horses: (await horsesOf(db, fund.stable_id)).horses,
      submittedAt: iso(fund.submitted_at),
    })),
  );
}
