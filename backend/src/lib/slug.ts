import type { Queryable } from "../db/index.ts";

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Whether a name from an address or a tool call could be a horse's or a stable's slug: lower-case letters and digits
 * in runs joined by single hyphens, which is all `slugify` makes. Nothing else is in any row, and some of what else
 * can arrive (a NUL character) is text the database refuses to read at all, so only a slug is ever looked up.
 */
export function isSlug(value: unknown): value is string {
  return typeof value === "string" && SLUG_PATTERN.test(value);
}

export function slugify(text: string): string {
  const slug = text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || "untitled";
}

/** A slug for `text` that no row in `table` uses yet. */
export async function uniqueSlug(db: Queryable, table: "horses" | "stables", text: string): Promise<string> {
  const base = slugify(text);
  const taken = new Set(
    (await db.query<{ slug: string }>(`SELECT slug FROM ${table} WHERE slug = $1 OR slug LIKE $2`, [base, `${base}-%`])).map(
      (row) => row.slug,
    ),
  );
  if (!taken.has(base)) return base;
  for (let suffix = 2; suffix < 10_000; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
  throw new Error("could not find a free slug");
}
