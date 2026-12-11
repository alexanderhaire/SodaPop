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
