/**
 * A deliberately small database interface: parameterised SQL in, rows out.
 * Two drivers implement it – node-postgres for a real server and PGlite
 * (Postgres compiled to WebAssembly) for zero-setup development and tests –
 * so the same SQL runs everywhere.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export interface Queryable {
  /** Run one parameterised statement. */
  query<T extends Row = Row>(sql: string, params?: readonly unknown[]): Promise<T[]>;
  /** Run a script of several statements without parameters. */
  exec(sql: string): Promise<void>;
}

export interface Db extends Queryable {
  readonly kind: "postgres" | "pglite";
  /** Run `fn` inside a transaction. Throwing rolls everything back. */
  tx<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export interface DbOptions {
  databaseUrl: string | null;
  /** Directory for the embedded database. `null` keeps it in memory. */
  dataDir: string | null;
}

export async function createDb(options: DbOptions): Promise<Db> {
  if (options.databaseUrl) {
    const { createPostgresDb } = await import("./postgres.ts");
    return createPostgresDb(options.databaseUrl);
  }
  const { createPgliteDb } = await import("./pglite.ts");
  return createPgliteDb(options.dataDir);
}

/** First row or null. */
export async function one<T extends Row = Row>(
  db: Queryable,
  sql: string,
  params?: readonly unknown[],
): Promise<T | null> {
  const rows = await db.query<T>(sql, params);
  return rows[0] ?? null;
}
