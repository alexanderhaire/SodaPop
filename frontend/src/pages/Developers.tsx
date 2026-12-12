/**
 * The guide for programs and assistants: the market data API, the trading
 * API and the two MCP servers, with each address, each call and a command to
 * copy. The same addresses sit in a member's account settings, next to the
 * keys.
 */

import type { ReactNode } from "react";
import { ArrowRight, CandlestickChart, Gauge, KeyRound, PlugZap, TerminalSquare } from "lucide-react";
import { Link } from "react-router";
import {
  CANDLE_INTERVALS,
  INSIDER_ROLES,
  MARKET_ORDER_BAND_BPS,
  MARKET_ORDER_REFERENCE_BAND_BPS,
  MAX_OPEN_ORDERS_PER_HORSE,
} from "@sodapop/shared";
import { Command, CopyField } from "../components/copy.tsx";
import { Page, PageHeader, useTitle } from "../components/Layout.tsx";
import { useMarkets } from "../components/trade/common.tsx";
import { cx, Notice } from "../components/ui.tsx";
import {
  claudeCodeCommand,
  DATA_API_CALLS,
  HORSE_MCP_TOOLS,
  MEMBER_MCP_TOOLS,
  programAddresses,
  PUBLIC_MCP_TOOLS,
  TRADE_API_CALLS,
  type ApiCall,
  type McpTool,
} from "../lib/programs.ts";
import { useSession } from "../lib/session.tsx";

const METHOD_TONE: Record<ApiCall["method"], string> = {
  GET: "border-term-buy/50 text-term-buy-text",
  POST: "border-term-book/50 text-term-book-text",
  DELETE: "border-term-sell/60 text-term-sell-text",
};

function Calls({ base, calls, label }: { base: string; calls: readonly ApiCall[]; label: string }) {
  return (
    <ul aria-label={label} className="mt-4 divide-y divide-term-line overflow-hidden rounded-xl border border-term-line bg-term-panel">
      {calls.map((call) => (
        <li key={`${call.method} ${call.path}`} className="grid gap-x-5 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] sm:px-5">
          <p className="flex min-w-0 items-baseline gap-2.5">
            <span className={cx("figure w-[3.75rem] shrink-0 rounded border px-1.5 text-center text-xs leading-5 font-semibold", METHOD_TONE[call.method])}>
              {call.method}
            </span>
            <code className="figure min-w-0 text-sm text-ink [overflow-wrap:anywhere]">
              {base}
              {call.path}
            </code>
          </p>
          <p className="text-sm leading-relaxed text-ink-soft">
            {call.does}
            {call.needsTrade && <span className="text-term-book-text"> Needs a key that may trade.</span>}
          </p>
        </li>
      ))}
    </ul>
  );
}

function Tools({ tools, label }: { tools: readonly McpTool[]; label: string }) {
  return (
    <ul aria-label={label} className="mt-3 divide-y divide-term-line overflow-hidden rounded-xl border border-term-line bg-term-panel">
      {tools.map((tool) => (
        <li key={tool.name} className="grid gap-x-5 gap-y-1 px-4 py-2.5 sm:grid-cols-[11rem_minmax(0,1fr)] sm:px-5">
          <code className="figure text-sm text-ink">{tool.name}</code>
          <p className="text-sm leading-relaxed text-ink-soft">
            {tool.does}
            {tool.needsTrade && <span className="text-term-book-text"> Needs leave to trade.</span>}
          </p>
        </li>
      ))}
    </ul>
  );
}

function Part({ id, icon, title, children }: { id: string; icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="scroll-mt-24 border-t border-term-line pt-8">
      <h2 id={`${id}-heading`} className="flex items-center gap-2.5 text-2xl font-semibold tracking-normal text-ink">
        {icon}
        {title}
      </h2>
      {children}
    </section>
  );
}

const PROSE = "mt-3 max-w-3xl text-[0.9375rem] leading-relaxed text-ink-soft";
const CODE = "figure text-ink";

/** "a, b or c". */
function orList(items: readonly string[]): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`;
}

const SPANS = Object.keys(CANDLE_INTERVALS);
const WORK_ROLES = Object.keys(INSIDER_ROLES);
/** How far past the best price a market order goes, and how far from the last price the best one may be, as percentages. */
const BAND = MARKET_ORDER_BAND_BPS / 100;
const FAR = MARKET_ORDER_REFERENCE_BAND_BPS / 100;

export function Developers() {
  useTitle("API and assistants");
  const { ready, user, platform } = useSession();
  const markets = useMarkets(ready && platform.practiceMarket);
  const addresses = programAddresses(window.location.origin);
  // Examples name a horse whose shares trade here now, at a price near its market.
  const example = markets.data?.[0];
  const slug = example?.slug ?? "soda-pop";
  const priceCents = example?.bestBidCents ?? example?.stats.lastPriceCents ?? 8_900;
  const order = JSON.stringify({ side: "buy", type: "limit", units: 1, limitPriceCents: priceCents, insiderRole: null });
  const keyLink = user ? "/account#programs" : "/login?next=%2Faccount%23programs";
  const jump = "rounded-md border border-term-line px-3 py-1.5 text-sm font-semibold text-ink-soft hover:bg-term-raised hover:text-ink";

  return (
    <Page>
      <PageHeader
        eyebrow="For programs and assistants"
        title="API and assistants"
        actions={
          <Link
            to={keyLink}
            className="press inline-flex h-11 items-center gap-2 rounded-lg bg-ink px-5 text-[0.9375rem] font-semibold text-term-bg hover:brightness-90"
          >
            <KeyRound className="size-4" aria-hidden /> {user ? "Make a key in your settings" : "Sign in to make a key"}
          </Link>
        }
      >
        <p>
          Everything on the trading screen is open to code. Read prices with no sign-in, trade with a key from your account
          settings, or connect an assistant such as Claude through MCP.
        </p>
      </PageHeader>

      {ready && !platform.practiceMarket && (
        <Notice className="mb-8 max-w-3xl">Shares do not trade on this site, so the market calls answer with no markets and any order is refused.</Notice>
      )}
      {ready && platform.practiceMarket && (
        <Notice className="mb-8 max-w-3xl">
          Orders go to the practice market on this demonstration site: sample accounts, no money and no real shares.
        </Notice>
      )}

      <nav aria-label="On this page" className="mb-10 flex flex-wrap gap-2">
        <a href="#keys" className={jump}>
          Keys
        </a>
        <a href="#market-data" className={jump}>
          Market data API
        </a>
        <a href="#trading" className={jump}>
          Trading API
        </a>
        <a href="#mcp" className={jump}>
          MCP for assistants
        </a>
        <a href="#rules" className={jump}>
          Limits and rules
        </a>
      </nav>

      <div className="space-y-10">
        <Part id="keys" icon={<KeyRound className="size-6 text-term-buy-text" aria-hidden />} title="Keys">
          <p className={PROSE}>
            A key signs a program in as you. Make one in your account settings, under API and assistants: give it a name, and
            say whether it may place and cancel orders or only read. The key is shown once, so copy it then. You can revoke it
            at any time, and anything using it stops straight away.
          </p>
          <p className={PROSE}>
            Send the key with every call to the trading API and the member MCP server, in an{" "}
            <code className={CODE}>Authorization: Bearer</code> header. The market data API and the public MCP server need no
            key. Give each program a key of its own, so you can revoke one without stopping the others.
          </p>
          <p className="mt-4">
            <Link to={keyLink} className="inline-flex items-center gap-1.5 text-[0.9375rem] font-semibold text-term-buy-text hover:underline">
              {user ? "Open your account settings" : "Sign in, then open your account settings"} <ArrowRight className="size-4" aria-hidden />
            </Link>
          </p>
        </Part>

        <Part id="market-data" icon={<CandlestickChart className="size-6 text-term-buy-text" aria-hidden />} title="Market data API">
          <p className={PROSE}>
            Prices, the order book, the latest trades and candles for every market, and the public pages of every horse. It
            needs no key and answers in JSON, and a page on any site may call it from a browser. Prices are whole cents. A
            horse is named by its slug, the last part of its page&rsquo;s address, such as <code className={CODE}>{slug}</code>.
          </p>
          <div className="mt-4 max-w-3xl">
            <CopyField id="data-api-address" label="Address of the market data API" value={addresses.dataApi} />
          </div>
          <Calls base="" calls={DATA_API_CALLS} label="Calls of the market data API" />
          <p className={PROSE}>
            Candles come in spans of {orList(Object.values(CANDLE_INTERVALS))}: pass <code className={CODE}>interval</code> as{" "}
            {orList(SPANS)}. Left out, it is {CANDLE_INTERVALS["1d"]}.
          </p>
          <h3 className="mt-6 text-lg font-semibold tracking-normal text-ink">Try it</h3>
          <div className="max-w-3xl">
            <Command text={`curl ${addresses.dataApi}/markets`} label="Copy the command" />
            <Command text={`curl "${addresses.dataApi}/markets/${slug}/candles?interval=1h"`} label="Copy the command" />
          </div>
        </Part>

        <Part id="trading" icon={<TerminalSquare className="size-6 text-term-buy-text" aria-hidden />} title="Trading API">
          <p className={PROSE}>
            Your shares, your orders, and placing and cancelling orders, for a program of your own. Every call needs a key,
            and only a key: an approval you gave an app such as Claude is for the MCP server. An order placed here goes into
            the same book as one placed on the trading screen, under the same rules, and shows in your order history as a
            program&rsquo;s.
          </p>
          <div className="mt-4 max-w-3xl">
            <CopyField id="trade-api-address" label="Address of the trading API" value={addresses.tradeApi} />
          </div>
          <Calls base="" calls={TRADE_API_CALLS} label="Calls of the trading API" />
          <h3 className="mt-6 text-lg font-semibold tracking-normal text-ink">An order</h3>
          <dl className="mt-3 grid max-w-3xl gap-x-5 gap-y-2 text-sm leading-relaxed sm:grid-cols-[11rem_minmax(0,1fr)]">
            <dt className="figure text-ink">side</dt>
            <dd className="text-ink-soft">“buy” or “sell”.</dd>
            <dt className="figure text-ink">type</dt>
            <dd className="text-ink-soft">
              “limit”, which trades at once with any order it meets and otherwise waits in the book at your price, or “market”,
              which takes the best prices there now, going no more than {BAND}% past the best one, and never waits: what it
              cannot trade is cancelled. Limit when left out.
            </dd>
            <dt className="figure text-ink">units</dt>
            <dd className="text-ink-soft">How many shares, a whole number.</dd>
            <dt className="figure text-ink">limitPriceCents</dt>
            <dd className="text-ink-soft">
              For a limit order, the price of one share in whole cents: the most to pay on a buy, the least to accept on a sell.
              A market order has none.
            </dd>
            <dt className="figure text-ink">insiderRole</dt>
            <dd className="text-ink-soft">
              On a buy order, whether you work with the horse: null if you do not, or {orList(WORK_ROLES)} if you do. Trades
              by people who work with a horse are marked in its list of trades.
            </dd>
          </dl>
          <p className={PROSE}>
            A placed order is answered 201, with the <code className={CODE}>order</code> and{" "}
            <code className={CODE}>unitsTraded</code>, the shares that traded at once. Keep the order&rsquo;s{" "}
            <code className={CODE}>id</code> to cancel it. The API cannot tell a call sent twice from two orders, so after a
            call that timed out, read your orders before sending it again.
          </p>
          <h3 className="mt-6 text-lg font-semibold tracking-normal text-ink">Try it</h3>
          <div className="max-w-3xl">
            <Command text={`curl ${addresses.tradeApi}/account -H "Authorization: Bearer YOUR_KEY"`} label="Copy the command" />
            <Command
              text={`curl -X POST ${addresses.tradeApi}/markets/${slug}/orders -H "Authorization: Bearer YOUR_KEY" -H "Content-Type: application/json" -d '${order}'`}
              label="Copy the command"
            />
            <Command text={`curl -X DELETE ${addresses.tradeApi}/orders/ORDER_ID -H "Authorization: Bearer YOUR_KEY"`} label="Copy the command" />
          </div>
        </Part>

        <Part id="mcp" icon={<PlugZap className="size-6 text-term-buy-text" aria-hidden />} title="MCP for assistants">
          <p className={PROSE}>
            MCP is how an assistant such as Claude uses a service. SodaPop has two servers: one that acts for a member, and a
            public one that reads the markets and the horses with no sign-in.
          </p>

          <h3 className="mt-6 text-lg font-semibold tracking-normal text-ink">The member server</h3>
          <div className="mt-3 max-w-3xl">
            <CopyField id="member-mcp-address" label="Address of the member MCP server" value={addresses.memberMcp} />
          </div>
          <p className={PROSE}>
            In Claude on the web, on your desktop or on your phone: open Settings, then Connectors, add a custom connector and
            give it this address. Claude sends you to SodaPop to approve it, and you choose then whether it may trade.
          </p>
          <p className={PROSE}>In Claude Code, or any program that speaks MCP, use a key:</p>
          <div className="max-w-3xl">
            <Command text={claudeCodeCommand(addresses.memberMcp, "YOUR_KEY")} label="Copy the command" />
          </div>
          <Tools tools={MEMBER_MCP_TOOLS} label="Tools of the member MCP server" />
          <p className={PROSE}>
            It also has the public server&rsquo;s tools about horses, {HORSE_MCP_TOOLS.slice(0, -1).join(", ")} and{" "}
            {HORSE_MCP_TOOLS.at(-1)}, as you see them. An order an assistant places shows in your order history as an
            assistant&rsquo;s.
          </p>

          <h3 className="mt-8 text-lg font-semibold tracking-normal text-ink">The public server</h3>
          <div className="mt-3 max-w-3xl">
            <CopyField id="public-mcp-address" label="Address of the public MCP server" value={addresses.publicMcp} />
          </div>
          <div className="max-w-3xl">
            <Command text={`claude mcp add --transport http sodapop-public ${addresses.publicMcp}`} label="Copy the command" />
          </div>
          <Tools tools={PUBLIC_MCP_TOOLS} label="Tools of the public MCP server" />
        </Part>

        <Part id="rules" icon={<Gauge className="size-6 text-term-buy-text" aria-hidden />} title="Limits and rules">
          <ul className="mt-3 max-w-3xl list-disc space-y-2 pl-5 text-[0.9375rem] leading-relaxed text-ink-soft">
            <li>
              The market data API takes 900 calls from one address in 15 minutes. An answer about a market may be 2 seconds
              old, the news 5 and a horse 30. A refusal is never kept by a cache.
            </li>
            <li>
              The trading API takes 1,200 calls from one key in 15 minutes. Each MCP server takes 600: the member server from
              one key or app, the public one from one address. A request to an MCP server carries one message, so each tool
              call counts as one; a list of messages in one request is refused.
            </li>
            <li>
              A call over the limit is answered 429, with a <code className={CODE}>Retry-After</code> header giving the seconds
              to wait.
            </li>
            <li>
              Every refusal is JSON with an <code className={CODE}>error</code> that has a <code className={CODE}>code</code>, a{" "}
              <code className={CODE}>message</code> in plain words and, where fields need attention, the{" "}
              <code className={CODE}>fields</code> by name.
            </li>
            <li>
              A call to the trading API with no key, or with one that is not valid or was revoked, is answered 401. Placing or
              cancelling with a key that may only read is answered 403, with the code{" "}
              <code className={CODE}>key_cannot_trade</code>.
            </li>
            <li>
              An order the market&rsquo;s rules refuse is answered 409, or 403 where you may not buy that horse&rsquo;s shares
              at all, with the reason: more shares than you hold, more than a member may hold in one horse, more than{" "}
              {MAX_OPEN_ORDERS_PER_HORSE} orders waiting in one horse, a market order while trading is paused or when the best
              price is more than {FAR}% from the last price.
            </li>
            <li>
              Orders match on price, then on time. An order that would trade with one of your own is refused, so nobody trades
              with themselves.
            </li>
            <li>
              The trading API is for a program, not for a page in a browser: it reads no cookie and lets no other site&rsquo;s
              page call it.
            </li>
          </ul>
        </Part>
      </div>
    </Page>
  );
}
