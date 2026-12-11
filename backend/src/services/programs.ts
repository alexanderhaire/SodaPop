/**
 * Programs acting for a member: keys the member makes for Claude Code or a
 * script, and apps the member let in through OAuth (oauth.ts). Either way a
 * program signs in with a bearer token, and SodaPop keeps only its SHA-256
 * hash, so a copy of the database cannot be used to sign in as anyone.
 *
 * Every program can read the member's shares and orders. Trading is the
 * member's choice, key by key and app by app, and the member can revoke any of
 * them at any time.
 */

import crypto from "node:crypto";
import {
  API_KEY_SCOPES,
  type ApiKeyDto,
  type ApiKeyInput,
  type ApiKeyScope,
  type ConnectedAppDto,
  type NewApiKeyDto,
  type ProgramAccessDto,
} from "@sodapop/shared";
import { toAuthUser, userColumnsOf, type AuthUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { one, type Queryable, type Row } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { iso, isoRequired } from "../lib/dates.ts";
import { conflict, notFound } from "../lib/errors.ts";
import { hashToken, newId } from "../lib/security.ts";

/** What each kind of secret starts with, so a leaked one is easy to recognise and to search for. */
export const SECRET_PREFIXES = {
  key: "sp_key_",
  access: "sp_at_",
  refresh: "sp_rt_",
  code: "sp_ac_",
} as const;

/** A member may keep this many keys at once. */
export const MAX_API_KEYS = 10;

/** A new random secret: the prefix, then 256 random bits. */
export function newSecret(kind: keyof typeof SECRET_PREFIXES): string {
  return SECRET_PREFIXES[kind] + crypto.randomBytes(32).toString("base64url");
}

/** Scopes as stored ("read trade"), keeping only the ones SodaPop knows. */
export function scopesOf(text: string | null | undefined): ApiKeyScope[] {
  const known = new Set((text ?? "").split(/\s+/));
  return (Object.keys(API_KEY_SCOPES) as ApiKeyScope[]).filter((scope) => known.has(scope));
}

export function scopeText(trade: boolean): string {
  return trade ? "read trade" : "read";
}

// --- keys ------------------------------------------------------------------------

function toKeyDto(row: Row): ApiKeyDto {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: scopesOf(row.scopes),
    createdAt: isoRequired(row.created_at),
    lastUsedAt: iso(row.last_used_at),
  };
}

export async function createApiKey(ctx: AppContext, user: AuthUser, input: ApiKeyInput): Promise<NewApiKeyDto> {
  return ctx.db.tx(async (tx) => {
    // One member's keys are made one at a time, so the limit holds.
    await tx.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [user.id]);
    const count = await one(tx, `SELECT COUNT(*) AS n FROM api_keys WHERE user_id = $1 AND revoked_at IS NULL`, [user.id]);
    if (Number(count?.n ?? 0) >= MAX_API_KEYS) {
      throw conflict(`You have ${MAX_API_KEYS} keys already. Revoke one you no longer use, then make the new one.`);
    }
    const secret = newSecret("key");
    const id = newId();
    const row = await one(
      tx,
      `INSERT INTO api_keys (id, user_id, name, prefix, secret_hash, scopes)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [id, user.id, input.name.trim(), secret.slice(0, SECRET_PREFIXES.key.length + 4), hashToken(secret), scopeText(input.trade)],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "program.key.create",
      entity: "user",
      entityId: user.id,
      detail: { keyId: id, name: input.name.trim(), scopes: scopeText(input.trade) },
    });
    return { key: toKeyDto(row!), secret };
  });
}

export async function revokeApiKey(ctx: AppContext, user: AuthUser, keyId: string): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const row = await one(
      tx,
      `UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL RETURNING name`,
      [keyId, user.id],
    );
    if (!row) throw notFound("That key");
    await audit(tx, { actorUserId: user.id, action: "program.key.revoke", entity: "user", entityId: user.id, detail: { keyId, name: row.name } });
  });
}

// --- apps connected through OAuth ---------------------------------------------------

/** How a redirect address reads to a member: its host, or an app's own scheme. */
export function placeOf(redirectUri: string): string {
  try {
    const url = new URL(redirectUri);
    if (url.protocol === "https:" || url.protocol === "http:") return url.host;
    return url.protocol;
  } catch {
    return redirectUri.slice(0, 60);
  }
}

/** The name a program gave itself, tidied for display. Programs name themselves, so it proves nothing. */
export function programName(info: Row | null | undefined): string | null {
  const name = typeof info?.client_name === "string" ? info.client_name.replace(/\s+/g, " ").trim() : "";
  return name ? name.slice(0, 80) : null;
}

function toAppDto(row: Row): ConnectedAppDto {
  const info = row.info ?? {};
  const uris: string[] = Array.isArray(info.redirect_uris) ? info.redirect_uris : [];
  return {
    id: row.id,
    name: programName(info) ?? "A program with no name",
    sites: [...new Set(uris.map(placeOf))],
    scopes: scopesOf(row.scopes),
    connectedAt: isoRequired(row.created_at),
    lastUsedAt: iso(row.last_used_at),
  };
}

export async function disconnectApp(ctx: AppContext, user: AuthUser, grantId: string): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const row = await one(
      tx,
      `UPDATE oauth_grants SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL RETURNING client_id`,
      [grantId, user.id],
    );
    if (!row) throw notFound("That app");
    await tx.query(`UPDATE oauth_tokens SET revoked_at = now() WHERE grant_id = $1 AND revoked_at IS NULL`, [grantId]);
    await audit(tx, {
      actorUserId: user.id,
      action: "program.app.disconnect",
      entity: "user",
      entityId: user.id,
      detail: { grantId, clientId: row.client_id },
    });
  });
}

/** The member's keys and connected apps, for the account page. */
export async function listProgramAccess(db: Queryable, user: AuthUser, origin: string): Promise<ProgramAccessDto> {
  const [keys, apps] = await Promise.all([
    db.query(`SELECT * FROM api_keys WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC`, [user.id]),
    db.query(
      `SELECT g.id, g.scopes, g.created_at, g.last_used_at, c.info
         FROM oauth_grants g JOIN oauth_clients c ON c.client_id = g.client_id
        WHERE g.user_id = $1 AND g.revoked_at IS NULL
        ORDER BY g.created_at DESC`,
      [user.id],
    ),
  ]);
  return {
    memberMcpUrl: `${origin}/mcp/member`,
    publicMcpUrl: `${origin}/mcp`,
    keys: keys.map(toKeyDto),
    apps: apps.map(toAppDto),
  };
}

// --- signing in with a bearer token -------------------------------------------------

export interface ProgramCaller {
  user: AuthUser;
  scopes: ApiKeyScope[];
  /** What signed in: one of the member's keys, or an app the member connected. */
  via: { kind: "key" | "app"; id: string };
}

const TOKEN_PATTERN = /^sp_(key|at)_[A-Za-z0-9_-]{43}$/;

/** The member a key or an OAuth access token acts for, or null when it is unknown, revoked or expired. */
export async function programFromToken(db: Queryable, token: string): Promise<ProgramCaller | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  const hash = hashToken(token);
  if (token.startsWith(SECRET_PREFIXES.key)) {
    const row = await one(
      db,
      `SELECT k.id AS key_id, k.scopes AS key_scopes, k.last_used_at AS key_used_at, ${userColumnsOf("u")}
         FROM api_keys k JOIN users u ON u.id = k.user_id
        WHERE k.secret_hash = $1 AND k.revoked_at IS NULL`,
      [hash],
    );
    if (!row) return null;
    // Note the use, at most once a minute.
    await db.query(`UPDATE api_keys SET last_used_at = now() WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')`, [
      row.key_id,
    ]);
    return { user: toAuthUser(row), scopes: scopesOf(row.key_scopes), via: { kind: "key", id: row.key_id } };
  }
  const row = await one(
    db,
    `SELECT g.id AS grant_id, g.scopes AS grant_scopes, ${userColumnsOf("u")}
       FROM oauth_tokens t
       JOIN oauth_grants g ON g.id = t.grant_id
       JOIN users u ON u.id = g.user_id
      WHERE t.token_hash = $1 AND t.kind = 'access' AND t.revoked_at IS NULL AND t.expires_at > now() AND g.revoked_at IS NULL`,
    [hash],
  );
  if (!row) return null;
  await db.query(
    `UPDATE oauth_grants SET last_used_at = now() WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')`,
    [row.grant_id],
  );
  return { user: toAuthUser(row), scopes: scopesOf(row.grant_scopes), via: { kind: "app", id: row.grant_id } };
}

/**
 * The key or connected app a key or OAuth access token was issued for, whatever has happened to it since, or
 * null when nothing here issued it (an access token is cleared out a day after it expires). The member MCP
 * server gives each key and each app an allowance of its own.
 */
export async function issuedFor(db: Queryable, token: string): Promise<ProgramCaller["via"] | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  const hash = hashToken(token);
  if (token.startsWith(SECRET_PREFIXES.key)) {
    const row = await one(db, `SELECT id FROM api_keys WHERE secret_hash = $1`, [hash]);
    return row ? { kind: "key", id: row.id } : null;
  }
  const row = await one(db, `SELECT grant_id FROM oauth_tokens WHERE token_hash = $1 AND kind = 'access'`, [hash]);
  return row ? { kind: "app", id: row.grant_id } : null;
}

/** Clear out what can no longer be used: unanswered requests, spent codes, expired tokens, programs nobody approved. */
export async function pruneProgramAccess(db: Queryable): Promise<void> {
  await db.query(`DELETE FROM oauth_requests WHERE expires_at < now()`);
  await db.query(`DELETE FROM oauth_codes WHERE expires_at < now() - interval '1 day'`);
  await db.query(`DELETE FROM oauth_tokens WHERE expires_at < now() - interval '1 day'`);
  await db.query(
    `DELETE FROM oauth_clients c
      WHERE c.created_at < now() - interval '7 days'
        AND NOT EXISTS (SELECT 1 FROM oauth_grants g WHERE g.client_id = c.client_id)`,
  );
}
