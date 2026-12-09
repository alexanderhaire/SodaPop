import { useEffect, useState, type ReactNode } from "react";
import { LogOut, Menu, X } from "lucide-react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { useSession, useSignOut } from "../lib/session.tsx";
import { withNext } from "./member/next.ts";
import { buttonClass, cx } from "./ui.tsx";

/** Set the browser tab's title for a page. */
export function useTitle(title: string | null | undefined): void {
  useEffect(() => {
    document.title = title ? `${title} · SodaPop` : "SodaPop – racehorse ownership with the books open";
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
      <span className="font-display text-[1.45rem] leading-none font-bold tracking-tight">SodaPop</span>
    </span>
  );
}

const PUBLIC_LINKS = [
  { to: "/horses", label: "Horses" },
  { to: "/news", label: "News" },
  { to: "/economics", label: "How the money works" },
  { to: "/owners", label: "For horse owners" },
] as const;

function navClass({ isActive }: { isActive: boolean }): string {
  return cx(
    "rounded px-1 py-1 text-[0.95rem] font-semibold underline-offset-[10px] decoration-2 decoration-cherry transition-colors",
    isActive ? "text-ink underline" : "text-ink-soft hover:text-ink",
  );
}

function Header() {
  const { ready, user, managesStable } = useSession();
  const signOut = useSignOut();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);

  // Close the phone menu whenever the page changes.
  useEffect(() => setOpen(false), [location.pathname]);

  // Signing in from a horse or stable page comes back to it, invitation code included.
  const comeBack = /^\/(horses|stables)\/./.test(location.pathname) ? location.pathname + location.search : null;
  const signInLink = withNext("/login", comeBack);
  const registerLink = withNext("/register", comeBack);

  const memberLinks = user
    ? [
        { to: "/portfolio", label: "My shares" },
        ...(managesStable ? [{ to: "/office", label: "Stable office" }] : []),
        ...(user.role === "admin" ? [{ to: "/admin", label: "Review desk" }] : []),
      ]
    : [];

  const handleSignOut = () => {
    signOut.mutate(undefined, { onSuccess: () => navigate("/") });
  };

  return (
    <header className="sticky top-0 z-30 border-b border-rule bg-paper/92 backdrop-blur-sm">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-5">
        <Link to="/" aria-label="SodaPop home" className="shrink-0">
          <Wordmark />
        </Link>

        <nav aria-label="Main" className="hidden items-center gap-5 lg:flex">
          {PUBLIC_LINKS.map((link) => (
            <NavLink key={link.to} to={link.to} className={navClass}>
              {link.label}
            </NavLink>
          ))}
        </nav>

        <div className="ml-auto hidden items-center gap-4 lg:flex">
          {memberLinks.map((link) => (
            <NavLink key={link.to} to={link.to} className={navClass}>
              {link.label}
            </NavLink>
          ))}
          {ready && user && (
            <>
              <NavLink to="/account" className={navClass}>
                {user.fullName.split(" ")[0]}
              </NavLink>
              <button
                type="button"
                onClick={handleSignOut}
                className="cursor-pointer rounded p-1.5 text-ink-faint hover:bg-paper-deep hover:text-ink"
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
              <Link to={registerLink} className={buttonClass("primary", "sm")}>
                Create account
              </Link>
            </>
          )}
        </div>

        <button
          type="button"
          className="ml-auto cursor-pointer rounded p-2 text-ink hover:bg-paper-deep lg:hidden"
          aria-expanded={open}
          aria-controls="phone-menu"
          aria-label={open ? "Close menu" : "Open menu"}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <X className="size-6" aria-hidden /> : <Menu className="size-6" aria-hidden />}
        </button>
      </div>

      {open && (
        <nav id="phone-menu" aria-label="Main" className="border-t border-rule bg-paper px-5 pt-2 pb-5 lg:hidden">
          <ul className="divide-y divide-rule-soft">
            {[...PUBLIC_LINKS, ...memberLinks, ...(user ? [{ to: "/account", label: "My account" }] : [])].map((link) => (
              <li key={link.to}>
                <NavLink to={link.to} className="block py-3 text-lg font-semibold">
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
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-12 md:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <Wordmark />
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-ink-soft">
            Shares in racehorses, sold by the stables that race them, with every purse and every bill on the record.
          </p>
        </div>
        <div>
          <p className="eyebrow text-ink-faint">Explore</p>
          <ul className="mt-3 space-y-2 text-sm font-semibold">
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
        <p className="mx-auto max-w-6xl px-5 py-5 text-xs leading-relaxed text-ink-faint">
          © {new Date().getFullYear()} SodaPop. Each listing is offered by the stable named on it, under the terms shown on
          that listing. Nothing here is investment, legal or tax advice.
        </p>
      </div>
    </footer>
  );
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [pathname]);
  return null;
}

/** Header, page, footer. */
export function Shell() {
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-ink focus:px-3 focus:py-2 focus:text-card"
      >
        Skip to content
      </a>
      <ScrollToTop />
      <DemoBanner />
      <Header />
      <main id="main" className="flex-1">
        <Outlet />
      </main>
      <Footer />
    </div>
  );
}

/** The standard page column. */
export function Page({ children, className, narrow }: { children: ReactNode; className?: string; narrow?: boolean }) {
  return <div className={cx("mx-auto px-5 py-10 pb-24 sm:py-14 sm:pb-28", narrow ? "max-w-3xl" : "max-w-6xl", className)}>{children}</div>;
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
