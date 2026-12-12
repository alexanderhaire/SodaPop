/**
 * Read side: everything the API returns about offerings is assembled here.
 *
 * What a viewer sees depends on who they are:
 *   - anyone        public facts about a live, active or wound-up offering
 *                   (for a listing by invitation: anyone the stable gave its link to)
 *   - an owner      also the horse's books, deduction lines and owners-only posts
 *   - the manager   everything, including reservations and the cap table
 */

import {
  horseRoomUnderLimit,
  horseSharesThroughStable,
  ledgerCategoryInfo,
  needsRacingLicence,
  presetForJurisdiction,
  type CapitalCallDto,
  type CategoryTotalDto,
  type DistributionDto,
  type HolderDto,
  type LedgerCategory,
  type LedgerEntryDto,
  type ManageOfferingDto,
  type OfferingBooksDto,
  type OfferingDetailDto,
  type OfferingSummaryDto,
  type PortfolioDto,
  type PortfolioHoldingDto,
  type RaceDto,
  type StatementDto,
  type SubscriptionDto,
  type ViewerDto,
} from "@sodapop/shared";
import type { AuthUser } from "../auth.ts";
import { one, type Queryable, type Row } from "../db/index.ts";
import { calendarDate, iso, today } from "../lib/dates.ts";
import { forbidden, HttpError, notFound } from "../lib/errors.ts";
import { sameSecret } from "../lib/security.ts";
import { isSlug } from "../lib/slug.ts";
import { isInsiderRole, loadInsiders } from "../services/board.ts";
import { licensedOwners, memberLimit } from "../services/licences.ts";
import { listMyOrders, marketAvailability } from "../services/market.ts";
import { loadRaceVotes } from "../services/raceVotes.ts";
import { throughStableFor } from "../services/stableShares.ts";
import { bookValuePerShare, loadValueHistory } from "../services/value.ts";
import { loadPortfolioStableShares } from "./stableShareRead.ts";
import {
  toCapitalCallDto,
  toCapitalCallLineDto,
  toDistributionDto,
  toDistributionLineDto,
  toDocumentDto,
  toLedgerEntryDto,
  toRaceDto,
  toSubscriptionDto,
  toSummaryDto,
  toTermsDto,
  toUpdateDto,
} from "./mappers.ts";

/** Statuses anyone may see. Everything else is visible to the stable and SodaPop only. */
export const PUBLIC_STATUSES = ["live", "active", "wound_up"] as const;

export const OFFERING_SELECT = /* sql */ `
  SELECT o.*,
         to_jsonb(h.*) AS horse,
         to_jsonb(s.*) AS stable,
         COALESCE(sub.units_reserved, 0)      AS units_reserved,
         COALESCE(sub.units_funded, 0)        AS units_funded,
         COALESCE(hold.owners_count, 0)       AS owners_count,
         COALESCE(rr.race_starts, 0)          AS race_starts,
         COALESCE(rr.race_wins, 0)            AS race_wins,
         COALESCE(rr.race_seconds, 0)         AS race_seconds,
         COALESCE(rr.race_thirds, 0)          AS race_thirds,
         COALESCE(rr.race_earnings_cents, 0)  AS race_earnings_cents
    FROM offerings o
    JOIN horses h ON h.id = o.horse_id
    JOIN stables s ON s.id = o.stable_id
    LEFT JOIN (
      SELECT offering_id,
             SUM(units) FILTER (WHERE status = 'reserved') AS units_reserved,
             SUM(units) FILTER (WHERE status = 'funded')   AS units_funded
        FROM subscriptions
       GROUP BY offering_id
    ) sub ON sub.offering_id = o.id
    LEFT JOIN (
      SELECT offering_id, COUNT(*) FILTER (WHERE units > 0) AS owners_count
        FROM holdings
       GROUP BY offering_id
    ) hold ON hold.offering_id = o.id
    LEFT JOIN (
      SELECT offering_id,
             COUNT(*)                                    AS race_starts,
             COUNT(*) FILTER (WHERE finish_position = 1) AS race_wins,
             COUNT(*) FILTER (WHERE finish_position = 2) AS race_seconds,
             COUNT(*) FILTER (WHERE finish_position = 3) AS race_thirds,
             SUM(gross_purse_cents)                      AS race_earnings_cents
        FROM races
       WHERE voided_at IS NULL
       GROUP BY offering_id
    ) rr ON rr.offering_id = o.id
`;

const SUMMARY_ORDER = /* sql */ `
  ORDER BY CASE o.status
             WHEN 'live' THEN 0 WHEN 'active' THEN 1 WHEN 'wound_up' THEN 2
             WHEN 'in_review' THEN 3 WHEN 'changes_requested' THEN 4 WHEN 'draft' THEN 5 ELSE 6
           END,
           COALESCE(o.went_live_at, o.created_at) DESC,
           o.id
`;

export function canManage(row: Row, user: AuthUser | null | undefined): boolean {
  if (!user) return false;
  return user.role === "admin" || row.stable?.owner_user_id === user.id || row.owner_user_id === user.id;
}

// --- lists --------------------------------------------------------------------

export async function listPublicOfferings(db: Queryable): Promise<OfferingSummaryDto[]> {
  const rows = await db.query(
    `${OFFERING_SELECT} WHERE o.status IN ('live', 'active', 'wound_up') AND o.audience = 'public' ${SUMMARY_ORDER}`,
  );
  return rows.map(toSummaryDto);
}

export async function listStableOfferings(db: Queryable, stableId: string, publicOnly: boolean): Promise<OfferingSummaryDto[]> {
  const rows = await db.query(
    `${OFFERING_SELECT} WHERE o.stable_id = $1 ${
      publicOnly ? "AND o.status IN ('live', 'active', 'wound_up') AND o.audience = 'public'" : ""
    } ${SUMMARY_ORDER}`,
    [stableId],
  );
  return rows.map(toSummaryDto);
}

export async function listManagedOfferings(db: Queryable, user: AuthUser): Promise<OfferingSummaryDto[]> {
  const rows = await db.query(`${OFFERING_SELECT} WHERE s.owner_user_id = $1 ${SUMMARY_ORDER}`, [user.id]);
  return rows.map(toSummaryDto);
}

export async function listReviewQueue(db: Queryable): Promise<OfferingSummaryDto[]> {
  const rows = await db.query(`${OFFERING_SELECT} WHERE o.status = 'in_review' ORDER BY o.submitted_at, o.id`);
  return rows.map(toSummaryDto);
}

// --- one offering ---------------------------------------------------------------

export async function findOfferingRow(db: Queryable, by: { id: string } | { slug: string }): Promise<Row | null> {
  if ("id" in by) return one(db, `${OFFERING_SELECT} WHERE o.id = $1`, [by.id]);
  // Whatever is not a slug names no horse. It is turned away here, where every lookup by slug passes, and not only
  // in the routes, because some of it is text the database will not read.
  if (!isSlug(by.slug)) return null;
  return one(db, `${OFFERING_SELECT} WHERE h.slug = $1`, [by.slug]);
}

/**
 * Whether a member has been let in to a listing by invitation: they opened the
 * stable's link while signed in, or they already hold or have reserved shares.
 */
export async function hasInvitation(db: Queryable, offeringId: string, userId: string): Promise<boolean> {
  const rows = await db.query(
    `SELECT 1 FROM offering_invites WHERE offering_id = $1 AND user_id = $2
     UNION ALL
     SELECT 1 FROM holdings WHERE offering_id = $1 AND user_id = $2 AND units > 0
     UNION ALL
     SELECT 1 FROM subscriptions WHERE offering_id = $1 AND user_id = $2 AND status IN ('reserved', 'funded')
     LIMIT 1`,
    [offeringId, userId],
  );
  return rows.length > 0;
}

export interface OfferingAccess {
  row: Row;
  /** The listing is by invitation and this viewer is one of the invited. */
  invited: boolean;
}

/**
 * The offering if this viewer is allowed to know it exists; otherwise a 404.
 *
 * A listing by invitation is shown to its stable, to members already let in,
 * and to whoever holds the stable's link. A signed-in member who arrives with
 * the link is remembered, so the link is needed only once.
 */
export async function resolveOffering(
  db: Queryable,
  by: { id: string } | { slug: string },
  user: AuthUser | null | undefined,
  inviteCode?: string | null,
): Promise<OfferingAccess> {
  const row = await findOfferingRow(db, by);
  if (!row) throw notFound("That horse");
  if (canManage(row, user)) return { row, invited: false };
  if (!(PUBLIC_STATUSES as readonly string[]).includes(row.status)) throw notFound("That horse");
  if (row.audience !== "invited") return { row, invited: false };

  if (user && (await hasInvitation(db, row.id, user.id))) return { row, invited: true };
  if (inviteCode && row.invite_code && sameSecret(inviteCode, row.invite_code)) {
    if (user) {
      await db.query(`INSERT INTO offering_invites (offering_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [
        row.id,
        user.id,
      ]);
    }
    return { row, invited: true };
  }
  throw notFound("That horse");
}

/** As resolveOffering, for callers with no invitation link to offer. */
export async function requireVisibleOffering(
  db: Queryable,
  by: { id: string } | { slug: string },
  user: AuthUser | null | undefined,
): Promise<Row> {
  return (await resolveOffering(db, by, user)).row;
}

/**
 * The horse a member's program or assistant named by its slug, if that member
 * may know it exists: one on the public list, or one they were invited to or
 * manage. Null otherwise, and for anything that is not a slug. Capitals and
 * spaces around it are forgiven.
 */
export async function findVisibleOffering(db: Queryable, slug: string, user: AuthUser): Promise<OfferingAccess | null> {
  const wanted = slug.trim().toLowerCase();
  if (!isSlug(wanted)) return null;
  try {
    return await resolveOffering(db, { slug: wanted }, user, null);
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  }
}

async function viewerStake(db: Queryable, offeringId: string, user: AuthUser | null | undefined) {
  if (!user) return { unitsOwned: 0, unitsReserved: 0 };
  const row = await one(
    db,
    `SELECT
       COALESCE((SELECT units FROM holdings WHERE offering_id = $1 AND user_id = $2), 0) AS units_owned,
       COALESCE((SELECT SUM(units) FROM subscriptions
                  WHERE offering_id = $1 AND user_id = $2 AND status = 'reserved'), 0)   AS units_reserved`,
    [offeringId, user.id],
  );
  return { unitsOwned: Number(row?.units_owned ?? 0), unitsReserved: Number(row?.units_reserved ?? 0) };
}

export async function loadRaces(db: Queryable, offeringId: string, includeDeductions: boolean): Promise<RaceDto[]> {
  const rows = await db.query(
    `SELECT * FROM races WHERE offering_id = $1 AND voided_at IS NULL ORDER BY race_date DESC, created_at DESC, id`,
    [offeringId],
  );
  return rows.map((row) => toRaceDto(row, includeDeductions));
}

export async function loadBalance(db: Queryable, offeringId: string): Promise<number> {
  const row = await one(db, `SELECT COALESCE(SUM(amount_cents), 0) AS balance FROM ledger_entries WHERE offering_id = $1`, [
    offeringId,
  ]);
  return Number(row?.balance ?? 0);
}

async function loadEntries(db: Queryable, offeringId: string): Promise<LedgerEntryDto[]> {
  const rows = await db.query(
    `SELECT e.*, r.id AS reversed_by_entry_id
       FROM ledger_entries e
       LEFT JOIN ledger_entries r ON r.reverses_entry_id = e.id
      WHERE e.offering_id = $1
      ORDER BY e.entry_date DESC, e.seq DESC`,
    [offeringId],
  );
  return rows.map(toLedgerEntryDto);
}

function totalsByCategory(entries: readonly LedgerEntryDto[]): CategoryTotalDto[] {
  const totals = new Map<LedgerCategory, number>();
  for (const entry of entries) totals.set(entry.category, (totals.get(entry.category) ?? 0) + entry.amountCents);
  return [...totals.entries()]
    .filter(([, totalCents]) => totalCents !== 0)
    .map(([category, totalCents]) => ({ category, totalCents }));
}

/**
 * Average monthly spend on upkeep and administration over the last three full
 * calendar months (fewer if the offering closed more recently). Null until
 * there has been at least one full month on the books.
 *
 * Both dates are on SodaPop's calendar, the one ledger entries are dated on.
 * On the evening of a month's last day it is already next month in UTC, and
 * the month still running must not be counted as a full one.
 */
export function recentMonthlyBurn(entries: readonly Pick<LedgerEntryDto, "entryDate" | "category" | "amountCents">[], closedOn: string | null, todayOn: string): number | null {
  if (!closedOn) return null;
  const year = Number(todayOn.slice(0, 4));
  const month = Number(todayOn.slice(5, 7)) - 1;
  const monthStart = (offset: number) => new Date(Date.UTC(year, month + offset, 1)).toISOString().slice(0, 10);
  const windowEnd = monthStart(0);
  // Count only months that began after the books opened.
  let months = 0;
  for (let back = 1; back <= 3; back += 1) {
    if (monthStart(-back) >= closedOn) months = back;
  }
  if (months === 0) return null;
  const windowStart = monthStart(-months);
  let spent = 0;
  for (const entry of entries) {
    if (entry.entryDate < windowStart || entry.entryDate >= windowEnd) continue;
    const group = ledgerCategoryInfo(entry.category).group;
    if (group === "upkeep" || group === "administration") spent -= entry.amountCents;
  }
  return Math.max(Math.round(spent / months), 0);
}

export async function loadBooks(db: Queryable, offeringId: string, closedAt: string | null): Promise<OfferingBooksDto> {
  const entries = await loadEntries(db, offeringId);
  return {
    balanceCents: entries.reduce((sum, entry) => sum + entry.amountCents, 0),
    totalsByCategory: totalsByCategory(entries),
    entries,
    recentMonthlyBurnCents: recentMonthlyBurn(entries, closedAt ? calendarDate(closedAt) : null, today()),
  };
}

export async function buildOfferingDetail(
  db: Queryable,
  row: Row,
  user: AuthUser | null | undefined,
  access: { invited: boolean; practiceMarket?: boolean } = { invited: false },
): Promise<OfferingDetailDto> {
  const manages = canManage(row, user);
  const [stake, limit, through] = await Promise.all([
    viewerStake(db, row.id, user),
    memberLimit(db, row, row.horse.breed, user?.id ?? null),
    user ? throughStableFor(db, row, user.id) : Promise.resolve(null),
  ]);
  // The stable and paying owners see what is kept to owners.
  const seesOwnersOnly = manages || stake.unitsOwned > 0;
  const visibility = seesOwnersOnly ? "" : "AND visibility = 'public'";
  // Where a horse's shares trade, a buyer sees what a seller sees: its books are open to everyone who can see it.
  const seesBooks = seesOwnersOnly || (access.practiceMarket === true && marketAvailability(row, true, today()).on);

  const [documents, updates, races, books, value, insiders, raceVotes] = await Promise.all([
    db.query(`SELECT * FROM offering_documents WHERE offering_id = $1 ${visibility} ORDER BY created_at, id`, [row.id]),
    db.query(
      `SELECT u.*, CASE WHEN u.author_user_id = $2 THEN $3 ELSE 'SodaPop' END AS author_name
         FROM updates u
        WHERE u.offering_id = $1 ${visibility.replace("visibility", "u.visibility")}
        ORDER BY u.created_at DESC, u.id`,
      [row.id, row.stable.owner_user_id, row.stable.name],
    ),
    loadRaces(db, row.id, seesBooks),
    seesBooks && row.closed_at ? loadBooks(db, row.id, iso(row.closed_at)) : Promise.resolve(null),
    seesBooks && row.closed_at ? loadValueHistory(db, row) : Promise.resolve(null),
    loadInsiders(db, {
      id: row.id,
      status: row.status,
      unitsTotal: row.units_total,
      unitsRetained: row.units_retained,
      stableName: row.stable.name,
    }),
    loadRaceVotes(db, row.id, user?.id ?? null),
  ]);

  const viewer: ViewerDto = {
    signedIn: Boolean(user),
    canManage: manages,
    isAdmin: user?.role === "admin",
    invited: access.invited,
    unitsOwned: stake.unitsOwned,
    unitsReserved: stake.unitsReserved,
    maxUnits: limit.maxUnits,
    hasLicences: limit.hasLicences,
    throughStable: through
      ? {
          stableName: row.stable.name,
          stableSlug: row.stable.slug,
          stableUnits: through.memberStableUnits,
          shares: horseSharesThroughStable(through.memberStableUnits, through.fundUnitsTotal, through.stableUnitsInHorse),
          room:
            limit.maxUnits === null
              ? null
              : horseRoomUnderLimit({ ...through, directUnits: stake.unitsOwned + stake.unitsReserved, cap: limit.maxUnits }),
        }
      : null,
  };

  return {
    ...toSummaryDto(row),
    terms: toTermsDto(row),
    insiders,
    costProfile: row.cost_profile,
    raceTerms: row.race_terms,
    purseSchedule: row.purse_schedule,
    racingAssumptions: row.racing_assumptions,
    documents: documents.map(toDocumentDto),
    updates: updates.map(toUpdateDto),
    races,
    raceVotes,
    closingStatement: seesOwnersOnly ? (row.closing_statement ?? null) : null,
    // The reason and date are public; the note is written for the owners.
    windUp: row.wind_up ? { ...row.wind_up, note: seesOwnersOnly ? row.wind_up.note : null } : null,
    review: manages ? { notes: row.review_notes ?? null, reviewedAt: iso(row.reviewed_at) } : null,
    books,
    value,
    viewer,
  };
}

// --- manager view -----------------------------------------------------------------

const SUBSCRIPTION_SELECT = /* sql */ `
  SELECT sub.*, h.name AS horse_name, h.slug AS horse_slug,
         u.full_name AS member_name, u.email AS member_email,
         u.kyc_status AS member_kyc_status, u.accreditation_status AS member_accreditation_status
    FROM subscriptions sub
    JOIN offerings o ON o.id = sub.offering_id
    JOIN horses h ON h.id = o.horse_id
    JOIN users u ON u.id = sub.user_id
`;

async function loadSubscriptions(db: Queryable, offeringId: string): Promise<SubscriptionDto[]> {
  const rows = await db.query(
    `${SUBSCRIPTION_SELECT} WHERE sub.offering_id = $1
      ORDER BY CASE sub.status WHEN 'reserved' THEN 0 WHEN 'funded' THEN 1 ELSE 2 END, sub.created_at, sub.id`,
    [offeringId],
  );
  return rows.map((row) => toSubscriptionDto(row, true));
}

export async function loadHolders(db: Queryable, offering: Row): Promise<HolderDto[]> {
  const rows = await db.query(
    `SELECT hd.*, u.full_name, u.email, d.role AS insider_role
       FROM holdings hd
       JOIN users u ON u.id = hd.user_id
       LEFT JOIN insider_declarations d ON d.offering_id = hd.offering_id AND d.user_id = hd.user_id
      WHERE hd.offering_id = $1 AND hd.units > 0
      ORDER BY hd.units DESC, hd.acquired_at, hd.user_id`,
    [offering.id],
  );
  const threshold: number | null = offering.licensing_threshold_bps ?? null;
  // New York's line applies only to horses with more than 35 owners; with
  // fewer, every owner has to be licensed.
  const ownersOver = presetForJurisdiction(offering.jurisdiction)?.licensingOwnersOver ?? null;
  const licensed = await licensedOwners(
    db,
    offering,
    offering.horse.breed,
    rows.map((row) => row.user_id),
  );
  return rows.map((row) => ({
    userId: row.user_id,
    fullName: row.full_name,
    email: row.email,
    units: row.units,
    percent: (row.units / offering.units_total) * 100,
    isStable: row.is_stable,
    needsRacingLicence: needsRacingLicence({
      units: row.units,
      unitsTotal: offering.units_total,
      thresholdBps: threshold,
      owners: rows.length,
      ownersOver,
    }),
    licensed: licensed.has(row.user_id),
    insiderRole: isInsiderRole(row.insider_role) ? row.insider_role : null,
    acquiredAt: iso(row.acquired_at)!,
  }));
}

async function loadDistributions(db: Queryable, offeringId: string): Promise<DistributionDto[]> {
  const [distributions, lines] = await Promise.all([
    db.query(
      `SELECT * FROM distributions WHERE offering_id = $1 AND status <> 'cancelled' ORDER BY declared_on DESC, created_at DESC, id`,
      [offeringId],
    ),
    db.query(
      `SELECT l.*, u.full_name
         FROM distribution_lines l
         JOIN distributions d ON d.id = l.distribution_id
         JOIN users u ON u.id = l.user_id
        WHERE d.offering_id = $1 AND l.status <> 'cancelled'
        ORDER BY l.amount_cents DESC, l.id`,
      [offeringId],
    ),
  ]);
  return distributions.map((distribution) =>
    toDistributionDto(
      distribution,
      lines.filter((line) => line.distribution_id === distribution.id).map(toDistributionLineDto),
    ),
  );
}

async function loadCapitalCalls(db: Queryable, offeringId: string): Promise<CapitalCallDto[]> {
  const [calls, lines] = await Promise.all([
    db.query(`SELECT * FROM capital_calls WHERE offering_id = $1 ORDER BY called_on DESC, created_at DESC, id`, [offeringId]),
    db.query(
      `SELECT l.*, u.full_name
         FROM capital_call_lines l
         JOIN capital_calls c ON c.id = l.capital_call_id
         JOIN users u ON u.id = l.user_id
        WHERE c.offering_id = $1 AND l.status <> 'cancelled'
        ORDER BY l.amount_cents DESC, l.id`,
      [offeringId],
    ),
  ]);
  return calls.map((call) =>
    toCapitalCallDto(call, lines.filter((line) => line.capital_call_id === call.id).map(toCapitalCallLineDto)),
  );
}

export async function buildManageOffering(db: Queryable, offeringId: string, user: AuthUser): Promise<ManageOfferingDto> {
  const row = await findOfferingRow(db, { id: offeringId });
  if (!row) throw notFound("That offering");
  if (!canManage(row, user)) throw forbidden("Only the listing stable can manage this horse.");
  const [offering, subscriptions, holders, distributions, capitalCalls] = await Promise.all([
    buildOfferingDetail(db, row, user),
    loadSubscriptions(db, row.id),
    loadHolders(db, row),
    loadDistributions(db, row.id),
    loadCapitalCalls(db, row.id),
  ]);
  // A manager always sees the books once they exist, whether or not they hold shares personally.
  return {
    offering,
    inviteCode: row.audience === "invited" ? (row.invite_code ?? null) : null,
    subscriptions,
    holders,
    distributions,
    capitalCalls,
  };
}

// --- member views -------------------------------------------------------------------

export async function buildPortfolio(db: Queryable, user: AuthUser): Promise<PortfolioDto> {
  const [offeringRows, holdingRows, paidIn, calls, distributions, balances, reservationRows, invitationRows, stableShares] = await Promise.all([
    db.query(
      `${OFFERING_SELECT}
        WHERE o.id IN (SELECT offering_id FROM holdings WHERE user_id = $1 AND units > 0)
        ${SUMMARY_ORDER}`,
      [user.id],
    ),
    db.query(`SELECT offering_id, units FROM holdings WHERE user_id = $1 AND units > 0`, [user.id]),
    db.query(
      `SELECT offering_id, SUM(total_cents) AS cents
         FROM subscriptions WHERE user_id = $1 AND status = 'funded' GROUP BY offering_id`,
      [user.id],
    ),
    db.query(
      `SELECT c.offering_id,
              COALESCE(SUM(l.amount_cents) FILTER (WHERE l.status = 'paid'), 0) AS paid_cents,
              COALESCE(SUM(l.amount_cents) FILTER (WHERE l.status = 'due'), 0)  AS due_cents
         FROM capital_call_lines l JOIN capital_calls c ON c.id = l.capital_call_id
        WHERE l.user_id = $1 GROUP BY c.offering_id`,
      [user.id],
    ),
    db.query(
      `SELECT d.offering_id,
              COALESCE(SUM(l.amount_cents) FILTER (WHERE l.status = 'paid'), 0)    AS paid_cents,
              COALESCE(SUM(l.amount_cents) FILTER (WHERE l.status = 'pending'), 0) AS pending_cents
         FROM distribution_lines l JOIN distributions d ON d.id = l.distribution_id
        WHERE l.user_id = $1 GROUP BY d.offering_id`,
      [user.id],
    ),
    db.query(
      `SELECT offering_id, SUM(amount_cents) AS cents
         FROM ledger_entries
        WHERE offering_id IN (SELECT offering_id FROM holdings WHERE user_id = $1 AND units > 0)
        GROUP BY offering_id`,
      [user.id],
    ),
    db.query(`${SUBSCRIPTION_SELECT} WHERE sub.user_id = $1 AND sub.status = 'reserved' ORDER BY sub.created_at DESC, sub.id`, [
      user.id,
    ]),
    db.query(
      `${OFFERING_SELECT}
        WHERE o.audience = 'invited' AND o.status = 'live'
          AND o.id IN (SELECT offering_id FROM offering_invites WHERE user_id = $1)
          AND o.id NOT IN (SELECT offering_id FROM holdings WHERE user_id = $1 AND units > 0)
          AND o.id NOT IN (SELECT offering_id FROM subscriptions WHERE user_id = $1 AND status IN ('reserved', 'funded'))
        ${SUMMARY_ORDER}`,
      [user.id],
    ),
    loadPortfolioStableShares(db, user.id),
  ]);

  const byOffering = <T extends Row>(rows: T[]) => new Map(rows.map((row) => [row.offering_id as string, row]));
  const unitsBy = byOffering(holdingRows);
  const paidInBy = byOffering(paidIn);
  const callsBy = byOffering(calls);
  const distributionsBy = byOffering(distributions);
  const balanceBy = byOffering(balances);

  // While a horse races: what a share is worth on the books, and the last practice trade.
  const racing = offeringRows.filter((row) => row.status === "active");
  const [bookValues, lastTrades, orders] = await Promise.all([
    Promise.all(racing.map(async (row) => [row.id as string, await bookValuePerShare(db, row)] as const)),
    racing.length === 0
      ? Promise.resolve([] as Row[])
      : db.query(
          `SELECT DISTINCT ON (offering_id) offering_id, price_cents
             FROM market_trades WHERE offering_id = ANY($1)
            ORDER BY offering_id, traded_at DESC, seq DESC`,
          [racing.map((row) => row.id)],
        ),
    listMyOrders(db, user.id, "open"),
  ]);
  const bookValueBy = new Map(bookValues);
  const lastTradeBy = byOffering(lastTrades);

  const holdings: PortfolioHoldingDto[] = offeringRows.map((row) => {
    const units: number = unitsBy.get(row.id)?.units ?? 0;
    const balance = Number(balanceBy.get(row.id)?.cents ?? 0);
    const lastTrade = lastTradeBy.get(row.id);
    return {
      offering: toSummaryDto(row),
      units,
      percent: (units / row.units_total) * 100,
      paidInCents: Number(paidInBy.get(row.id)?.cents ?? 0),
      contributedCents: Number(callsBy.get(row.id)?.paid_cents ?? 0),
      distributionsPaidCents: Number(distributionsBy.get(row.id)?.paid_cents ?? 0),
      distributionsPendingCents: Number(distributionsBy.get(row.id)?.pending_cents ?? 0),
      callsDueCents: Number(callsBy.get(row.id)?.due_cents ?? 0),
      shareOfBalanceCents: Math.floor((balance * units) / row.units_total),
      bookValuePerShareCents: bookValueBy.get(row.id) ?? null,
      lastTradePriceCents: lastTrade ? Number(lastTrade.price_cents) : null,
    };
  });

  const total = (pick: (holding: PortfolioHoldingDto) => number) => holdings.reduce((sum, holding) => sum + pick(holding), 0);
  return {
    holdings,
    reservations: reservationRows.map((row) => toSubscriptionDto(row, false)),
    invitations: invitationRows.map(toSummaryDto),
    stableShares,
    orders,
    totals: {
      paidInCents: total((h) => h.paidInCents),
      contributedCents: total((h) => h.contributedCents),
      distributionsPaidCents: total((h) => h.distributionsPaidCents),
      callsDueCents: total((h) => h.callsDueCents),
    },
  };
}

export async function buildStatement(db: Queryable, offeringId: string, user: AuthUser): Promise<StatementDto> {
  const row = await findOfferingRow(db, { id: offeringId });
  if (!row) throw notFound("That horse");
  const holding = await one(db, `SELECT units FROM holdings WHERE offering_id = $1 AND user_id = $2`, [row.id, user.id]);
  const units: number = holding?.units ?? 0;
  if (units <= 0) throw forbidden("Statements are available to owners of this horse.");

  const [books, races, distributionLines, callLines] = await Promise.all([
    loadBooks(db, row.id, iso(row.closed_at)),
    loadRaces(db, row.id, true),
    db.query(
      `SELECT l.id, l.amount_cents, l.status, d.declared_on, d.memo
         FROM distribution_lines l JOIN distributions d ON d.id = l.distribution_id
        WHERE d.offering_id = $1 AND l.user_id = $2 AND l.status <> 'cancelled'
        ORDER BY d.declared_on DESC, d.created_at DESC`,
      [row.id, user.id],
    ),
    db.query(
      `SELECT l.id, l.amount_cents, l.status, c.called_on, c.due_on, c.purpose
         FROM capital_call_lines l JOIN capital_calls c ON c.id = l.capital_call_id
        WHERE c.offering_id = $1 AND l.user_id = $2 AND l.status <> 'cancelled'
        ORDER BY c.called_on DESC, c.created_at DESC`,
      [row.id, user.id],
    ),
  ]);

  const share = (cents: number) => Math.round((cents * units) / row.units_total);
  return {
    offering: toSummaryDto(row),
    units,
    percent: (units / row.units_total) * 100,
    balanceCents: books.balanceCents,
    shareOfBalanceCents: Math.floor((books.balanceCents * units) / row.units_total),
    lines: books.totalsByCategory.map((total) => ({ ...total, shareCents: share(total.totalCents) })),
    entries: books.entries,
    distributions: distributionLines.map((line) => ({
      id: line.id,
      declaredOn: line.declared_on,
      memo: line.memo,
      amountCents: Number(line.amount_cents),
      status: line.status,
    })),
    capitalCalls: callLines.map((line) => ({
      id: line.id,
      calledOn: line.called_on,
      dueOn: line.due_on,
      purpose: line.purpose,
      amountCents: Number(line.amount_cents),
      status: line.status,
    })),
    races,
  };
}
