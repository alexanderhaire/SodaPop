/**
 * Load the sample stables and horses into an empty database.
 *
 *   npm run seed:demo
 *
 * Does nothing if the database already has listings. The server does the same
 * at startup when SEED_DEMO is on, which is the default in development.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureAdmin } from "../auth.ts";
import { loadConfig } from "../config.ts";
import { createDb } from "../db/index.ts";
import { migrate } from "../db/migrate.ts";
import { DEMO_ACCOUNTS, seedDemo } from "../seed/demo.ts";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const envFile = path.join(repoRoot, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const config = loadConfig();
const db = await createDb({ databaseUrl: config.databaseUrl, dataDir: config.dataDir });
try {
  await migrate(db);
  const ctx = { db, config };
  await ensureAdmin(ctx);
  const seeded = await seedDemo(ctx);
  if (seeded) {
    console.log("Sample data loaded. Sign in with any of:");
    for (const [role, email] of Object.entries(DEMO_ACCOUNTS)) console.log(`  ${role.padEnd(13)} ${email}`);
    console.log(config.demoPassword ? "using the password in DEMO_PASSWORD." : "using the password sodapop-demo-2026.");
  } else {
    console.log("Nothing to do: this database already has listings or sample data.");
  }
} finally {
  await db.close();
}
