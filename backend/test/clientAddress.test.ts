/**
 * Visitors' addresses behind a proxy that names them in a header (X-Real-IP on Railway): the rate limits
 * count each visitor, and a header holding anything but one address changes nothing.
 */

import crypto from "node:crypto";
import express from "express";
import { rateLimit } from "express-rate-limit";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { clientAddressFrom, clientIpHeaderWarning } from "../src/clientAddress.ts";
import { loadConfig } from "../src/config.ts";
import { hashToken } from "../src/lib/security.ts";
import { newSecret } from "../src/services/programs.ts";
import { createTestApp, signUp, type TestApp } from "./helpers.ts";

/** A bare app that answers with the address it sees, set up as production sets it up. */
function appWith(header: string | null, warn: (message: string) => void = () => undefined) {
  const app = express();
  app.set("trust proxy", 1);
  if (header) app.use(clientAddressFrom(header, warn));
  app.get("/ip", (req, res) => {
    res.json({ ip: req.ip });
  });
  return app;
}

describe("a visitor's address", () => {
  it("comes from the named header when it holds one address", async () => {
    const app = appWith("x-real-ip");
    expect((await request(app).get("/ip").set("X-Real-IP", "203.0.113.7")).body.ip).toBe("203.0.113.7");
    expect((await request(app).get("/ip").set("X-Real-IP", " 2001:db8::1 ")).body.ip).toBe("2001:db8::1");
  });

  it("stays as Express found it when the header is missing or holds anything else", async () => {
    const app = appWith("x-real-ip");
    const plain = (await request(app).get("/ip")).body.ip;
    expect(plain).toMatch(/127\.0\.0\.1|::1/);
    for (const value of ["", "not-an-address", "203.0.113.7, 198.51.100.2", "203.0.113.300", "unknown"]) {
      expect((await request(app).get("/ip").set("X-Real-IP", value)).body.ip).toBe(plain);
    }
  });

  it("says once, and only once, that the header held something other than one address", async () => {
    const warn = vi.fn();
    const app = appWith("x-real-ip", warn);
    await request(app).get("/ip").set("X-Real-IP", "203.0.113.7");
    await request(app).get("/ip");
    expect(warn).not.toHaveBeenCalled();
    await request(app).get("/ip").set("X-Real-IP", "203.0.113.7, 198.51.100.2");
    await request(app).get("/ip").set("X-Real-IP", "198.51.100.2:443");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/x-real-ip header held something other than one address/));
  });

  it("ignores the header when no header is named", async () => {
    const app = appWith(null);
    expect((await request(app).get("/ip").set("X-Real-IP", "203.0.113.7")).body.ip).not.toBe("203.0.113.7");
  });

  it("gives each visitor a rate limit of their own, with nothing for the limiter to warn about", async () => {
    const warnings = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const app = express();
      app.set("trust proxy", 1);
      app.use(clientAddressFrom("x-real-ip"));
      app.use(rateLimit({ windowMs: 60_000, limit: 2, standardHeaders: "draft-8", legacyHeaders: false }));
      app.get("/", (_req, res) => {
        res.send("ok");
      });
      const from = (address: string) => request(app).get("/").set("X-Real-IP", address);
      await from("203.0.113.1").expect(200);
      await from("203.0.113.1").expect(200);
      await from("203.0.113.1").expect(429);
      await from("203.0.113.2").expect(200);
      expect(warnings).not.toHaveBeenCalled();
    } finally {
      warnings.mockRestore();
    }
  });
});

describe("CLIENT_IP_HEADER", () => {
  const production = { NODE_ENV: "production" };

  it("is X-Real-IP in production on Railway", () => {
    expect(loadConfig({ ...production, RAILWAY_ENVIRONMENT_ID: "an-environment" }).clientIpHeader).toBe("x-real-ip");
  });

  it("is unset elsewhere, and in development even on Railway", () => {
    expect(loadConfig(production).clientIpHeader).toBeNull();
    expect(loadConfig({ NODE_ENV: "development", RAILWAY_ENVIRONMENT_ID: "an-environment" }).clientIpHeader).toBeNull();
  });

  it("names another header", () => {
    expect(loadConfig({ ...production, CLIENT_IP_HEADER: "CF-Connecting-IP" }).clientIpHeader).toBe("cf-connecting-ip");
    expect(loadConfig({ ...production, CLIENT_IP_HEADER: " True-Client-IP " }).clientIpHeader).toBe("true-client-ip");
  });

  it("is turned off by any of the usual ways of saying no, on Railway too", () => {
    for (const word of ["off", "OFF", "false", "no", "n", "none", "0", "disabled", "disable", "null"]) {
      expect(loadConfig({ ...production, RAILWAY_ENVIRONMENT_ID: "an-environment", CLIENT_IP_HEADER: word }).clientIpHeader, word).toBeNull();
    }
  });

  it("turns away anything that is not the name of a header that could hold one address", () => {
    for (const name of ["X Real IP", "X_Real_IP", "xrealip", "nope", "yes", "true", "-x-real-ip", "x-real-ip-"]) {
      expect(() => loadConfig({ ...production, CLIENT_IP_HEADER: name }), name).toThrow(/CLIENT_IP_HEADER must be a header name/);
    }
    expect(() => loadConfig({ ...production, CLIENT_IP_HEADER: "X-Forwarded-For" })).toThrow(/TRUST_PROXY_HOPS/);
  });

  it("says at start when the header is not X-Real-IP on Railway", () => {
    expect(clientIpHeaderWarning("x-real-ip", true)).toBeNull();
    expect(clientIpHeaderWarning("cf-connecting-ip", true)).toMatch(/Railway's edge fills in only X-Real-IP/);
  });

  it("asks at start for the spelling to be checked when the header is not one proxies are known to send", () => {
    for (const name of ["x-real-ip", "cf-connecting-ip", "true-client-ip", "fastly-client-ip", "incap-client-ip", "x-nf-client-connection-ip"]) {
      expect(clientIpHeaderWarning(name, false), name).toBeNull();
    }
    for (const name of ["cf-connection-ip", "x-realip", "x-real-ips", "not-set"]) {
      expect(clientIpHeaderWarning(name, false), name).toMatch(/does not know proxies to send: check it is spelt as your proxy sends it/);
    }
  });
});

/**
 * What a rate limit's headers say is left. Draft 8 names each limit that applies, as in `"30-in-15min"; r=29`,
 * so `policy` picks one; otherwise draft 7 (`remaining=`) or draft 6 (RateLimit-Remaining).
 */
function remaining(res: request.Response, policy?: string): number {
  const combined = String(res.headers["ratelimit"] ?? "");
  const found = policy ? new RegExp(`"${policy}";\\s*r=(\\d+)`).exec(combined) : /\bremaining=(\d+)/.exec(combined);
  const value = found ? Number(found[1]) : policy ? Number.NaN : Number(res.headers["ratelimit-remaining"]);
  if (!Number.isFinite(value)) throw new Error(`no ${policy ?? "rate limit"} headers on ${res.status} ${JSON.stringify(res.headers)}`);
  return value;
}

/** An app the member connected through OAuth, with access tokens in each state, written straight to the database. */
async function connectedApp(test: TestApp, memberId: string) {
  const db = test.ctx.db;
  const clientId = crypto.randomUUID();
  await db.query(`INSERT INTO oauth_clients (client_id, info) VALUES ($1, $2::jsonb)`, [
    clientId,
    JSON.stringify({ client_name: "Counted app", redirect_uris: ["https://app.example.test/back"] }),
  ]);
  const grantId = crypto.randomUUID();
  await db.query(`INSERT INTO oauth_grants (id, client_id, user_id, scopes) VALUES ($1, $2, $3, 'read trade')`, [grantId, clientId, memberId]);
  const issue = async (kind: "access" | "refresh", lasts: string, revoked = false) => {
    const secret = newSecret(kind);
    await db.query(
      `INSERT INTO oauth_tokens (token_hash, grant_id, kind, expires_at, revoked_at)
       VALUES ($1, $2, $3, now() + $4::interval, CASE WHEN $5::boolean THEN now() END)`,
      [hashToken(secret), grantId, kind, lasts, revoked],
    );
    return secret;
  };
  return {
    live: [await issue("access", "1 hour"), await issue("access", "1 hour")],
    revoked: await issue("access", "1 hour", true),
    expired: await issue("access", "-1 minute"),
    refresh: await issue("refresh", "30 days"),
  };
}

describe("the real app behind a proxy that names visitors in X-Real-IP", () => {
  it("counts two visitors separately on every limit that counts by address", async () => {
    // Development, not test: the limits are switched off in tests.
    const test = await createTestApp({ env: "development", clientIpHeader: "x-real-ip", trustProxy: 1 });
    try {
      // Each limit, the draft 8 name it goes by where it has one (the OAuth handlers send draft 6 and the data
      // API draft 7), and a request it counts. The tenth, a member's MCP server's, counts keys and apps (below),
      // and the eleventh, the trading API's, counts keys (tradeApi.test.ts).
      const limits: { name: string; policy?: string; call: (address: string) => request.Test }[] = [
        { name: "the API", policy: "1200-in-15min", call: (address) => request(test.app).get("/api/session").set("X-Real-IP", address) },
        {
          name: "signing in and registering",
          policy: "30-in-15min",
          call: (address) =>
            request(test.app).post("/api/auth/login").set("X-Real-IP", address).send({ email: "nobody@example.test", password: "not the password" }),
        },
        { name: "uploads", policy: "80-in-1hr", call: (address) => request(test.app).post("/api/uploads").set("X-Real-IP", address) },
        { name: "the data API", call: (address) => request(test.app).get("/data/v1/horses").set("X-Real-IP", address) },
        {
          name: "the public MCP server",
          policy: "600-in-15min",
          call: (address) =>
            request(test.app)
              .post("/mcp")
              .set("X-Real-IP", address)
              .set("Accept", "application/json, text/event-stream")
              .send({ jsonrpc: "2.0", id: 1, method: "ping" }),
        },
        {
          name: "registering a program",
          call: (address) => request(test.app).post("/oauth/register").set("X-Real-IP", address).send({ redirect_uris: ["not an address"] }),
        },
        { name: "asking a member to approve a program", call: (address) => request(test.app).get("/oauth/authorize?client_id=nobody").set("X-Real-IP", address) },
        {
          name: "a program asking for a token",
          call: (address) => request(test.app).post("/oauth/token").type("form").set("X-Real-IP", address).send({ grant_type: "authorization_code" }),
        },
        {
          name: "a program giving up a token",
          call: (address) => request(test.app).post("/oauth/revoke").type("form").set("X-Real-IP", address).send({ token: "nothing" }),
        },
      ];
      for (const { name, policy, call } of limits) {
        const first = remaining(await call("203.0.113.1"), policy);
        expect(remaining(await call("203.0.113.1"), policy), name).toBe(first - 1);
        expect(remaining(await call("203.0.113.2"), policy), name).toBe(first);
      }
    } finally {
      await test.close();
    }
  });

  it("gives each key and each connected app one count, and counts no request that does not sign in", async () => {
    const test = await createTestApp({ env: "development", clientIpHeader: "x-real-ip", trustProxy: 1 });
    try {
      const { agent, id: memberId } = await signUp(test.app, "counted@example.test", "Counted Member");
      const made = (await agent.post("/api/account/api-keys").send({ name: "Counted", trade: true }).expect(201)).body;
      const key: string = made.secret;
      const app = await connectedApp(test, memberId);
      const call = (address: string, authorization?: string) => {
        const req = request(test.app).post("/mcp/member").set("X-Real-IP", address).set("Accept", "application/json, text/event-stream");
        if (authorization !== undefined) req.set("Authorization", authorization);
        return req.send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
      };
      const left = async (address: string, authorization: string) => {
        const res = await call(address, authorization);
        expect(res.status, authorization.replace(/sp_[a-z]+_[\w-]{43}/, "<secret>")).toBe(200);
        return remaining(res, "600-in-15min");
      };

      // A key: every way of writing the header that signs in, from any address, counts against it.
      const first = await left("203.0.113.1", `Bearer ${key}`);
      const spellings = [`bearer ${key}`, `BEARER  ${key}`, `Bearer\t${key}`, `bEaReR ${key} `];
      for (const [index, spelling] of spellings.entries()) {
        expect(await left(`203.0.113.${10 + index}`, spelling)).toBe(first - 1 - index);
      }
      // Another key of the same member, and another member's key, from the same address, count on their own.
      const second: string = (await agent.post("/api/account/api-keys").send({ name: "Second", trade: false }).expect(201)).body.secret;
      expect(await left("203.0.113.1", `Bearer ${second}`)).toBe(first);
      const other = await signUp(test.app, "other@example.test", "Other Member");
      const theirs: string = (await other.agent.post("/api/account/api-keys").send({ name: "Theirs", trade: false }).expect(201)).body.secret;
      expect(await left("203.0.113.1", `Bearer ${theirs}`)).toBe(first);

      // A body is read only after a request has signed in and been counted: one that is not JSON gets 401
      // without a key, and 400, counted, with one.
      const garbled = (authorization?: string) => {
        const req = request(test.app).post("/mcp/member").set("X-Real-IP", "203.0.113.60").set("Content-Type", "application/json");
        if (authorization !== undefined) req.set("Authorization", authorization);
        return req.send("{not json");
      };
      const unsigned = await garbled();
      expect(unsigned.status).toBe(401);
      expect(unsigned.headers["www-authenticate"]).toMatch(/resource_metadata=/);
      const signed = await garbled(`Bearer ${second}`);
      expect(signed.status).toBe(400);
      expect(remaining(signed, "600-in-15min")).toBe(first - 1);

      // A connected app has a count of its own, which all its access tokens share; another app the member
      // connected has another.
      const appFirst = await left("203.0.113.40", `Bearer ${app.live[0]}`);
      expect(appFirst).toBe(first);
      expect(await left("203.0.113.41", `bearer ${app.live[1]}`)).toBe(appFirst - 1);
      const otherApp = await connectedApp(test, memberId);
      expect(await left("203.0.113.40", `Bearer ${otherApp.live[0]}`)).toBe(appFirst);

      // Requests that do not sign in are turned away with directions to sign in and are not counted: those
      // without a key, with a made-up one, with a revoked key, or with a token of the app that no longer works.
      await agent.post(`/api/account/api-keys/${made.key.id}/revoke`).expect(200);
      const turnedAway = [
        undefined,
        "",
        "Bearer",
        "Basic bm9ib2R5OnNlY3JldA==",
        `Bearer sp_key_${"A".repeat(43)}`,
        `Bearer ${key}`,
        `Bearer ${app.revoked}`,
        `Bearer ${app.expired}`,
        `Bearer ${app.refresh}`,
      ];
      for (const authorization of turnedAway) {
        const named = authorization?.replace(/sp_[a-z]+_[\w-]{43}/, "<secret>") ?? "no header";
        for (let time = 0; time < 2; time++) {
          const res = await call("203.0.113.50", authorization);
          expect(res.status, named).toBe(401);
          expect(res.headers["www-authenticate"], named).toMatch(/resource_metadata=/);
          expect(res.headers["ratelimit"], named).toBeUndefined();
        }
      }
      // The app's tokens that no longer work took nothing from its count.
      expect(await left("203.0.113.42", `Bearer ${app.live[0]}`)).toBe(appFirst - 2);
    } finally {
      await test.close();
    }
  });

  it("names no partition key in the data API's answers, which shared caches may keep", async () => {
    const test = await createTestApp({ env: "development", clientIpHeader: "x-real-ip", trustProxy: 1 });
    try {
      const res = await request(test.app).get("/data/v1/horses").set("X-Real-IP", "203.0.113.1").expect(200);
      expect(res.headers["cache-control"]).toMatch(/public/);
      expect(String(res.headers["ratelimit-policy"])).not.toMatch(/pk=/);
      expect(String(res.headers["ratelimit"])).toMatch(/remaining=/);
    } finally {
      await test.close();
    }
  });
});
