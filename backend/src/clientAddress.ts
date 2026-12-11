import { isIP } from "node:net";
import type { RequestHandler } from "express";

/**
 * Take each visitor's address from a header the proxy in front sets (X-Real-IP on Railway), so the rate
 * limits that count by address, which read `req.ip`, count visitors and not the proxy's own machines. A
 * header that is missing leaves the address Express found, and so does one that holds anything but one bare
 * address, such as a list or an address with a port; the first time that happens, `warn` says so.
 */
export function clientAddressFrom(header: string, warn: (message: string) => void = console.warn): RequestHandler {
  let warned = false;
  return (req, _res, next) => {
    const value = req.get(header)?.trim();
    if (value && isIP(value)) Object.defineProperty(req, "ip", { value, configurable: true, enumerable: true });
    else if (value && !warned) {
      warned = true;
      warn(
        `[server] a request's ${header} header held something other than one address, so it was counted by the address Express found; this is said only once`,
      );
    }
    next();
  };
}

/** Headers that proxies and content networks commonly fill in with the one address a visitor came from. */
const USUAL_HEADERS = [
  "x-real-ip", // nginx, Railway and many more
  "cf-connecting-ip", // Cloudflare
  "cf-connecting-ipv6",
  "true-client-ip", // Akamai, Cloudflare
  "fastly-client-ip",
  "fly-client-ip",
  "do-connecting-ip", // DigitalOcean
  "x-azure-clientip", // Azure Front Door
  "x-appengine-user-ip",
  "incap-client-ip", // Imperva
  "x-sucuri-clientip",
  "x-nf-client-connection-ip", // Netlify
  "x-envoy-external-address",
  "x-client-ip",
  "x-cluster-client-ip",
];

/**
 * What to warn about when the server starts, given the header CLIENT_IP_HEADER names, or null. On Railway
 * only X-Real-IP is filled in by its edge: one such as CF-Connecting-IP arrives as the sender wrote it, from
 * anyone who reaches Railway's address directly. Elsewhere, a name not among the headers proxies are known to
 * send may be misspelt, and then every request is counted as if the setting were unset.
 */
export function clientIpHeaderWarning(header: string, onRailway: boolean): string | null {
  if (onRailway) {
    return header === "x-real-ip"
      ? null
      : `[server] CLIENT_IP_HEADER is ${header}, but Railway's edge fills in only X-Real-IP, so visitors can choose the address they are counted by; leave CLIENT_IP_HEADER unset on Railway`;
  }
  return USUAL_HEADERS.includes(header)
    ? null
    : `[server] CLIENT_IP_HEADER is ${header}, a header this server does not know proxies to send: check it is spelt as your proxy sends it, since requests without it are counted as if CLIENT_IP_HEADER were unset`;
}
