import type { Db } from "./index.ts";
import * as m0001 from "./migrations/0001_init.ts";
import * as m0002 from "./migrations/0002_invitations.ts";
import * as m0003 from "./migrations/0003_licences.ts";
import * as m0004 from "./migrations/0004_board.ts";
import * as m0005 from "./migrations/0005_race_votes.ts";
import * as m0006 from "./migrations/0006_stable_shares.ts";
import * as m0007 from "./migrations/0007_market.ts";
import * as m0008 from "./migrations/0008_program_access.ts";

interface Migration {
  version: number;
  name: string;
  sql: string;
}

const MIGRATIONS: Migration[] = [m0001, m0002, m0003, m0004, m0005, m0006, m0007, m0008];

/** Apply any migrations the database has not seen yet. Safe to run on every start. */
export async function migrate(db: Db): Promise<number[]> {
  await db.tx(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [727_001]);
    // A database emptied with DROP SCHEMA public CASCADE has no schema to create the tables in: make public again.
    // Only then, so a role that may not create schemas still starts on a database that has one.
    await tx.exec(`DO $$ BEGIN IF current_schema() IS NULL THEN CREATE SCHEMA public; END IF; END $$`);
    await tx.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version     INTEGER PRIMARY KEY,
        name        TEXT NOT NULL,
        applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
  });
  const applied: number[] = [];
  for (const migration of [...MIGRATIONS].sort((a, b) => a.version - b.version)) {
    await db.tx(async (tx) => {
      // Serialise concurrent starts (several instances booting at once).
      await tx.query("SELECT pg_advisory_xact_lock($1)", [727_001]);
      const done = await tx.query("SELECT 1 FROM schema_migrations WHERE version = $1", [migration.version]);
      if (done.length > 0) return;
      await tx.exec(migration.sql);
      await tx.query("INSERT INTO schema_migrations (version, name) VALUES ($1, $2)", [migration.version, migration.name]);
      applied.push(migration.version);
    });
  }
  return applied;
}
