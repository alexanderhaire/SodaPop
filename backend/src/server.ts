/**
 * Process entry point: connect to the database, bring the schema up to date,
 * make sure the administrator exists, then serve.
 */

import fs from "node:fs";
import path from "node:path";
import { createApp } from "./app.ts";
import { ensureAdmin } from "./auth.ts";
import { loadConfig, loadDotEnv } from "./config.ts";
import type { AppContext } from "./context.ts";
import { createDb } from "./db/index.ts";
import { migrate } from "./db/migrate.ts";
import { reopenDueMarkets } from "./services/market.ts";
import { pruneProgramAccess } from "./services/programs.ts";
import { closeDueRaceVotes } from "./services/raceVotes.ts";
import { seedDemo } from "./seed/demo.ts";
import { seedDemoMarket } from "./seed/demoMarket.ts";
import { startSampleTraders } from "./seed/sampleTraders.ts";

loadDotEnv();
const config = loadConfig();

// Fail early, and say why, if the places this process writes to are not writable.
// The usual cause is a mounted volume owned by another user.
function ensureWritable(directory: string, purpose: string): void {
  try {
    fs.mkdirSync(directory, { recursive: true });
    fs.accessSync(directory, fs.constants.W_OK);
  } catch (error) {
    console.error(
      `[config] Cannot write to ${directory} (${purpose}): ${(error as Error).message}\n` +
        "         Check who owns that directory, or point DATA_DIR / UPLOAD_DIR somewhere writable. " +
        "In the Docker image, start the container as root (the default): it hands the directory " +
        "to an unprivileged user before the server starts.",
    );
    process.exit(1);
  }
}
if (!config.databaseUrl) ensureWritable(config.dataDir, "the embedded database");
ensureWritable(config.uploadDir, "uploaded photographs and documents");

const db = await createDb({ databaseUrl: config.databaseUrl, dataDir: config.dataDir });
const applied = await migrate(db);
if (applied.length > 0) console.log(`[db] applied migration${applied.length === 1 ? "" : "s"} ${applied.join(", ")}`);

const ctx: AppContext = { db, config };
await ensureAdmin(ctx);
if (config.seedDemo) {
  const seeded = await seedDemo(ctx);
  if (seeded) console.log("[seed] loaded sample stables and horses (demo mode)");
}
const app = createApp(ctx);
const server = app.listen(config.port, config.host, () => {
  const hasWebApp = fs.existsSync(path.join(config.frontendDist, "index.html"));
  console.log(
    `[server] SodaPop listening on http://${config.host === "0.0.0.0" ? "localhost" : config.host}:${config.port} ` +
      `(${config.env}, ${db.kind}${hasWebApp ? "" : ", API only – run the web app with npm run dev"})`,
  );
});

// Sample trades for the practice market, once, on a site showing sample data.
// After listening, so a large first run never holds up the health check.
void seedDemoMarket(ctx).catch((error) => console.error("[seed] sample trades failed", error));

// Sample members keep trading in the practice market while someone watches it, once those trades are in.
// Their first turn comes 6 to 20 seconds from now, well after the server is listening.
const sampleTraders = config.sampleTraders ? startSampleTraders(ctx) : null;
if (sampleTraders) {
  console.log("[market] sample members trade in the practice market while someone watches it (SAMPLE_TRADERS=off stops them)");
}

// Expired sessions are useless; clear them out now and a few times a day, with
// programs' spent codes, expired tokens and registrations nobody approved.
const sweep = async () => {
  await db.query("DELETE FROM sessions WHERE expires_at < now()").catch((error) => console.error("[sessions] sweep failed", error));
  await pruneProgramAccess(db).catch((error) => console.error("[programs] sweep failed", error));
};
void sweep();
setInterval(sweep, 6 * 60 * 60 * 1000).unref();

let stopping = false;

// Count owners' race votes as they close, so each result reaches everyone at
// close of voting whether or not anyone has the page open. Pages also close
// any that are due before they load.
let counting = false;
const countVotes = async () => {
  if (counting || stopping) return;
  counting = true;
  try {
    const closed = await closeDueRaceVotes(db);
    if (closed > 0) console.log(`[votes] counted ${closed} race vote${closed === 1 ? "" : "s"}`);
    // A practice market paused for a race or news reopens, at one price, once the pause is over.
    await reopenDueMarkets(ctx);
  } catch (error) {
    console.error("[votes] counting failed", error);
  } finally {
    counting = false;
  }
};
void countVotes();
setInterval(() => void countVotes(), 30 * 1000).unref();

async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log(`[server] ${signal} received, shutting down`);
  sampleTraders?.stop();
  server.close();
  // Give in-flight requests a moment, then close the database cleanly.
  await new Promise((resolve) => setTimeout(resolve, 250));
  await db.close().catch(() => undefined);
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
