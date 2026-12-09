/**
 * The horse's paperwork: registration papers, vet exams, the agreement
 * between owners.
 */

import { useState } from "react";
import { FileText, Lock, Trash2 } from "lucide-react";
import { DOCUMENT_KINDS, documentInputSchema, type DocumentDto, type DocumentInput, type DocumentKind } from "@sodapop/shared";
import { api, fieldErrors } from "../../lib/api.ts";
import { count, formatDate } from "../../lib/format.ts";
import { useSave, useSession } from "../../lib/session.tsx";
import { UploadField } from "../Upload.tsx";
import { Button, EmptyState, ErrorNotice, Notice, optionsFrom, Segmented, SelectField, TextField } from "../ui.tsx";
import { check, ConfirmDialog, Panel, useFormErrors, type TabProps } from "./shared.tsx";

const MAX_DOCUMENTS = 40;

type Visibility = DocumentInput["visibility"];
type Source = "upload" | "link";

export function DocumentsTab({ data, notify }: TabProps) {
  const { offering } = data;
  const { user } = useSession();
  const { status, documents } = offering;

  // The stable can take a document off a listing only before members could have relied on it.
  const isAdmin = user?.role === "admin";
  const removable = isAdmin || status === "draft" || status === "changes_requested";
  const canAdd = status !== "wound_up" && status !== "withdrawn";
  const full = documents.length >= MAX_DOCUMENTS;
  const beforeLive = status === "draft" || status === "changes_requested" || status === "in_review";

  const [kind, setKind] = useState<DocumentKind>("registration");
  const [title, setTitle] = useState("");
  const [source, setSource] = useState<Source>("upload");
  const [uploaded, setUploaded] = useState<string | null>(null);
  const [link, setLink] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("public");
  const { errors, setErrors, edit } = useFormErrors();
  const [ready, setReady] = useState<DocumentInput | null>(null);
  const [removing, setRemoving] = useState<DocumentDto | null>(null);

  const add = useSave((input: DocumentInput) => api.post<{ id: string }>(`/manage/offerings/${offering.id}/documents`, input));
  const remove = useSave((id: string) => api.delete(`/manage/documents/${id}`));
  const shown = { ...errors, ...fieldErrors(add.error) };

  function send(input: DocumentInput) {
    add.mutate(input, {
      onSuccess: () => {
        setReady(null);
        setTitle("");
        setUploaded(null);
        setLink("");
        notify(`"${input.title}" added to the documents.`);
      },
    });
  }

  function submit() {
    const url = source === "upload" ? uploaded : link.trim();
    if (!url) {
      setErrors({ url: source === "upload" ? "Choose a file to attach" : "Paste the link to the file" });
      return;
    }
    const checked = check(documentInputSchema, { kind, title, url, visibility });
    if (checked.fields) {
      setErrors(checked.fields);
      return;
    }
    setErrors({});
    add.reset();
    // Where the stable could not take it down again, ask first.
    if (removable) send(checked.value);
    else setReady(checked.value);
  }

  return (
    <div className="space-y-10">
      <Panel
        title="Documents"
        intro="The paperwork behind the horse: registration papers, the vet's examination, insurance, the agreement between the owners. Members read these before they buy, and owners keep access to them."
      >
        {documents.length === 0 ? (
          <EmptyState title="No documents yet">
            {canAdd ? "Add the registration papers and the agreement between owners first. Those are what members look for." : "No documents were added to this listing."}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-rule-soft border-y border-rule-soft">
            {documents.map((document) => (
              <li key={document.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
                <div className="min-w-0">
                  <p className="font-semibold">{document.title}</p>
                  <p className="text-sm text-ink-faint">
                    {DOCUMENT_KINDS[document.kind]} · added {formatDate(document.createdAt)} ·{" "}
                    {document.visibility === "owners" ? (
                      <span className="whitespace-nowrap">
                        <Lock className="mb-0.5 inline size-3.5" aria-hidden /> owners only
                      </span>
                    ) : (
                      <span className="whitespace-nowrap">anyone can open it</span>
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href={document.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold text-turf hover:bg-turf-soft"
                    aria-label={`Open ${document.title}`}
                  >
                    <FileText className="size-4" aria-hidden /> Open
                  </a>
                  {removable && (
                    <Button size="sm" variant="danger" onClick={() => setRemoving(document)} aria-label={`Delete ${document.title}`}>
                      <Trash2 className="size-4" aria-hidden /> Delete
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {!removable && documents.length > 0 && (
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink-faint">
            Once a listing has been sent to SodaPop, its documents stay on the record so that members can rely on them. To replace one, add the
            corrected version. If something has to come down, ask SodaPop.
          </p>
        )}
      </Panel>

      {canAdd &&
        (full ? (
          <Notice tone="info">This listing has {count(MAX_DOCUMENTS)} documents, which is the most a listing can hold.</Notice>
        ) : (
          <section>
            <h2 className="text-2xl leading-tight font-semibold">Add a document</h2>
            <form
              className="sheet mt-4 p-5 sm:p-6"
              onSubmit={(event) => {
                event.preventDefault();
                submit();
              }}
              noValidate
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField label="What it is" value={kind} onChange={edit(setKind, "kind")} options={optionsFrom(DOCUMENT_KINDS)} error={shown.kind} />
                <TextField
                  label="Title"
                  value={title}
                  onChange={edit(setTitle, "title")}
                  maxLength={120}
                  error={shown.title}
                  placeholder="Jockey Club registration certificate"
                />
                <div className="sm:col-span-2">
                  <Segmented
                    label="Where the file is"
                    value={source}
                    onChange={(next) => {
                      setSource(next);
                      setErrors({});
                    }}
                    options={[
                      { value: "upload", label: "Upload a file" },
                      { value: "link", label: "Link to a file" },
                    ]}
                  />
                  {source === "upload" ? (
                    <UploadField label="File" value={uploaded} onChange={edit(setUploaded, "url")} accept="any" error={shown.url} className="mt-3" />
                  ) : (
                    <TextField
                      label="Link"
                      value={link}
                      onChange={edit(setLink, "url")}
                      maxLength={500}
                      error={shown.url}
                      className="mt-3"
                      placeholder="https://"
                      inputMode="url"
                      hint="An address starting with https:// that anyone allowed to read the document can open."
                    />
                  )}
                </div>
                <div className="sm:col-span-2">
                  <p className="mb-1.5 text-sm font-semibold">Who can open it</p>
                  <Segmented
                    label="Who can open it"
                    value={visibility}
                    onChange={setVisibility}
                    options={[
                      { value: "public", label: "Everyone" },
                      { value: "owners", label: "Owners only" },
                    ]}
                  />
                  <p className="mt-1.5 text-sm leading-snug text-ink-faint">
                    {visibility === "public"
                      ? beforeLive
                        ? "Listed on the horse's public page once the listing is live."
                        : "Listed on the horse's public page."
                      : "Listed only for people who own shares, and for you and SodaPop."}
                  </p>
                </div>
              </div>
              <ErrorNotice error={add.error} className="mt-4" />
              <div className="mt-5 flex justify-end">
                <Button type="submit" busy={add.isPending && !ready}>
                  Add the document
                </Button>
              </div>
            </form>
          </section>
        ))}

      {ready && (
        <ConfirmDialog
          open
          onClose={() => setReady(null)}
          title="Add this document?"
          confirmLabel="Add it"
          busy={add.isPending}
          error={add.error}
          onConfirm={() => send(ready)}
        >
          <div className="rounded-md bg-paper px-4 py-3">
            <p className="font-semibold text-ink">{ready.title}</p>
            <p className="text-sm">
              {DOCUMENT_KINDS[ready.kind]} · {ready.visibility === "public" ? "anyone can open it" : "owners only"}
            </p>
          </div>
          <p>
            This listing has already been sent to SodaPop, so once the document is added you cannot delete it yourself. Check that it is the
            right file and that it shows nothing private, such as a home address or bank details.
          </p>
        </ConfirmDialog>
      )}

      {removing && (
        <ConfirmDialog
          open
          onClose={() => {
            setRemoving(null);
            remove.reset();
          }}
          title="Delete this document?"
          confirmLabel="Delete it"
          backLabel="Keep it"
          danger
          busy={remove.isPending}
          error={remove.error}
          onConfirm={() =>
            remove.mutate(removing.id, {
              onSuccess: () => {
                setRemoving(null);
                notify(`"${removing.title}" deleted.`);
              },
            })
          }
        >
          <p>
            <span className="font-semibold text-ink">{removing.title}</span> comes off the listing straight away
            {isAdmin && !beforeLive ? ", for members and owners as well" : ""}. This cannot be undone, but you can add the document again.
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}
