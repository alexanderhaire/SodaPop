/** Step one of the listing form: who the horse is. */

import { BREEDS, HORSE_SEXES, HORSE_STATUSES, type HorseStatus, type StableDto } from "@sodapop/shared";
import { describeHorse, usd0 } from "../../lib/format.ts";
import { HorseArt, StableLine } from "../horse.tsx";
import { MoneyField, NumberField, optionsFrom, SelectField, TextAreaField, TextField } from "../ui.tsx";
import { UploadField } from "../Upload.tsx";
import { priorRecordText, type HorseDraft } from "./listingDraft.ts";
import { FormSection, Pair, StepColumns, type StepProps } from "./StepLayout.tsx";

/** What a horse can be doing when it is first listed. The rest only happen afterwards. */
const LISTABLE_STATUSES: HorseStatus[] = ["unraced", "in_training", "racing", "layup"];

const SEX_OPTIONS = [{ value: "" as const, label: "Choose…" }, ...optionsFrom(HORSE_SEXES)];

export function HorseStep({
  draft,
  setDraft,
  errors,
  stables,
  stableLocked,
}: StepProps & { stables: StableDto[]; stableLocked: boolean }) {
  const { horse } = draft;
  const set = (patch: Partial<HorseDraft>) => setDraft((current) => ({ ...current, horse: { ...current.horse, ...patch } }));
  const stable = stables.find((candidate) => candidate.id === draft.stableId) ?? stables[0];

  const statuses = LISTABLE_STATUSES.includes(horse.status) ? LISTABLE_STATUSES : [...LISTABLE_STATUSES, horse.status];
  const statusOptions = statuses.map((value) => ({ value, label: HORSE_STATUSES[value] }));

  const previewAge = horse.foaledYear !== null && horse.foaledYear > 1900;

  return (
    <StepColumns
      aside={
        stable && (
          <div className="sheet overflow-hidden shadow-sheet">
            <div className="aspect-[4/3]">
              <HorseArt horse={{ name: horse.name || "Your horse", photoUrl: horse.photoUrl }} stable={stable} />
            </div>
            <div className="px-5 py-4">
              <p className="eyebrow text-ink-faint">How it will look</p>
              <p className="mt-1.5 font-display text-2xl leading-tight font-semibold">{horse.name.trim() || "Your horse's name"}</p>
              {previewAge && horse.sex && (
                <p className="mt-1 text-ink-soft first-letter:uppercase">
                  {describeHorse({ foaledYear: horse.foaledYear ?? 0, color: horse.color || null, sex: horse.sex })}
                </p>
              )}
              <p className="mt-3 text-sm">
                {priorRecordText(horse)}
                {(horse.priorStarts ?? 0) > 0 && (
                  <span className="text-ink-faint">
                    {" · "}
                    <span className="figure">{usd0(horse.priorEarningsCents ?? 0)}</span> earned
                  </span>
                )}
              </p>
              <div className="mt-3 border-t border-rule-soft pt-3">
                <StableLine stable={stable} link={false} />
              </div>
            </div>
          </div>
        )
      }
    >
      <FormSection
        title="The horse"
        intro="Use the details on the horse's registration papers. SodaPop checks them against the papers before the listing opens."
      >
        {stables.length > 1 &&
          (stableLocked ? (
            <p className="text-sm text-ink-soft">
              Listed by <strong>{stable?.name}</strong>. A listing cannot be moved to another stable.
            </p>
          ) : (
            <SelectField
              label="Stable"
              value={draft.stableId}
              onChange={(stableId) => setDraft((current) => ({ ...current, stableId }))}
              options={stables.map((candidate) => ({ value: candidate.id, label: candidate.name }))}
              error={errors.stableId}
              hint="The stable this horse is listed under."
            />
          ))}
        <TextField
          label="Registered name"
          value={horse.name}
          onChange={(name) => set({ name })}
          error={errors["horse.name"]}
          maxLength={60}
          autoComplete="off"
        />
        <Pair>
          <SelectField label="Breed" value={horse.breed} onChange={(breed) => set({ breed })} options={optionsFrom(BREEDS)} error={errors["horse.breed"]} />
          <SelectField
            label="Sex"
            value={horse.sex}
            onChange={(sex) => set({ sex })}
            options={SEX_OPTIONS}
            error={errors["horse.sex"]}
            hint="A gelding is a castrated male. A colt or filly is under five."
          />
        </Pair>
        <Pair>
          <TextField
            label="Year foaled"
            value={horse.foaledYear === null ? "" : String(horse.foaledYear)}
            onChange={(text) => {
              const digits = text.replace(/\D/g, "").slice(0, 4);
              set({ foaledYear: digits === "" ? null : Number(digits) });
            }}
            error={errors["horse.foaledYear"]}
            inputMode="numeric"
            placeholder="2023"
            hint="The year the horse was born."
          />
          <TextField
            label="Colour"
            value={horse.color}
            onChange={(color) => set({ color })}
            error={errors["horse.color"]}
            optional
            placeholder="Bay, chestnut, grey"
            maxLength={40}
          />
        </Pair>
      </FormSection>

      <FormSection title="Breeding" intro="The sire is the father and the dam the mother. Leave out anything you do not know.">
        <Pair>
          <TextField label="Sire" value={horse.sire} onChange={(sire) => set({ sire })} error={errors["horse.sire"]} optional maxLength={60} />
          <TextField label="Dam" value={horse.dam} onChange={(dam) => set({ dam })} error={errors["horse.dam"]} optional maxLength={60} />
        </Pair>
        <Pair>
          <TextField
            label="Dam's sire"
            value={horse.damSire}
            onChange={(damSire) => set({ damSire })}
            error={errors["horse.damSire"]}
            optional
            maxLength={60}
          />
          <TextField
            label="Registration number"
            value={horse.registrationNumber}
            onChange={(registrationNumber) => set({ registrationNumber })}
            error={errors["horse.registrationNumber"]}
            optional
            maxLength={40}
            hint="From The Jockey Club or the breed registry."
          />
        </Pair>
      </FormSection>

      <FormSection title="Where the horse is now">
        <Pair>
          <TextField
            label="Trainer"
            value={horse.trainerName}
            onChange={(trainerName) => set({ trainerName })}
            error={errors["horse.trainerName"]}
            maxLength={80}
            autoComplete="off"
          />
          <TextField
            label="Where the horse is stabled"
            value={horse.trainerBase}
            onChange={(trainerBase) => set({ trainerBase })}
            error={errors["horse.trainerBase"]}
            maxLength={120}
            placeholder="Track or training centre, town, state"
          />
        </Pair>
        <SelectField
          label="What the horse is doing now"
          value={horse.status}
          onChange={(status) => set({ status })}
          options={statusOptions}
          error={errors["horse.status"]}
          className="sm:max-w-xs"
          hint="You keep this up to date once the horse has owners."
        />
      </FormSection>

      <FormSection
        title="Record before listing"
        intro="From the horse's official record on the day you list. Results you record on SodaPop afterwards are added to it. Leave a box empty for none."
      >
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-4">
          <NumberField label="Starts" value={horse.priorStarts} onChange={(priorStarts) => set({ priorStarts })} error={errors["horse.priorStarts"]} placeholder="0" />
          <NumberField label="Wins" value={horse.priorWins} onChange={(priorWins) => set({ priorWins })} error={errors["horse.priorWins"]} placeholder="0" />
          <NumberField
            label="Seconds"
            value={horse.priorSeconds}
            onChange={(priorSeconds) => set({ priorSeconds })}
            error={errors["horse.priorSeconds"]}
            placeholder="0"
          />
          <NumberField
            label="Thirds"
            value={horse.priorThirds}
            onChange={(priorThirds) => set({ priorThirds })}
            error={errors["horse.priorThirds"]}
            placeholder="0"
          />
        </div>
        <MoneyField
          label="Purse money earned so far"
          value={horse.priorEarningsCents}
          onChange={(priorEarningsCents) => set({ priorEarningsCents })}
          error={errors["horse.priorEarningsCents"]}
          className="sm:max-w-xs"
        />
      </FormSection>

      <FormSection title="In your words">
        <TextAreaField
          label="About the horse"
          value={horse.story}
          onChange={(story) => set({ story })}
          error={errors["horse.story"]}
          rows={8}
          maxLength={6000}
          hint="How you came to own the horse, how it has run, and what the plan is. A few sentences at least. Say plainly what is not known yet."
        />
        <UploadField
          label="Photo"
          value={horse.photoUrl}
          onChange={(photoUrl) => set({ photoUrl })}
          accept="image"
          optional
          error={errors["horse.photoUrl"]}
          hint="A clear photo of the horse, up to 10 MB. Location data is removed. Without one, the page shows your stable's colours."
        />
      </FormSection>
    </StepColumns>
  );
}
