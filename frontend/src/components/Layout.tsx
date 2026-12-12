import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { LogOut, Menu, Settings, X } from "lucide-react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { useSession, useSignOut } from "../lib/session.tsx";
import { HeaderSearch } from "./HeaderSearch.tsx";
import { withNext } from "./member/next.ts";
import { NAV_CLEARANCE, useTerminalPage, useWideScreen } from "./trade/common.tsx";
import { TickerStrip } from "./trade/Ticker.tsx";
import { buttonClass, cx } from "./ui.tsx";

// The bar floating along the bottom of a phone is the trading screens' own, loaded when a phone first needs it.
const BottomNav = lazy(() => import("./trade/AppChrome.tsx").then((module) => ({ default: module.BottomNav })));

/** Set the browser tab's title for a page. */
export function useTitle(title: string | null | undefined): void {
  useEffect(() => {
    document.title = title ? `${title} · SodaPop` : "SodaPop – a market in racehorse shares, with the books open";
  }, [title]);
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-2", className)}>
      <svg viewBox="0 0 64 64" className="size-7 shrink-0" aria-hidden>
        <g fill="var(--color-cherry)">
          <circle cx="32" cy="32" r="24" />
          {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((angle) => (
            <circle
              key={angle}
              cx={32 + 26 * Math.cos((angle * Math.PI) / 180)}
              cy={32 + 26 * Math.sin((angle * Math.PI) / 180)}
              r="5"
            />
          ))}
        </g>
        <path d="M22 46 V30 a10 10 0 0 1 20 0 V46" fill="none" stroke="var(--color-card)" strokeWidth="6.5" strokeLinecap="round" />
      </svg>
      <span className="font-brand text-[1.45rem] leading-none font-bold tracking-tight">SodaPop</span>
    </span>
  );
}

interface NavItem {
  to: string;
  label: string;
  /** Only this address lights the link, not the ones under it. */
  end?: boolean;
  /** Left out of the bar until the screen is wide; the menu and the footer always have it. */
  roomy?: boolean;
}

/** A horse's trading screen. */
const TRADE_PAGE = /^\/horses\/[^/]+\/trade$/;

/** Where shares trade, the markets come first. */
const MARKET_LINKS: readonly NavItem[] = [
  { to: "/markets", label: "Markets", end: true },
];

const PUBLIC_LINKS: readonly NavItem[] = [
  { to: "/horses", label: "Horses" },
  { to: "/news", label: "News" },
  { to: "/economics", label: "How the money works", roomy: true },
  { to: "/owners", label: "List a horse", roomy: true },
  { to: "/developers", label: "API" },
];

/** The site's main links: where shares trade, the markets lead. */
function useMainLinks(): readonly NavItem[] {
  const { platform } = useSession();
  return platform.practiceMarket ? [...MARKET_LINKS, ...PUBLIC_LINKS] : PUBLIC_LINKS;
}

function navClass({ isActive }: { isActive: boolean }): string {
  return cx(
    "rounded-md px-2.5 py-1.5 text-sm font-semibold whitespace-nowrap transition-colors",
    isActive ? "bg-term-raised text-ink" : "text-ink-soft hover:bg-term-raised/60 hover:text-ink",
  );
}

function Header() {
  const { ready, user, managesStable, platform } = useSession();
  const signOut = useSignOut();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const mainLinks = useMainLinks();

  // Close the phone menu whenever the page changes.
  useEffect(() => setOpen(false), [location.pathname]);
  const onTrade = TRADE_PAGE.test(location.pathname);

  // Signing in from a horse or stable page comes back to it, invitation code included.
  const comeBack = /^\/(horses|stables)\/./.test(location.pathname) ? location.pathname + location.search : null;
  const signInLink = withNext("/login", comeBack);
  const registerLink = withNext("/register", comeBack);

  const memberLinks: NavItem[] = user
    ? [
        { to: "/portfolio", label: "My shares" },
        ...(platform.practiceMarket ? [{ to: "/orders", label: "Orders" }] : []),
        ...(managesStable ? [{ to: "/office", label: "Stable office" }] : []),
        ...(user.role === "admin" ? [{ to: "/admin", label: "Review desk" }] : []),
      ]
    : [];

  const handleSignOut = () => {
    signOut.mutate(undefined, { onSuccess: () => navigate("/") });
  };

  return (
    <header className="sticky top-0 z-30 border-b border-term-line bg-term-panel/95 backdrop-blur-sm">
      <div className="mx-auto flex h-16 max-w-[90rem] items-center gap-3 px-4 sm:px-5 lg:px-8">
        <Link to="/" aria-label="SodaPop home" className="mr-1 shrink-0">
          <Wordmark />
        </Link>
        {platform.practiceMarket && <HeaderSearch className="mx-2 hidden w-52 shrink-0 lg:block xl:w-60" />}

        <nav aria-label="Main" className="hidden items-center gap-1 lg:flex">
          {mainLinks.map((link) =>
            // A horse's trading screen is one of the markets, though its address runs through the horses'.
            onTrade && link.to === "/markets" ? (
              <Link key={link.to} to={link.to} aria-current="true" className={navClass({ isActive: true })}>
                {link.label}
              </Link>
            ) : (
              <NavLink
                key={link.to}
                to={link.to}
                end={onTrade || (link.end ?? false)}
                className={(state) => cx(navClass(state), link.roomy && "hidden xl:inline-block")}
              >
                {link.label}
              </NavLink>
            ),
          )}
        </nav>

        <div className="ml-auto hidden items-center gap-1 lg:flex">
          {memberLinks.map((link) => (
            <NavLink key={link.to} to={link.to} className={navClass}>
              {link.label}
            </NavLink>
          ))}
          {ready && user && (
            <>
              <NavLink
                to="/account"
                className={(state) => cx(navClass(state), "inline-flex items-center gap-1.5")}
                aria-label={`Account settings, ${user.fullName}`}
                title="Account settings"
              >
                <Settings className="size-4" aria-hidden />
                {user.fullName.split(" ")[0]}
              </NavLink>
              <button
                type="button"
                onClick={handleSignOut}
                className="cursor-pointer rounded-md p-1.5 text-ink-faint hover:bg-term-raised hover:text-ink"
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOut className="size-5" aria-hidden />
              </button>
            </>
          )}
          {ready && !user && (
            <>
              <NavLink to={signInLink} className={navClass}>
                Sign in
              </NavLink>
              <Link to={registerLink} className={buttonClass("primary", "sm", "ml-1")}>
                Create account
              </Link>
            </>
          )}
        </div>

        <button
          type="button"
          className="ml-auto cursor-pointer rounded-md p-2 text-ink hover:bg-term-raised lg:hidden"
          aria-expanded={open}
          aria-controls="phone-menu"
          aria-label={open ? "Close menu" : "Open menu"}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <X className="size-6" aria-hidden /> : <Menu className="size-6" aria-hidden />}
        </button>
      </div>

      {open && (
        // The menu scrolls by itself on a short screen, and ends clear of the bar floating along the bottom.
        <nav
          id="phone-menu"
          aria-label="Main"
          className={cx(
            "max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain border-t border-term-line bg-term-panel px-5 pt-2 lg:hidden",
            // Under the menu the bar still floats, so its last row ends clear of it.
            platform.practiceMarket ? NAV_CLEARANCE : "pb-5",
          )}
        >
          <ul className="divide-y divide-rule-soft">
            {[...mainLinks, ...memberLinks, ...(user ? [{ to: "/account", label: "Account and settings" }] : [])].map((link) => (
              <li key={link.to}>
                <NavLink
                  to={link.to}
                  end={"end" in link ? (link.end ?? false) : false}
                  className={({ isActive }) => cx("block py-3 text-lg font-semibold", isActive ? "text-ink" : "text-ink-soft")}
                >
                  {link.label}
                </NavLink>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex gap-3">
            {user ? (
              <button type="button" onClick={handleSignOut} className={buttonClass("secondary", "md", "flex-1")}>
                Sign out
              </button>
            ) : (
              <>
                <Link to={signInLink} className={buttonClass("secondary", "md", "flex-1")}>
                  Sign in
                </Link>
                <Link to={registerLink} className={buttonClass("primary", "md", "flex-1")}>
                  Create account
                </Link>
              </>
            )}
          </div>
        </nav>
      )}
    </header>
  );
}

function DemoBanner() {
  const { platform } = useSession();
  if (!platform.demoMode) return null;
  return (
    <div className="border-b border-gold/40 bg-gold-soft px-5 py-2 text-center text-sm">
      <strong className="font-semibold">Sample data.</strong> The stables, horses and people shown here are made up, and nothing on
      this site is for sale.
    </div>
  );
}

function Footer() {
  return (
    <footer className="border-t border-rule bg-paper-deep/50">
      <div className="mx-auto grid max-w-[90rem] gap-10 px-4 py-12 sm:px-5 md:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <Wordmark />
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-ink-soft">
            Shares in racehorses, sold by the stables that race them and traded between members, with every purse and every bill
            on the record.
          </p>
        </div>
        <div>
          <p className="eyebrow text-ink-faint">Explore</p>
          <ul className="mt-3 space-y-2 text-sm font-semibold">
            <FooterMarketLinks />
            <li>
              <Link to="/horses" className="hover:underline">
                Horses
              </Link>
            </li>
            <li>
              <Link to="/news" className="hover:underline">
                News board
              </Link>
            </li>
            <li>
              <Link to="/economics" className="hover:underline">
                How the money works
              </Link>
            </li>
            <li>
              <Link to="/owners" className="hover:underline">
                List your horse
              </Link>
            </li>
            <li>
              <Link to="/risks" className="hover:underline">
                The risks, plainly
              </Link>
            </li>
            <li>
              <Link to="/licences" className="hover:underline">
                Owner's licences
              </Link>
            </li>
            <li>
              <Link to="/developers" className="hover:underline">
                API and assistants
              </Link>
            </li>
            <li>
              <Link to="/about" className="hover:underline">
                About SodaPop
              </Link>
            </li>
          </ul>
        </div>
        <div>
          <p className="eyebrow text-ink-faint">Read this first</p>
          <p className="mt-3 text-sm leading-relaxed text-ink-soft">
            Owning part of a racehorse is speculative. Most racehorses earn less than they cost to keep, shares are hard to
            sell, and you can lose everything you put in. Figures on this site are estimates and illustrations, not promises.
          </p>
        </div>
      </div>
      <div className="border-t border-rule">
        <p className="mx-auto max-w-[90rem] px-4 py-5 text-xs leading-relaxed text-ink-faint sm:px-5">
          © {new Date().getFullYear()} SodaPop. Each listing is offered by the stable named on it, under the terms shown on
          that listing. Nothing here is investment, legal or tax advice.
        </p>
      </div>
    </footer>
  );
}

/** The footer's links to the markets, on a site where shares trade. */
function FooterMarketLinks() {
  const { platform } = useSession();
  if (!platform.practiceMarket) return null;
  return (
    <li>
      <Link to="/markets" className="hover:underline">
        Markets
      </Link>
    </li>
  );
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [pathname]);
  return null;
}

/** The pages where the market's bars stay out of the way: signing in, and the staff's desks. */
const NO_BAR = /^\/(login|register|oauth|office|admin)(\/|$)/;
/** The pages that show prices of their own, where the strip of prices under the header would only repeat them. */
const NO_TICKER = /^\/($|markets$|orders$|horses\/[^/]+\/trade$)/;

/**
 * Header, page, footer. Where shares trade, the markets' prices run under the header, and on a phone the trading
 * screens' bar floats along the bottom too. The trading screens use it on a wide screen, around their own page.
 */
export function SiteFrame({ children }: { children: ReactNode }) {
  useTerminalPage();
  const { ready, platform, user } = useSession();
  const { pathname } = useLocation();
  const wide = useWideScreen();
  const market = ready && platform.practiceMarket && !NO_BAR.test(pathname);
  const bar = market && !wide;
  const ticker = market && !NO_TICKER.test(pathname);
  // A member's front page is their portfolio; anyone else's is the markets.
  const current =
    pathname === "/markets" || (pathname === "/" && !user)
      ? "markets"
      : pathname === "/" || /^\/portfolio(\/|$)/.test(pathname)
        ? "portfolio"
        : null;
  // Until the first answer about who is signed in, the page stays empty: the sample-data notice, the header's
  // buttons and the prices under it all depend on it, and drawn before it they would push the page down as it came.
  if (!ready) return <div className="terminal min-h-dvh bg-paper" />;
  return (
    <div className={cx("terminal flex min-h-dvh flex-col bg-paper", bar && NAV_CLEARANCE)}>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-ink focus:px-3 focus:py-2 focus:text-card"
      >
        Skip to content
      </a>
      <ScrollToTop />
      <DemoBanner />
      <Header />
      {ticker && <TickerStrip />}
      {/* At least a screen tall, so the footer is never in view while a page loads, to be pushed away when it comes. */}
      <main id="main" className="min-h-dvh flex-1">
        {children}
      </main>
      <Footer />
      {bar && (
        <Suspense fallback={null}>
          <BottomNav active={current} />
        </Suspense>
      )}
    </div>
  );
}

/** The site's pages: the frame around the page the address names. */
export function Shell() {
  return (
    <SiteFrame>
      <Outlet />
    </SiteFrame>
  );
}

/** The standard page column. */
export function Page({ children, className, narrow, wide }: { children: ReactNode; className?: string; narrow?: boolean; wide?: boolean }) {
  return (
    <div className={cx("mx-auto px-5 py-10 pb-24 sm:py-14 sm:pb-28", narrow ? "max-w-3xl" : wide ? "max-w-[86rem] lg:px-8" : "max-w-6xl", className)}>
      {children}
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  children,
  actions,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
      <div className="max-w-3xl">
        {eyebrow && <p className="eyebrow text-cherry">{eyebrow}</p>}
        <h1 className="mt-2 text-4xl leading-[1.08] font-semibold sm:text-5xl">{title}</h1>
        {children && <div className="mt-4 text-lg leading-relaxed text-ink-soft">{children}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-3">{actions}</div>}
    </div>
  );
}
