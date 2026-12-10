/**
 * The stable office for shares in the stable itself: writing the terms,
 * sending them to SodaPop, taking in members while the shares are on offer,
 * then running the stable's account, payouts and calls once they are issued.
 */

import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, CircleCheck, ExternalLink, X } from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router";
import type { ManageStableFundDto, ManageStableSharesDto, StableFundStatus } from "@sodapop/shared";
import { Page, useTitle } from "../../components/Layout.tsx";
import { SilksIcon } from "../../components/Silks.tsx";
import { StableAccount } from "../../components/stableOffice/Account.tsx";
import { StableCalls } from "../../components/stableOffice/Calls.tsx";
import { InviteLink } from "../../components/stableOffice/InviteLink.tsx";
import { CloseOffering, LiveProgress, LiveReservations } from "../../components/stableOffice/Live.tsx";
import { DraftOffering, NewOffering, ReviewingOffering } from "../../components/stableOffice/Offering.tsx";
import { StableOwners, StableTerms } from "../../components/stableOffice/Owners.tsx";
import type { FundSectionProps } from "../../components/stableOffice/parts.tsx";
import { StablePayouts } from "../../components/stableOffice/Payouts.tsx";
import { StableFundStatusBadge } from "../../components/stableShares.tsx";
import { Badge, Button, ErrorNotice, LinkButton, Notice, PageLoading, Tabs } from "../../components/ui.tsx";
import { api, ApiError } from "../../lib/api.ts";
import { calendarDateOf, formatDate, plural, todayIso } from "../../lib/format.ts";
import { useSession } from "../../lib/session.tsx";

type Section = "reservations" | "close" | "account" | "payouts" | "calls" | "owners" | "terms";

const SECTION_LABELS: Record<Section, string> = {
  reservations: "Reservations",
  close: "Close the offering",
  account: "Account",
  payouts: "Payouts",
  calls: "Calls for more money",
  owners: "Owners",
  terms: "Terms and horses",
};

/** Once the shares are on offer, the office is split into sections; before that it is one page. */
function sectionsFor(status: StableFundStatus): Section[] {
  if (status === "live") return ["reservations", "close", "terms"];
  if (status === "active") return ["account", "payouts", "calls", "owners", "terms"];
  return [];
}

/** What is waiting in each section. */
function sectionCounts(office: ManageStableFundDto): Partial<Record<Section, number>> {
  const thisMonth = todayIso().slice(0, 7);
  return {
    reservations: office.reservations.filter((reservation) => reservation.status === "reserved").length,
    // A month still running is not yet overdue for its fee.
    account: office.feeMonths.filter((month) => !month.charged && month.month < thisMonth).length,
    payouts: office.payouts
      .filter((payout) => payout.status === "declared")
      .flatMap((payout) => payout.lines)
      .filter((line) => line.status === "pending").length,
    calls: office.calls
      .filter((call) => call.status === "open")
      .flatMap((call) => call.lines)
      .filter((line) => line.status === "due").length,
  };
}

function SectionPanel({ section, props }: { section: Section; props: FundSectionProps }) {
  switch (section) {
    case "reservations":
      return <LiveReservations {...props} />;
    case "close":
      return <CloseOffering {...props} />;
    case "account":
      return <StableAccount {...props} />;
    case "payouts":
      return <StablePayouts {...props} />;
    case "calls":
      return <StableCalls {...props} />;
    case "owners":
      return <StableOwners {...props} />;
    case "terms":
      return <StableTerms {...props} />;
  }
}

/** One line under the stable's name saying where its offering stands. */
function standing(office: ManageStableFundDto | null): string {
  if (!office) return "The stable has not offered shares in itself yet.";
  const { fund } = office;
  switch (fund.status) {
    case "draft":
      return "A draft. Nothing is offered yet.";
    case "changes_requested":
      return "SodaPop sent the terms back with notes.";
    case "in_review":
      return "The terms are with SodaPop for review.";
    case "live":
      return `Open since ${fund.wentLiveAt ? formatDate(calendarDateOf(fund.wentLiveAt)) : "–"} · ${plural(fund.members, "member has", "members have")} reserved or paid`;
    case "active":
      return `Shares issued ${fund.closedAt ? formatDate(calendarDateOf(fund.closedAt)) : "–"} · ${plural(fund.members, "member owns", "members own")} part of it`;
    case "withdrawn":
      return "Withdrawn.";
  }
}

/** A short confirmation that stays in view wherever the page is scrolled to. */
function Saved({ message, onDismiss }: { message: { text: string; at: number } | null; onDismiss: () => void }) {
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(onDismiss, 12_000);
    return () => window.clearTimeout(timer);
  }, [message, onDismiss]);

  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4">
      {message && (
        <div
          key={message.at}
          className="rise pointer-events-auto flex max-w-xl items-start gap-3 rounded-md border border-turf/40 bg-turf-soft px-4 py-3 text-sm leading-relaxed text-turf-deep shadow-sheet"
        >
          <CircleCheck className="mt-0.5 size-5 shrink-0" aria-hidden />
          <p className="min-w-0">{message.text}</p>
          <button type="button" onClick={onDismiss} aria-label="Dismiss this message" className="-mr-1 shrink-0 cursor-pointer rounded p-0.5 hover:bg-turf/15">
            <X className="size-4" aria-hidden />
          </button>
        </div>
      )}
    </div>
  );
}

function Unavailable({ title, children, actions }: { title: string; children: ReactNode; actions: ReactNode }) {
  return (
    <Page narrow className="py-20 text-center">
      <h1 className="text-4xl leading-tight font-semibold">{title}</h1>
      <div className="mx-auto mt-4 max-w-md text-lg leading-relaxed text-ink-soft">{children}</div>
      <div className="mt-8 flex flex-wrap justify-center gap-3">{actions}</div>
    </Page>
  );
}

export function ManageStableShares() {
  const { stableId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const { user } = useSession();
  const query = useQuery({
    queryKey: ["manage-stable-shares", stableId],
    queryFn: () => api.get<ManageStableSharesDto>(`/manage/stables/${stableId}/shares`),
  });
  const [message, setMessage] = useState<{ text: string; at: number } | null>(null);
  const tabsRef = useRef<HTMLDivElement>(null);

  const data = query.data;
  useTitle(data ? `Shares in ${data.stable.name} · Stable office` : "Stable office");

  const notify = useCallback((text: string) => setMessage({ text, at: Date.now() }), []);
  const dismiss = useCallback(() => setMessage(null), []);

  const office = data?.current ?? null;
  const sections = office ? sectionsFor(office.fund.status) : [];
  const asked = params.get("tab") as Section | null;
  const current: Section | undefined = asked && sections.includes(asked) ? asked : sections[0];

  const show = useCallback(
    (section: Section) => {
      const next = new URLSearchParams(params);
      next.set("tab", section);
      setParams(next, { replace: true });
    },
    [params, setParams],
  );

  const goTo = useCallback(
    (section: Section) => {
      show(section);
      // The shortcut may have been far down the page; bring the sections back into view.
      window.requestAnimationFrame(() => tabsRef.current?.scrollIntoView({ block: "start" }));
    },
    [show],
  );

  // Keep the chosen section in view when the row of tabs is wider than the screen.
  useEffect(() => {
    tabsRef.current?.querySelector('[role="tab"][aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current]);

  if (!data) {
    if (query.isPending) return <PageLoading />;
    const failure = query.error instanceof ApiError ? query.error.status : 0;
    if (failure === 404 || failure === 403 || failure === 400) {
      return (
        <Unavailable
          title="That stable is not in your office."
          actions={
            <>
              <LinkButton to="/office">Go to the stable office</LinkButton>
              <LinkButton to="/portfolio" variant="secondary">
                See your shares
              </LinkButton>
            </>
          }
        >
          Only the person who runs a stable can manage shares in it. If you own shares in a stable, your statement is under My shares.
        </Unavailable>
      );
    }
    return (
      <Page narrow className="py-20">
        <ErrorNotice error={query.error} />
        <Button className="mt-5" variant="secondary" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </Page>
    );
  }

  const { stable } = data;
  const status = office?.fund.status ?? null;
  const props: FundSectionProps | null = office ? { data, office, notify } : null;
  const counts = office ? sectionCounts(office) : {};
  const offered = status === "live" || status === "active";

  return (
    <Page>
      <Link to="/office" className="inline-flex items-center gap-1.5 text-sm font-semibold text-turf hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> Stable office
      </Link>

      <header className="mt-5 flex flex-wrap items-start gap-x-6 gap-y-5">
        <SilksIcon silks={stable.silks} className="h-20 w-auto shrink-0 sm:h-28" title={`The colours of ${stable.name}`} />
        <div className="min-w-0 flex-1 basis-56">
          <p className="eyebrow text-cherry">Shares in the stable</p>
          <h1 className="mt-1 text-4xl leading-[1.08] font-semibold break-words sm:text-5xl">{stable.name}</h1>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            {status ? <StableFundStatusBadge status={status} /> : <Badge>No offering</Badge>}
            <p className="text-sm text-ink-soft">{standing(office)}</p>
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
          {offered && (
            <LinkButton to={`/stables/${stable.slug}/shares`} variant="secondary" size="sm">
              <ExternalLink className="size-4" aria-hidden /> See the members' page
            </LinkButton>
          )}
          <LinkButton to={`/stables/${stable.slug}`} variant="ghost" size="sm">
            The stable's public page
          </LinkButton>
        </div>
      </header>

      {user?.role === "admin" && (
        <Notice tone="warning" className="mt-6">
          You are looking at this stable as SodaPop staff. Anything you record here goes on the stable's account and is seen by its owners.
        </Notice>
      )}
      {query.isError && (
        <Notice tone="danger" className="mt-6" title="This page could not be refreshed">
          What you see may be out of date. Check your connection, then reload the page before recording anything.
        </Notice>
      )}

      {!office || !props ? (
        <div className="mt-10">
          <NewOffering key="new" data={data} notify={notify} />
        </div>
      ) : status === "draft" || status === "changes_requested" ? (
        <div className="mt-10">
          <DraftOffering key={`${office.fund.id}:${status}`} {...props} />
        </div>
      ) : status === "in_review" ? (
        <div className="mt-10">
          <ReviewingOffering key={office.fund.id} {...props} />
        </div>
      ) : (
        <>
          {status === "live" && (
            <div className="mt-8 space-y-6">
              <LiveProgress office={office} onGoToClose={() => goTo("close")} />
              <InviteLink office={office} notify={notify} />
            </div>
          )}
          <div ref={tabsRef} className="mt-8 scroll-mt-20">
            <Tabs
              label={`Shares in ${stable.name}: sections`}
              value={current ?? sections[0] ?? "terms"}
              onChange={(section) => show(section)}
              tabs={sections.map((section) => ({ value: section, label: SECTION_LABELS[section], count: counts[section] }))}
            />
          </div>
          {current && (
            <div role="tabpanel" aria-label={SECTION_LABELS[current]} className="pt-8 sm:pt-10" key={current}>
              <SectionPanel section={current} props={props} />
            </div>
          )}
        </>
      )}

      <Saved message={message} onDismiss={dismiss} />
    </Page>
  );
}
