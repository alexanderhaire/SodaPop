/**
 * Visitors' addresses behind a proxy that names them in a header (X-Real-IP on Railway): the rate limits
 * count each visitor, and a header holding anything but one address changes nothing.
 */

import express from "express";
import { rateLimit } from "express-rate-limit";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { clientAddressFrom } from "../src/clientAddress.ts";
import { loadConfig } from "../src/config.ts";
import { createTestApp } from "./helpers.ts";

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
});

/** What a rate limit's headers say is left: draft 8 (r=), draft 7 (remaining=) or draft 6 (RateLimit-Remaining). */
function remaining(res: request.Response): number {
  const combined = String(res.headers["ratelimit"] ?? "");
  const found = /\br=(\d+)/.exec(combined) ?? /\bremaining=(\d+)/.exec(combined);
  const value = found ? Number(found[1]) : Number(res.headers["ratelimit-remaining"]);
  if (!Number.isFinite(value)) throw new Error(`no rate limit headers on ${res.status} ${JSON.stringify(res.headers)}`);
  return value;
}

describe("the real app behind a proxy that names visitors in X-Real-IP", () => {
  it("counts two visitors separately on every limit that counts by address", async () => {
    // Development, not test: the limits are switched off in tests.
    const test = await createTestApp({ env: "development", clientIpHeader: "x-real-ip", trustProxy: 1 });
    try {
      const routes: Record<string, (address: string) => request.Test> = {
        "the API": (address) => request(test.app).get("/api/session").set("X-Real-IP", address),
        "the data API": (address) => request(test.app).get("/data/v1/horses").set("X-Real-IP", address),
        "the public MCP server": (address) =>
          request(test.app)
            .post("/mcp")
            .set("X-Real-IP", address)
            .set("Accept", "application/json, text/event-stream")
            .send({ jsonrpc: "2.0", id: 1, method: "ping" }),
        "a member's MCP server, without a key": (address) =>
          request(test.app).post("/mcp/member").set("X-Real-IP", address).send({ jsonrpc: "2.0", id: 1, method: "ping" }),
        "registering a program": (address) =>
          request(test.app).post("/oauth/register").set("X-Real-IP", address).send({ redirect_uris: ["not an address"] }),
      };
      for (const [name, call] of Object.entries(routes)) {
        const first = remaining(await call("203.0.113.1"));
        expect(remaining(await call("203.0.113.1")), name).toBe(first - 1);
        expect(remaining(await call("203.0.113.2")), name).toBe(first);
      }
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
