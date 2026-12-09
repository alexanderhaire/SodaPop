import type { PlatformInfoDto } from "@sodapop/shared";
import type { AppContext } from "./context.ts";
import { one, type Queryable } from "./db/index.ts";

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
  return {
    demoMode: (await getState<boolean>(ctx.db, "demo_data")) === true,
    placementFeeBps: ctx.config.placementFeeBps,
    servicingFeeMonthlyCents: ctx.config.servicingFeeMonthlyCents,
  };
}
