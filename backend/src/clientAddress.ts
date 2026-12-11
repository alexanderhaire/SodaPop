import { isIP } from "node:net";
import type { RequestHandler } from "express";

/**
 * Take each visitor's address from a header the proxy in front sets (X-Real-IP on Railway), so the rate
 * limits, which count by `req.ip`, count visitors and not the proxy's own machines. A header that is missing,
 * or holds anything but one address, leaves the address Express found.
 */
export function clientAddressFrom(header: string): RequestHandler {
  return (req, _res, next) => {
    const value = req.get(header)?.trim();
    if (value && isIP(value)) Object.defineProperty(req, "ip", { value, configurable: true, enumerable: true });
    next();
  };
}
