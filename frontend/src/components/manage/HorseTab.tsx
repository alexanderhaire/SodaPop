/**
 * The facts about the horse that change from month to month: what it is
 * doing, who trains it, where it is stabled, and its photograph.
 */

import { useState } from "react";
import { HORSE_STATUSES, horseCareInputSchema, type HorseCareInput } from "@sodapop/shared";
import { api, fieldErrors } from "../../lib/api.ts";
import { describeHorse } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { UploadField } from "../Upload.tsx";
import { Button, ErrorNotice, SelectField, TextField } from "../ui.tsx";
import { check, Panel, useFormErrors, type TabProps } from "./shared.tsx";

type CareStatus = HorseCareInput["status"];

const STATUS_HINTS: Record<CareStatus, string> = {
  unraced: "Has not started in a race yet.",
  in_training: "In work with the trainer, getting ready to run.",
  racing: "Fit and being entered in races.",
  layup: "Resting or recovering away from the track. Lay-up is the word for time off at a farm.",
};

const STATUS_OPTIONS = (Object.keys(STATUS_HINTS) as CareStatus[]).map((value) => ({ value, label: HORSE_STATUSES[value] }));

export function HorseTab({ data, notify }: TabProps) {
  const { offering } = data;
  const { horse } = offering;
  const current: CareStatus = horse.status in STATUS_HINTS ? (horse.status as CareStatus) : "in_training";

  const [status, setStatus] = useState<CareStatus>(current);
  const [trainerName, setTrainerName] = useState(horse.trainerName);
  const [trainerBase, setTrainerBase] = useState(horse.trainerBase);
  const [photoUrl, setPhotoUrl] = useState<string | null>(horse.photoUrl);
  const save = useSave((input: HorseCareInput) => api.patch(`/manage/offerings/${offering.id}/horse`, input));
  const { errors, setErrors, edit } = useFormErrors(save);

  const shown = { ...errors, ...fieldErrors(save.error) };
  const changed = status !== horse.status || trainerName !== horse.trainerName || trainerBase !== horse.trainerBase || photoUrl !== horse.photoUrl;

  function submit() {
    const checked = check(horseCareInputSchema, { status, trainerName, trainerBase, photoUrl });
    if (checked.fields) {
      setErrors(checked.fields);
      return;
    }
    setErrors({});
    save.mutate(checked.value, { onSuccess: () => notify(`${horse.name}'s details are saved.`) });
  }

  return (
    <Panel
      title="The horse"
      intro={`Keep these current as things change. They show on ${horse.name}'s public page as soon as you save. The name, breeding and registration were fixed when the listing was approved.`}
    >
      <form
        className="sheet max-w-3xl p-5 sm:p-6"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        noValidate
      >
        <p className="text-sm text-ink-faint">
          <span className="font-semibold text-ink">{horse.name}</span> · <span>{describeHorse(horse)}</span>
          {horse.sire && horse.dam ? ` · by ${horse.sire} out of ${horse.dam}` : ""}
        </p>
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <SelectField
            label="What the horse is doing"
            value={status}
            onChange={edit(setStatus, "status")}
            options={STATUS_OPTIONS}
            error={shown.status}
            hint={STATUS_HINTS[status]}
            className="sm:col-span-2 sm:max-w-sm"
          />
          <TextField label="Trainer" value={trainerName} onChange={edit(setTrainerName, "trainerName")} maxLength={80} error={shown.trainerName} />
          <TextField
            label="Where the horse is stabled"
            value={trainerBase}
            onChange={edit(setTrainerBase, "trainerBase")}
            maxLength={120}
            error={shown.trainerBase}
            placeholder="Oaklawn Park, Hot Springs, Arkansas"
          />
          <UploadField
            label="Photograph"
            optional
            value={photoUrl}
            onChange={edit(setPhotoUrl, "photoUrl")}
            accept="image"
            error={shown.photoUrl}
            className="sm:col-span-2"
            hint="JPEG, PNG or WebP, up to 10 MB. Without one, the page shows the stable's racing colours."
          />
        </div>
        <ErrorNotice error={save.error} className="mt-4" />
        <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
          {!changed && <p className="text-sm text-ink-faint">Nothing has changed.</p>}
          <Button type="submit" busy={save.isPending} disabled={!changed}>
            Save changes
          </Button>
        </div>
      </form>
    </Panel>
  );
}
