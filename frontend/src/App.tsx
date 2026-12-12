import { lazy, Suspense } from "react";
import { Navigate, Outlet, Route, Routes, useLocation } from "react-router";
import { Shell } from "./components/Layout.tsx";
import { PageLoading } from "./components/ui.tsx";
import { useSession } from "./lib/session.tsx";
import { Economics } from "./pages/Economics.tsx";
import { Home } from "./pages/Home.tsx";
import { Horse } from "./pages/Horse.tsx";
import { Horses } from "./pages/Horses.tsx";
import { Licences } from "./pages/Licences.tsx";
import { News } from "./pages/News.tsx";
import { Login, Register } from "./pages/Login.tsx";
import { NotFound } from "./pages/NotFound.tsx";
import { Owners } from "./pages/Owners.tsx";
import { Risks } from "./pages/Risks.tsx";
import { StablePage } from "./pages/StablePage.tsx";

// Pages only signed-in people reach are loaded when first needed.
const Account = lazy(() => import("./pages/Account.tsx").then((module) => ({ default: module.Account })));
const Portfolio = lazy(() => import("./pages/Portfolio.tsx").then((module) => ({ default: module.Portfolio })));
const Statement = lazy(() => import("./pages/Statement.tsx").then((module) => ({ default: module.Statement })));
const StableStatement = lazy(() => import("./pages/StableStatement.tsx").then((module) => ({ default: module.StableStatement })));
// Reached only through a stable's invitation link, so it is loaded when first opened.
const StableShares = lazy(() => import("./pages/StableShares.tsx").then((module) => ({ default: module.StableShares })));
const Admin = lazy(() => import("./pages/Admin.tsx").then((module) => ({ default: module.Admin })));
const Office = lazy(() => import("./pages/office/Office.tsx").then((module) => ({ default: module.Office })));
const ListingEditor = lazy(() => import("./pages/office/ListingEditor.tsx").then((module) => ({ default: module.ListingEditor })));
const ManageHorse = lazy(() => import("./pages/office/ManageHorse.tsx").then((module) => ({ default: module.ManageHorse })));
// The trading screen is a page of its own, with charts, so it is loaded when first opened.
const Trade = lazy(() => import("./pages/Trade.tsx").then((module) => ({ default: module.Trade })));
// The member's orders share the trading screen's frame.
const History = lazy(() => import("./pages/History.tsx").then((module) => ({ default: module.History })));
// The markets, and a member's portfolio, bring the chart's code with them, so they load when first shown.
const MarketsHome = lazy(() => import("./pages/MarketsHome.tsx").then((module) => ({ default: module.MarketsHome })));
const PortfolioHome = lazy(() => import("./pages/PortfolioHome.tsx").then((module) => ({ default: module.PortfolioHome })));
const TradeRedirect = lazy(() => import("./pages/MarketsHome.tsx").then((module) => ({ default: module.TradeRedirect })));
const Developers = lazy(() => import("./pages/Developers.tsx").then((module) => ({ default: module.Developers })));
// Reached only when a program such as Claude asks a member for access.
const OAuthConsent = lazy(() => import("./pages/OAuthConsent.tsx").then((module) => ({ default: module.OAuthConsent })));
const ManageStableShares = lazy(() =>
  import("./pages/office/ManageStableShares.tsx").then((module) => ({ default: module.ManageStableShares })),
);

/** Lets signed-in people through and sends everyone else to sign in, then back again. */
function RequireUser({ admin }: { admin?: boolean }) {
  const { ready, user } = useSession();
  const location = useLocation();
  if (!ready) return <PageLoading />;
  if (!user) {
    // The part after the # comes too: it names one part of the account settings.
    const next = encodeURIComponent(location.pathname + location.search + location.hash);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  if (admin && user.role !== "admin") return <NotFound />;
  return (
    <Suspense fallback={<PageLoading />}>
      <Outlet />
    </Suspense>
  );
}

/**
 * The front page. Where shares trade, a member opens on their portfolio and anyone else on the markets; where they
 * do not, it is what SodaPop is.
 */
function Front() {
  const { ready, platform, user } = useSession();
  if (!ready) return <PageLoading />;
  if (!platform.practiceMarket) return <Home />;
  return <Suspense fallback={<PageLoading />}>{user ? <PortfolioHome /> : <MarketsHome />}</Suspense>;
}

/** Every market, the busiest leading; where no shares trade, the horses. */
function Markets() {
  const { ready, platform } = useSession();
  if (!ready) return <PageLoading />;
  if (!platform.practiceMarket) return <Navigate to="/horses" replace />;
  return (
    <Suspense fallback={<PageLoading />}>
      <MarketsHome />
    </Suspense>
  );
}

export function App() {
  return (
    <Routes>
      {/* Full-screen, without the site's header and footer. */}
      <Route
        path="horses/:slug/trade"
        element={
          <Suspense fallback={<PageLoading />}>
            <Trade />
          </Suspense>
        }
      />
      <Route
        path="trade"
        element={
          <Suspense fallback={<PageLoading />}>
            <TradeRedirect />
          </Suspense>
        }
      />
      <Route
        path="orders"
        element={
          <Suspense fallback={<PageLoading />}>
            <History />
          </Suspense>
        }
      />
      <Route element={<Shell />}>
        <Route index element={<Front />} />
        <Route path="markets" element={<Markets />} />
        <Route path="about" element={<Home title="About SodaPop" />} />
        <Route
          path="developers"
          element={
            <Suspense fallback={<PageLoading />}>
              <Developers />
            </Suspense>
          }
        />
        <Route path="horses" element={<Horses />} />
        <Route path="horses/:slug" element={<Horse />} />
        <Route path="news" element={<News />} />
        <Route path="stables/:slug" element={<StablePage />} />
        <Route
          path="stables/:slug/shares"
          element={
            <Suspense fallback={<PageLoading />}>
              <StableShares />
            </Suspense>
          }
        />
        <Route path="economics" element={<Economics />} />
        <Route path="owners" element={<Owners />} />
        <Route path="risks" element={<Risks />} />
        <Route path="licences" element={<Licences />} />
        <Route path="login" element={<Login />} />
        <Route path="register" element={<Register />} />

        <Route element={<RequireUser />}>
          <Route path="account" element={<Account />} />
          <Route path="portfolio" element={<Portfolio />} />
          <Route path="portfolio/:offeringId" element={<Statement />} />
          <Route path="portfolio/stables/:fundId" element={<StableStatement />} />
          <Route path="office" element={<Office />} />
          <Route path="office/list" element={<ListingEditor />} />
          <Route path="office/listings/:id/edit" element={<ListingEditor />} />
          <Route path="office/horses/:id" element={<ManageHorse />} />
          <Route path="office/stables/:stableId/shares" element={<ManageStableShares />} />
          <Route path="oauth/consent" element={<OAuthConsent />} />
        </Route>
        <Route element={<RequireUser admin />}>
          <Route path="admin" element={<Admin />} />
        </Route>

        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
