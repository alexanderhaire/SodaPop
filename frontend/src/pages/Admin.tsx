import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSearchParams } from "react-router";
import type { AdminOverviewDto } from "@sodapop/shared";
import { Page, PageHeader, useTitle } from "../components/Layout.tsx";
import { AuditPanel } from "../components/member/AdminAudit.tsx";
import { LicencesPanel } from "../components/member/AdminLicences.tsx";
import { MembersPanel } from "../components/member/AdminMembers.tsx";
import { ReviewQueue, type Decided } from "../components/member/AdminReview.tsx";
import { StablesPanel } from "../components/member/AdminStables.tsx";
import { ErrorNotice, PageLoading, Stat, Tabs } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { count, plural } from "../lib/format.ts";
import { useSession } from "../lib/session.tsx";

type Tab = "review" | "stables" | "members" | "licences" | "audit";

const TAB_NAMES: Record<Tab, string> = {
  review: "Listings to review",
  stables: "Stables",
  members: "Members",
  licences: "Owner's licences",
  audit: "Audit log",
};

const isTab = (value: string | null): value is Tab => value !== null && value in TAB_NAMES;

export function Admin() {
  useTitle("Review desk");
  const { platform } = useSession();
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab");
  const tab: Tab = isTab(requested) ? requested : "review";
  const overview = useQuery({ queryKey: ["admin", "overview"], queryFn: () => api.get<AdminOverviewDto>("/admin/overview") });
  /** The last decision made on this visit, shown where the listing used to be. */
  const [decided, setDecided] = useState<Decided | null>(null);

  if (overview.isPending) return <PageLoading />;
  if (!overview.data) {
    return (
      <Page narrow>
        <ErrorNotice error={overview.error} />
      </Page>
    );
  }

  const { reviewQueue, stables, users, counts } = overview.data;
  const stablesToCheck = stables.filter((stable) => stable.verificationStatus !== "verified").length;
  const checksToDo = users.filter((user) => user.kycStatus !== "verified").length;

  const openTab = (next: Tab) => {
    if (next !== "review") setDecided(null);
    setParams(next === "review" ? {} : { tab: next });
  };

  return (
    <Page>
      <PageHeader eyebrow="SodaPop staff" title="Review desk">
        <p>Listings waiting for a decision, the stables, members and licences you check, and the record of who did what.</p>
      </PageHeader>

      <div className="sheet mb-10 grid grid-cols-2 gap-x-8 gap-y-6 p-5 sm:p-6 md:grid-cols-3 lg:grid-cols-5">
        <Stat
          label="Waiting for review"
          value={count(reviewQueue.length)}
          tone={reviewQueue.length > 0 ? "cherry" : undefined}
          hint={reviewQueue.length > 0 ? "A stable is waiting on you" : "Nothing in the queue"}
        />
        <Stat label="Open for reservations" value={count(counts.liveOfferings)} hint="Listings members can reserve" />
        <Stat label="Racing for owners" value={count(counts.activeOfferings)} hint="Closed, with owners and books" />
        <Stat
          label="Stables"
          value={count(counts.stables)}
          hint={stablesToCheck > 0 ? `${count(stablesToCheck)} not verified` : "All verified"}
        />
        <Stat
          label="Members"
          value={count(counts.users)}
          hint={checksToDo > 0 ? `${plural(checksToDo, "identity check")} to do` : "Every identity check done"}
        />
      </div>

      <Tabs
        label="Parts of the review desk"
        value={tab}
        onChange={openTab}
        tabs={[
          { value: "review", label: "To review", count: reviewQueue.length },
          { value: "stables", label: TAB_NAMES.stables, count: stablesToCheck },
          { value: "members", label: TAB_NAMES.members, count: checksToDo },
          { value: "licences", label: "Licences", count: counts.licencesToCheck },
          { value: "audit", label: TAB_NAMES.audit },
        ]}
      />

      <section role="tabpanel" aria-label={TAB_NAMES[tab]} className="pt-8">
        {tab === "review" && (
          <ReviewQueue
            queue={reviewQueue}
            platform={platform}
            decided={decided}
            onDecided={setDecided}
            onOpenStables={() => openTab("stables")}
          />
        )}
        {tab === "stables" && <StablesPanel stables={stables} />}
        {tab === "members" && <MembersPanel users={users} total={counts.users} />}
        {tab === "licences" && <LicencesPanel />}
        {tab === "audit" && <AuditPanel overview={overview.data} />}
      </section>
    </Page>
  );
}
