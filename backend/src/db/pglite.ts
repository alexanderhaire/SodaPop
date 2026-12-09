import fs from "node:fs";
import path from "node:path";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import type { Db, Queryable, Row } from "./index.ts";

// Same type handling as the node-postgres driver: BIGINT/NUMERIC as numbers, DATE as text.
const parsers = {
  20: (value: string) => Number(value),
  1700: (value: string) => Number(value),
  1082: (value: string) => value,
};

function wrap(client: PGlite | Transaction): Queryable {
  return {
    async query<T extends Row = Row>(sql: string, params: readonly unknown[] = []) {
      const result = await client.query<T>(sql, params as unknown[], { parsers });
      return result.rows;
    },
    async exec(sql: string) {
      await client.exec(sql);
    },
  };
}

export async function createPgliteDb(dataDir: string | null): Promise<Db> {
  let client: PGlite;
  if (dataDir) {
    const directory = path.join(dataDir, "pglite");
    fs.mkdirSync(directory, { recursive: true });
    client = new PGlite(directory);
  } else {
    client = new PGlite();
  }
  await client.waitReady;
  return {
    kind: "pglite",
    ...wrap(client),
    async tx(fn) {
      return client.transaction((transaction) => fn(wrap(transaction))) as Promise<Awaited<ReturnType<typeof fn>>>;
    },
    async close() {
      await client.close();
    },
  };
}
