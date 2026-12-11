import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_TIME_ZONE, isTimeZone } from "@sodapop/shared";

export type RuntimeEnv = "development" | "test" | "production";

export interface Config {
  env: RuntimeEnv;
  host: string;
  port: number;
  /** Postgres connection string. When absent, an embedded database is kept under `dataDir`. */
  databaseUrl: string | null;
  /** Where the embedded database and uploads live when no external services are configured. */
  dataDir: string;
  uploadDir: string;
  /** Built web app to serve, if present. */
  frontendDist: string;
  cookieName: string;
  secureCookies: boolean;
  sessionTtlDays: number;
  trustProxy: boolean | number;
  /**
   * The request header a proxy in front puts the visitor's own address in, lower case (CLIENT_IP_HEADER), or
   * null to take it from the connection and X-Forwarded-For as `trustProxy` allows. The rate limits that count
   * by address count this one. Railway's edge puts the visitor's address in X-Real-IP, and does not promise
   * how the X-Forwarded-For it sends is laid out, so on Railway in production it is x-real-ip unless set
   * otherwise.
   */
  clientIpHeader: string | null;
  /** Extra browser origins allowed to call the API. Normally empty: the web app is same-origin. */
  allowedOrigins: string[];
  /** Created (or promoted) as the platform administrator at startup. */
  adminEmail: string | null;
  adminPassword: string | null;
  /**
   * SodaPop's fee on money raised, applied to new listings. Zero by default:
   * a fee that scales with the amount raised is transaction-based compensation,
   * which generally needs a registered broker-dealer or funding portal behind it.
   */
  placementFeeBps: number;
  /** SodaPop's monthly servicing fee per horse, applied to new listings. */
  servicingFeeMonthlyCents: number;
  /** Members must pass identity verification before a reservation can be marked funded. */
  requireKycToFund: boolean;
  /**
   * The IANA time zone SodaPop's calendar days are in (TIME_ZONE): when
   * reservations close, the latest date the books accept, race days.
   */
  timeZone: string;
  /** Load sample horses and accounts into an empty database at startup. */
  seedDemo: boolean;
  demoPassword: string | null;
  /**
   * Let members practise trading shares with each other (PRACTICE_MARKET). It
   * only ever runs on a site holding sample data: a real market in shares
   * needs a registered trading system. On by default; "off" hides it.
   */
  practiceMarket: boolean;
  /**
   * Let sample members keep trading in the practice market while someone is
   * watching a market (SAMPLE_TRADERS), so prices move as a real market's
   * would. On by default wherever sample data is loaded (SEED_DEMO); "off"
   * stops them. Like the market itself, they never act without sample data.
   */
  sampleTraders: boolean;
  /**
   * The site's public address (PUBLIC_URL), such as https://sodapop.example.
   * Programs signing in through OAuth are told it. When unset, it is read
   * from each request.
   */
  publicUrl: string | null;
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * Read the repository's .env file into the environment, if there is one.
 * Resolved from this file, so it works the same from source and from the bundle in backend/dist.
 */
export function loadDotEnv(): void {
  const envFile = path.join(repoRoot, ".env");
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
}

function flag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.toLowerCase());
}

/** Words that turn CLIENT_IP_HEADER off. */
const OFF_WORDS = ["off", "false", "no", "n", "none", "0", "disabled", "disable", "null"];

/**
 * Where a visitor's address comes from (CLIENT_IP_HEADER): a header name, or off for the connection and
 * X-Forwarded-For. Unset, it is x-real-ip in production on Railway, which sets RAILWAY_ENVIRONMENT_ID in every
 * deployment and whose edge puts the visitor's address in X-Real-IP. Name only a header the proxy in front
 * replaces, on a site nobody can reach without passing through that proxy: a header a visitor's own value
 * could get through would let them choose the address counted.
 */
function clientIpHeader(source: NodeJS.ProcessEnv, env: RuntimeEnv): string | null {
  const given = source.CLIENT_IP_HEADER?.trim();
  if (!given) return env === "production" && source.RAILWAY_ENVIRONMENT_ID ? "x-real-ip" : null;
  const named = given.toLowerCase();
  if (OFF_WORDS.includes(named)) return null;
  // Every header that carries a visitor's address has a hyphen in its name (X-Real-IP, CF-Connecting-IP), so
  // a name without one is a mistake, such as a word meant as "off" that the list above does not know.
  if (!/^[a-z0-9]+(-[a-z0-9]+)+$/.test(named))
    throw new Error(`CLIENT_IP_HEADER must be a header name, such as X-Real-IP, or off, got "${given}"`);
  if (named === "x-forwarded-for")
    throw new Error("CLIENT_IP_HEADER cannot be X-Forwarded-For, which holds a list: TRUST_PROXY_HOPS says how much of it to trust");
  return named;
}

function integer(value: string | undefined, fallback: number, label: string, min: number, max: number): number {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${label} must be a whole number between ${min} and ${max}, got "${value}"`);
  }
  return parsed;
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const rawEnv = source.NODE_ENV ?? "development";
  const env: RuntimeEnv = rawEnv === "production" ? "production" : rawEnv === "test" ? "test" : "development";
  const dataDir = path.resolve(repoRoot, source.DATA_DIR ?? "data");
  const seedDemo = flag(source.SEED_DEMO, env === "development");

  const config: Config = {
    env,
    host: source.HOST ?? "0.0.0.0",
    port: integer(source.PORT, 4000, "PORT", 1, 65_535),
    databaseUrl: source.DATABASE_URL?.trim() || null,
    dataDir,
    uploadDir: path.resolve(repoRoot, source.UPLOAD_DIR ?? path.join(dataDir, "uploads")),
    frontendDist: path.resolve(repoRoot, "frontend", "dist"),
    cookieName: "sodapop_session",
    secureCookies: flag(source.SECURE_COOKIES, env === "production"),
    sessionTtlDays: integer(source.SESSION_TTL_DAYS, 30, "SESSION_TTL_DAYS", 1, 365),
    trustProxy: env === "production" ? integer(source.TRUST_PROXY_HOPS, 1, "TRUST_PROXY_HOPS", 0, 10) : false,
    clientIpHeader: clientIpHeader(source, env),
    allowedOrigins: (source.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    adminEmail: source.ADMIN_EMAIL?.trim().toLowerCase() || null,
    adminPassword: source.ADMIN_PASSWORD || null,
    placementFeeBps: integer(source.PLACEMENT_FEE_BPS, 0, "PLACEMENT_FEE_BPS", 0, 1_500),
    servicingFeeMonthlyCents: integer(
      source.SERVICING_FEE_MONTHLY_CENTS,
      7_500,
      "SERVICING_FEE_MONTHLY_CENTS",
      0,
      1_000_000,
    ),
    requireKycToFund: flag(source.REQUIRE_KYC_TO_FUND, true),
    timeZone: source.TIME_ZONE?.trim() || DEFAULT_TIME_ZONE,
    seedDemo,
    demoPassword: source.DEMO_PASSWORD || null,
    practiceMarket: flag(source.PRACTICE_MARKET, true),
    sampleTraders: flag(source.SAMPLE_TRADERS, seedDemo),
    publicUrl: source.PUBLIC_URL?.trim().replace(/\/+$/, "") || null,
  };

  if (config.env === "production" && !config.databaseUrl) {
    console.warn(
      "[config] DATABASE_URL is not set. Using the embedded database under DATA_DIR – " +
        "fine for a demo, but data is lost unless that directory is on a persistent volume.",
    );
  }
  if (!isTimeZone(config.timeZone)) {
    throw new Error(`TIME_ZONE must be an IANA time zone such as ${DEFAULT_TIME_ZONE}; got ${config.timeZone}`);
  }
  if (config.adminEmail && !config.adminPassword) {
    throw new Error("ADMIN_EMAIL is set but ADMIN_PASSWORD is not");
  }
  if (config.publicUrl && !/^https?:\/\/[^/?#]+$/.test(config.publicUrl)) {
    throw new Error(`PUBLIC_URL must be the site's address with no path, such as https://sodapop.example; got ${config.publicUrl}`);
  }
  if (config.adminPassword && config.adminPassword.length < 12) {
    throw new Error("ADMIN_PASSWORD must be at least 12 characters");
  }
  return config;
}
