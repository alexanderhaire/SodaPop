/**
 * The HTTP application: security headers, the JSON API under /api, stored
 * files under /uploads, and (when it has been built) the web app itself.
 */

import fs from "node:fs";
import path from "node:path";
import express, { type ErrorRequestHandler, type Express, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import multer from "multer";
import { authRoutes, loadUser } from "./auth.ts";
import { clientAddressFrom } from "./clientAddress.ts";
import type { AppContext } from "./context.ts";
import { dataApiRoutes } from "./dataApi.ts";
import { mcpRoutes } from "./mcp.ts";
import { memberMcpRoutes } from "./memberMcp.ts";
import { oauthRoutes } from "./oauth.ts";
import { HttpError } from "./lib/errors.ts";
import { previewFor, withPreview } from "./preview.ts";
import { tradeApiRoutes } from "./tradeApi.ts";
import { adminRoutes } from "./routes/admin.ts";
import { marketRoutes } from "./routes/market.ts";
import { manageRoutes } from "./routes/manage.ts";
import { memberRoutes } from "./routes/member.ts";
import { programRoutes } from "./routes/programs.ts";
import { publicRoutes } from "./routes/public.ts";
import { uploadRoutes } from "./routes/uploads.ts";
import { setCalendarTimeZone } from "./lib/dates.ts";

/**
 * Reject state-changing requests that a browser sent from another site. The
 * session cookie is SameSite=Lax, which already stops it travelling on
 * cross-site POSTs; this is a second, independent check.
 */
function sameOriginOnly(ctx: AppContext): RequestHandler {
  return (req, _res, next) => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
    const origin = req.get("origin");
    if (origin) {
      const own = `${req.protocol}://${req.get("host")}`;
      if (origin !== own && !ctx.config.allowedOrigins.includes(origin)) {
        throw new HttpError(403, "bad_origin", "This request did not come from the SodaPop site.");
      }
      return next();
    }
    const site = req.get("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none") {
      throw new HttpError(403, "bad_origin", "This request did not come from the SodaPop site.");
    }
    next();
  };
}

const errorHandler: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error);
  // No cache keeps a refusal, whatever the route had said about its answers before it failed: an error that a
  // shared cache held would be served to the next visitors in place of the page or the figures.
  const send = (status: number, code: string, message: string, fields?: Record<string, string>) =>
    res.status(status).set("Cache-Control", "no-store").json({ error: { code, message, ...(fields ? { fields } : {}) } });

  if (error instanceof HttpError) return send(error.status, error.code, error.message, error.fields);
  if (error instanceof multer.MulterError) {
    return error.code === "LIMIT_FILE_SIZE"
      ? send(413, "too_large", "That file is larger than 10 MB.")
      : send(400, "bad_request", "That upload could not be read.");
  }
  if (error?.type === "entity.parse.failed") return send(400, "bad_request", "The request was not valid JSON.");
  if (error?.type === "entity.too.large") return send(413, "too_large", "That request is too large.");
  // Anything else Express or the body reader turned away before a handler ran, such as an address that cannot be
  // decoded or a body in a character set nobody reads: the error carries the status to answer with.
  const status: unknown = error?.status ?? error?.statusCode;
  if (typeof status === "number" && Number.isInteger(status) && status >= 400 && status < 500) {
    return send(status, "bad_request", "That request could not be read.");
  }
  // Two people creating the same thing at the same moment.
  if (error?.code === "23505") return send(409, "conflict", "That already exists. Please try again.");
  // A date or time Postgres cannot read. Inputs are checked before they reach it; this is the backstop.
  if (error?.code === "22007" || error?.code === "22008") return send(400, "bad_request", "One of the dates given does not exist.");
  // Text Postgres cannot store: a NUL character, which JSON can carry and no column can hold.
  if (error?.code === "22021") return send(400, "bad_request", "That request holds a character that cannot be stored.");

  console.error(`[error] ${req.method} ${req.originalUrl}`, error);
  return send(500, "internal", "Something went wrong on our side. Please try again.");
};

export function createApp(ctx: AppContext): Express {
  const { config } = ctx;
  setCalendarTimeZone(config.timeZone);
  const production = config.env === "production";
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  // Before every route and rate limit: the visitor's address, where the proxy in front names it in a header.
  if (config.clientIpHeader) app.use(clientAddressFrom(config.clientIpHeader));

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", "data:", "blob:", "https:"],
          mediaSrc: ["'self'"],
          fontSrc: ["'self'", "data:"],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
          ...(production ? { upgradeInsecureRequests: [] } : {}),
        },
      },
      crossOriginEmbedderPolicy: false,
      strictTransportSecurity: production ? { maxAge: 15_552_000, includeSubDomains: false } : false,
      referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    }),
  );

  app.get("/healthz", async (_req, res) => {
    await ctx.db.query("SELECT 1");
    res.json({ ok: true, database: ctx.db.kind });
  });

  // --- API ---------------------------------------------------------------------
  const uploads = uploadRoutes(ctx);
  const api = express.Router();
  api.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 1_200,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      skip: () => config.env === "test",
      message: { error: { code: "rate_limited", message: "Too many requests. Please slow down and try again shortly." } },
    }),
  );
  api.use((_req, res, next) => {
    // Responses depend on who is signed in; never let a shared cache keep them.
    res.set("Cache-Control", "no-store");
    next();
  });
  api.use(sameOriginOnly(ctx));
  api.use(express.json({ limit: "256kb" }));
  api.use(loadUser(ctx));
  api.use(authRoutes(ctx));
  api.use(publicRoutes(ctx));
  api.use(memberRoutes(ctx));
  api.use(manageRoutes(ctx));
  api.use(adminRoutes(ctx));
  api.use(marketRoutes(ctx));
  api.use(programRoutes(ctx));
  api.use(uploads.api);
  api.use((_req, _res, next) => next(new HttpError(404, "not_found", "There is nothing at this address.")));
  app.use("/api", api);

  app.use("/uploads", loadUser(ctx), uploads.files);

  // --- for programs and AI assistants ----------------------------------------------
  // Read-only, public listings only, no sign-in:
  app.use("/data/v1", dataApiRoutes(ctx));
  // A member's own program, signed in with a key: their account, and orders in the practice market.
  app.use("/trade/v1", tradeApiRoutes(ctx));
  // Acting for one member, signed in with a key or through OAuth (before /mcp, which it sits under):
  app.use("/mcp/member", memberMcpRoutes(ctx));
  app.use("/mcp", mcpRoutes(ctx));
  app.use(oauthRoutes(ctx));

  // --- web app -------------------------------------------------------------------
  const indexHtml = path.join(config.frontendDist, "index.html");
  if (fs.existsSync(indexHtml)) {
    app.use(
      express.static(config.frontendDist, {
        index: false,
        setHeaders(res, filePath) {
          const hashed = filePath.includes(`${path.sep}assets${path.sep}`);
          res.setHeader("Cache-Control", hashed ? "public, max-age=31536000, immutable" : "public, max-age=3600");
        },
      }),
    );
    // Client-side routes: any other page request gets the app shell, with the
    // tags that let a pasted link show the horse or stable it points at.
    const shell = fs.readFileSync(indexHtml, "utf8");
    app.get(/^\/(?!api\/|uploads\/).*$/, async (req, res, next) => {
      if (path.extname(req.path)) return next();
      const preview = await previewFor(ctx, req.path);
      res.set("Cache-Control", "no-cache");
      res.type("html").send(withPreview(shell, preview, `${req.protocol}://${req.get("host")}`, req.path));
    });
  }

  app.use((_req, _res, next) => next(new HttpError(404, "not_found", "There is nothing at this address.")));
  app.use(errorHandler);
  return app;
}
