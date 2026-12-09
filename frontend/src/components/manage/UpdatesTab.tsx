/**
 * News from the stable: how the horse is training, where it is entered, what
 * the vet said. News goes to everyone at the same moment, on the horse's page
 * and the news board; only a note for owners stays with the owners.
 */

import { useState } from "react";
import { Globe, Lock } from "lucide-react";
import { canBeOwnersOnly, UPDATE_KINDS, updateInputSchema, type UpdateInput, type UpdateKind } from "@sodapop/shared";
import { api, fieldErrors } from "../../lib/api.ts";
import { count, formatDateTime } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { Badge, Button, optionsFrom, SelectField, TextAreaField, TextField } from "../ui.tsx";
import { check, ConfirmDialog, Panel, useFormErrors, type TabProps } from "./shared.tsx";

type Visibility = UpdateInput["visibility"];

export function UpdatesTab({ data, notify }: TabProps) {
  const { offering, holders } = data;
  const [kind, setKind] = useState<UpdateKind>("training");
  // The kind decides who reads it: news about the horse is for everyone.
  const visibility: Visibility = canBeOwnersOnly(kind) ? "owners" : "public";
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [ready, setReady] = useState<UpdateInput | null>(null);
  const save = useSave((input: UpdateInput) => api.post<{ id: string }>(`/manage/offerings/${offering.id}/updates`, input));
  const { errors, setErrors, edit } = useFormErrors();

  const ended = offering.status === "wound_up";
  const owners = holders.filter((holder) => !holder.isStable).length;
  const audience = owners === 1 ? "the one member who owns shares" : `the ${count(owners)} members who own shares`;
  // Members own their shares once their payment is confirmed, even before the offering closes.
  const nobodyYet = owners === 0;
  // A listing by invitation stays off the public news board.
  const invited = offering.compliance.audience === "invited";
  const where = invited ? "the horse's page" : "the horse's page and the news board";
  const everyone = invited ? "everyone who has your invitation link" : "everyone";
  const shown = { ...errors, ...fieldErrors(save.error) };

  function review() {
    const checked = check(updateInputSchema, { kind, title, body, visibility });
    if (checked.fields) {
      setErrors(checked.fields);
      return;
    }
    setErrors({});
    save.reset();
    setReady(checked.value);
  }

  function post(input: UpdateInput) {
    save.mutate(input, {
      onSuccess: () => {
        setReady(null);
        setTitle("");
        setBody("");
        notify(input.visibility === "public" ? `Update posted on ${where}.` : "Note posted for the owners.");
      },
    });
  }

  return (
    <div className="space-y-10">
      <Panel
        title="Updates"
        intro={
          ended
            ? "The partnership has ended, but you can still leave a last word for the owners."
            : "Tell people how the horse is doing: a work, an entry, a vet visit, a change of plan. Regular news, good or bad, is most of what owners want from a stable."
        }
      >
        <form
          className="sheet p-5 sm:p-6"
          onSubmit={(event) => {
            event.preventDefault();
            review();
          }}
          noValidate
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField label="Kind of news" value={kind} onChange={edit(setKind, "kind")} options={optionsFrom(UPDATE_KINDS)} error={shown.kind} />
            <div>
              <p className="mb-1.5 text-sm font-semibold">Who can read it</p>
              <p className="flex min-h-11 items-center gap-2 rounded-md border border-rule bg-paper px-3 font-semibold">
                {visibility === "public" ? (
                  <>
                    <Globe className="size-4 text-turf" aria-hidden /> Everyone
                  </>
                ) : (
                  <>
                    <Lock className="size-4 text-ink-soft" aria-hidden /> Owners only
                  </>
                )}
              </p>
              <p className="mt-1.5 text-sm leading-snug text-ink-faint">
                {visibility === "public"
                  ? `Shown on ${where}, to ${everyone} at the same moment.`
                  : nobodyYet
                    ? "Nobody has paid for shares yet, so for now only you will see it."
                    : `Shown to ${audience}, and to you.`}
              </p>
            </div>
            <p className="text-sm leading-relaxed text-ink-soft sm:col-span-2">
              News about the horse, good or bad, goes to everyone at once, so owners and everyone else learn it together. Only a note
              for owners, such as a visit to the farm or a meeting, is kept to the owners. Choose &ldquo;{UPDATE_KINDS.owners_note}&rdquo;
              for that.
            </p>
            <TextField
              label="Headline"
              value={title}
              onChange={edit(setTitle, "title")}
              maxLength={140}
              error={shown.title}
              className="sm:col-span-2"
              placeholder="Worked five furlongs in 1:01 this morning"
            />
            <TextAreaField
              label="The update"
              value={body}
              onChange={edit(setBody, "body")}
              rows={6}
              maxLength={6000}
              error={shown.body}
              className="sm:col-span-2"
              hint="Plain text. Leave an empty line between paragraphs."
            />
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-ink-faint">An update cannot be edited or deleted once it is posted.</p>
            <Button type="submit">Post the update</Button>
          </div>
        </form>
      </Panel>

      <section>
        <h2 className="text-2xl leading-tight font-semibold">Posted so far</h2>
        {offering.updates.length === 0 ? (
          <p className="mt-3 text-ink-soft">Nothing has been posted yet.</p>
        ) : (
          <ol className="mt-5 space-y-7">
            {offering.updates.map((update) => (
              <li key={update.id} className="border-l-2 border-rule pl-5">
                <div className="flex flex-wrap items-center gap-2 text-sm text-ink-faint">
                  <Badge tone={update.kind === "race_result" ? "gold" : "neutral"}>{UPDATE_KINDS[update.kind]}</Badge>
                  <time dateTime={update.createdAt}>{formatDateTime(update.createdAt)}</time>
                  <span>· {update.authorName}</span>
                  {update.visibility === "owners" && (
                    <span className="inline-flex items-center gap-1">
                      <Lock className="size-3.5" aria-hidden /> owners only
                    </span>
                  )}
                </div>
                <h3 className="mt-2 text-xl font-semibold">{update.title}</h3>
                <p className="prose-plain mt-1.5 max-w-2xl">{update.body}</p>
              </li>
            ))}
          </ol>
        )}
      </section>

      {ready && (
        <ConfirmDialog
          open
          onClose={() => setReady(null)}
          title="Post this update?"
          confirmLabel="Post it"
          backLabel="Keep editing"
          busy={save.isPending}
          error={save.error}
          onConfirm={() => post(ready)}
        >
          <div className="rounded-md bg-paper px-4 py-3">
            <p className="font-semibold text-ink">{ready.title}</p>
            <p className="prose-plain mt-1 line-clamp-4 text-sm">{ready.body}</p>
          </div>
          <p>
            {ready.visibility === "public"
              ? `It goes on ${where}, where ${everyone} can read it.`
              : nobodyYet
                ? "It is kept for owners only. Nobody has paid for shares yet, so only you will see it until someone does."
                : `It goes to ${audience}. Nobody else can read it.`}
          </p>
          <p>Once posted it cannot be edited or deleted. To correct something, post another update.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
