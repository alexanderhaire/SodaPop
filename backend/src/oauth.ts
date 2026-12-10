/**
 * Signing in programs through OAuth 2.1, the way MCP clients such as Claude
 * expect it: a program registers itself, sends the member to SodaPop to
 * approve it, and gets tokens that act for that member at /mcp/member and
 * nowhere else. The member sees the program on their account page and can
 * disconnect it at any time.
 *
 *   GET  /.well-known/oauth-protected-resource/mcp/member  what /mcp/member accepts (RFC 9728)
 *   GET  /.well-known/oauth-authorization-server            where to sign in (RFC 8414)
 *   POST /oauth/register    a program registers itself (RFC 7591)
 *   GET  /oauth/authorize   sends the member to the approval page, /oauth/consent
 *   POST /oauth/token       a code (with PKCE) or a refresh token for tokens
 *   POST /oauth/revoke      a program gives a token back (RFC 7009)
 *
 * The approval page answers through /api/oauth/requests/:id (routes/programs.ts).
 * The MCP SDK's handlers check each request's form; this file decides who gets what.
 */

import { authorizationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/authorize.js";
import { clientRegistrationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/register.js";
import { revocationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/revoke.js";
import { tokenHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/token.js";
import {
  InvalidClientMetadataError,
  InvalidGrantError,
  InvalidScopeError,
  InvalidTargetError,
  InvalidTokenError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import type { OAuthServerProvider } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { OAuthClientInformationFull, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import express, { type Request, type RequestHandler, type Response, type Router } from "express";
import { API_KEY_SCOPES, type OAuthAnswerDto, type OAuthApproval, type OAuthRequestDto } from "@sodapop/shared";
import { readCookie, type AuthUser } from "./auth.ts";
import type { AppContext } from "./context.ts";
import { one, type Queryable, type Row } from "./db/index.ts";
import { audit } from "./lib/audit.ts";
import { isoRequired } from "./lib/dates.ts";
import { HttpError } from "./lib/errors.ts";
import { siteOrigin } from "./lib/origin.ts";
import { hashToken, newId } from "./lib/security.ts";
import { newSecret, placeOf, programFromToken, programName, scopesOf, scopeText } from "./services/programs.ts";

const ACCESS_TOKEN_SECONDS = 60 * 60;
const REFRESH_TOKEN_DAYS = 30;
/** A member has this long to answer a program, and a program this long to use the code it is given. */
const ANSWER_MINUTES = 10;

const SCOPES = Object.keys(API_KEY_SCOPES);

/** The one resource tokens are for. */
export function memberMcpUrl(origin: string): string {
  return `${origin}/mcp/member`;
}

export function protectedResourceMetadataUrl(origin: string): string {
  return `${origin}/.well-known/oauth-protected-resource/mcp/member`;
}

// --- who may register ------------------------------------------------------------

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** Schemes a program may not send people back to. */
const REFUSED_SCHEMES = new Set(["http:", "file:", "ftp:", "blob:", "about:", "filesystem:", "ws:", "wss:", "mailto:", "tel:", "sms:"]);

/** Why SodaPop will not send members to this address, or null if it will. */
function redirectProblem(uri: string): string | null {
  if (uri.length > 2000) return "redirect_uris must each be under 2,000 characters.";
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return "Every redirect_uri must be a full address.";
  }
  if (url.hash) return "A redirect_uri cannot have a fragment.";
  if (url.username || url.password) return "A redirect_uri cannot carry a user name or password.";
  if (url.protocol === "https:") return null;
  if (url.protocol === "http:" && LOOPBACK.has(url.hostname)) return null;
  // A native app's own scheme (RFC 8252 section 7.1), such as com.example.app: or cursor:.
  if (!REFUSED_SCHEMES.has(url.protocol) && /^[a-z][a-z0-9+.-]*:$/.test(url.protocol)) return null;
  return "redirect_uris must use https, http on this computer (localhost), or an app's own scheme.";
}

function registrationProblem(client: Partial<OAuthClientInformationFull>): string | null {
  const uris = client.redirect_uris ?? [];
  if (uris.length === 0) return "Register at least one redirect_uri.";
  if (uris.length > 10) return "Register at most 10 redirect_uris.";
  for (const uri of uris) {
    const problem = redirectProblem(String(uri));
    if (problem) return problem;
  }
  if (client.grant_types && client.grant_types.some((grant) => grant !== "authorization_code" && grant !== "refresh_token")) {
    return "Only the authorization_code and refresh_token grants are supported.";
  }
  if (client.response_types && client.response_types.some((type) => type !== "code")) return "Only the code response type is supported.";
  const method = client.token_endpoint_auth_method;
  if (method && !["none", "client_secret_post", "client_secret_basic"].includes(method)) {
    return "token_endpoint_auth_method must be none, client_secret_post or client_secret_basic.";
  }
  if (client.client_name && client.client_name.length > 200) return "client_name must be under 200 characters.";
  if (JSON.stringify(client).length > 10_000) return "That registration is too large.";
  return null;
}

/**
 * Programs that registered themselves. The SDK compares client secrets as
 * given, so they are kept as given; a secret alone signs in nobody, since every
 * token still needs a member's approval.
 */
function clientsStore(db: Queryable): OAuthRegisteredClientsStore {
  return {
    async getClient(clientId) {
      if (typeof clientId !== "string" || clientId.length > 100) return undefined;
      const row = await one(db, `SELECT info FROM oauth_clients WHERE client_id = $1`, [clientId]);
      return row ? (row.info as OAuthClientInformationFull) : undefined;
    },
    async registerClient(client) {
      const problem = registrationProblem(client);
      if (problem) throw new InvalidClientMetadataError(problem);
      const full = client as OAuthClientInformationFull;
      await db.query(`INSERT INTO oauth_clients (client_id, info) VALUES ($1, $2)`, [full.client_id, JSON.stringify(full)]);
      return full;
    },
  };
}

// --- what a program may be given ---------------------------------------------------

/** Tokens are only for this site's MCP server. */
function resourceProblem(resource: URL | undefined, origin: string): string | null {
  if (!resource) return null;
  const path = resource.pathname.replace(/\/+$/, "");
  if (resource.origin === origin && (path === "" || path === "/mcp" || path === "/mcp/member")) return null;
  return `Tokens here are only for ${memberMcpUrl(origin)}.`;
}

/** The request's own cookie, which proves the member's browser is the one the program sent. */
export function requestCookieName(requestId: string): string {
  return `sodapop_oauth_${requestId}`;
}

function requestCookiePath(requestId: string): string {
  return `/api/oauth/requests/${requestId}`;
}

async function issueTokens(db: Queryable, grantId: string, scopes: string): Promise<OAuthTokens> {
  const access = newSecret("access");
  const refresh = newSecret("refresh");
  await db.query(
    `INSERT INTO oauth_tokens (token_hash, grant_id, kind, expires_at)
     VALUES ($1, $3, 'access', now() + make_interval(secs => $4)), ($2, $3, 'refresh', now() + make_interval(days => $5))`,
    [hashToken(access), hashToken(refresh), grantId, ACCESS_TOKEN_SECONDS, REFRESH_TOKEN_DAYS],
  );
  return { access_token: access, token_type: "Bearer", expires_in: ACCESS_TOKEN_SECONDS, refresh_token: refresh, scope: scopes };
}

async function revokeGrantTokens(db: Queryable, grantId: string): Promise<void> {
  await db.query(`UPDATE oauth_tokens SET revoked_at = now() WHERE grant_id = $1 AND revoked_at IS NULL`, [grantId]);
}

export function oauthProvider(ctx: AppContext): OAuthServerProvider {
  const { db } = ctx;
  return {
    clientsStore: clientsStore(db),

    // The member answers on the web app's approval page, signed in.
    async authorize(client, params, res) {
      const origin = siteOrigin(ctx, res.req as Request);
      const problem = resourceProblem(params.resource, origin);
      if (problem) throw new InvalidTargetError(problem);
      // A program that names no scopes SodaPop knows is offered both, and the member chooses.
      const asked = new Set((params.scopes ?? []).filter((scope) => SCOPES.includes(scope)));
      const scopes = scopeText(asked.size === 0 || asked.has("trade"));
      const id = newId();
      await db.query(
        `INSERT INTO oauth_requests (id, client_id, redirect_uri, state, code_challenge, scopes, resource, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(mins => $8))`,
        [id, client.client_id, params.redirectUri, params.state ?? null, params.codeChallenge, scopes, params.resource?.href ?? null, ANSWER_MINUTES],
      );
      res.cookie(requestCookieName(id), "1", {
        httpOnly: true,
        sameSite: "lax",
        secure: ctx.config.secureCookies,
        maxAge: ANSWER_MINUTES * 60 * 1000,
        path: requestCookiePath(id),
      });
      res.redirect(302, `/oauth/consent?request=${id}`);
    },

    async challengeForAuthorizationCode(client, code) {
      const row = await one(
        db,
        `SELECT c.code_challenge FROM oauth_codes c JOIN oauth_grants g ON g.id = c.grant_id WHERE c.code_hash = $1 AND g.client_id = $2`,
        [hashToken(code), client.client_id],
      );
      if (!row) throw new InvalidGrantError("This code is not valid.");
      return row.code_challenge;
    },

    async exchangeAuthorizationCode(client, code, _verifier, redirectUri, resource) {
      // Decide inside the transaction; refuse after it, so that what a refusal ends stays ended.
      const outcome = await ctx.db.tx(async (tx): Promise<OAuthTokens | string> => {
        const row = await one(
          tx,
          `SELECT c.*, g.client_id, g.scopes, g.revoked_at AS grant_revoked_at, g.resource
             FROM oauth_codes c JOIN oauth_grants g ON g.id = c.grant_id
            WHERE c.code_hash = $1 FOR UPDATE OF c`,
          [hashToken(code)],
        );
        if (!row || row.client_id !== client.client_id) return "This code is not valid.";
        if (row.used_at) {
          // A code used twice may have been copied: end whatever the first use gave.
          await revokeGrantTokens(tx, row.grant_id);
          return "This code has already been used.";
        }
        if (new Date(row.expires_at).getTime() <= Date.now()) return "This code has expired. Connect again.";
        if (row.grant_revoked_at) return "The member has disconnected this program.";
        if (redirectUri !== undefined && redirectUri !== row.redirect_uri) return "redirect_uri is not the one this code was given for.";
        if (resource && row.resource && resource.href !== row.resource) return "resource is not the one the member approved.";
        await tx.query(`UPDATE oauth_codes SET used_at = now() WHERE code_hash = $1`, [row.code_hash]);
        return issueTokens(tx, row.grant_id, row.scopes);
      });
      if (typeof outcome === "string") throw new InvalidGrantError(outcome);
      return outcome;
    },

    async exchangeRefreshToken(client, refreshToken, scopes, resource) {
      type Outcome = { tokens: OAuthTokens } | { refused: string } | { notAllowed: string };
      const outcome = await ctx.db.tx(async (tx): Promise<Outcome> => {
        const row = await one(
          tx,
          `SELECT t.*, g.client_id, g.scopes, g.revoked_at AS grant_revoked_at, g.resource
             FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id
            WHERE t.token_hash = $1 AND t.kind = 'refresh' FOR UPDATE OF t`,
          [hashToken(refreshToken)],
        );
        if (!row || row.client_id !== client.client_id) return { refused: "This refresh token is not valid." };
        if (row.grant_revoked_at) return { refused: "The member has disconnected this program." };
        if (row.revoked_at) {
          // Each refresh token works once. A second use means two programs hold it: end both.
          await revokeGrantTokens(tx, row.grant_id);
          return { refused: "This refresh token has already been used. Connect again." };
        }
        if (new Date(row.expires_at).getTime() <= Date.now()) return { refused: "This refresh token has expired. Connect again." };
        const allowed: string[] = scopesOf(row.scopes);
        const extra = (scopes ?? []).find((scope) => !allowed.includes(scope));
        if (extra) return { notAllowed: extra };
        if (resource && row.resource && resource.href !== row.resource) return { refused: "resource is not the one the member approved." };
        await tx.query(`UPDATE oauth_tokens SET revoked_at = now() WHERE token_hash = $1`, [row.token_hash]);
        return { tokens: await issueTokens(tx, row.grant_id, row.scopes) };
      });
      if ("refused" in outcome) throw new InvalidGrantError(outcome.refused);
      if ("notAllowed" in outcome) throw new InvalidScopeError(`The member did not allow ${outcome.notAllowed}.`);
      return outcome.tokens;
    },

    async verifyAccessToken(token) {
      const caller = await programFromToken(db, token);
      if (!caller || caller.via.kind !== "app") throw new InvalidTokenError("This token is not valid.");
      return { token, clientId: caller.via.id, scopes: caller.scopes };
    },

    async revokeToken(client, request) {
      const row = await one(
        db,
        `SELECT t.kind, t.grant_id FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id WHERE t.token_hash = $1 AND g.client_id = $2`,
        [hashToken(request.token), client.client_id],
      );
      if (!row) return;
      if (row.kind === "access") {
        await db.query(`UPDATE oauth_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`, [hashToken(request.token)]);
        return;
      }
      // Giving back the refresh token ends the connection, as disconnecting it on the account page would.
      await db.tx(async (tx) => {
        await tx.query(`UPDATE oauth_grants SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL`, [row.grant_id]);
        await revokeGrantTokens(tx, row.grant_id);
      });
    },
  };
}

// --- the member's answer -------------------------------------------------------------

const ENDED = "This request to connect has ended. Go back to the program and connect it again.";
const WRONG_BROWSER =
  "This approval page only works in the browser the program sent here. Go back to the program and connect it again from there.";

function redirectWith(uri: string, params: Record<string, string | null>): string {
  const url = new URL(uri);
  for (const [key, value] of Object.entries(params)) if (value !== null) url.searchParams.set(key, value);
  return url.href;
}

function websiteOf(info: Row): string | null {
  const uri = typeof info.client_uri === "string" ? info.client_uri : "";
  try {
    const url = new URL(uri);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** The request as its approval page shows it. Only the browser the program sent can see or answer it. */
export async function loadOAuthRequest(db: Queryable, req: Request, requestId: string): Promise<OAuthRequestDto> {
  const row = await one(
    db,
    `SELECT r.*, c.info FROM oauth_requests r JOIN oauth_clients c ON c.client_id = r.client_id WHERE r.id = $1 AND r.expires_at > now()`,
    [requestId],
  );
  if (!row) throw new HttpError(404, "not_found", ENDED);
  if (!readCookie(req.headers.cookie, requestCookieName(requestId))) throw new HttpError(403, "wrong_browser", WRONG_BROWSER);
  return {
    id: row.id,
    program: { name: programName(row.info), website: websiteOf(row.info) },
    returnsTo: placeOf(row.redirect_uri),
    scopes: scopesOf(row.scopes),
    expiresAt: isoRequired(row.expires_at),
  };
}

/**
 * Approve or refuse a program. Either way the request is used up, and the
 * member's browser is sent back to the program with a code or with access_denied.
 */
export async function answerOAuthRequest(
  ctx: AppContext,
  req: Request,
  res: Response,
  user: AuthUser,
  requestId: string,
  approval: OAuthApproval | null,
): Promise<OAuthAnswerDto> {
  if (!readCookie(req.headers.cookie, requestCookieName(requestId))) {
    const waiting = await one(ctx.db, `SELECT 1 FROM oauth_requests WHERE id = $1 AND expires_at > now()`, [requestId]);
    throw waiting ? new HttpError(403, "wrong_browser", WRONG_BROWSER) : new HttpError(404, "not_found", ENDED);
  }
  const issuer = siteOrigin(ctx, req);
  const redirectTo = await ctx.db.tx(async (tx) => {
    const request = await one(tx, `DELETE FROM oauth_requests WHERE id = $1 RETURNING *`, [requestId]);
    if (!request || new Date(request.expires_at).getTime() <= Date.now()) return null;
    if (!approval) {
      await audit(tx, { actorUserId: user.id, action: "program.app.refuse", entity: "user", entityId: user.id, detail: { clientId: request.client_id } });
      return redirectWith(request.redirect_uri, {
        error: "access_denied",
        error_description: "The member did not allow access.",
        state: request.state,
        iss: issuer,
      });
    }
    const scopes = scopeText(approval.trade && scopesOf(request.scopes).includes("trade"));
    // Connecting the same program again updates what it may do, rather than adding a second entry.
    const existing = await one(
      tx,
      `SELECT id FROM oauth_grants WHERE client_id = $1 AND user_id = $2 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [request.client_id, user.id],
    );
    const grantId = existing?.id ?? newId();
    if (existing) {
      await tx.query(`UPDATE oauth_grants SET scopes = $2, resource = $3 WHERE id = $1`, [grantId, scopes, request.resource]);
    } else {
      await tx.query(`INSERT INTO oauth_grants (id, client_id, user_id, scopes, resource) VALUES ($1, $2, $3, $4, $5)`, [
        grantId,
        request.client_id,
        user.id,
        scopes,
        request.resource,
      ]);
    }
    const code = newSecret("code");
    await tx.query(
      `INSERT INTO oauth_codes (code_hash, grant_id, redirect_uri, code_challenge, expires_at)
       VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5))`,
      [hashToken(code), grantId, request.redirect_uri, request.code_challenge, ANSWER_MINUTES],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "program.app.connect",
      entity: "user",
      entityId: user.id,
      detail: { grantId, clientId: request.client_id, scopes },
    });
    return redirectWith(request.redirect_uri, { code, state: request.state, iss: issuer });
  });
  res.clearCookie(requestCookieName(requestId), { path: requestCookiePath(requestId) });
  if (!redirectTo) throw new HttpError(404, "not_found", ENDED);
  return { redirectTo };
}

// --- the endpoints programs use ------------------------------------------------------

/** Read a client's id and secret from an HTTP Basic header (client_secret_basic), for the SDK's handlers. */
const basicClientAuth: RequestHandler = (req, _res, next) => {
  const match = /^Basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(req.get("authorization") ?? "");
  if (match?.[1]) {
    const decoded = Buffer.from(match[1], "base64").toString("utf8");
    const colon = decoded.indexOf(":");
    if (colon > 0) {
      const decode = (text: string) => {
        try {
          return decodeURIComponent(text.replace(/\+/g, " "));
        } catch {
          return text;
        }
      };
      const body = (req.body ?? {}) as Record<string, unknown>;
      req.body = { ...body, client_id: body.client_id ?? decode(decoded.slice(0, colon)), client_secret: body.client_secret ?? decode(decoded.slice(colon + 1)) };
    }
  }
  next();
};

function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    revocation_endpoint: `${origin}/oauth/revoke`,
    scopes_supported: SCOPES,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post", "none"],
    revocation_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post", "none"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${origin}/account#programs`,
  };
}

function protectedResourceMetadata(origin: string) {
  return {
    resource: memberMcpUrl(origin),
    resource_name: "SodaPop, for one member",
    authorization_servers: [origin],
    scopes_supported: SCOPES,
    bearer_methods_supported: ["header"],
    resource_documentation: `${origin}/account#programs`,
  };
}

/** Mounted at the site's root, before the web app. */
export function oauthRoutes(ctx: AppContext): Router {
  const router = express.Router();
  const provider = oauthProvider(ctx);
  const rateLimit = ctx.config.env === "test" ? (false as const) : undefined;

  const metadata =
    (build: (origin: string) => object): RequestHandler =>
    (req, res) => {
      res.set({ "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
      res.json(build(siteOrigin(ctx, req)));
    };
  router.get("/.well-known/oauth-authorization-server", metadata(authorizationServerMetadata));
  router.get("/.well-known/oauth-protected-resource", metadata(protectedResourceMetadata));
  router.get("/.well-known/oauth-protected-resource/mcp/member", metadata(protectedResourceMetadata));

  // Client secrets never expire: a program keeps its registration until nobody uses it.
  router.use("/oauth/register", clientRegistrationHandler({ clientsStore: provider.clientsStore, clientSecretExpirySeconds: 0, rateLimit }));
  router.use("/oauth/authorize", authorizationHandler({ provider, rateLimit }));
  const form = express.urlencoded({ extended: false, limit: "16kb" });
  router.use("/oauth/token", form, basicClientAuth, tokenHandler({ provider, rateLimit }));
  router.use("/oauth/revoke", form, basicClientAuth, revocationHandler({ provider, rateLimit }));
  return router;
}
