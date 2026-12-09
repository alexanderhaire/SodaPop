import type { Request } from "express";
import { notFound } from "../lib/errors.ts";
import { isUuid } from "../lib/security.ts";

/** A route parameter that must be a UUID. Anything else is simply not found. */
export function uuidParam(req: Request, name: string): string {
  const value = req.params[name];
  if (!isUuid(value)) throw notFound();
  return value;
}
