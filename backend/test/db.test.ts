/**
 * The database layer: a start on a database emptied by dropping its schema,
 * and, on a database server, a connection lost part way through a transaction.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureAdmin } from "../src/auth.ts";
import { migrate } from "../src/db/migrate.ts";
import { ADMIN, createTestApp, signIn, type TestApp } from "./helpers.ts";

let test: TestApp;

beforeAll(async () => {
  test = await createTestApp();
});
afterAll(async () => {
  await test.close();
});

describe("the database", () => {
  it("starts on a database emptied with DROP SCHEMA public CASCADE, as on a fresh one", async () => {
    const { db } = test.ctx;
    const versions = (await db.query(`SELECT version FROM schema_migrations ORDER BY version`)).map((row) => row.version);
    expect(versions.length).toBeGreaterThan(0);
    await db.exec(`DROP SCHEMA public CASCADE`);
    expect(await migrate(db)).toEqual(versions);
    expect(await migrate(db)).toEqual([]);
    await ensureAdmin(test.ctx);
    await signIn(test.app, ADMIN.email, ADMIN.password);
  });

  // Only a database server has connections to lose.
  it.skipIf(!process.env.TEST_DATABASE_URL)(
    "fails a transaction whose connection is lost between its statements, and keeps serving",
    async () => {
      const { db } = test.ctx;
      const lost = db.tx(async (tx) => {
        const [me] = await tx.query(`SELECT pg_backend_pid() AS pid`);
        await db.query(`SELECT pg_terminate_backend($1)`, [me!.pid]);
        // No statement of the transaction is running when the connection goes, so the client hears of it on its own.
        await new Promise((resolve) => setTimeout(resolve, 500));
        await tx.query(`SELECT 1`);
      });
      await expect(lost).rejects.toThrow();
      expect(await db.query(`SELECT 1 AS one`)).toEqual([{ one: 1 }]);
      expect(await db.tx((tx) => tx.query(`SELECT 2 AS two`))).toEqual([{ two: 2 }]);
    },
  );
});
