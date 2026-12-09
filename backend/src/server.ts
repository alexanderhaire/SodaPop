/**
 * Process entry point: connect to the database, bring the schema up to date,
 * make sure the administrator exists, then serve.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.ts";
import { ensureAdmin } from "./auth.ts";
import { loadConfig } from "./config.ts";
import type { AppContext } from "./context.ts";
import { createDb } from "./db/index.ts";
import { migrate } from "./db/migrate.ts";
import { seedDemo } from "./seed/demo.ts";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const envFile = path.join(repoRoot, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const config = loadConfig();
const db = await createDb({ databaseUrl: config.databaseUrl, dataDir: config.dataDir });
const applied = await migrate(db);
if (applied.length > 0) console.log(`[db] applied migration${applied.length === 1 ? "" : "s"} ${applied.join(", ")}`);

const ctx: AppContext = { db, config };
await ensureAdmin(ctx);
if (config.seedDemo) {
  const seeded = await seedDemo(ctx);
  if (seeded) console.log("[seed] loaded sample stables and horses (demo mode)");
}
fs.mkdirSync(config.uploadDir, { recursive: true });

const app = createApp(ctx);
const server = app.listen(config.port, config.host, () => {
  const hasWebApp = fs.existsSync(path.join(config.frontendDist, "index.html"));
  console.log(
    `[server] SodaPop listening on http://${config.host === "0.0.0.0" ? "localhost" : config.host}:${config.port} ` +
      `(${config.env}, ${db.kind}${hasWebApp ? "" : ", API only – run the web app with npm run dev"})`,
  );
});

// Expired sessions are useless; clear them out now and a few times a day.
const sweep = () =>
  db.query("DELETE FROM sessions WHERE expires_at < now()").catch((error) => console.error("[sessions] sweep failed", error));
void sweep();
setInterval(sweep, 6 * 60 * 60 * 1000).unref();

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log(`[server] ${signal} received, shutting down`);
  server.close();
  // Give in-flight requests a moment, then close the database cleanly.
  await new Promise((resolve) => setTimeout(resolve, 250));
  await db.close().catch(() => undefined);
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
