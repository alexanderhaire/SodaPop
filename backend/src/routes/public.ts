import { Router } from "express";
import type { AppContext } from "../context.ts";
import { notFound } from "../lib/errors.ts";
import { toStableDto } from "../offerings/mappers.ts";
import { INVITE_CODE_PATTERN } from "../lib/security.ts";
import { buildOfferingDetail, listPublicOfferings, listStableOfferings, resolveOffering } from "../offerings/read.ts";
import { buildStableFundDto, resolveStableFund } from "../offerings/stableShareRead.ts";
import { boardQueryFrom } from "../services/boardQuery.ts";
import { listBoard } from "../services/board.ts";
import { practiceMarketOn } from "../services/market.ts";
import { findStableBySlug } from "../services/listings.ts";
import { settleDueRaceVotes } from "../services/raceVotes.ts";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** What anyone can read without an account. */
export function publicRoutes(ctx: AppContext): Router {
  const router = Router();

  router.get("/offerings", async (_req, res) => {
    res.json(await listPublicOfferings(ctx.db));
  });

  router.get("/offerings/:slug", async (req, res) => {
    const slug = String(req.params.slug);
    if (!SLUG.test(slug)) throw notFound("That horse");
    // A listing by invitation is opened with the code from the stable's link: /horses/<slug>?invite=<code>.
    const invite = typeof req.query.invite === "string" && INVITE_CODE_PATTERN.test(req.query.invite) ? req.query.invite : null;
    const access = await resolveOffering(ctx.db, { slug }, req.user, invite);
    await settleDueRaceVotes(ctx);
    res.json(await buildOfferingDetail(ctx.db, access.row, req.user, { ...access, practiceMarket: await practiceMarketOn(ctx.db, ctx.config) }));
  });

  // The board: news from every horse on the public list, newest first.
  router.get("/board", async (req, res) => {
    const query = boardQueryFrom(req.query);
    await settleDueRaceVotes(ctx);
    res.json(await listBoard(ctx.db, query));
  });

  router.get("/stables/:slug", async (req, res) => {
    const slug = String(req.params.slug);
    if (!SLUG.test(slug)) throw notFound("That stable");
    const stable = await findStableBySlug(ctx.db, slug);
    if (!stable) throw notFound("That stable");
    const ownsIt = req.user?.role === "admin" || req.user?.id === stable.owner_user_id;
    res.json({
      stable: toStableDto(stable),
      offerings: await listStableOfferings(ctx.db, stable.id, !ownsIt),
    });
  });

  // Shares in a stable are offered only by invitation: /stables/<slug>/shares?invite=<code>.
  router.get("/stables/:slug/shares", async (req, res) => {
    const slug = String(req.params.slug);
    if (!SLUG.test(slug)) throw notFound("That stable");
    const invite = typeof req.query.invite === "string" && INVITE_CODE_PATTERN.test(req.query.invite) ? req.query.invite : null;
    const fund = await resolveStableFund(ctx.db, slug, req.user, invite);
    res.json(await buildStableFundDto(ctx.db, fund, req.user));
  });

  return router;
}
