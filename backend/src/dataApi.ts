/**
 * The public data API, for people who want to work with SodaPop's figures in
 * code: the horses on the public list, their terms and costs, their results,
 * and what a race would pay. Read-only, no sign-in, the same horses and rules
 * as the public pages (see publicData.ts). Money is in integer cents and
 * percentages in basis points (1% = 100).
 *
 *   GET /data/v1/horses?which=open|all
 *   GET /data/v1/horses/:slug
 *   GET /data/v1/horses/:slug/race-day-payout?purse=40000&finish=1&fieldSize=8
 *   GET /data/v1/news?kind=&horse=&since=&before=&limit=
 *
 * News comes newest first. To follow it, ask with `since` set to the newest
 * `postedAt` you have; to page back, pass the `next` value as `before`.
 */

import express, { type RequestHandler, type Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { OfferingDetailDto } from "@sodapop/shared";
import type { AppContext } from "./context.ts";
import { HttpError } from "./lib/errors.ts";
import { publicHorse, publicHorses, racePayout, yearOfRacing } from "./publicData.ts";
import { listBoard } from "./services/board.ts";
import { boardQueryFrom } from "./services/boardQuery.ts";

export const DATA_API_VERSION = "v1";

const listQuery = z.object({ which: z.enum(["open", "all"]).default("open") });
const payoutQuery = z.object({
  purse: z.coerce.number().positive().max(50_000_000),
  finish: z.coerce.number().int().min(1).max(30),
  fieldSize: z.coerce.number().int().min(2).max(30).optional(),
});

function parse<T>(schema: z.ZodType<T>, query: unknown): T {
  const result = schema.safeParse(query);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) fields[issue.path.join(".") || "query"] = issue.message;
  throw new HttpError(400, "bad_query", "Some of the query parameters need attention.", fields);
}

/** The horse as the public sees it, without the parts that only make sense on a signed-in page. */
function publicView(offering: OfferingDetailDto) {
  const { viewer: _viewer, books: _books, review: _review, ...rest } = offering;
  return rest;
}

const notFound = () => new HttpError(404, "not_found", "There is no horse with that slug on SodaPop's public list.");

const publicData: RequestHandler = (_req, res, next) => {
  // Public figures that anyone may read, from any site; no cookies are read or set here.
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Cache-Control", "public, max-age=30");
  res.set("X-SodaPop-Data-Version", DATA_API_VERSION);
  next();
};

export function dataApiRoutes(ctx: AppContext): Router {
  const router = express.Router();
  router.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 900,
      // Draft 7's headers name no partition key. Shared caches may keep these answers (they are public), and
      // draft 8's key is a short hash of the visitor's address, which could be worked back to the address.
      standardHeaders: "draft-7",
      legacyHeaders: false,
      skip: () => ctx.config.env === "test",
      message: { error: { code: "rate_limited", message: "Too many requests. Please slow down and try again shortly." } },
    }),
  );
  router.use(publicData);

  router.get("/horses", async (req, res) => {
    const { which } = parse(listQuery, req.query);
    res.json({ horses: await publicHorses(ctx, which) });
  });

  // News from every horse on the public list, as the board on the site shows it.
  router.get("/news", async (req, res) => {
    res.set("Cache-Control", "public, max-age=5");
    res.json(await listBoard(ctx.db, boardQueryFrom(req.query)));
  });

  router.get("/horses/:slug", async (req, res) => {
    const offering = await publicHorse(ctx, req.params.slug);
    if (!offering) throw notFound();
    res.json({ horse: publicView(offering), yearOfRacing: yearOfRacing(offering) });
  });

  router.get("/horses/:slug/race-day-payout", async (req, res) => {
    const query = parse(payoutQuery, req.query);
    const offering = await publicHorse(ctx, req.params.slug);
    if (!offering) throw notFound();
    const result = racePayout(offering, { purseCents: Math.round(query.purse * 100), finishPosition: query.finish, fieldSize: query.fieldSize });
    if ("problem" in result) throw new HttpError(400, "bad_query", result.problem, { finish: result.problem });
    res.json(result);
  });

  router.use((req, _res, next) => {
    next(req.method === "GET" || req.method === "HEAD" ? new HttpError(404, "not_found", "There is nothing at this address.") : new HttpError(405, "read_only", "The data API is read-only. Use GET."));
  });

  return router;
}
