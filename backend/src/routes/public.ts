import { Router } from "express";
import type { AppContext } from "../context.ts";
import { notFound } from "../lib/errors.ts";
import { toStableDto } from "../offerings/mappers.ts";
import { buildOfferingDetail, listPublicOfferings, listStableOfferings, requireVisibleOffering } from "../offerings/read.ts";
import { findStableBySlug } from "../services/listings.ts";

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
    const row = await requireVisibleOffering(ctx.db, { slug }, req.user);
    res.json(await buildOfferingDetail(ctx.db, row, req.user));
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

  return router;
}
