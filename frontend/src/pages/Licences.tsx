/**
 * Owner's licences: how to get each one, a tracker for members, and the form
 * where a member gives their licence number once they have it.
 *
 * SodaPop never applies for a licence and cannot grant one. Only the racing
 * commission (or HISA, for registration) can, after its own checks. SodaPop
 * shows the steps, keeps track, helps with questions, and checks the number.
 */

import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { Link, useLocation, useSearchParams } from "react-router";
import {
  describeLicences,
  LICENSING_AUTHORITY_IDS,
  LICENSING_GUIDES,
  licencesNeededFor,
  licenceSubmissionSchema,
  type LicenceProgressInput,
  type LicenceSubmissionInput,
  type LicensingAuthorityId,
  type LicensingGuide,
  type OfferingDetailDto,
  type OwnerLicenceDto,
} from "@sodapop/shared";
import { SourceList } from "../components/economics.tsx";
import { Page, PageHeader, useTitle } from "../components/Layout.tsx";
import { ConfirmDialog } from "../components/member/ConfirmDialog.tsx";
import { check, MARK_PROBLEMS, useFormErrors } from "../components/member/forms.ts";
import { LicenceBadge } from "../components/member/status.tsx";
import { Badge, Button, Checkbox, cx, ErrorNotice, LinkButton, Notice, PageLoading, TextField } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { formatDate, plural, todayIso } from "../lib/format.ts";
import { useSave, useSession } from "../lib/session.tsx";

const LINK = "font-semibold text-turf underline decoration-turf/30 underline-offset-2 hover:decoration-turf";

function ExternalAnchor({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className={cx(LINK, "inline-flex items-baseline gap-1", className)}>
      {children}
      <ExternalLink className="size-3.5 shrink-0 self-center" aria-hidden />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

/** "859-246-2040 · someone@example.gov", with the address and the number made into links. */
function ContactLine({ contact }: { contact: string }) {
  const parts = contact.split(" · ");
  return (
    <>
      {parts.map((part, index) => (
        <span key={part}>
          {index > 0 && " · "}
          {part.includes("@") ? (
            <a href={`mailto:${part}`} className={cx(LINK, "break-all")}>
              {part}
            </a>
          ) : /^[\d-]+$/.test(part) ? (
            <a href={`tel:${part.replace(/-/g, "")}`} className={LINK}>
              {part}
            </a>
          ) : (
            part
          )}
        </span>
      ))}
    </>
  );
}

// --- a listing's limits -----------------------------------------------------------------

/** What the horse a member came from needs, and what a checked licence would let them hold. */
function ForHorse({ offering, needed }: { offering: OfferingDetailDto; needed: LicensingAuthorityId[] | null }) {
  const { terms, viewer, horse } = offering;
  const base = terms.maxUnitsPerMember;
  const raised = terms.licensedMaxUnitsPerMember;
  const back = (
    <Link to={`/horses/${horse.slug}`} className={LINK}>
      Back to {horse.name}
    </Link>
  );

  let body: ReactNode;
  if (needed === null) {
    body = (
      <>
        SodaPop has no guide yet for where {horse.name} races, so its usual limit
        {base !== null ? ` of ${plural(base, "share")}` : ""} applies to every member, licensed or not.
      </>
    );
  } else if (base === null) {
    body = <>{horse.name} has no limit for each member, so a licence does not change how many shares you can reserve.</>;
  } else if (raised === null) {
    body = (
      <>
        Each member may hold up to {plural(base, "share")} in {horse.name}. {offering.stable.name} has not allowed more for
        licensed owners, so a licence does not change that limit. If you would like to own more, ask the stable.
      </>
    );
  } else if (viewer.hasLicences) {
    body = (
      <>
        SodaPop has checked your {describeLicences(needed).replace(/^an? /, "")}, so you can hold up to {plural(raised, "share")} in{" "}
        {horse.name}, instead of {plural(base, "share")}.
      </>
    );
  } else {
    body = (
      <>
        Each member may hold up to {plural(base, "share")} in {horse.name}. With {describeLicences(needed)}, checked by
        SodaPop, you can hold up to {plural(raised, "share")}. The steps for {needed.length === 1 ? "it are" : "each are"}{" "}
        below.
      </>
    );
  }

  return (
    <Notice tone={viewer.hasLicences ? "success" : "info"} title={`For ${horse.name}`} className="mb-10">
      <p>{body}</p>
      <p className="mt-2">{back}</p>
    </Notice>
  );
}

// --- one guide --------------------------------------------------------------------------

function useSaveProgress(authority: LicensingAuthorityId) {
  return useSave((input: LicenceProgressInput) => api.put<OwnerLicenceDto>(`/licences/${authority}`, input));
}

/** The licence number form: sent once the member holds the licence, or again after a renewal. */
function NumberForm({
  guide,
  licence,
  onDone,
  onCancel,
}: {
  guide: LicensingGuide;
  licence: OwnerLicenceDto | undefined;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const send = useSave((input: LicenceSubmissionInput) => api.post<OwnerLicenceDto>(`/licences/${guide.id}/submit`, input));
  const [licenceNumber, setLicenceNumber] = useState(licence?.licenceNumber ?? "");
  const [expiresOn, setExpiresOn] = useState(licence?.expiresOn ?? "");
  const { form, errors, begin, touch } = useFormErrors(send.error);
  const isHisa = guide.id === "hisa";

  function submit(event: FormEvent) {
    event.preventDefault();
    const checked = check(licenceSubmissionSchema, { licenceNumber, expiresOn: expiresOn || null });
    begin(checked.ok ? {} : checked.fields);
    if (!checked.ok) return;
    send.mutate(checked.data, { onSuccess: onDone });
  }

  return (
    <form ref={form} onSubmit={submit} noValidate className={cx("grid gap-x-5 gap-y-4 sm:grid-cols-2", MARK_PROBLEMS)}>
      <TextField
        label={isHisa ? "Registration number" : "Licence number"}
        name="licenceNumber"
        autoComplete="off"
        maxLength={40}
        value={licenceNumber}
        error={errors.licenceNumber}
        hint={isHisa ? "As it appears in your HISA portal account." : "As it appears on your licence."}
        onChange={(value) => {
          setLicenceNumber(value);
          touch("licenceNumber");
        }}
      />
      <TextField
        label="Expires on"
        name="expiresOn"
        type="date"
        optional
        min={todayIso()}
        value={expiresOn}
        error={errors.expiresOn}
        hint="Leave this empty if it shows no date."
        onChange={(value) => {
          setExpiresOn(value);
          touch("expiresOn");
        }}
      />
      {send.error && !errors.licenceNumber && !errors.expiresOn ? <ErrorNotice error={send.error} className="sm:col-span-2" /> : null}
      <div className="flex flex-wrap gap-3 sm:col-span-2">
        <Button type="submit" busy={send.isPending}>
          Send for checking
        </Button>
        {onCancel && (
          <Button variant="secondary" onClick={onCancel} disabled={send.isPending}>
            Keep what I sent
          </Button>
        )}
      </div>
    </form>
  );
}

/** Where the member stands with this licence once they have given a number, and the way to change it. */
function NumberStatus({ guide, licence }: { guide: LicensingGuide; licence: OwnerLicenceDto | undefined }) {
  const [editing, setEditing] = useState(false);
  const form = (cancel: boolean) => (
    <NumberForm
      guide={guide}
      licence={licence}
      onDone={() => setEditing(false)}
      onCancel={cancel ? () => setEditing(false) : undefined}
    />
  );
  const change = (label: string) => (
    <Button variant="secondary" size="sm" className="mt-3" onClick={() => setEditing(true)}>
      {label}
    </Button>
  );
  const number = licence?.licenceNumber ? <strong className="figure">{licence.licenceNumber}</strong> : null;
  const expiry = licence?.expiresOn ? ` It expires on ${formatDate(licence.expiresOn)}.` : "";

  if (!licence || licence.status === "in_progress") {
    return (
      <>
        <p className="mb-4 text-sm leading-relaxed text-ink-soft">
          {guide.id === "hisa"
            ? "Once you are registered with HISA, give SodaPop your registration number."
            : `Once the ${guide.authority} has granted your licence, give SodaPop the number.`}{" "}
          SodaPop checks it with the authority before it counts towards a higher limit.
        </p>
        {form(false)}
      </>
    );
  }

  if (licence.status === "rejected") {
    return (
      <>
        <Notice tone="danger" title="SodaPop could not accept this number" className="mb-4">
          {licence.reviewNote && <p>{licence.reviewNote}</p>}
          <p className={licence.reviewNote ? "mt-1" : undefined}>Correct it below and send it again.</p>
        </Notice>
        {form(false)}
      </>
    );
  }

  if (editing) return form(true);

  if (licence.status === "submitted") {
    return (
      <div>
        <p className="text-sm leading-relaxed">
          You sent {number}
          {licence.submittedAt ? ` on ${formatDate(licence.submittedAt)}` : ""}.{expiry} SodaPop is checking it with the{" "}
          {guide.authority}. This usually takes a few working days.
        </p>
        {change("Change what I sent")}
      </div>
    );
  }

  // Checked.
  return (
    <div>
      {licence.current ? (
        <p className="text-sm leading-relaxed">
          SodaPop checked {number}
          {licence.reviewedAt ? ` on ${formatDate(licence.reviewedAt)}` : ""}.{expiry}{" "}
          {licence.expiresOn ? "Until then it counts" : "It counts"} towards a higher limit on every horse that needs it,
          where the stable allows one.
        </p>
      ) : (
        <Notice tone="warning" title="This licence has expired">
          <p>
            {number} expired on {formatDate(licence.expiresOn)} and no longer counts towards a higher limit. Shares you
            already hold stay yours. Once you have renewed it, send the new details.
          </p>
        </Notice>
      )}
      {licence.reviewNote && <p className="mt-2 text-sm text-ink-faint">Note from SodaPop: {licence.reviewNote}</p>}
      {change(licence.current ? "I have renewed or replaced it" : "Send the renewed licence")}
    </div>
  );
}

function Steps({
  guide,
  licence,
  signedIn,
}: {
  guide: LicensingGuide;
  licence: OwnerLicenceDto | undefined;
  signedIn: boolean;
}) {
  const save = useSaveProgress(guide.id);
  // While a save is on its way, show what the member asked for, not what the server last said.
  // It is cleared once the save has finished and the page has the server's answer.
  const [pending, setPending] = useState<LicenceProgressInput | null>(null);
  const shown: LicenceProgressInput = pending ?? { stepsDone: licence?.stepsDone ?? [], helpRequested: licence?.helpRequested ?? false };
  const done = new Set(shown.stepsDone);

  const send = (next: LicenceProgressInput) => {
    setPending(next);
    save.mutate(next, { onSettled: () => setPending((current) => (current === next ? null : current)) });
  };
  const toggle = (key: string, checked: boolean) => {
    const next = new Set(done);
    if (checked) next.add(key);
    else next.delete(key);
    send({ stepsDone: guide.steps.map((step) => step.key).filter((stepKey) => next.has(stepKey)), helpRequested: shown.helpRequested });
  };

  return (
    <div>
      <ol className="space-y-4">
        {guide.steps.map((step, index) => (
          <li key={step.key} className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3">
            {signedIn ? (
              <input
                type="checkbox"
                id={`${guide.id}-${step.key}`}
                className="mt-1 size-4.5 cursor-pointer rounded border-ink/40 accent-turf"
                checked={done.has(step.key)}
                onChange={(event) => toggle(step.key, event.target.checked)}
                aria-describedby={`${guide.id}-${step.key}-detail`}
              />
            ) : (
              <span className="figure mt-0.5 text-sm font-semibold text-ink-faint" aria-hidden>
                {index + 1}.
              </span>
            )}
            <div>
              {signedIn ? (
                <label
                  htmlFor={`${guide.id}-${step.key}`}
                  className={cx("cursor-pointer font-semibold", done.has(step.key) && "text-ink-faint line-through decoration-ink-faint/60")}
                >
                  {step.title}
                </label>
              ) : (
                <p className="font-semibold">{step.title}</p>
              )}
              <p id={`${guide.id}-${step.key}-detail`} className="mt-0.5 text-sm leading-relaxed text-ink-soft">
                {step.detail}
                {step.link && (
                  <>
                    {" "}
                    <ExternalAnchor href={step.link.url}>{step.link.label}</ExternalAnchor>
                  </>
                )}
              </p>
            </div>
          </li>
        ))}
      </ol>

      {signedIn && (
        <div className="mt-5 rounded-md bg-paper-deep/50 px-4 py-3">
          <Checkbox
            checked={shown.helpRequested}
            onChange={(checked) => send({ stepsDone: shown.stepsDone, helpRequested: checked })}
          >
            <span className="font-semibold">Ask SodaPop to help with this</span>
            <span className="mt-0.5 block text-ink-soft">
              Someone from SodaPop will email you to go through the forms and what to send. You still apply yourself, and
              the {guide.id === "hisa" ? "authority" : "commission"} decides.
            </span>
          </Checkbox>
        </div>
      )}
      <ErrorNotice error={save.error} className="mt-3" />
    </div>
  );
}

function StopTracking({ guide, licence }: { guide: LicensingGuide; licence: OwnerLicenceDto }) {
  const [open, setOpen] = useState(false);
  const remove = useSave(() => api.delete(`/licences/${guide.id}`));
  const checked = licence.status === "verified" && licence.current;
  const close = () => {
    setOpen(false);
    remove.reset();
  };
  return (
    <>
      <button type="button" className="cursor-pointer text-sm font-semibold text-ink-faint underline-offset-2 hover:text-cherry-deep hover:underline" onClick={() => setOpen(true)}>
        Stop keeping track of this
      </button>
      <ConfirmDialog
        open={open}
        title={`Stop keeping track of ${guide.short}?`}
        confirmLabel="Stop keeping track"
        danger={checked}
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => remove.mutate(undefined, { onSuccess: close })}
        onClose={close}
      >
        <p>Your ticked steps{licence.licenceNumber ? " and the number you gave" : ""} are removed from SodaPop.</p>
        {checked && (
          <p>
            Your licence stops counting towards a higher limit. Shares you already hold stay yours, but you cannot reserve
            more than the usual limit until SodaPop checks a licence again.
          </p>
        )}
        <p>This does not affect the licence itself. Only the {guide.authority} can change that.</p>
      </ConfirmDialog>
    </>
  );
}

function GuideCard({
  guide,
  licence,
  signedIn,
  neededHere,
}: {
  guide: LicensingGuide;
  licence: OwnerLicenceDto | undefined;
  signedIn: boolean;
  neededHere: boolean;
}) {
  const location = useLocation();
  const holds = licence?.status === "verified" && licence.current;
  const headingId = `licence-${guide.id}`;

  return (
    <section aria-labelledby={headingId} className={cx("sheet scroll-mt-24 overflow-hidden", neededHere && "ring-2 ring-turf/40")} id={guide.id}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b border-rule px-5 py-4 sm:px-7">
        <div className="min-w-0">
          <p className="eyebrow text-cherry">{guide.place}</p>
          <h2 id={headingId} className="mt-1 text-2xl leading-tight font-semibold">
            {guide.credential}
          </h2>
          <p className="mt-0.5 text-sm text-ink-faint">{guide.authority}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {neededHere && !holds && <Badge tone="ink">Needed for this horse</Badge>}
          {licence && <LicenceBadge licence={licence} />}
        </div>
      </header>

      <div className="space-y-7 px-5 py-6 sm:px-7">
        <dl className="grid gap-x-8 gap-y-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="font-semibold">Who needs one</dt>
            <dd className="mt-1 leading-relaxed text-ink-soft">{guide.whoNeedsOne}</dd>
          </div>
          <div>
            <dt className="font-semibold">What it costs</dt>
            <dd className="mt-1 leading-relaxed text-ink-soft">{guide.fee ?? "The authority's pages give no fee for this."}</dd>
          </div>
        </dl>

        {holds ? (
          <details>
            <summary className="cursor-pointer text-sm font-semibold text-turf">See the steps again</summary>
            <div className="mt-4">
              <Steps guide={guide} licence={licence} signedIn={signedIn} />
            </div>
          </details>
        ) : (
          <div>
            <h3 className="text-lg font-semibold">How to get it</h3>
            {!signedIn && (
              <p className="mt-1 text-sm text-ink-faint">
                <Link to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} className={LINK}>
                  Sign in
                </Link>{" "}
                to tick off steps as you go and ask SodaPop for help.
              </p>
            )}
            <div className="mt-4">
              <Steps guide={guide} licence={licence} signedIn={signedIn} />
            </div>
          </div>
        )}

        <p className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <ExternalAnchor href={guide.applyUrl}>Apply on the {guide.id === "hisa" ? "HISA" : "commission's"} website</ExternalAnchor>
          {guide.contact && (
            <span className="text-ink-soft">
              Questions for the authority: <ContactLine contact={guide.contact} />
            </span>
          )}
        </p>

        {signedIn && (
          <div className="border-t border-dashed border-rule pt-6">
            <h3 className="text-lg font-semibold">{holds ? "Your licence" : "Once you have it"}</h3>
            <div className="mt-3">
              <NumberStatus key={licence?.status ?? "none"} guide={guide} licence={licence} />
            </div>
          </div>
        )}
      </div>

      <footer className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-t border-rule bg-paper/60 px-5 py-4 sm:px-7">
        <div className="min-w-0">
          <p className="text-xs text-ink-faint">
            From the authority's own pages, read on {formatDate(guide.checkedOn)}. If they say something different now, they
            are right.
          </p>
          <SourceList sources={guide.sources} className="mt-1.5 text-xs" />
        </div>
        {licence && <StopTracking guide={guide} licence={licence} />}
      </footer>
    </section>
  );
}

// --- the page ----------------------------------------------------------------------------

export function Licences() {
  useTitle("Owner's licences");
  const { ready, user } = useSession();
  const [params] = useSearchParams();
  const slug = params.get("for");

  const mine = useQuery({
    queryKey: ["licences"],
    queryFn: () => api.get<{ licences: OwnerLicenceDto[] }>("/licences"),
    enabled: Boolean(user),
  });
  // A listing the member came from. If it cannot be read (an invitation, say), the page simply shows every guide.
  const horse = useQuery({
    queryKey: ["offering", slug, null],
    queryFn: () => api.get<OfferingDetailDto>(`/offerings/${slug}`),
    enabled: Boolean(slug),
    retry: false,
  });

  if (!ready || (user && mine.isPending) || (slug && horse.isPending)) return <PageLoading />;

  const licences = new Map((mine.data?.licences ?? []).map((licence) => [licence.authority, licence]));
  const offering = horse.data ?? null;
  const needed = offering ? licencesNeededFor(offering.terms.jurisdiction, offering.horse.breed) : null;
  const neededSet = new Set(needed ?? []);
  // The licences this horse needs come first, then the ones the member is working on, then the rest.
  const rank = (id: LicensingAuthorityId) => (neededSet.has(id) ? 0 : licences.has(id) ? 1 : 2);
  const order = [...LICENSING_AUTHORITY_IDS].sort((a, b) => rank(a) - rank(b));

  return (
    <Page narrow>
      <PageHeader eyebrow="Owner's licences" title="Getting licensed to own more of a horse">
        <p>
          Racing commissions license owners, so they know who owns every horse that runs. Where the line sits depends on
          the state: more than 5% of a horse in Kentucky, 5% or more for HISA registration, 10% or more in Florida, and in
          New York every owner of a horse with 35 owners or fewer.
        </p>
        <p className="mt-3">
          Each listing on SodaPop limits how many shares one member can hold, so nobody crosses that line without a
          licence. Where a stable allows it, a member whose licences SodaPop has checked can hold more.
        </p>
      </PageHeader>

      {offering && <ForHorse offering={offering} needed={needed} />}

      <div className="mb-10 grid gap-5 rounded-lg border border-rule bg-paper-deep/40 p-5 text-sm leading-relaxed sm:grid-cols-2 sm:p-6">
        <div>
          <p className="font-semibold">What SodaPop does</p>
          <p className="mt-1 text-ink-soft">
            Shows the steps for each licence, keeps track of where you are, answers questions about the forms, and checks
            your licence number with the authority once you have it.
          </p>
        </div>
        <div>
          <p className="font-semibold">What only the authority can do</p>
          <p className="mt-1 text-ink-soft">
            Grant the licence. Each one runs its own background check, and most take fingerprints. SodaPop cannot apply
            for you, pay the fee or speed up a decision.
          </p>
        </div>
      </div>

      {!user && (
        <Notice className="mb-10" title="Keep track as you go">
          <p>
            Members can tick off each step, ask SodaPop for help and send their licence number for checking.{" "}
            <Link to={`/login?next=${encodeURIComponent(`/licences${slug ? `?for=${slug}` : ""}`)}`} className={LINK}>
              Sign in
            </Link>{" "}
            or{" "}
            <Link to="/register" className={LINK}>
              create an account
            </Link>
            .
          </p>
        </Notice>
      )}
      <ErrorNotice error={mine.error} className="mb-10" />

      <div className="space-y-10">
        {order.map((id) => (
          <GuideCard key={id} guide={LICENSING_GUIDES[id]} licence={licences.get(id)} signedIn={Boolean(user)} neededHere={neededSet.has(id)} />
        ))}
      </div>

      <p className="mt-12 text-sm leading-relaxed text-ink-faint">
        Racing somewhere not listed here? Every state that holds races licenses owners in its own way. Ask the stable, or
        write to SodaPop, and we will find the right form. Nothing on this page is legal advice.
      </p>
      <p className="mt-6">
        <LinkButton to="/horses" variant="secondary">
          See the horses
        </LinkButton>
      </p>
    </Page>
  );
}
