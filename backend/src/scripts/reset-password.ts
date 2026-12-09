/**
 * Give an account a new temporary password and sign it out everywhere.
 *
 *   npm run reset-password -- someone@example.com        (from source)
 *   node backend/dist/reset-password.js someone@example.com   (after a build)
 *
 * The new password is printed once. Pass it on over a channel you trust and
 * ask the person to change it on their account page. Until SodaPop sends
 * email, this is how a forgotten password is recovered.
 *
 * With the embedded database, stop the server first: only one process can
 * open it at a time.
 */

import crypto from "node:crypto";
import { loadConfig, loadDotEnv } from "../config.ts";
import { createDb } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { hashPassword } from "../lib/security.ts";

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !email.includes("@")) {
  console.error("Usage: npm run reset-password -- someone@example.com");
  process.exit(2);
}

loadDotEnv();
const config = loadConfig();
const db = await createDb({ databaseUrl: config.databaseUrl, dataDir: config.dataDir });
let found = false;
try {
  const password = crypto.randomBytes(12).toString("base64url");
  const passwordHash = await hashPassword(password);
  await db.tx(async (tx) => {
    const rows = await tx.query("UPDATE users SET password_hash = $2, updated_at = now() WHERE lower(email) = $1 RETURNING id", [
      email,
      passwordHash,
    ]);
    const user = rows[0];
    if (!user) return;
    found = true;
    await tx.query("DELETE FROM sessions WHERE user_id = $1", [user.id]);
    await audit(tx, { actorUserId: null, action: "user.password_reset", entity: "user", entityId: user.id });
  });
  if (found) {
    console.log(`New temporary password for ${email}:`);
    console.log(`  ${password}`);
    console.log("They have been signed out everywhere. Ask them to change it after signing in.");
  } else {
    console.error(`No account with the email ${email}.`);
  }
} finally {
  await db.close();
}
process.exit(found ? 0 : 1);
