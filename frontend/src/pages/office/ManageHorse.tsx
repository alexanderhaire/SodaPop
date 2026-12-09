/**
 * The stable office for one horse: taking in owners while shares are on
 * offer, then running the horse's books once the offering has closed.
 */

import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, CircleCheck, ExternalLink, X } from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router";
import { WIND_UP_REASONS, type ManageOfferingDto, type OfferingStatus } from "@sodapop/shared";
import { HorseArt, OfferingStatusBadge } from "../../components/horse.tsx";
import { Page, useTitle } from "../../components/Layout.tsx";
import { BooksTab } from "../../components/manage/BooksTab.tsx";
import { CallsTab } from "../../components/manage/CallsTab.tsx";
import { CloseTab } from "../../components/manage/CloseTab.tsx";
import { DocumentsTab } from "../../components/manage/DocumentsTab.tsx";
import { HorseTab } from "../../components/manage/HorseTab.tsx";
import { InvitationLink } from "../../components/manage/InvitationLink.tsx";
import { attentionItems, OverviewTab } from "../../components/manage/OverviewTab.tsx";
import { OwnersTab } from "../../components/manage/OwnersTab.tsx";
import { PayoutsTab } from "../../components/manage/PayoutsTab.tsx";
import { RacesTab } from "../../components/manage/RacesTab.tsx";
import { RaceVotesTab } from "../../components/manage/RaceVotesTab.tsx";
import { ReservationsTab } from "../../components/manage/ReservationsTab.tsx";
import type { TabKey, TabProps } from "../../components/manage/shared.tsx";
import { StatusTab } from "../../components/manage/StatusTab.tsx";
import { UpdatesTab } from "../../components/manage/UpdatesTab.tsx";
import { WindUpTab } from "../../components/manage/WindUpTab.tsx";
import { Button, ErrorNotice, LinkButton, Notice, PageLoading, Tabs } from "../../components/ui.tsx";
import { api, ApiError } from "../../lib/api.ts";
import { describeHorse, formatDate } from "../../lib/format.ts";
import { useSession } from "../../lib/session.tsx";

const TAB_LABELS: Record<TabKey, string> = {
  status: "Listing",
  reservations: "Reservations",
  close: "Close the offering",
  overview: "Overview",
  books: "Books",
  races: "Races",
  votes: "Race votes",
  owners: "Owners",
  payouts: "Payouts",
  calls: "Capital calls",
  updates: "Updates",
  documents: "Documents",
  horse: "Horse",
  windup: "Wind up",
};

/** What there is to do for a horse depends on where its offering stands. */
function tabsFor(status: OfferingStatus): TabKey[] {
  switch (status) {
    case "live":
      return ["reservations", "close", "updates", "documents", "horse"];
    case "active":
      return ["overview", "books", "races", "votes", "owners", "payouts", "calls", "updates", "documents", "horse", "windup"];
    case "wound_up":
      return ["overview", "books", "races", "owners", "payouts", "calls", "updates", "documents"];
    default:
      return ["status", "documents"];
  }
}

function tabCounts(data: ManageOfferingDto): Partial<Record<TabKey, number>> {
  const { offering, subscriptions, distributions, capitalCalls } = data;
  return {
    overview: offering.status === "active" ? attentionItems(data).length : 0,
    reservations: subscriptions.filter((subscription) => subscription.status === "reserved").length,
    votes: offering.raceVotes.filter((vote) => vote.status === "open").length,
    payouts: distributions.flatMap((distribution) => distribution.lines).filter((line) => line.status === "pending").length,
    calls: capitalCalls
      .filter((call) => call.status === "open")
      .flatMap((call) => call.lines)
      .filter((line) => line.status === "due").length,
  };
}

function TabPanel({ tab, props }: { tab: TabKey; props: TabProps }) {
  switch (tab) {
    case "status":
      return <StatusTab {...props} />;
    case "reservations":
      return <ReservationsTab {...props} />;
    case "close":
      return <CloseTab {...props} />;
    case "overview":
      return <OverviewTab {...props} />;
    case "books":
      return <BooksTab {...props} />;
    case "races":
      return <RacesTab {...props} />;
    case "votes":
      return <RaceVotesTab {...props} />;
    case "owners":
      return <OwnersTab {...props} />;
    case "payouts":
      return <PayoutsTab {...props} />;
    case "calls":
      return <CallsTab {...props} />;
    case "updates":
      return <UpdatesTab {...props} />;
    case "documents":
      return <DocumentsTab {...props} />;
    case "horse":
      return <HorseTab {...props} />;
    case "windup":
      return <WindUpTab {...props} />;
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

export function ManageHorse() {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const { user, managesStable } = useSession();
  const query = useQuery({
    queryKey: ["manage", "offering", id],
    queryFn: () => api.get<ManageOfferingDto>(`/manage/offerings/${id}`),
  });
  const [message, setMessage] = useState<{ text: string; at: number } | null>(null);
  // Counts arrivals from a shortcut, so the tab it points at starts afresh and opens its form.
  const [visit, setVisit] = useState(0);
  const tabsRef = useRef<HTMLDivElement>(null);

  const data = query.data;
  useTitle(data ? `${data.offering.horse.name} · Stable office` : "Stable office");

  const notify = useCallback((text: string) => setMessage({ text, at: Date.now() }), []);
  const dismiss = useCallback(() => setMessage(null), []);

  const status = data?.offering.status;
  const tabs = status ? tabsFor(status) : [];
  const asked = params.get("tab") as TabKey | null;
  const current: TabKey | undefined = asked && tabs.includes(asked) ? asked : tabs[0];

  const show = useCallback(
    (tab: TabKey, action?: string) => {
      const next = new URLSearchParams(params);
      next.set("tab", tab);
      if (action) next.set("do", action);
      else next.delete("do");
      setParams(next, { replace: true });
    },
    [params, setParams],
  );

  const goTo = useCallback(
    (tab: TabKey, action?: string) => {
      show(tab, action);
      setVisit((value) => value + 1);
      // The shortcut may have been far down the page; bring the tabs back into view.
      window.requestAnimationFrame(() => tabsRef.current?.scrollIntoView({ block: "start" }));
    },
    [show],
  );

  // Keep the chosen tab in view when the row of tabs is wider than the screen.
  useEffect(() => {
    tabsRef.current?.querySelector('[role="tab"][aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current]);

  if (!data) {
    if (query.isPending) return <PageLoading />;
    const failure = query.error instanceof ApiError ? query.error.status : 0;
    if (failure === 403) {
      return (
        <Unavailable
          title="This horse is run by another stable."
          actions={
            <>
              {managesStable && <LinkButton to="/office">Go to your stable office</LinkButton>}
              <LinkButton to="/portfolio" variant={managesStable ? "secondary" : "primary"}>
                See your shares
              </LinkButton>
            </>
          }
        >
          Only the stable that listed a horse can open its office page. If you own shares in it, your statement is under My shares.
        </Unavailable>
      );
    }
    if (failure === 404 || failure === 400) {
      return (
        <Unavailable
          title="That horse is not in the stable office."
          actions={
            <>
              <LinkButton to="/office">Go to the stable office</LinkButton>
              <LinkButton to="/horses" variant="secondary">
                See the horses
              </LinkButton>
            </>
          }
        >
          The address may be mistyped, or the listing may have been removed.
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

  const { offering } = data;
  const { horse, stable } = offering;
  const counts = tabCounts(data);
  const listed = offering.status === "live" || offering.status === "active" || offering.status === "wound_up";

  return (
    <Page>
      <Link to="/office" className="inline-flex items-center gap-1.5 text-sm font-semibold text-turf hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> Stable office
      </Link>

      <header className="mt-5 flex flex-wrap items-start gap-x-6 gap-y-5">
        <div className="size-20 shrink-0 overflow-hidden rounded-md border border-rule sm:size-28">
          <HorseArt horse={horse} stable={stable} eager />
        </div>
        <div className="min-w-0 flex-1 basis-56">
          <p className="eyebrow text-cherry">{stable.name}</p>
          <h1 className="mt-1 text-4xl leading-[1.08] font-semibold break-words sm:text-5xl">{horse.name}</h1>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <OfferingStatusBadge status={offering.status} />
            <p className="text-sm text-ink-soft">
              <span className="first-letter:uppercase">{describeHorse(horse)}</span> · trained by {horse.trainerName}
            </p>
          </div>
          {offering.status === "wound_up" && offering.windUp && (
            <p className="mt-2 text-sm text-ink-soft">
              {WIND_UP_REASONS[offering.windUp.reason]}, {formatDate(offering.windUp.effectiveOn)}. The books are closed and kept as a record.
            </p>
          )}
        </div>
        <LinkButton to={`/horses/${horse.slug}`} variant="secondary" size="sm" className="shrink-0">
          <ExternalLink className="size-4" aria-hidden /> {listed ? "See the public page" : "Preview the public page"}
        </LinkButton>
      </header>

      {user?.role === "admin" && (
        <Notice tone="warning" className="mt-6">
          You are looking at this horse as SodaPop staff. Anything you record here goes on the stable's books and is seen by its owners.
        </Notice>
      )}
      {query.isError && (
        <Notice tone="danger" className="mt-6" title="This page could not be refreshed">
          What you see may be out of date. Check your connection, then reload the page before recording anything.
        </Notice>
      )}
      <InvitationLink data={data} notify={notify} />

      <div ref={tabsRef} className="mt-8 scroll-mt-20">
        <Tabs
          label={`${horse.name}: sections`}
          value={current ?? "status"}
          onChange={(tab) => show(tab)}
          tabs={tabs.map((tab) => ({ value: tab, label: TAB_LABELS[tab], count: counts[tab] }))}
        />
      </div>

      {current && (
        <div role="tabpanel" aria-label={TAB_LABELS[current]} className="pt-8 sm:pt-10" key={`${current}:${visit}`}>
          <TabPanel tab={current} props={{ data, notify, goTo }} />
        </div>
      )}

      <Saved message={message} onDismiss={dismiss} />
    </Page>
  );
}
