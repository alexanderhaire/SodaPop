import type { z } from "zod";

/** An error that maps to an HTTP response. Anything else becomes a 500. */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields?: Record<string, string>;

  constructor(status: number, code: string, message: string, fields?: Record<string, string>) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export const badRequest = (message: string, fields?: Record<string, string>) =>
  new HttpError(400, "bad_request", message, fields);
export const unauthorized = (message = "Please sign in to continue.") => new HttpError(401, "unauthorized", message);
export const forbidden = (message = "You do not have access to this.") => new HttpError(403, "forbidden", message);
export const notFound = (what = "That page") => new HttpError(404, "not_found", `${what} could not be found.`);
export const conflict = (message: string) => new HttpError(409, "conflict", message);

/**
 * Validate `data` against a schema, turning failures into a 400 with per-field messages. The message is the web
 * app's, which marks the fields on a form; an answer to a program gives its own.
 */
export function parse<Schema extends z.ZodType>(
  schema: Schema,
  data: unknown,
  message = "Please check the highlighted fields.",
): z.output<Schema> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.length > 0 ? issue.path.join(".") : "_";
    if (!(key in fields)) fields[key] = issue.message;
  }
  throw new HttpError(400, "validation_failed", message, fields);
}

/** Validate a query string for the APIs programs call, turning failures into a 400 that names each parameter. */
export function parseQuery<T>(schema: z.ZodType<T>, query: unknown): T {
  const result = schema.safeParse(query);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) fields[issue.path.join(".") || "query"] = issue.message;
  throw new HttpError(400, "bad_query", "Some of the query parameters need attention.", fields);
}
