/** Reads the board's query string, the same for the site, the data API and nothing else. */

import { UPDATE_KINDS } from "@sodapop/shared";
import { badRequest } from "../lib/errors.ts";
import { BOARD_MAX_PAGE_SIZE, BOARD_PAGE_SIZE, type BoardKind, type BoardQuery } from "./board.ts";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);

export function boardQueryFrom(query: Record<string, unknown>): BoardQuery {
  const kind = text(query.kind);
  if (kind !== null && (!(kind in UPDATE_KINDS) || kind === "owners_note")) {
    const allowed = Object.keys(UPDATE_KINDS).filter((key) => key !== "owners_note");
    throw badRequest(`\`kind\` must be one of: ${allowed.join(", ")}.`);
  }
  const horse = text(query.horse);
  if (horse !== null && !SLUG.test(horse.toLowerCase())) throw badRequest("`horse` is a horse's slug, such as soda-pop.");
  const limitText = text(query.limit);
  let limit = BOARD_PAGE_SIZE;
  if (limitText !== null) {
    limit = Number(limitText);
    if (!Number.isInteger(limit) || limit < 1 || limit > BOARD_MAX_PAGE_SIZE) {
      throw badRequest(`\`limit\` is a whole number from 1 to ${BOARD_MAX_PAGE_SIZE}.`);
    }
  }
  return { kind: kind as BoardKind | null, horse, since: text(query.since), before: text(query.before), limit };
}
