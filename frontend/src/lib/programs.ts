/**
 * What a program or an assistant can connect to: the addresses of the two
 * APIs and the two MCP servers, their calls and their tools, in the words the
 * guide and the account settings both show.
 */

export interface ProgramAddresses {
  dataApi: string;
  tradeApi: string;
  memberMcp: string;
  publicMcp: string;
}

/** The addresses on one site, from where that site is served. */
export function programAddresses(origin: string): ProgramAddresses {
  const base = origin.replace(/\/+$/, "");
  return {
    dataApi: `${base}/data/v1`,
    tradeApi: `${base}/trade/v1`,
    memberMcp: `${base}/mcp/member`,
    publicMcp: `${base}/mcp`,
  };
}

/** The site a member's MCP address is on, as the server names itself; the page's own address if that cannot be read. */
export function originOf(address: string): string {
  try {
    return new URL(address).origin;
  } catch {
    return window.location.origin;
  }
}

/** The line that adds the member MCP server to Claude Code. */
export function claudeCodeCommand(address: string, key: string): string {
  return `claude mcp add --transport http sodapop ${address} --header "Authorization: Bearer ${key}"`;
}

export interface ApiCall {
  method: "GET" | "POST" | "DELETE";
  path: string;
  does: string;
  /** Refused for a key that may only read. */
  needsTrade?: boolean;
}

export const DATA_API_CALLS: readonly ApiCall[] = [
  {
    method: "GET",
    path: "/data/v1/markets",
    does: "Every market, busiest first: the last price, the last 24 hours, the best bid and ask, and the book value of a share.",
  },
  {
    method: "GET",
    path: "/data/v1/markets/{slug}",
    does: "One market: whether it is open or paused, up to 25 prices on each side of its book, its latest 200 trades and its figures for the last 24 hours.",
  },
  {
    method: "GET",
    path: "/data/v1/markets/{slug}/candles",
    does: "Its candles, oldest first: the open, high, low and close of each span of time with a trade in it, and the shares traded. The latest 300.",
  },
  { method: "GET", path: "/data/v1/horses", does: "The horses on the public list, with their stables, terms and costs." },
  { method: "GET", path: "/data/v1/horses/{slug}", does: "One horse: its listing, its results and what it costs to keep." },
  {
    method: "GET",
    path: "/data/v1/horses/{slug}/race-day-payout",
    does: "What a purse would leave for the owners after the jockey, the trainer, the barn and the track.",
  },
  { method: "GET", path: "/data/v1/news", does: "The news board, newest first." },
];

export const TRADE_API_CALLS: readonly ApiCall[] = [
  { method: "GET", path: "/trade/v1/account", does: "Who the key acts for, whether it may trade, and whether shares trade on this site." },
  {
    method: "GET",
    path: "/trade/v1/portfolio",
    does: "Everything on your page of shares: your shares in each horse and in stables, your reservations and your orders still waiting.",
  },
  {
    method: "GET",
    path: "/trade/v1/markets/{slug}",
    does: "One market as you see it: the book and the trades, your shares, how many more you may buy, and your orders in it.",
  },
  {
    method: "GET",
    path: "/trade/v1/orders",
    does: "Your orders still waiting, newest first. Add which=all for finished ones too, and horse={slug} for one horse's. The latest 100.",
  },
  {
    method: "POST",
    path: "/trade/v1/markets/{slug}/orders",
    does: "Place an order. The answer has the order and how many shares traded at once.",
    needsTrade: true,
  },
  { method: "DELETE", path: "/trade/v1/orders/{id}", does: "Cancel an order that is still waiting.", needsTrade: true },
];

export interface McpTool {
  name: string;
  does: string;
  /** Offered only where the member let the assistant trade. */
  needsTrade?: boolean;
}

export const MEMBER_MCP_TOOLS: readonly McpTool[] = [
  { name: "list_markets", does: "Every market, busiest first, with its last price and the last 24 hours." },
  { name: "get_market", does: "One market: the book, the trades, and what you hold, may buy or sell, and have waiting in it." },
  { name: "my_shares", does: "Your shares in each horse, with payouts and calls for more money, and your orders still waiting." },
  { name: "my_orders", does: "Your orders still waiting, newest first, or all of them." },
  { name: "value_history", does: "What a share in a horse has been worth over time." },
  { name: "place_order", does: "Place an order to buy or sell.", needsTrade: true },
  { name: "cancel_order", does: "Cancel an order that is still waiting.", needsTrade: true },
];

/** The tools about horses, which both servers have. */
export const HORSE_MCP_TOOLS = ["list_horses", "get_horse", "get_news", "race_day_payout"] as const;

export const PUBLIC_MCP_TOOLS: readonly McpTool[] = [
  { name: "list_markets", does: "Every market, busiest first, with its last price and the last 24 hours." },
  { name: "get_market", does: "One market: the best prices on each side of its book, its latest trades and the book value of a share." },
  { name: "list_horses", does: "The horses on the public list." },
  { name: "get_horse", does: "One horse: its listing, its results and what it costs to keep." },
  { name: "get_news", does: "The news board." },
  { name: "race_day_payout", does: "What a purse would leave for the owners." },
];
