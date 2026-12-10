import type { Request } from "express";
import type { AppContext } from "../context.ts";

/**
 * The address people reach the site at, for links and for what programs are
 * told: PUBLIC_URL when it is set, otherwise read from the request (behind a
 * proxy, only as far as TRUST_PROXY_HOPS allows).
 */
export function siteOrigin(ctx: AppContext, req: Request): string {
  return ctx.config.publicUrl ?? `${req.protocol}://${req.get("host")}`;
}
