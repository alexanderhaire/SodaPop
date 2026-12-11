/**
 * Load the sample stables and horses into an empty database, add the sample
 * horses a database seeded earlier does not have yet, and make the sample
 * trades of every horse that has none.
 *
 *   npm run seed:demo
 *
 * Loads nothing into a database that already has listings. The server does
 * the same at startup when SEED_DEMO is on, which is the default in
 * development.
 */

import { ensureAdmin } from "../auth.ts";
import { loadConfig, loadDotEnv } from "../config.ts";
import { createDb } from "../db/index.ts";
import { migrate } from "../db/migrate.ts";
import { setCalendarTimeZone } from "../lib/dates.ts";
import { DEMO_ACCOUNTS, seedDemo } from "../seed/demo.ts";
import { seedDemoMarkets } from "../seed/demoMarket.ts";
import { addSampleHorses } from "../seed/moreHorses.ts";

loadDotEnv();
const config = loadConfig();
setCalendarTimeZone(config.timeZone);
const db = await createDb({ databaseUrl: config.databaseUrl, dataDir: config.dataDir });
try {
  await migrate(db);
  const ctx = { db, config };
  await ensureAdmin(ctx);
  const seeded = await seedDemo(ctx);
  const added = seeded ? 0 : await addSampleHorses(ctx);
  await seedDemoMarkets(ctx);
  if (seeded) {
    console.log("Sample data loaded. Sign in with any of:");
    for (const [role, email] of Object.entries(DEMO_ACCOUNTS)) console.log(`  ${role.padEnd(13)} ${email}`);
    console.log(config.demoPassword ? "using the password in DEMO_PASSWORD." : "using the password sodapop-demo-2026.");
  } else if (added === 0) {
    console.log("Nothing to load: this database already has listings or sample data.");
  }
} finally {
  await db.close();
}
