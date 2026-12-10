/**
 * The stable office: where someone who lists horses sets up their stable and
 * sees every listing they have, grouped by what it needs from them.
 */

import { useQueries, useQuery } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, BadgeCheck, Clock, ExternalLink, Pencil, Plus } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router";
import { AUDIENCES, type ManageOfferingDto, type OfferingStatus, type OfferingSummaryDto, type StableDto } from "@sodapop/shared";
import { HorseArt, OfferingStatusBadge, ProgressBar, SaddleCloth } from "../../components/horse.tsx";
import { Page, PageHeader, useTitle } from "../../components/Layout.tsx";
import { StableForm } from "../../components/office/StableForm.tsx";
import { Receipt, ReceiptLine } from "../../components/Receipt.tsx";
import { SilksIcon } from "../../components/Silks.tsx";
import { Badge, Button, Dialog, EmptyState, ErrorNotice, LinkButton, Notice, PageLoading } from "../../components/ui.tsx";
import { api } from "../../lib/api.ts";
import { calendarDateOf, count, daysUntil, describeHorse, formatDate, pct, plural, usd } from "../../lib/format.ts";
import { useSave, useSession } from "../../lib/session.tsx";

const MAX_STABLES = 5;

/** Where a stable adds a horse's registration, ownership and vet papers. */
const papersPath = (id: string) => `/office/horses/${id}?tab=documents`;

// --- what listing involves ---------------------------------------------------------------

const HOW_IT_WORKS: { title: string; text: string }[] = [
  {
    title: "Set up your stable",
    text: "A name, your colours and your racing licence. It takes a couple of minutes.",
  },
  {
    title: "List a horse",
    text: "Its details, what it costs to keep, who is paid on race day, and the deal you are offering. The share price is worked out from your figures, in front of you. You choose whether the horse goes on the public list or only to people you invite.",
  },
  {
    title: "SodaPop reviews it",
    text: "We verify the stable, check the horse's papers and the terms, and decide how the shares can lawfully be offered and to whom. Nothing is public before that.",
  },
  {
    title: "Members buy shares, and you run the horse",
    text: "When you close the offering, the horse's account opens with the reserve in it. You record bills, race results and payouts here, and every owner sees the same books.",
  },
];

function Fees() {
  const { platform } = useSession();
  return (
    <Receipt
      title="What SodaPop charges"
      footer="Nothing is charged for setting up a stable or for having a listing reviewed. The servicing fee is paid from the horse's account, like any other bill, once the horse has owners."
    >
      <ReceiptLine label="Servicing fee" detail="Per horse, per month" amountCents={platform.servicingFeeMonthlyCents} />
      <ReceiptLine
        label="Placement fee"
        detail="A percentage of what members pay for shares"
        value={platform.placementFeeBps > 0 ? pct(platform.placementFeeBps) : "None"}
      />
    </Receipt>
  );
}

function Welcome({ seed }: { seed: string }) {
  return (
    <>
      <div className="grid items-start gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <ol className="space-y-6">
          {HOW_IT_WORKS.map((step, index) => (
            <li key={step.title} className="flex gap-4">
              <SaddleCloth number={index + 1} />
              <div>
                <p className="font-display text-xl leading-tight font-semibold">{step.title}</p>
                <p className="mt-1 max-w-prose leading-relaxed text-ink-soft">{step.text}</p>
              </div>
            </li>
          ))}
        </ol>
        <Fees />
      </div>

      <section className="sheet mt-12 px-5 py-7 shadow-sheet sm:px-8 sm:py-9">
        <h2 className="text-3xl leading-tight font-semibold">Set up your stable</h2>
        <p className="mt-2 mb-7 max-w-prose leading-relaxed text-ink-soft">
          Horses are listed under a stable. You can change any of this later, and nothing is public until you list a
          horse and SodaPop has reviewed it.
        </p>
        <StableForm seed={seed} />
      </section>
    </>
  );
}

// --- a stable ----------------------------------------------------------------------------

function Verification({ status }: { status: StableDto["verificationStatus"] }) {
  if (status === "verified") {
    return (
      <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-turf">
        <BadgeCheck className="size-4" aria-hidden /> Verified by SodaPop
      </p>
    );
  }
  return (
    <p className="flex gap-2 text-sm leading-relaxed text-ink-soft">
      <Clock className="mt-0.5 size-4 shrink-0 text-gold" aria-hidden />
      <span>
        {status === "pending" ? (
          <>
            <strong className="text-ink">Being verified.</strong> SodaPop is confirming who runs the stable and checking
            its licence. A listing cannot open for reservations until that is done.
          </>
        ) : (
          <>
            <strong className="text-ink">Not verified yet.</strong> SodaPop verifies a stable when it sends in its first
            listing: we confirm who runs it and check its licence.
          </>
        )}
      </span>
    </p>
  );
}

function StableCard({ stable, onEdit }: { stable: StableDto; onEdit: () => void }) {
  return (
    <article className="sheet flex gap-4 px-4 py-5 shadow-sheet sm:gap-5 sm:px-5">
      <SilksIcon silks={stable.silks} className="h-20 w-auto shrink-0 sm:h-24" title={`The colours of ${stable.name}`} />
      <div className="min-w-0 flex-1">
        <h2 className="font-display text-xl leading-tight font-semibold sm:text-2xl">{stable.name}</h2>
        {stable.location && <p className="mt-0.5 text-sm text-ink-faint">{stable.location}</p>}
        <div className="mt-3">
          <Verification status={stable.verificationStatus} />
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={onEdit}>
            <Pencil className="size-4" aria-hidden /> Edit
          </Button>
          <LinkButton to={`/office/stables/${stable.id}/shares`} variant="secondary" size="sm">
            Shares in the stable
          </LinkButton>
          <LinkButton to={`/stables/${stable.slug}`} variant="ghost" size="sm">
            Public page <ExternalLink className="size-4" aria-hidden />
          </LinkButton>
        </div>
      </div>
    </article>
  );
}

// --- listings ----------------------------------------------------------------------------

const EDITABLE: OfferingStatus[] = ["draft", "changes_requested"];

function ListingRow({
  offering,
  notes,
  showStable,
  onWithdraw,
}: {
  offering: OfferingSummaryDto;
  /** What the reviewer asked for, on a listing that was sent back. */
  notes?: string | null;
  showStable: boolean;
  onWithdraw: () => void;
}) {
  const { horse, progress } = offering;
  const editable = EDITABLE.includes(offering.status);
  const to = editable ? `/office/listings/${offering.id}/edit` : `/office/horses/${offering.id}`;
  const taken = progress.unitsReserved + progress.unitsFunded;
  const byInvitation = offering.compliance.audience === "invited";

  let line: ReactNode;
  let action = "Open";
  switch (offering.status) {
    case "draft":
      line = <>Only you can see this. The share price works out at {usd(offering.unitPriceCents)}.</>;
      action = "Continue editing";
      break;
    case "changes_requested":
      line = "SodaPop sent this back. Make the changes and send it again.";
      action = "Make the changes";
      break;
    case "in_review":
      line = "SodaPop is checking the stable, the horse's papers and the terms. You cannot edit it meanwhile.";
      action = "View";
      break;
    case "live": {
      const days = offering.closesOn ? daysUntil(offering.closesOn) : null;
      line = (
        <>
          <span className="figure">{count(progress.unitsFunded)}</span> paid for and{" "}
          <span className="figure">{count(progress.unitsReserved)}</span> reserved of{" "}
          <span className="figure">{count(progress.unitsOffered)}</span> shares at {usd(offering.unitPriceCents)}
          {days !== null && (days >= 0 ? `. Closes ${formatDate(offering.closesOn)}.` : `. The closing date, ${formatDate(offering.closesOn)}, has passed.`)}
        </>
      );
      action = "Reservations and updates";
      break;
    }
    case "active":
      line = (
        <>
          {plural(progress.ownersCount, "owner")}
          {offering.closedAt ? `. Offering closed ${formatDate(calendarDateOf(offering.closedAt))}.` : "."}
        </>
      );
      action = "Books, results and payouts";
      break;
    case "wound_up":
      line = "The partnership has ended and its books are closed.";
      action = "View the records";
      break;
    default:
      line = "Withdrawn before it closed.";
      action = "View";
  }

  return (
    <li className="flex items-start gap-4 border-b border-rule-soft py-5">
      <Link to={to} className="block size-16 shrink-0 overflow-hidden rounded-md border border-rule sm:size-20" tabIndex={-1} aria-hidden>
        <HorseArt horse={horse} stable={offering.stable} />
      </Link>
      <div className="min-w-0 flex-1 sm:flex sm:items-start sm:gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h4 className="font-display text-xl leading-tight font-semibold">
              <Link to={to} className="hover:underline">
                {horse.name}
              </Link>
            </h4>
            <OfferingStatusBadge status={offering.status} />
            {byInvitation && <Badge>{AUDIENCES.invited}</Badge>}
          </div>
          <p className="mt-0.5 text-sm text-ink-faint first-letter:uppercase">
            {describeHorse(horse)}
            {showStable ? ` · ${offering.stable.name}` : ""}
          </p>
          <p className="mt-2 max-w-prose text-sm leading-relaxed text-ink-soft">{line}</p>
          {offering.status === "live" && (
            <ProgressBar taken={taken} funded={progress.unitsFunded} total={progress.unitsOffered} className="mt-2.5 max-w-md" />
          )}
          {offering.status === "live" && byInvitation && (
            <p className="mt-2.5 max-w-prose text-sm leading-relaxed text-ink-soft">
              Not on the public list. People reach it through your invitation link, which is on{" "}
              <Link to={to} className="font-semibold text-turf hover:underline">
                the horse's office page
              </Link>
              .
            </p>
          )}
          {notes && (
            <div className="mt-3 max-w-prose rounded-md border border-gold/45 bg-gold-soft/60 px-4 py-3 text-sm leading-relaxed">
              <p className="font-semibold">What the reviewer asked for</p>
              <p className="prose-plain mt-1">{notes}</p>
            </div>
          )}
        </div>
        <div className="mt-3.5 flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 sm:mt-0 sm:flex-col sm:items-end">
          <LinkButton to={to} variant={editable ? "primary" : "secondary"} size="sm">
            {action} <ArrowRight className="size-4" aria-hidden />
          </LinkButton>
          {editable && (
            <div className="flex flex-wrap items-center">
              <LinkButton to={papersPath(offering.id)} variant="ghost" size="sm">
                Add papers
              </LinkButton>
              <Button variant="ghost" size="sm" onClick={onWithdraw} className="text-ink-soft">
                Withdraw
              </Button>
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

function ListingGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h3 className="eyebrow text-ink-faint">{title}</h3>
      <ul className="mt-2 border-t border-ink/70">{children}</ul>
    </section>
  );
}

function WithdrawDialog({ offering, onClose }: { offering: OfferingSummaryDto | null; onClose: () => void }) {
  const withdraw = useSave((id: string) =>
    api.post(`/manage/listings/${id}/withdraw`, { reason: "Withdrawn by the stable before it opened" }),
  );
  return (
    <Dialog open={offering !== null} onClose={onClose} title={offering ? `Withdraw ${offering.horse.name}?` : "Withdraw"}>
      {offering && (
        <>
          <p className="leading-relaxed text-ink-soft">
            {offering.status === "draft"
              ? "Only you have seen this listing."
              : "Only you and SodaPop's reviewers have seen this listing."}{" "}
            Withdrawing it ends it: it moves to your ended listings and cannot be edited or sent for review again. To
            offer the horse later you would start a new listing.
          </p>
          <ErrorNotice error={withdraw.error} className="mt-4" />
          <div className="mt-6 flex flex-wrap justify-end gap-3">
            <Button variant="secondary" onClick={onClose}>
              Keep it
            </Button>
            <Button variant="danger" busy={withdraw.isPending} onClick={() => withdraw.mutate(offering.id, { onSuccess: onClose })}>
              Withdraw the listing
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}

const GROUPS: { title: string; statuses: OfferingStatus[] }[] = [
  { title: "Waiting on you", statuses: ["changes_requested", "draft"] },
  { title: "With SodaPop for review", statuses: ["in_review"] },
  { title: "Open for reservations", statuses: ["live"] },
  { title: "Racing for their owners", statuses: ["active"] },
];
const ENDED: OfferingStatus[] = ["wound_up", "withdrawn"];

// --- the page ----------------------------------------------------------------------------

/** What the listing form hands over when it sends someone back here: what it just did, and to which listing. */
interface Arrival {
  notice?: "saved" | "submitted";
  id?: string;
}

export function Office() {
  useTitle("Stable office");
  const { user } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  // Read once and then dropped from the browser's history, so a reload or the back button does not repeat the note.
  const [arrival] = useState(() => (location.state ?? null) as Arrival | null);
  useEffect(() => {
    if (location.state) navigate(location.pathname, { replace: true, state: null });
  }, [location.state, location.pathname, navigate]);

  const stables = useQuery({ queryKey: ["my-stables"], queryFn: () => api.get<StableDto[]>("/my/stables") });
  const offerings = useQuery({
    queryKey: ["manage-offerings"],
    queryFn: () => api.get<OfferingSummaryDto[]>("/manage/offerings"),
  });

  // The list does not carry the reviewer's notes, so fetch them for the few listings that were sent back.
  const sentBack = (offerings.data ?? []).filter((offering) => offering.status === "changes_requested");
  const details = useQueries({
    queries: sentBack.map((offering) => ({
      queryKey: ["manage-offering", offering.id],
      queryFn: () => api.get<ManageOfferingDto>(`/manage/offerings/${offering.id}`),
    })),
  });
  const notesFor = (id: string) => {
    const at = sentBack.findIndex((offering) => offering.id === id);
    return at >= 0 ? (details[at]?.data?.offering.review?.notes ?? null) : null;
  };

  const [editing, setEditing] = useState<StableDto | null>(null);
  const [adding, setAdding] = useState(false);
  const [withdrawing, setWithdrawing] = useState<OfferingSummaryDto | null>(null);

  // A first stable made on this visit gets a word of welcome. This is worked out from the list of stables
  // rather than reported by the form, because the form has left the page by the time its save has settled.
  const stableCount = stables.data?.length;
  const [beganWithout, setBeganWithout] = useState(false);
  if (stableCount === 0 && !beganWithout) setBeganWithout(true);
  const justCreated = beganWithout && stableCount !== undefined && stableCount > 0;
  const welcome = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!justCreated) return;
    // The form was long and the page that replaces it is short: start it from the top, at the note.
    window.scrollTo({ top: 0, behavior: "instant" });
    welcome.current?.focus({ preventScroll: true });
  }, [justCreated]);

  // Only a first load can fail the page. If a later refresh fails, what is already on screen stays.
  if (!stables.data || !offerings.data) {
    const failure = stables.error ?? offerings.error;
    if (!failure) return <PageLoading />;
    return (
      <Page narrow>
        <ErrorNotice error={failure} />
      </Page>
    );
  }

  const myStables = stables.data;
  const listings = offerings.data;
  const isAdmin = user?.role === "admin";
  const staffNote = isAdmin && (
    <Notice tone="info" className="mb-8" title="You are signed in as SodaPop staff">
      Listings waiting for review, stables waiting to be verified and member checks are on the{" "}
      <Link to="/admin" className="font-semibold underline">
        review desk
      </Link>
      . This page shows only stables you run yourself.
    </Notice>
  );

  if (myStables.length === 0) {
    return (
      <Page>
        <PageHeader eyebrow="Stable office" title="List your horse on SodaPop">
          <p>
            Sell shares in a horse you own, keep running it yourself, and let its owners see every dollar in and out.
            Here is what it involves.
          </p>
        </PageHeader>
        {staffNote}
        <Welcome seed={user?.fullName ?? "stable"} />
      </Page>
    );
  }

  const showStable = myStables.length > 1;
  // The note only stands while the listing is still where the form left it.
  const arrived = arrival?.id ? listings.find((offering) => offering.id === arrival.id) : undefined;
  const ended = listings.filter((offering) => ENDED.includes(offering.status));

  return (
    <Page>
      <PageHeader
        eyebrow="Stable office"
        title={myStables.length === 1 ? "Your stable and horses" : "Your stables and horses"}
        actions={
          <LinkButton to="/office/list" size="lg">
            <Plus className="size-5" aria-hidden /> List a horse
          </LinkButton>
        }
      >
        <p>Every horse you have listed is here, grouped by what it needs from you.</p>
      </PageHeader>

      {staffNote}
      {/* Read out by a screen reader when a note arrives, which is a moment after the page itself. */}
      <div role="status">
        {arrived && arrival?.notice === "submitted" && arrived.status === "in_review" && (
          <Notice tone="success" className="mb-8" title={`${arrived.horse.name} is with SodaPop for review`}>
            We check the stable, the horse's papers, the valuation and the terms. The result shows here: either the
            listing opens for reservations, or it comes back with notes on what to change. If you have not added the
            horse's papers yet,{" "}
            <Link to={papersPath(arrived.id)} className="font-semibold underline">
              add them now
            </Link>
            .
          </Notice>
        )}
        {arrived && arrival?.notice === "saved" && EDITABLE.includes(arrived.status) && (
          <Notice tone="success" className="mb-8" title={`Draft saved: ${arrived.horse.name}`}>
            Only you can see it.{" "}
            <Link to={papersPath(arrived.id)} className="font-semibold underline">
              Add the horse's papers
            </Link>
            , then send it to SodaPop for review when it is ready.
          </Notice>
        )}
      </div>
      {justCreated && listings.length === 0 && (
        <div ref={welcome} tabIndex={-1} className="mb-8 rounded-md outline-none">
          <Notice tone="success" title="Your stable is set up">
            Next, list your first horse. SodaPop verifies the stable when that first listing comes in.
          </Notice>
        </div>
      )}

      <section aria-label="Your stables" className="grid gap-5 lg:grid-cols-2">
        {myStables.map((stable) => (
          <StableCard key={stable.id} stable={stable} onEdit={() => setEditing(stable)} />
        ))}
      </section>
      {myStables.length < MAX_STABLES && (
        <p className="mt-4">
          <Button variant="ghost" size="sm" onClick={() => setAdding(true)}>
            <Plus className="size-4" aria-hidden /> Add another stable
          </Button>
        </p>
      )}

      <section className="mt-14">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 className="text-3xl leading-tight font-semibold">Your horses</h2>
          {listings.length > 0 && (
            <Link to="/office/list" className="inline-flex min-h-9 items-center text-sm font-semibold text-turf hover:underline">
              List another horse
            </Link>
          )}
        </div>

        {listings.length === 0 ? (
          <div className="mt-6">
            <EmptyState title="No horses listed yet" action={<LinkButton to="/office/list">List a horse</LinkButton>}>
              A listing takes about twenty minutes if you have the horse's papers, your training agreement and a recent
              month's bills to hand. You can save a draft and come back.
            </EmptyState>
          </div>
        ) : (
          <>
            {GROUPS.map((group) => {
              const rows = group.statuses.flatMap((status) => listings.filter((offering) => offering.status === status));
              if (rows.length === 0) return null;
              return (
                <ListingGroup key={group.title} title={group.title}>
                  {rows.map((offering) => (
                    <ListingRow
                      key={offering.id}
                      offering={offering}
                      notes={notesFor(offering.id)}
                      showStable={showStable}
                      onWithdraw={() => setWithdrawing(offering)}
                    />
                  ))}
                </ListingGroup>
              );
            })}
            {ended.length > 0 && (
              <details className="mt-10">
                <summary className="eyebrow cursor-pointer text-ink-faint">
                  Ended <span className="figure">({ended.length})</span>
                </summary>
                <ul className="mt-2 border-t border-ink/70">
                  {ended.map((offering) => (
                    <ListingRow key={offering.id} offering={offering} showStable={showStable} onWithdraw={() => undefined} />
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </section>

      {/* A dialog scrolls its own contents, so the picture of the colours pins to its top edge, not under the site's header. */}
      <Dialog open={editing !== null} onClose={() => setEditing(null)} title={editing ? `Edit ${editing.name}` : "Edit stable"} wide>
        {editing && (
          <div className="[--silks-top:0.25rem]">
            <StableForm key={editing.id} stable={editing} onDone={() => setEditing(null)} onCancel={() => setEditing(null)} />
          </div>
        )}
      </Dialog>
      <Dialog open={adding} onClose={() => setAdding(false)} title="Add another stable" wide>
        {adding && (
          <div className="[--silks-top:0.25rem]">
            <StableForm seed={`${user?.fullName ?? "stable"}-${myStables.length}`} onDone={() => setAdding(false)} onCancel={() => setAdding(false)} />
          </div>
        )}
      </Dialog>
      <WithdrawDialog offering={withdrawing} onClose={() => setWithdrawing(null)} />
    </Page>
  );
}
