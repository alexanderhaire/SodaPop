/**
 * Accounts and sessions.
 *
 * Passwords are hashed with scrypt. A session is an opaque random token kept
 * in an HttpOnly cookie; only its SHA-256 hash is stored, so a leaked database
 * cannot be replayed as logins.
 */

import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import {
  changePasswordSchema,
  loginSchema,
  profileSchema,
  registerSchema,
  type AccreditationStatus,
  type KycStatus,
  type SessionDto,
  type UserDto,
} from "@sodapop/shared";
import type { AppContext } from "./context.ts";
import { one, type Queryable } from "./db/index.ts";
import { audit } from "./lib/audit.ts";
import { isoRequired } from "./lib/dates.ts";
import { conflict, forbidden, HttpError, parse, unauthorized } from "./lib/errors.ts";
import { hashPassword, hashToken, newId, newSessionToken, verifyPassword } from "./lib/security.ts";
import { getPlatformInfo } from "./platform.ts";

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: "member" | "admin";
  country: string | null;
  region: string | null;
  phone: string | null;
  kycStatus: KycStatus;
  accreditationStatus: AccreditationStatus;
  createdAt: string;
}

declare module "express-serve-static-core" {
  interface Request {
    user?: AuthUser;
  }
}

const USER_COLUMNS = `id, email, full_name, role, country, region, phone, kyc_status, accreditation_status, created_at`;

/** The columns toAuthUser reads, from a table joined under another name. */
export function userColumnsOf(alias: string): string {
  return USER_COLUMNS.split(", ")
    .map((column) => `${alias}.${column}`)
    .join(", ");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toAuthUser(row: Record<string, any>): AuthUser {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    country: row.country,
    region: row.region,
    phone: row.phone,
    kycStatus: row.kyc_status,
    accreditationStatus: row.accreditation_status,
    createdAt: isoRequired(row.created_at),
  };
}

export function toUserDto(user: AuthUser): UserDto {
  return { ...user };
}

export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() === name) {
      try {
        return decodeURIComponent(part.slice(separator + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

async function startSession(ctx: AppContext, req: Request, res: Response, userId: string): Promise<void> {
  const { token, tokenHash } = newSessionToken();
  const ttlMs = ctx.config.sessionTtlDays * 24 * 60 * 60 * 1000;
  await ctx.db.query(
    `INSERT INTO sessions (id, user_id, token_hash, user_agent, expires_at) VALUES ($1, $2, $3, $4, $5)`,
    [newId(), userId, tokenHash, (req.get("user-agent") ?? "").slice(0, 300), new Date(Date.now() + ttlMs)],
  );
  res.cookie(ctx.config.cookieName, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: ctx.config.secureCookies,
    maxAge: ttlMs,
    path: "/",
  });
}

function clearSessionCookie(ctx: AppContext, res: Response): void {
  res.clearCookie(ctx.config.cookieName, {
    httpOnly: true,
    sameSite: "lax",
    secure: ctx.config.secureCookies,
    path: "/",
  });
}

/** Attach `req.user` when the request carries a valid session cookie. Never rejects. */
export function loadUser(ctx: AppContext) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const token = readCookie(req.headers.cookie, ctx.config.cookieName);
    if (token) {
      const row = await one(
        ctx.db,
        `SELECT ${userColumnsOf("u")}
           FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = $1 AND s.expires_at > now()`,
        [hashToken(token)],
      );
      if (row) req.user = toAuthUser(row);
    }
    next();
  };
}

export function requireUser(req: Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}

export function requireAdmin(req: Request): AuthUser {
  const user = requireUser(req);
  if (user.role !== "admin") throw forbidden("This area is for SodaPop administrators.");
  return user;
}

export async function findUserById(db: Queryable, id: string): Promise<AuthUser | null> {
  const row = await one(db, `SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
  return row ? toAuthUser(row) : null;
}

export interface NewUser {
  email: string;
  password: string;
  fullName: string;
  role?: "member" | "admin";
  kycStatus?: KycStatus;
  accreditationStatus?: AccreditationStatus;
  country?: string | null;
  region?: string | null;
}

export async function createUser(db: Queryable, input: NewUser): Promise<AuthUser> {
  const email = input.email.trim().toLowerCase();
  const existing = await one(db, "SELECT 1 FROM users WHERE email = $1", [email]);
  if (existing) throw conflict("An account with that email already exists. Try signing in instead.");
  const row = await one(
    db,
    `INSERT INTO users (id, email, password_hash, full_name, role, kyc_status, accreditation_status, country, region)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING ${USER_COLUMNS}`,
    [
      newId(),
      email,
      await hashPassword(input.password),
      input.fullName.trim(),
      input.role ?? "member",
      input.kycStatus ?? "not_started",
      input.accreditationStatus ?? "not_provided",
      input.country ?? null,
      input.region ?? null,
    ],
  );
  return toAuthUser(row!);
}

/** Make sure the configured administrator account exists. */
export async function ensureAdmin(ctx: AppContext): Promise<void> {
  const { adminEmail, adminPassword } = ctx.config;
  if (!adminEmail || !adminPassword) return;
  const existing = await one(ctx.db, "SELECT id, role FROM users WHERE email = $1", [adminEmail]);
  if (!existing) {
    const admin = await createUser(ctx.db, {
      email: adminEmail,
      password: adminPassword,
      fullName: "SodaPop Admin",
      role: "admin",
      kycStatus: "verified",
    });
    await audit(ctx.db, { actorUserId: null, action: "admin.bootstrap", entity: "user", entityId: admin.id });
    console.log(`[auth] created administrator ${adminEmail}`);
  } else if (existing.role !== "admin") {
    // Anyone could have signed up with this address before it was set as the
    // administrator's, and email addresses are not verified. So the account
    // takes the configured password and every way in that it had ends: its
    // sessions, the keys made on it and the apps connected to it, which would
    // otherwise go on acting for an administrator.
    const passwordHash = await hashPassword(adminPassword);
    await ctx.db.tx(async (tx) => {
      await tx.query("UPDATE users SET role = 'admin', password_hash = $2, updated_at = now() WHERE id = $1", [
        existing.id,
        passwordHash,
      ]);
      await tx.query("DELETE FROM sessions WHERE user_id = $1", [existing.id]);
      await tx.query("UPDATE api_keys SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [existing.id]);
      await tx.query(
        `UPDATE oauth_tokens SET revoked_at = now()
          WHERE revoked_at IS NULL AND grant_id IN (SELECT id FROM oauth_grants WHERE user_id = $1)`,
        [existing.id],
      );
      await tx.query("UPDATE oauth_grants SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [existing.id]);
      await audit(tx, { actorUserId: null, action: "admin.promote", entity: "user", entityId: existing.id });
    });
    console.log(
      `[auth] promoted ${adminEmail} to administrator, with the configured password; its sessions, keys and connected apps were ended`,
    );
  }
}

async function sessionPayload(ctx: AppContext, user: AuthUser | undefined): Promise<SessionDto> {
  let managesStable = false;
  if (user) {
    managesStable = (await ctx.db.query("SELECT 1 FROM stables WHERE owner_user_id = $1 LIMIT 1", [user.id])).length > 0;
  }
  return {
    user: user ? toUserDto(user) : null,
    managesStable,
    platform: await getPlatformInfo(ctx),
  };
}

// A hash to burn time against when the email is unknown, so response time does not reveal which emails exist.
let dummyHash: Promise<string> | null = null;
function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword(newId());
  return dummyHash;
}

export function authRoutes(ctx: AppContext): Router {
  const router = Router();

  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: () => ctx.config.env === "test",
    message: { error: { code: "rate_limited", message: "Too many attempts. Please wait a few minutes and try again." } },
  });

  router.get("/session", async (req, res) => {
    res.json(await sessionPayload(ctx, req.user));
  });

  router.post("/auth/register", limiter, async (req, res) => {
    const input = parse(registerSchema, req.body);
    const user = await createUser(ctx.db, input);
    await audit(ctx.db, { actorUserId: user.id, action: "user.register", entity: "user", entityId: user.id });
    await startSession(ctx, req, res, user.id);
    res.status(201).json(await sessionPayload(ctx, user));
  });

  router.post("/auth/login", limiter, async (req, res) => {
    const input = parse(loginSchema, req.body);
    const row = await one(ctx.db, `SELECT ${USER_COLUMNS}, password_hash FROM users WHERE email = $1`, [input.email]);
    const valid = await verifyPassword(input.password, row?.password_hash ?? (await getDummyHash()));
    if (!row || !valid) throw unauthorized("That email and password do not match.");
    await startSession(ctx, req, res, row.id);
    res.json(await sessionPayload(ctx, toAuthUser(row)));
  });

  router.post("/auth/logout", async (req, res) => {
    const token = readCookie(req.headers.cookie, ctx.config.cookieName);
    if (token) await ctx.db.query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(token)]);
    clearSessionCookie(ctx, res);
    res.json(await sessionPayload(ctx, undefined));
  });

  router.post("/auth/password", limiter, async (req, res) => {
    const user = requireUser(req);
    const input = parse(changePasswordSchema, req.body);
    const row = await one(ctx.db, "SELECT password_hash FROM users WHERE id = $1", [user.id]);
    if (!row || !(await verifyPassword(input.currentPassword, row.password_hash))) {
      throw new HttpError(400, "validation_failed", "Please check the highlighted fields.", {
        currentPassword: "That is not your current password",
      });
    }
    await ctx.db.tx(async (tx) => {
      await tx.query("UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1", [
        user.id,
        await hashPassword(input.newPassword),
      ]);
      // Changing the password signs out every other device.
      await tx.query("DELETE FROM sessions WHERE user_id = $1", [user.id]);
      await audit(tx, { actorUserId: user.id, action: "user.password_change", entity: "user", entityId: user.id });
    });
    await startSession(ctx, req, res, user.id);
    res.json({ ok: true });
  });

  router.patch("/me", async (req, res) => {
    const user = requireUser(req);
    const input = parse(profileSchema, req.body);
    // Self-certification can be given or withdrawn, but never overrides a status SodaPop has verified.
    let accreditation = user.accreditationStatus;
    if (input.accreditationSelfCertified !== undefined && accreditation !== "verified") {
      accreditation = input.accreditationSelfCertified ? "self_certified" : "not_provided";
    }
    const row = await one(
      ctx.db,
      `UPDATE users
          SET full_name = $2, country = $3, region = $4, phone = $5, accreditation_status = $6, updated_at = now()
        WHERE id = $1
        RETURNING ${USER_COLUMNS}`,
      [user.id, input.fullName, input.country?.toUpperCase() ?? null, input.region, input.phone, accreditation],
    );
    res.json(await sessionPayload(ctx, toAuthUser(row!)));
  });

  return router;
}
