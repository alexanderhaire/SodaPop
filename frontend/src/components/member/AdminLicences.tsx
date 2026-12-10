/**
 * Owner's licences on the review desk. Staff check each licence number with
 * the authority that issued it, then mark it as checked or say what is wrong,
 * and see which members asked for help with an application.
 */

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { LICENSING_GUIDES, licenceDecisionSchema, type LicenceDecisionInput, type LicenceReviewDto } from "@sodapop/shared";
import { api } from "../../lib/api.ts";
import { formatDate, plural } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { Badge, Button, EmptyState, ErrorNotice, PageLoading, Segmented, TextAreaField } from "../ui.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { check } from "./forms.ts";
import { LicenceBadge } from "./status.tsx";

type Filter = "todo" | "all";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "todo", label: "To do" },
  { value: "all", label: "Everyone" },
];

/** A number to check, or a member who asked for help and is not licensed yet. */
const isToDo = (licence: LicenceReviewDto) =>
  licence.status === "submitted" || (licence.helpRequested && licence.status !== "verified");

const firstName = (name: string) => name.split(" ")[0] || name;

function LicenceRow({ licence, onDecide }: { licence: LicenceReviewDto; onDecide: (decision: LicenceDecisionInput["decision"]) => void }) {
  const guide = LICENSING_GUIDES[licence.authority];
  const stepsDone = licence.stepsDone.length;
  const subject = encodeURIComponent(`Your ${guide.credential.toLowerCase()} application (${guide.place})`);

  return (
    <li className="sheet p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="text-xl leading-tight font-semibold">{licence.member.fullName}</h3>
          <p className="mt-0.5 text-sm break-all">
            <a href={`mailto:${licence.member.email}`} className="text-turf hover:underline">
              {licence.member.email}
            </a>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {licence.helpRequested && licence.status !== "verified" && <Badge tone="gold">Asked for help</Badge>}
          <LicenceBadge licence={licence} />
        </div>
      </div>

      <dl className="mt-4 grid gap-x-8 gap-y-3 border-t border-dashed border-rule pt-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-ink-faint">Licence</dt>
          <dd className="mt-0.5 font-semibold">
            {guide.credential}, {guide.place}
          </dd>
          <dd className="text-ink-soft">{guide.authority}</dd>
        </div>
        <div>
          <dt className="text-ink-faint">Number given</dt>
          <dd className="figure mt-0.5 font-semibold">{licence.licenceNumber ?? <span className="font-sans font-normal text-ink-faint">None yet</span>}</dd>
          {licence.licenceNumber && (
            <dd className="text-ink-soft">
              {licence.expiresOn ? `Expires ${formatDate(licence.expiresOn)}` : "No expiry date given"}
              {licence.submittedAt ? ` · sent ${formatDate(licence.submittedAt)}` : ""}
            </dd>
          )}
        </div>
        <div>
          <dt className="text-ink-faint">Steps ticked off</dt>
          <dd className="mt-0.5">
            {stepsDone} of {guide.steps.length}
            {stepsDone > 0 && (
              <span className="text-ink-soft">
                {" "}
                ({guide.steps
                  .filter((step) => licence.stepsDone.includes(step.key))
                  .map((step) => step.title.toLowerCase())
                  .join("; ")})
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-ink-faint">Confirming the number</dt>
          <dd className="mt-0.5">
            {guide.lookup ? (
              <a href={guide.lookup.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-baseline gap-1 font-semibold text-turf hover:underline">
                {guide.lookup.label}
                <ExternalLink className="size-3.5 self-center" aria-hidden />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            ) : (
              <span className="text-ink-soft">
                No public lookup. Ask the authority{guide.contact ? `: ${guide.contact}` : "."}
              </span>
            )}
          </dd>
        </div>
      </dl>

      {licence.reviewNote && (
        <p className="mt-3 text-sm text-ink-soft">
          {licence.status === "rejected" ? "Not accepted" : "Checked"}
          {licence.reviewedAt ? ` on ${formatDate(licence.reviewedAt)}` : ""}: {licence.reviewNote}
        </p>
      )}
      {licence.status === "verified" && !licence.reviewNote && licence.reviewedAt && (
        <p className="mt-3 text-sm text-ink-soft">Checked on {formatDate(licence.reviewedAt)}.</p>
      )}

      {isToDo(licence) && (
        <div className="mt-4 flex flex-wrap gap-3 border-t border-dashed border-rule pt-4">
          {licence.status === "submitted" && (
            <>
              <Button onClick={() => onDecide("verify")}>Mark as checked</Button>
              <Button variant="secondary" onClick={() => onDecide("reject")}>
                Not accepted
              </Button>
            </>
          )}
          {licence.helpRequested && (
            <a
              href={`mailto:${licence.member.email}?subject=${subject}`}
              className="inline-flex items-center text-sm font-semibold text-turf hover:underline"
            >
              Email {firstName(licence.member.fullName)} to help
            </a>
          )}
        </div>
      )}
    </li>
  );
}

export function LicencesPanel() {
  const query = useQuery({
    queryKey: ["admin", "licences"],
    queryFn: () => api.get<{ licences: LicenceReviewDto[] }>("/admin/licences"),
  });
  const [filter, setFilter] = useState<Filter>("todo");
  const [deciding, setDeciding] = useState<{ licence: LicenceReviewDto; decision: LicenceDecisionInput["decision"] } | null>(null);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | undefined>();
  const decide = useSave((input: { id: string } & LicenceDecisionInput) =>
    api.post(`/admin/licences/${input.id}/decision`, {
      decision: input.decision,
      note: input.note,
      licenceNumber: input.licenceNumber,
      expiresOn: input.expiresOn,
    }),
  );

  if (query.isPending) return <PageLoading />;
  if (!query.data) return <ErrorNotice error={query.error} />;

  const all = query.data.licences;
  const todo = all.filter(isToDo);
  const shown = filter === "todo" ? todo : all;

  const close = () => {
    setDeciding(null);
    setNote("");
    setNoteError(undefined);
    decide.reset();
  };
  const confirm = () => {
    if (!deciding) return;
    const checked = check(licenceDecisionSchema, {
      decision: deciding.decision,
      note,
      licenceNumber: deciding.licence.licenceNumber,
      expiresOn: deciding.licence.expiresOn,
    });
    if (!checked.ok) {
      setNoteError(checked.fields.note);
      return;
    }
    decide.mutate({ id: deciding.licence.id, ...checked.data }, { onSuccess: close });
  };

  const guide = deciding ? LICENSING_GUIDES[deciding.licence.authority] : null;
  const name = deciding ? firstName(deciding.licence.member.fullName) : "";

  return (
    <div>
      <p className="max-w-3xl leading-relaxed text-ink-soft">
        Members send the number of each licence they hold. Confirm it with the authority before marking it as checked: a
        checked licence lets a member hold more shares in a horse that needs it, where the stable allows more. A licence
        stops counting on its expiry date.
      </p>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <Segmented label="Show" value={filter} onChange={setFilter} options={FILTERS} size="sm" />
        <p className="text-sm text-ink-faint">
          {plural(todo.length, "licence")} to deal with · {plural(all.length, "licence")} in all
        </p>
      </div>

      {shown.length === 0 ? (
        <div className="mt-6">
          <EmptyState title={filter === "todo" ? "Nothing to check" : "No licences yet"}>
            <p>
              {filter === "todo"
                ? "A licence appears here when a member sends its number, or asks for help with an application."
                : "A licence appears here once a member starts keeping track of one on the licence page."}
            </p>
          </EmptyState>
        </div>
      ) : (
        <ul className="mt-6 space-y-4">
          {shown.map((licence) => (
            <LicenceRow key={licence.id} licence={licence} onDecide={(decision) => setDeciding({ licence, decision })} />
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={deciding !== null}
        title={
          deciding?.decision === "verify"
            ? `Mark ${name}'s licence as checked?`
            : `Tell ${name} why the licence was not accepted`
        }
        confirmLabel={deciding?.decision === "verify" ? "Mark as checked" : "Send"}
        danger={deciding?.decision === "reject"}
        busy={decide.isPending}
        error={noteError ? undefined : decide.error}
        onConfirm={confirm}
        onClose={close}
      >
        {deciding && guide && (
          <>
            {deciding.decision === "verify" ? (
              <>
                <p>
                  Do this only once the {guide.authority} has confirmed licence{" "}
                  <strong className="figure">{deciding.licence.licenceNumber}</strong> belongs to{" "}
                  {deciding.licence.member.fullName}
                  {deciding.licence.expiresOn ? ` and runs to ${formatDate(deciding.licence.expiresOn)}` : ""}.
                </p>
                <p>
                  {name} can then hold more shares in horses that need it, where the stable allows more, until the
                  licence expires.
                </p>
              </>
            ) : (
              <p>
                {name} sees this note beside the licence and can correct the number and send it again. Nothing else
                changes.
              </p>
            )}
            <TextAreaField
              label={deciding.decision === "verify" ? "Note for the record" : "What is wrong"}
              optional={deciding.decision === "verify"}
              value={note}
              error={noteError}
              rows={3}
              maxLength={500}
              hint={
                deciding.decision === "verify"
                  ? "How you confirmed it. The member sees this too."
                  : "The member sees this exactly as you write it."
              }
              onChange={(value) => {
                setNote(value);
                setNoteError(undefined);
              }}
            />
          </>
        )}
      </ConfirmDialog>
    </div>
  );
}
