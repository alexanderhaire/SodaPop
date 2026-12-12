/**
 * The board: news from every horse on the public list, newest first, and the
 * shares held by the people closest to each horse.
 *
 * Only what the public pages already show comes through here: news posted for
 * everyone, about horses on the public list. Notes for owners, listings by
 * invitation and listings not yet approved never do.
 */

import {
  INSIDER_LABELS,
  INSIDER_ROLES,
  type BoardItemDto,
  type BoardPageDto,
  type InsiderHoldingDto,
  type InsiderRole,
  type UpdateKind,
} from "@sodapop/shared";
import type { Queryable, Row } from "../db/index.ts";
import { iso } from "../lib/dates.ts";
import { badRequest } from "../lib/errors.ts";
import { isSlug } from "../lib/slug.ts";

export const BOARD_PAGE_SIZE = 30;
export const BOARD_MAX_PAGE_SIZE = 100;

/** Kinds of news the board can be narrowed to: everything that is posted for everyone. */
export type BoardKind = Exclude<UpdateKind, "owners_note">;

export interface BoardQuery {
  kind?: BoardKind | null;
  /** Only this horse, by its slug. */
  horse?: string | null;
  /** Only news posted after this moment (an ISO timestamp, such as the postedAt of the newest item already seen). */
  since?: string | null;
  /** The `next` value of the page before. */
  before?: string | null;
  limit?: number;
}

// A cursor is the posting time to the microsecond, then the update's id.
const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/;

/** Any fixed number: the advisory lock every news item is written under. */
const NEWS_LOCK_KEY = 5_310_771;

/**
 * Write a news item. Items are stamped when written, under a lock held until
 * the transaction commits, so they become visible in the order of their
 * stamps: a follower asking for news `since` the newest item it has seen never
 * misses one that was still being written. Callers lock the horse's row first.
 */
export async function insertNews(
  tx: Queryable,
  item: {
    id: string;
    offeringId: string;
    authorUserId: string | null;
    kind: string;
    title: string;
    body: string;
    visibility: "public" | "owners";
    at?: Date | null;
  },
): Promise<void> {
  await tx.query(`SELECT pg_advisory_xact_lock(${NEWS_LOCK_KEY})`);
  await tx.query(
    `INSERT INTO updates (id, offering_id, author_user_id, kind, title, body, visibility, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8::timestamptz, clock_timestamp()))`,
    [item.id, item.offeringId, item.authorUserId, item.kind, item.title, item.body, item.visibility, item.at ?? null],
  );
}

/**
 * Whether a timestamp names a moment that exists. The patterns above let
 * through Feb 30 or 25:00, which JavaScript quietly rolls over and Postgres
 * refuses.
 */
function realInstant(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(?:Z|[+-](\d{2}):(\d{2}))$/.exec(value);
  if (!match) return false;
  const [year, month, day, hour, minute, second = 0, offsetHours = 0, offsetMinutes = 0] = match
    .slice(1)
    .map((part) => (part === undefined ? undefined : Number(part))) as number[];
  const date = new Date(Date.UTC(year!, month! - 1, day!));
  return (
    year! >= 1900 &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month! - 1 &&
    date.getUTCDate() === day &&
    hour! <= 23 &&
    minute! <= 59 &&
    second <= 59 &&
    offsetHours <= 14 &&
    offsetMinutes <= 59
  );
}

/** Times are given to the microsecond, so that `since` and `before` never skip or repeat an item. */
const POSTED_AT = `to_char(u.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

export async function listBoard(db: Queryable, query: BoardQuery = {}): Promise<BoardPageDto> {
  const limit = Math.min(Math.max(Math.trunc(query.limit ?? BOARD_PAGE_SIZE), 1), BOARD_MAX_PAGE_SIZE);
  const params: unknown[] = [];
  const add = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };
  const where = ["u.visibility = 'public'", "o.audience = 'public'", "o.status IN ('live', 'active', 'wound_up')"];

  if (query.kind) where.push(`u.kind = ${add(query.kind)}`);
  if (query.horse) {
    // Checked here as well as where a query string is read: an assistant's tool hands its words straight to this.
    const horse = query.horse.trim().toLowerCase();
    if (!isSlug(horse)) throw badRequest("`horse` is a horse's slug, such as soda-pop.");
    where.push(`h.slug = ${add(horse)}`);
  }
  if (query.since) {
    if (!TIMESTAMP.test(query.since) || !realInstant(query.since)) {
      throw badRequest("Give `since` as a date and time, such as 2026-12-09T14:30:00Z.");
    }
    where.push(`u.created_at > ${add(query.since)}::timestamptz`);
  }
  if (query.before) {
    const cursor = CURSOR.exec(query.before);
    if (!cursor || !realInstant(cursor[1]!)) throw badRequest("That `before` value is not one this board gave out. Use the `next` value of the page before.");
    where.push(`(u.created_at, u.id) < (${add(cursor[1])}::timestamptz, ${add(cursor[2])}::uuid)`);
  }

  const rows = await db.query(
    `SELECT u.id, u.kind, u.title, u.body, ${POSTED_AT} AS posted_at,
            h.slug AS horse_slug, h.name AS horse_name, h.breed AS horse_breed, h.status AS horse_status,
            s.slug AS stable_slug, s.name AS stable_name, o.status AS offering_status
       FROM updates u
       JOIN offerings o ON o.id = u.offering_id
       JOIN horses h ON h.id = o.horse_id
       JOIN stables s ON s.id = o.stable_id
      WHERE ${where.join(" AND ")}
      ORDER BY u.created_at DESC, u.id DESC
      LIMIT ${add(limit + 1)}`,
    params,
  );

  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map(toBoardItem),
    next: rows.length > limit && last ? `${last.posted_at}_${last.id}` : null,
  };
}

function toBoardItem(row: Row): BoardItemDto {
  return {
    id: row.id,
    postedAt: row.posted_at,
    kind: row.kind,
    title: row.title,
    body: row.body,
    horse: { slug: row.horse_slug, name: row.horse_name, breed: row.horse_breed, status: row.horse_status },
    stable: { slug: row.stable_slug, name: row.stable_name },
    offeringStatus: row.offering_status,
  };
}

// --- insiders ------------------------------------------------------------------------

export const isInsiderRole = (value: unknown): value is InsiderRole => typeof value === "string" && value in INSIDER_ROLES;

interface InsiderGroup {
  kind: InsiderHoldingDto["kind"];
  people: Set<string>;
  units: number;
  unitsReserved: number;
  since: string | null;
}

const earlier = (a: string | null, b: string | null) => (a === null ? b : b === null ? a : a < b ? a : b);

/**
 * Shares held or reserved by the people closest to a horse, grouped by what
 * they do: the managing stable, SodaPop staff, and members who said they work
 * with the horse when they reserved. Members are never named.
 */
export async function loadInsiders(
  db: Queryable,
  offering: { id: string; status: string; unitsTotal: number; unitsRetained: number; stableName: string },
): Promise<InsiderHoldingDto[]> {
  const [held, reserved] = await Promise.all([
    db.query(
      `SELECT h.user_id, h.units, h.is_stable, h.acquired_at, us.role AS user_role, d.role AS insider_role
         FROM holdings h
         JOIN users us ON us.id = h.user_id
         LEFT JOIN insider_declarations d ON d.offering_id = h.offering_id AND d.user_id = h.user_id
        WHERE h.offering_id = $1 AND h.units > 0 AND (h.is_stable OR us.role = 'admin' OR d.role IS NOT NULL)`,
      [offering.id],
    ),
    db.query(
      `SELECT s.user_id, SUM(s.units) AS units, MIN(s.created_at) AS since, us.role AS user_role, d.role AS insider_role
         FROM subscriptions s
         JOIN users us ON us.id = s.user_id
         LEFT JOIN insider_declarations d ON d.offering_id = s.offering_id AND d.user_id = s.user_id
        WHERE s.offering_id = $1 AND s.status = 'reserved' AND (us.role = 'admin' OR d.role IS NOT NULL)
        GROUP BY s.user_id, us.role, d.role`,
      [offering.id],
    ),
  ]);

  const groups = new Map<InsiderHoldingDto["kind"], InsiderGroup>();
  const group = (kind: InsiderHoldingDto["kind"]) => {
    let found = groups.get(kind);
    if (!found) {
      found = { kind, people: new Set(), units: 0, unitsReserved: 0, since: null };
      groups.set(kind, found);
    }
    return found;
  };
  const kindOf = (row: Row, isStable: boolean): InsiderHoldingDto["kind"] | null => {
    if (isStable) return "stable";
    if (row.user_role === "admin") return "sodapop_staff";
    return isInsiderRole(row.insider_role) ? row.insider_role : null;
  };

  for (const row of held) {
    const kind = kindOf(row, row.is_stable === true);
    if (!kind) continue;
    const entry = group(kind);
    entry.people.add(row.user_id);
    entry.units += Number(row.units);
    entry.since = earlier(entry.since, iso(row.acquired_at));
  }
  for (const row of reserved) {
    const kind = kindOf(row, false);
    if (!kind) continue;
    const entry = group(kind);
    entry.people.add(row.user_id);
    entry.unitsReserved += Number(row.units);
    entry.since = earlier(entry.since, iso(row.since));
  }
  // Until an offering closes, the stable's own shares are the ones it will keep at closing.
  if (!groups.has("stable") && offering.status === "live" && offering.unitsRetained > 0) {
    groups.set("stable", { kind: "stable", people: new Set(["stable"]), units: offering.unitsRetained, unitsReserved: 0, since: null });
  }

  const order: InsiderHoldingDto["kind"][] = ["stable", "trainer", "stable_staff", "vet", "rider", "other", "sodapop_staff"];
  return order.flatMap((kind) => {
    const entry = groups.get(kind);
    if (!entry) return [];
    return [
      {
        kind,
        label:
          kind === "stable"
            ? `${offering.stableName}, which manages the horse`
            : kind === "sodapop_staff"
              ? "SodaPop staff"
              : INSIDER_LABELS[kind],
        people: entry.people.size,
        units: entry.units,
        unitsReserved: entry.unitsReserved,
        percent: offering.unitsTotal > 0 ? Math.round((entry.units / offering.unitsTotal) * 10_000) / 100 : 0,
        since: entry.since,
      },
    ];
  });
}

/** Record how a member works with a horse. A later answer of a different role replaces the earlier one; "no" never removes it. */
export async function declareInsider(db: Queryable, offeringId: string, userId: string, role: InsiderRole): Promise<boolean> {
  const existing = await db.query(`SELECT role FROM insider_declarations WHERE offering_id = $1 AND user_id = $2`, [
    offeringId,
    userId,
  ]);
  if (existing[0]?.role === role) return false;
  await db.query(
    `INSERT INTO insider_declarations (offering_id, user_id, role) VALUES ($1, $2, $3)
     ON CONFLICT (offering_id, user_id) DO UPDATE SET role = EXCLUDED.role, declared_at = now()`,
    [offeringId, userId, role],
  );
  return true;
}
