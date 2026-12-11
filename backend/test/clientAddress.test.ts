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

/** A bare app that answers with the address it sees, set up as production sets it up. */
function appWith(header: string | null) {
  const app = express();
  app.set("trust proxy", 1);
  if (header) app.use(clientAddressFrom(header));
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

  it("names another header, or turns it off", () => {
    expect(loadConfig({ ...production, CLIENT_IP_HEADER: "CF-Connecting-IP" }).clientIpHeader).toBe("cf-connecting-ip");
    expect(loadConfig({ ...production, RAILWAY_ENVIRONMENT_ID: "an-environment", CLIENT_IP_HEADER: "off" }).clientIpHeader).toBeNull();
    expect(() => loadConfig({ ...production, CLIENT_IP_HEADER: "X Real IP" })).toThrow(/CLIENT_IP_HEADER/);
  });
});
