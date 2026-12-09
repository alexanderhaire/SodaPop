/**
 * Creating a stable, or changing one. A stable is the name horses are listed
 * under, and its colours are what the site shows for a horse without a photo.
 */

import { useRef, useState, type FormEvent } from "react";
import { silksFromSeed, stableInputSchema, type Silks, type StableDto, type StableInput } from "@sodapop/shared";
import { api, fieldErrors } from "../../lib/api.ts";
import { useSave } from "../../lib/session.tsx";
import { Button, ErrorNotice, Notice, TextAreaField, TextField } from "../ui.tsx";
import { SilksDesigner } from "./SilksDesigner.tsx";
import { issuesByPath } from "./validation.ts";

export function StableForm({
  stable,
  seed,
  onDone,
  onCancel,
}: {
  /** The stable being changed. Leave out to create one. */
  stable?: StableDto;
  /** Seeds the first set of colours, so a new stable does not start blank. */
  seed?: string;
  /** Called with the saved stable. Leave out when the page around the form changes by itself once it is saved. */
  onDone?: (stable: StableDto) => void;
  onCancel?: () => void;
}) {
  const [name, setName] = useState(stable?.name ?? "");
  const [location, setLocation] = useState(stable?.location ?? "");
  const [about, setAbout] = useState(stable?.about ?? "");
  const [licenseInfo, setLicenseInfo] = useState(stable?.licenseInfo ?? "");
  const [silks, setSilks] = useState<Silks>(() => stable?.silks ?? silksFromSeed(seed ?? "sodapop"));
  // Problems are only pointed out once the form has been sent, and from then on as each one is fixed.
  const [attempted, setAttempted] = useState(false);
  const [serverProblems, setServerProblems] = useState<Record<string, string>>({});
  const form = useRef<HTMLFormElement>(null);

  const save = useSave((input: StableInput) =>
    stable ? api.put<StableDto>(`/my/stables/${stable.id}`, input) : api.post<StableDto>("/my/stables", input),
  );
  const parsed = stableInputSchema.safeParse({ name, location, about, licenseInfo, silks });
  const errors = { ...serverProblems, ...(attempted && !parsed.success ? issuesByPath(parsed.error.issues) : {}) };

  /** A change to any field answers whatever the server last said about it. */
  function edit<Value>(setter: (value: Value) => void) {
    return (value: Value) => {
      setter(value);
      setServerProblems({});
    };
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    if (!parsed.success) {
      focusFirstProblem();
      return;
    }
    // Waited for here rather than left to the save's own callbacks: those are dropped when saving changes
    // the page around this form first, as creating a first stable does.
    save.mutateAsync(parsed.data).then(
      (saved) => onDone?.(saved),
      (error: unknown) => {
        setServerProblems(fieldErrors(error));
        focusFirstProblem();
      },
    );
  }

  // The button is a long way below the first fields, so take the reader to what needs fixing.
  function focusFirstProblem() {
    window.requestAnimationFrame(() => form.current?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus());
  }

  const identityChange =
    stable?.verificationStatus === "verified" &&
    (name.trim() !== stable.name || (licenseInfo.trim() || null) !== (stable.licenseInfo ?? null));

  return (
    <form ref={form} onSubmit={submit} noValidate className="space-y-6">
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          label="Stable name"
          value={name}
          onChange={edit(setName)}
          error={errors.name}
          hint="The name members will see. Use the name on your racing licence if you have one."
          maxLength={80}
          autoComplete="organization"
          required
        />
        <TextField
          label="Where you are based"
          value={location}
          onChange={edit(setLocation)}
          error={errors.location}
          optional
          hint="Town and state is enough."
          maxLength={120}
        />
      </div>
      <TextAreaField
        label="About the stable"
        value={about}
        onChange={edit(setAbout)}
        error={errors.about}
        optional
        rows={4}
        hint="Who runs it, how long you have been racing, and how you look after your horses."
        maxLength={2000}
      />
      <TextAreaField
        label="Racing licence"
        value={licenseInfo}
        onChange={edit(setLicenseInfo)}
        error={errors.licenseInfo}
        optional
        rows={2}
        hint="The state and number of your owner or trainer licence. SodaPop checks it when verifying the stable. It also appears on your public page, so leave out anything private."
        maxLength={500}
      />

      <div>
        <p className="font-display text-lg font-semibold">Your colours</p>
        <p className="mt-1 mb-4 max-w-prose text-sm leading-relaxed text-ink-soft">
          Silks are the jacket and cap a jockey wears, in the owner's colours. Yours appear beside every horse you list,
          and stand in for a horse that has no photo yet.
        </p>
        <SilksDesigner value={silks} onChange={edit(setSilks)} seed={name} />
      </div>

      {identityChange && (
        <Notice tone="warning">
          Changing the name or the licence details of a verified stable sends it back to SodaPop for another check.
          Horses already listed stay as they are. A new listing cannot open until the check is done.
        </Notice>
      )}
      <ErrorNotice error={Object.keys(fieldErrors(save.error)).length > 0 ? null : save.error} />

      <div className="flex flex-wrap gap-3">
        <Button type="submit" busy={save.isPending}>
          {stable ? "Save changes" : "Create the stable"}
        </Button>
        {onCancel && (
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
