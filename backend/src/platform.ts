import type { PlatformInfoDto } from "@sodapop/shared";
import type { AppContext } from "./context.ts";
import { one, type Queryable } from "./db/index.ts";
import { DEMO_LOGINS, DEV_DEMO_PASSWORD } from "./seed/accounts.ts";

export async function getState<T>(db: Queryable, key: string): Promise<T | null> {
  const row = await one<{ value: T }>(db, "SELECT value FROM platform_state WHERE key = $1", [key]);
  return row ? row.value : null;
}

export async function setState(db: Queryable, key: string, value: unknown): Promise<void> {
  await db.query(
    `INSERT INTO platform_state (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, JSON.stringify(value)],
  );
}

export async function getPlatformInfo(ctx: AppContext): Promise<PlatformInfoDto> {
  const demoMode = (await getState<boolean>(ctx.db, "demo_data")) === true;
  let demoLogins: PlatformInfoDto["demoLogins"] = [];
  if (demoMode) {
    const present = await ctx.db.query<{ email: string }>("SELECT email FROM users WHERE email = ANY($1)", [
      DEMO_LOGINS.map((login) => login.email),
    ]);
    const emails = new Set(present.map((row) => row.email));
    demoLogins = DEMO_LOGINS.filter((login) => emails.has(login.email));
  }
  return {
    demoMode,
    demoLogins,
    // The built-in development password is public knowledge; one set through DEMO_PASSWORD is not.
    demoPassword: demoMode && ctx.config.env !== "production" && !ctx.config.demoPassword ? DEV_DEMO_PASSWORD : null,
    placementFeeBps: ctx.config.placementFeeBps,
    servicingFeeMonthlyCents: ctx.config.servicingFeeMonthlyCents,
    requireKycToFund: ctx.config.requireKycToFund,
    timeZone: ctx.config.timeZone,
    // Never on real data: see services/market.ts.
    practiceMarket: demoMode && ctx.config.practiceMarket,
  };
}
