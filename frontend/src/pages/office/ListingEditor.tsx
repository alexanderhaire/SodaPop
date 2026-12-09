/**
 * Listing a horse, step by step: the horse, the bills, race day, the deal,
 * then a review. Used both for a new listing and for changing a draft.
 */

import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, RotateCcw } from "lucide-react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import type { ListingInput, ManageOfferingDto, OfferingDetailDto, StableDto } from "@sodapop/shared";
import { Page, PageHeader, useTitle } from "../../components/Layout.tsx";
import { BillsStep } from "../../components/office/BillsStep.tsx";
import { DealStep } from "../../components/office/DealStep.tsx";
import { HorseStep } from "../../components/office/HorseStep.tsx";
import {
  checkDraft,
  draftFromOffering,
  isStepId,
  listingMath,
  newDraft,
  reviveDraft,
  stepOf,
  STEPS,
  type ListingDraft,
  type StepId,
} from "../../components/office/listingDraft.ts";
import { RaceDayStep } from "../../components/office/RaceDayStep.tsx";
import { ReviewStep } from "../../components/office/ReviewStep.tsx";
import type { StepProps } from "../../components/office/StepLayout.tsx";
import { plainMessage } from "../../components/office/validation.ts";
import { Button, cx, EmptyState, ErrorNotice, LinkButton, Notice, PageLoading } from "../../components/ui.tsx";
import { api, ApiError, fieldErrors } from "../../lib/api.ts";
import { useSave, useSession } from "../../lib/session.tsx";
import { NotFound } from "../NotFound.tsx";

/** Listings can be changed until they go to SodaPop, and again if SodaPop sends them back. */
const EDITABLE = ["draft", "changes_requested"] as const;

const draftKey = (userId: string) => `sodapop.listing-draft.v1.${userId}`;

function readKeptDraft(userId: string, stableIds: string[]): ListingDraft | null {
  try {
    const text = window.localStorage.getItem(draftKey(userId));
    return text ? reviveDraft(JSON.parse(text), stableIds) : null;
  } catch {
    return null;
  }
}

function forgetKeptDraft(userId: string) {
  try {
    window.localStorage.removeItem(draftKey(userId));
  } catch {
    // Private browsing can refuse storage; there is then nothing to forget.
  }
}

// --- the stepper -----------------------------------------------------------------------

function Stepper({
  current,
  goTo,
  problemSteps,
  visited,
}: {
  current: StepId;
  goTo: (step: StepId) => void;
  problemSteps: Set<StepId>;
  visited: Set<StepId>;
}) {
  return (
    <nav aria-label="Steps of the listing" className="-mx-5 overflow-x-auto border-y border-rule bg-paper/95 px-5">
      <ol className="flex min-w-max gap-1 py-2">
        {STEPS.map((step, index) => {
          const active = step.id === current;
          const hasProblems = visited.has(step.id) && problemSteps.has(step.id);
          const done = visited.has(step.id) && !problemSteps.has(step.id) && step.id !== "review";
          return (
            <li key={step.id}>
              <button
                type="button"
                onClick={() => goTo(step.id)}
                aria-current={active ? "step" : undefined}
                className={cx(
                  // `relative` keeps the screen-reader text inside the sideways scroller, so it cannot widen the page.
                  "relative flex cursor-pointer items-center gap-2.5 rounded-md px-3 py-2 text-sm font-semibold whitespace-nowrap transition-colors",
                  active ? "bg-card text-ink ring-1 ring-ink/20" : "text-ink-soft hover:bg-paper-deep hover:text-ink",
                )}
              >
                <span
                  className={cx(
                    "figure inline-flex size-6 items-center justify-center rounded border text-xs font-semibold",
                    active ? "border-ink bg-ink text-card" : "border-ink/40 bg-card text-ink",
                  )}
                  aria-hidden
                >
                  {index + 1}
                </span>
                {step.label}
                {hasProblems && (
                  <>
                    <span className="size-2 rounded-full bg-cherry" aria-hidden />
                    <span className="sr-only">(has something to fix)</span>
                  </>
                )}
                {done && (
                  <>
                    <Check className="size-4 text-turf" aria-hidden />
                    <span className="sr-only">(complete)</span>
                  </>
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

// --- the form ----------------------------------------------------------------------------

interface EditorProps {
  mode: "new" | "edit";
  userId: string;
  stables: StableDto[];
  initial: ListingDraft;
  /** The saved listing being changed, when there is one. */
  offering: OfferingDetailDto | null;
  /** True when `initial` was picked up from an earlier visit on this device. */
  resumed: boolean;
  servicingFeeMonthlyCents: number;
  placementFeeBps: number;
}

function Editor({ mode, userId, stables, initial, offering, resumed, servicingFeeMonthlyCents, placementFeeBps }: EditorProps) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const stepParam = params.get("step");
  const step: StepId = isStepId(stepParam) ? stepParam : "horse";

  const [draft, setDraftState] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [showResumed, setShowResumed] = useState(resumed);
  // A saved listing was complete when it was saved, so its problems are shown from the start.
  const [visited, setVisited] = useState<Set<StepId>>(() => new Set(mode === "edit" ? STEPS.map((entry) => entry.id) : []));
  const [serverProblems, setServerProblems] = useState<Record<string, string>>({});
  // Set once the listing exists on SodaPop: from then on saving changes it rather than creating another.
  const [savedId, setSavedId] = useState<string | null>(offering?.id ?? null);
  const top = useRef<HTMLDivElement>(null);

  const setDraft: StepProps["setDraft"] = (change) => {
    setDraftState(change);
    setDirty(true);
    setServerProblems({});
  };

  const math = useMemo(
    () => listingMath(draft, servicingFeeMonthlyCents, placementFeeBps),
    [draft, servicingFeeMonthlyCents, placementFeeBps],
  );
  const checked = useMemo(() => checkDraft(draft, servicingFeeMonthlyCents), [draft, servicingFeeMonthlyCents]);
  const problems = useMemo(() => ({ ...serverProblems, ...checked.problems }), [serverProblems, checked.problems]);
  const problemSteps = useMemo(() => new Set(Object.keys(problems).map(stepOf)), [problems]);
  const visibleErrors = useMemo(
    () => Object.fromEntries(Object.entries(problems).filter(([path]) => visited.has(stepOf(path)))),
    [problems, visited],
  );

  // Keep an unsaved new listing on this device, so a closed tab does not lose an hour of typing.
  useEffect(() => {
    if (mode !== "new" || !dirty || savedId) return;
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(draftKey(userId), JSON.stringify(draft));
      } catch {
        // Storage can be full or switched off; the form still works without it.
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [draft, dirty, mode, userId, savedId]);

  // Changes to a saved listing are not kept anywhere until they are saved, so warn before the tab closes.
  useEffect(() => {
    if (!dirty || !savedId) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, savedId]);

  function goTo(next: StepId) {
    setVisited((seen) => new Set([...seen, step, ...(next === "review" ? STEPS.map((entry) => entry.id) : [])]));
    setParams(next === "horse" ? {} : { step: next });
    window.requestAnimationFrame(() => top.current?.scrollIntoView({ block: "start" }));
  }

  const [intent, setIntent] = useState<"save" | "submit" | null>(null);
  // True when the last attempt saved the draft but could not send it on for review.
  const [savedNotSent, setSavedNotSent] = useState(false);
  const save = useSave(async ({ input, submit }: { input: ListingInput; submit: boolean }) => {
    const saved = savedId
      ? await api.put<{ id: string; slug: string }>(`/manage/listings/${savedId}`, input)
      : await api.post<{ id: string; slug: string }>("/manage/listings", input);
    // From here on SodaPop has the listing, whatever happens next.
    setSavedId(saved.id);
    setDirty(false);
    forgetKeptDraft(userId);
    if (submit) {
      try {
        await api.post(`/manage/listings/${saved.id}/submit`);
      } catch (error) {
        setSavedNotSent(true);
        throw error;
      }
    }
    return saved;
  });

  function send(submit: boolean) {
    setVisited(new Set(STEPS.map((entry) => entry.id)));
    if (!checked.input) {
      window.requestAnimationFrame(() => document.getElementById("problems-heading")?.focus());
      return;
    }
    setIntent(submit ? "submit" : "save");
    setSavedNotSent(false);
    save.mutate(
      { input: checked.input, submit },
      {
        onSuccess(saved) {
          navigate("/office", { state: { notice: submit ? "submitted" : "saved", id: saved.id } });
        },
        onError(error) {
          const fields = fieldErrors(error);
          setServerProblems(Object.fromEntries(Object.entries(fields).map(([path, message]) => [path, plainMessage(message)])));
          if (Object.keys(fields).length > 0) {
            window.requestAnimationFrame(() => document.getElementById("problems-heading")?.focus());
          }
        },
      },
    );
  }

  function startOver() {
    forgetKeptDraft(userId);
    setDraftState(newDraft(stables[0]?.id ?? ""));
    setDirty(false);
    setShowResumed(false);
    setVisited(new Set());
    setServerProblems({});
    setParams({});
  }

  const stepProps: StepProps = { draft, setDraft, errors: visibleErrors, math };
  const index = STEPS.findIndex((entry) => entry.id === step);
  const previous = STEPS[index - 1];
  const following = STEPS[index + 1];
  const stable = stables.find((candidate) => candidate.id === draft.stableId) ?? offering?.stable ?? stables[0];
  const reviewNotes = offering?.status === "changes_requested" ? offering.review?.notes : null;
  const saveError = save.error && Object.keys(fieldErrors(save.error)).length === 0 ? save.error : null;

  return (
    <Page>
      <Link to="/office" className="inline-flex min-h-9 items-center gap-1.5 text-sm font-semibold text-ink-soft hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> Stable office
      </Link>
      <div className="mt-3">
        <PageHeader eyebrow={mode === "edit" ? "Change a listing" : "List a horse"} title={mode === "edit" ? draft.horse.name || "Your listing" : "Tell us about the horse"}>
          <p>
            Five steps. You can move between them in any order, and nothing is public until SodaPop has reviewed the
            listing. The share price is worked out from your figures as you go.
          </p>
        </PageHeader>
      </div>

      {reviewNotes && (
        <Notice tone="warning" title="SodaPop asked for changes" className="mb-6">
          <p className="prose-plain">{reviewNotes}</p>
        </Notice>
      )}
      {showResumed && (
        <Notice tone="info" className="mb-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>We kept what you had filled in on this device. It has not been saved to SodaPop yet.</span>
            <Button variant="secondary" size="sm" onClick={startOver}>
              <RotateCcw className="size-4" aria-hidden /> Start over
            </Button>
          </div>
        </Notice>
      )}

      <div ref={top} className="scroll-mt-20">
        <Stepper current={step} goTo={goTo} problemSteps={problemSteps} visited={visited} />
      </div>

      <div className="mt-10">
        {step === "horse" && <HorseStep {...stepProps} stables={stables} stableLocked={mode === "edit"} />}
        {step === "bills" && <BillsStep {...stepProps} servicingFeeMonthlyCents={servicingFeeMonthlyCents} />}
        {step === "race" && <RaceDayStep {...stepProps} />}
        {step === "deal" && <DealStep {...stepProps} />}
        {step === "review" && (
          <ReviewStep
            draft={draft}
            math={math}
            problems={problems}
            stable={stable}
            savedId={savedId}
            goTo={goTo}
            onSave={() => send(false)}
            onSubmit={() => send(true)}
            saving={save.isPending && intent === "save"}
            submitting={save.isPending && intent === "submit"}
            error={saveError}
            savedNotSent={savedNotSent && Boolean(save.error)}
          />
        )}
      </div>

      <div className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-6">
        {previous ? (
          <Button variant="secondary" onClick={() => goTo(previous.id)}>
            <ArrowLeft className="size-4" aria-hidden /> {previous.label}
          </Button>
        ) : (
          <span />
        )}
        {following && (
          <Button onClick={() => goTo(following.id)}>
            {following.id === "review" ? "Review the listing" : `Continue to ${following.label.toLowerCase()}`}
            <ArrowRight className="size-4" aria-hidden />
          </Button>
        )}
      </div>
    </Page>
  );
}

// --- a listing that can no longer be changed ------------------------------------------------

function Locked({ offering }: { offering: OfferingDetailDto }) {
  const name = offering.horse.name;
  const reason: Record<string, string> = {
    in_review:
      "It is with SodaPop for review, and the reviewer needs it to stay as it was sent. If something has to change, wait for the reviewer's notes, or withdraw the listing from the horse's office page and start again.",
    live: "It is open for reservations. Members reserve on the terms as published, so the terms are fixed. You can still keep the trainer, status and photo up to date, post updates and add papers.",
    active:
      "The offering has closed and the horse has owners. They bought on these terms, so the terms are fixed. The books, race results and updates are on the horse's office page.",
    wound_up: "The partnership has ended and its books are closed.",
    withdrawn: "This listing was withdrawn. To offer the horse again, start a new listing.",
  };
  return (
    <Page narrow>
      <EmptyState
        title={`${name} can no longer be edited here`}
        action={
          <div className="flex flex-wrap justify-center gap-3">
            <LinkButton to={`/office/horses/${offering.id}`}>Go to the horse's office page</LinkButton>
            <LinkButton to="/office" variant="secondary">
              Back to the stable office
            </LinkButton>
          </div>
        }
      >
        {reason[offering.status] ?? "The terms of this listing are fixed."}
      </EmptyState>
    </Page>
  );
}

/** Holds on to the first answer, so a refetch after saving cannot swap the form for the locked screen mid-flight. */
function Existing({
  data,
  stables,
  userId,
  servicingFeeMonthlyCents,
}: {
  data: ManageOfferingDto;
  stables: StableDto[];
  userId: string;
  servicingFeeMonthlyCents: number;
}) {
  const [opened] = useState(data.offering);
  const [initial] = useState(() => draftFromOffering(data.offering));
  if (!(EDITABLE as readonly string[]).includes(opened.status)) return <Locked offering={opened} />;
  // SodaPop staff can open a stable's draft; the stable itself is then not among "my stables".
  const known = stables.some((stable) => stable.id === opened.stable.id) ? stables : [...stables, opened.stable];
  return (
    <Editor
      mode="edit"
      userId={userId}
      stables={known}
      initial={initial}
      offering={opened}
      resumed={false}
      servicingFeeMonthlyCents={servicingFeeMonthlyCents}
      placementFeeBps={opened.terms.placementFeeBps}
    />
  );
}

function Fresh({
  stables,
  userId,
  servicingFeeMonthlyCents,
  placementFeeBps,
}: {
  stables: StableDto[];
  userId: string;
  servicingFeeMonthlyCents: number;
  placementFeeBps: number;
}) {
  const [start] = useState(() => {
    const ids = stables.map((stable) => stable.id);
    const kept = readKeptDraft(userId, ids);
    return { draft: kept ?? newDraft(ids[0] ?? ""), resumed: kept !== null };
  });
  return (
    <Editor
      mode="new"
      userId={userId}
      stables={stables}
      initial={start.draft}
      offering={null}
      resumed={start.resumed}
      servicingFeeMonthlyCents={servicingFeeMonthlyCents}
      placementFeeBps={placementFeeBps}
    />
  );
}

export function ListingEditor() {
  const { id } = useParams();
  const { user, platform } = useSession();
  const stables = useQuery({ queryKey: ["my-stables"], queryFn: () => api.get<StableDto[]>("/my/stables") });
  const existing = useQuery({
    queryKey: ["manage-offering", id],
    queryFn: () => api.get<ManageOfferingDto>(`/manage/offerings/${id}`),
    enabled: Boolean(id),
  });
  useTitle(id ? (existing.data ? `Edit ${existing.data.offering.horse.name}` : "Edit listing") : "List a horse");

  // Only a first load can fail the page. Once the form is open, a refresh that fails in the background
  // must not take it, and what has been typed into it, off the screen.
  if (!user || (!stables.data && !stables.error) || (id && !existing.data && !existing.error)) return <PageLoading />;
  if (!stables.data) {
    return (
      <Page narrow>
        <ErrorNotice error={stables.error} />
      </Page>
    );
  }

  if (id) {
    if (!existing.data) {
      if (existing.error instanceof ApiError && existing.error.status === 404) return <NotFound what="That listing" />;
      return (
        <Page narrow>
          <ErrorNotice error={existing.error} />
          <p className="mt-5">
            <Link to="/office" className="font-semibold text-turf hover:underline">
              Back to the stable office
            </Link>
          </p>
        </Page>
      );
    }
    return (
      <Existing
        key={id}
        data={existing.data}
        stables={stables.data}
        userId={user.id}
        servicingFeeMonthlyCents={platform.servicingFeeMonthlyCents}
      />
    );
  }

  if (stables.data.length === 0) {
    return (
      <Page narrow>
        <EmptyState title="Set up your stable first" action={<LinkButton to="/office">Go to the stable office</LinkButton>}>
          A horse is listed under a stable: the name, the colours and the licence members and SodaPop can check. It
          takes a couple of minutes.
        </EmptyState>
      </Page>
    );
  }
  return (
    <Fresh
      stables={stables.data}
      userId={user.id}
      servicingFeeMonthlyCents={platform.servicingFeeMonthlyCents}
      placementFeeBps={platform.placementFeeBps}
    />
  );
}
