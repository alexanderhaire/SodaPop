/**
 * The value of a share on the books, from the closing on (shared/src/value.ts),
 * with the races, payouts and calls that moved it, for the chart on a horse's
 * page, the owners' statements and assistants.
 */

import {
  formatUsd,
  isClaimingRace,
  ordinal,
  perShare,
  valueHistory,
  WIND_UP_REASONS,
  type ValueEventDto,
  type ValueHistoryDto,
  type WindUpReason,
} from "@sodapop/shared";
import type { Queryable, Row } from "../db/index.ts";
import { calendarDate, today } from "../lib/dates.ts";

const usd2 = (cents: number) => formatUsd(cents, { cents: "always" });
const aShare = (cents: number) => `${usd2(Math.abs(cents))} a share`;

function finishWords(race: Row): string {
  if (race.finish_position === null) return "Did not finish";
  if (race.finish_position === 1) return race.dead_heat_count > 1 ? "Dead heat for first" : "Won";
  const place = `${ordinal(race.finish_position)} of ${race.field_size}`;
  return race.dead_heat_count > 1 ? `Dead heat, ${place}` : place;
}

/**
 * The history for an offering row (as `OFFERING_SELECT` or `lockOffering`
 * reads it). Null until the offering has closed.
 */
export async function loadValueHistory(db: Queryable, row: Row): Promise<ValueHistoryDto | null> {
  if (!row.closed_at) return null;
  const units = Number(row.units_total);
  const closedOn = calendarDate(row.closed_at);
  const [entries, races, payouts, calls] = await Promise.all([
    db.query(`SELECT entry_date, amount_cents, category FROM ledger_entries WHERE offering_id = $1`, [row.id]),
    db.query(
      `SELECT race_date, track, race_class, field_size, finish_position, dead_heat_count, gross_purse_cents, deductions_cents,
              claiming_price_cents
         FROM races WHERE offering_id = $1 AND voided_at IS NULL ORDER BY race_date`,
      [row.id],
    ),
    db.query(`SELECT declared_on, kind, total_cents FROM distributions WHERE offering_id = $1 AND status <> 'cancelled'`, [row.id]),
    db.query(`SELECT called_on, total_cents, purpose FROM capital_calls WHERE offering_id = $1 AND status <> 'cancelled'`, [row.id]),
  ]);

  const ledger = entries.map((entry) => ({
    entryDate: String(entry.entry_date),
    amountCents: Number(entry.amount_cents),
    category: entry.category,
  }));
  const windUp: { effectiveOn: string; reason: WindUpReason } | null = row.wind_up
    ? { effectiveOn: row.wind_up.effectiveOn, reason: row.wind_up.reason }
    : null;
  // A wound-up horse's chart ends when its books closed, after the last payout.
  const lastEntry = ledger.reduce((latest, entry) => (entry.entryDate > latest ? entry.entryDate : latest), closedOn);
  const through =
    row.status === "wound_up" && row.wound_up_at
      ? [calendarDate(row.wound_up_at), lastEntry, windUp?.effectiveOn ?? closedOn].sort().at(-1)!
      : today();

  const history = valueHistory({
    unitsTotal: units,
    closedOn,
    valuationCents: Number(row.valuation_cents),
    entries: ledger,
    claimingRaces: races
      .filter((race) => race.claiming_price_cents !== null && isClaimingRace(race.race_class))
      .map((race) => ({ raceDate: String(race.race_date), claimingPriceCents: Number(race.claiming_price_cents) })),
    windUp,
    through,
  });

  const events: ValueEventDto[] = [];
  for (const race of races) {
    const net = Number(race.gross_purse_cents) - Number(race.deductions_cents);
    const claim = race.claiming_price_cents === null ? "" : `, running for a ${formatUsd(Number(race.claiming_price_cents))} claiming price`;
    const money = net === 0 ? "" : net > 0 ? `: ${aShare(perShare(net, units))} after deductions` : `: cost ${aShare(perShare(net, units))}`;
    events.push({
      date: String(race.race_date),
      kind: "race",
      text: `${finishWords(race)} at ${race.track}${claim}${money}`,
      perShareCents: net === 0 ? null : perShare(net, units),
    });
  }
  for (const payout of payouts) {
    const each = perShare(Number(payout.total_cents), units);
    events.push({
      date: String(payout.declared_on),
      kind: "payout",
      text: `${payout.kind === "final" ? "Final payout" : "Payout"} to owners: ${aShare(each)}`,
      perShareCents: -each,
    });
  }
  for (const call of calls) {
    const each = perShare(Number(call.total_cents), units);
    events.push({ date: String(call.called_on), kind: "call", text: `Call for money: ${aShare(each)}, ${call.purpose}`, perShareCents: each });
  }
  const sales = ledger.filter((entry) => entry.category === "sale_proceeds" && entry.amountCents > 0);
  for (const sale of sales) {
    const how = windUp?.reason === "claimed" ? "Claimed" : windUp?.reason === "sold" ? "Sold" : "Sale or claim money in";
    events.push({
      date: sale.entryDate,
      kind: "sale",
      text: `${how}: ${formatUsd(sale.amountCents)} into the account`,
      perShareCents: perShare(sale.amountCents, units),
    });
  }
  if (windUp && sales.length === 0 && windUp.effectiveOn <= history.through) {
    events.push({ date: windUp.effectiveOn, kind: "left", text: WIND_UP_REASONS[windUp.reason], perShareCents: null });
  }
  events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  return {
    ...history,
    events: events.filter((event) => event.date <= history.through),
    unitsTotal: units,
    offeringPriceCents: Number(row.unit_price_cents),
  };
}

/** The value of one share on the books today. Null before the closing. */
export async function bookValuePerShare(db: Queryable, row: Row): Promise<number | null> {
  const history = await loadValueHistory(db, row);
  return history?.points.at(-1)?.perShareCents ?? null;
}
