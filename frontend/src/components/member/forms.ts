/**
 * Small helpers for the account, sign-in and review forms: check what was
 * typed against the same rules the server uses, and show the result under
 * the right field.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { fieldErrors } from "../../lib/api.ts";

interface Issue {
  readonly path: readonly PropertyKey[];
  readonly message: string;
}

/** The part of a shared schema these helpers need. */
interface SchemaLike<Output> {
  safeParse(data: unknown): { success: true; data: Output } | { success: false; error: { issues: readonly Issue[] } };
}

export type Checked<Output> = { ok: true; data: Output } | { ok: false; fields: Record<string, string> };

/** Run a shared schema in the browser. Problems come back keyed by dotted field path, as the server sends them. */
export function check<Output>(schema: SchemaLike<Output>, data: unknown): Checked<Output> {
  const result = schema.safeParse(data);
  if (result.success) return { ok: true, data: result.data };
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.length > 0 ? issue.path.map(String).join(".") : "_";
    if (!(key in fields)) fields[key] = issue.message;
  }
  return { ok: false, fields };
}

/**
 * The messages to show under a form's fields: the ones found before sending,
 * or else the server's. A field's message goes away once that field is
 * edited, and after each attempt the keyboard moves to the first problem.
 */
export function useFormErrors(serverError: unknown) {
  const form = useRef<HTMLFormElement>(null);
  const [found, setFound] = useState<Record<string, string>>({});
  const [edited, setEdited] = useState<ReadonlySet<string>>(new Set());
  const [attempt, setAttempt] = useState(0);

  const source = Object.keys(found).length > 0 ? found : fieldErrors(serverError);
  const errors: Record<string, string> = {};
  for (const [key, message] of Object.entries(source)) {
    if (!edited.has(key)) errors[key] = message;
  }

  useEffect(() => {
    if (attempt === 0 && !serverError) return;
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [attempt, serverError]);

  /** Call when the form is sent, with whatever `check` found. */
  const begin = useCallback((fields: Record<string, string> = {}) => {
    setFound(fields);
    setEdited(new Set());
    setAttempt((value) => value + 1);
  }, []);

  /** Call when a field changes, so its old message stops showing. */
  const touch = useCallback((name: string) => {
    setEdited((current) => (current.has(name) ? current : new Set(current).add(name)));
  }, []);

  return { form, errors, begin, touch };
}

/**
 * Put this on a form so that a field with a problem gets a red border. The
 * shared fields ask for one themselves, but their everyday border colour is
 * declared later in the stylesheet and wins, so it is set from the form.
 */
export const MARK_PROBLEMS = "[&_[aria-invalid=true]]:border-cherry";

/** Empty boxes are sent as null, not as an empty string. */
export const blankToNull = (value: string): string | null => (value.trim() === "" ? null : value.trim());
