import type { ApiErrorBody } from "@sodapop/shared";

/** A failed API call, with the server's message and any per-field problems. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string>;

  constructor(status: number, code: string, message: string, fields: Record<string, string> = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export interface RequestOptions {
  /** Stops the request, as react-query does with a query it no longer needs. */
  signal?: AbortSignal;
  /** Gives up after this long, so a connection that hangs fails instead of waiting for ever. */
  timeoutMs?: number;
}

async function request<T>(method: string, path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const init: RequestInit = { method, headers, credentials: "same-origin" };
  if (body instanceof FormData) {
    init.body = body;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }

  // One signal stops the request, whether the caller stops it or it runs out of time.
  const { signal, timeoutMs } = options;
  const controller = signal || timeoutMs !== undefined ? new AbortController() : null;
  const stop = () => controller?.abort();
  let timedOut = false;
  const timer =
    timeoutMs === undefined
      ? undefined
      : setTimeout(() => {
          timedOut = true;
          stop();
        }, timeoutMs);
  if (signal?.aborted) stop();
  else signal?.addEventListener("abort", stop, { once: true });
  if (controller) init.signal = controller.signal;

  let response: Response;
  let text: string;
  try {
    response = await fetch(`/api${path}`, init);
    // The answer can stall part way through too.
    text = await response.text();
  } catch (error) {
    if (signal?.aborted) throw signal.reason ?? error;
    if (timedOut) throw new ApiError(0, "timeout", "SodaPop is taking too long to answer. Check your connection and try again.");
    throw new ApiError(0, "network", "Could not reach SodaPop. Check your connection and try again.");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }

  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    const error = (data as ApiErrorBody | null)?.error;
    throw new ApiError(response.status, error?.code ?? "error", error?.message ?? "Something went wrong. Please try again.", error?.fields);
  }
  return data as T;
}

export interface UploadResult {
  url: string;
  contentType: string;
  bytes: number;
}

export const api = {
  get: <T>(path: string, options?: RequestOptions) => request<T>("GET", path, undefined, options),
  post: <T = { ok: true }>(path: string, body: unknown = {}) => request<T>("POST", path, body),
  put: <T = { ok: true }>(path: string, body: unknown) => request<T>("PUT", path, body),
  patch: <T = { ok: true }>(path: string, body: unknown) => request<T>("PATCH", path, body),
  delete: <T = { ok: true }>(path: string) => request<T>("DELETE", path),
  upload(file: File): Promise<UploadResult> {
    const form = new FormData();
    form.append("file", file);
    return request<UploadResult>("POST", "/uploads", form);
  },
};

/** The message to show for anything thrown by a query or mutation. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Please try again.";
}

/** Per-field messages from a failed call, keyed by dotted path ("terms.unitsTotal"). */
export function fieldErrors(error: unknown): Record<string, string> {
  return error instanceof ApiError ? error.fields : {};
}
