import type { UserDto } from "@sodapop/shared";

/**
 * Where to send someone after they sign in, taken from the `next` part of the
 * address. Only a path on this site is accepted: it must start with exactly
 * one "/", so "//other.example" and "/\other.example" (which browsers read as
 * another site) and full addresses are all refused. The result is null when
 * there is nothing safe to use.
 */
export function safeNext(raw: string | null | undefined): string | null {
  if (!raw || raw.length > 500) return null;
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  // No backslashes or control characters anywhere: browsers treat "\" as "/" and strip tabs and newlines.
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw, window.location.origin);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin) return null;
  // Never bounce back to the sign-in pages themselves.
  if (url.pathname === "/login" || url.pathname === "/register") return null;
  return url.pathname + url.search + url.hash;
}

/**
 * The page a person most likely wants when they did not ask for one: staff
 * and stables their desks, and a member the markets where shares trade, or
 * their own shares where they do not.
 */
export function homeFor(user: UserDto, managesStable: boolean, sharesTrade: boolean): string {
  if (user.role === "admin") return "/admin";
  if (managesStable) return "/office";
  return sharesTrade ? "/" : "/portfolio";
}

/** Carry `next` from one sign-in page to the other. */
export function withNext(path: string, next: string | null): string {
  return next ? `${path}?next=${encodeURIComponent(next)}` : path;
}
