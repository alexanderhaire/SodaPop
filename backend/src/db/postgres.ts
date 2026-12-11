import pg from "pg";
import type { Db, Queryable, Row } from "./index.ts";

// Money columns are BIGINT cents, comfortably inside the safe-integer range.
pg.types.setTypeParser(20, (value) => Number(value));
// NUMERIC only appears as the result of SUM(); same reasoning.
pg.types.setTypeParser(1700, (value) => Number(value));
// Keep DATE as "YYYY-MM-DD". A JS Date would drag a time zone into a calendar date.
pg.types.setTypeParser(1082, (value) => value);

function wrap(client: pg.Pool | pg.PoolClient): Queryable {
  return {
    async query<T extends Row = Row>(sql: string, params: readonly unknown[] = []) {
      const result = await client.query(sql, params as unknown[]);
      return result.rows as T[];
    },
    async exec(sql: string) {
      await client.query(sql);
    },
  };
}

export function createPostgresDb(connectionString: string): Db {
  const pool = new pg.Pool({ connectionString, max: 10, idleTimeoutMillis: 30_000 });
  // A connection the pool was keeping lost, as when the database restarts: the pool replaces it. The message is enough;
  // the error carries the whole client with it.
  pool.on("error", (error) => {
    console.error(`[db] idle client error: ${error.message}`);
  });
  return {
    kind: "postgres",
    ...wrap(pool),
    async tx(fn) {
      const client = await pool.connect();
      // The pool listens for a lost connection only while a client is idle. Lost while this transaction has it, as when
      // the database restarts, the client's 'error' event would end the process: here the transaction's next statement
      // fails instead, and the client is thrown away.
      let lost: Error | undefined;
      const onError = (error: Error) => {
        lost = error;
      };
      client.on("error", onError);
      try {
        await client.query("BEGIN");
        const result = await fn(wrap(client));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        // A client that cannot roll back is not fit to go back to the pool either.
        await client.query("ROLLBACK").catch((failed: Error) => {
          lost ??= failed;
        });
        throw error;
      } finally {
        client.removeListener("error", onError);
        client.release(lost);
      }
    },
    async close() {
      await pool.end();
    },
  };
}
