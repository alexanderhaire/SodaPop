/**
 * Process entry point: connect to the database, bring the schema up to date,
 * make sure the administrator exists, then serve.
 */

import fs from "node:fs";
import path from "node:path";
import { createApp } from "./app.ts";
import { ensureAdmin } from "./auth.ts";
import { clientIpHeaderWarning } from "./clientAddress.ts";
import { loadConfig, loadDotEnv } from "./config.ts";
import type { AppContext } from "./context.ts";
import { createDb } from "./db/index.ts";
import { migrate } from "./db/migrate.ts";
import { practiceMarketOn, reopenDueMarkets } from "./services/market.ts";
import { pruneProgramAccess } from "./services/programs.ts";
import { closeDueRaceVotes } from "./services/raceVotes.ts";
import { seedDemo } from "./seed/demo.ts";
import { demoMarketUnderWay, seedDemoMarkets } from "./seed/demoMarket.ts";
import { addSampleHorses } from "./seed/moreHorses.ts";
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
// Whether the practice market runs here: on sample data, unless PRACTICE_MARKET turns it off.
const practiceOn = await practiceMarketOn(db, config);
let stopping = false;
const app = createApp(ctx);
// Express 5 hands a failure to listen (the port already in use, say) to this callback instead of throwing it.
const server = app.listen(config.port, config.host, (error?: Error) => {
  if (error) {
    const reason =
      (error as NodeJS.ErrnoException).code === "EADDRINUSE"
        ? "another program is using that port. Stop it, or set PORT to a free port."
        : error.message;
    console.error(`[server] cannot listen on ${config.host}:${config.port}: ${reason}`);
    void shutdown(null, 1);
    return;
  }
  const hasWebApp = fs.existsSync(path.join(config.frontendDist, "index.html"));
  console.log(
    `[server] SodaPop listening on http://${config.host === "0.0.0.0" ? "localhost" : config.host}:${config.port} ` +
      `(${config.env}, ${db.kind}${hasWebApp ? "" : ", API only – run the web app with npm run dev"})`,
  );
  if (config.clientIpHeader) {
    console.log(`[server] the rate limits that count by address take it from the ${config.clientIpHeader} header (CLIENT_IP_HEADER)`);
    const warning = clientIpHeaderWarning(config.clientIpHeader, Boolean(process.env.RAILWAY_ENVIRONMENT_ID));
    if (warning) console.warn(warning);
  }

  // Sample trades for the practice market, once for each sample horse that trades, on a site showing sample data.
  // Once listening, so a large first run never holds up the health check, and a server that cannot listen makes none.
  void seedSampleTrades();
});

/**
 * Add the sample horses a site seeded before they existed does not have yet
 * (addSampleHorses, which reports its own failures and never throws), then
 * make the sample trades of every horse that has none (seedDemoMarkets), one
 * horse after another. A run another server holds is checked again each
 * minute until it is done: one a server began and did not finish, as when it
 * restarted part way, is taken over (at once on the embedded database, which
 * only one server can have open; after a few minutes unheard on a database
 * server). A run that fails here, as when the database connection drops, is
 * tried again a minute later, and each minute after while it fails: this
 * server takes its own run over at once, and carries on from where it
 * stopped. A run cut off by the server shutting down is not a failure, and is
 * not reported.
 */
async function seedSampleTrades(): Promise<void> {
  if (config.seedDemo) await addSampleHorses(ctx);
  let toldWaiting = false;
  let failures = 0;
  while (!stopping) {
    try {
      await seedDemoMarkets(ctx);
      // With the practice market off nothing is made, and a history still to come is not one to wait for.
      if (!(await practiceMarketOn(db, config)) || !(await demoMarketUnderWay(db))) return;
      if (!toldWaiting)
        console.log("[seed] another server is making the sample trades, or one stopped part way through: checking again every minute");
      toldWaiting = true;
    } catch (error) {
      // Shutting down closes the database under the run: the next server carries it on.
      if (stopping) return;
      failures += 1;
      // The whole error the first time; after that, a line each time.
      if (failures === 1) console.error("[seed] sample trades failed; trying again in a minute", error);
      else console.error(`[seed] sample trades failed again (${failures} times); trying again in a minute: ${(error as Error).message}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 60_000).unref());
  }
}

// Sample members keep trading in each sample horse's market while someone watches one, once that horse's trades are
// in: one timer for all of them. Their first turn comes 6 to 20 seconds from now, well after the server is listening.
const sampleTraders = config.sampleTraders ? startSampleTraders(ctx) : null;
if (sampleTraders && practiceOn) {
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

/** Stop: on a signal (exit code 0), or when the server cannot listen (1). */
async function shutdown(signal: string | null, code = 0): Promise<void> {
  if (stopping) return;
  stopping = true;
  if (signal) console.log(`[server] ${signal} received, shutting down`);
  sampleTraders?.stop();
  server.close();
  // Give in-flight requests a moment, then close the database cleanly; stop anyway if that hangs.
  setTimeout(() => process.exit(code), 5_000).unref();
  await new Promise((resolve) => setTimeout(resolve, 250));
  await db.close().catch(() => undefined);
  process.exit(code);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
