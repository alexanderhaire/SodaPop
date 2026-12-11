/**
 * Choosing a stable's racing colours: a pattern and two colours each for the
 * jacket, the sleeves and the cap, with the result drawn as you go.
 */

import { useId, type CSSProperties, type ReactNode } from "react";
import { Check, Shuffle } from "lucide-react";
import {
  SILK_BODY_PATTERNS,
  SILK_CAP_PATTERNS,
  SILK_COLORS,
  SILK_SLEEVE_PATTERNS,
  silksFromSeed,
  type Silks,
} from "@sodapop/shared";
import { SilksIcon } from "../Silks.tsx";
import { Button, cx } from "../ui.tsx";

const PATTERN_LABELS: Record<string, string> = {
  plain: "Plain",
  hoops: "Hoops",
  stripes: "Stripes",
  chevrons: "Chevrons",
  sash: "Sash",
  cross_sashes: "Cross sashes",
  diamonds: "Diamonds",
  spots: "Spots",
  stars: "Stars",
  halves: "Halves",
  quarters: "Quarters",
  yoke: "Yoke",
  disc: "Disc",
  armlet: "Armlet",
  star: "Star",
};

const sameColor = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Dark swatches get a light tick, light ones a dark tick. */
function isDark(hex: string): boolean {
  const value = Number.parseInt(hex.slice(1), 16);
  const red = (value >> 16) & 255;
  const green = (value >> 8) & 255;
  const blue = value & 255;
  return red * 0.299 + green * 0.587 + blue * 0.114 < 150;
}

function ColorPicker({ label, value, onChange }: { label: string; value: string; onChange: (hex: string) => void }) {
  const id = useId();
  return (
    <div>
      <p id={id} className="mb-1.5 text-sm font-semibold">
        {label}
      </p>
      <div role="radiogroup" aria-labelledby={id} className="flex flex-wrap gap-1.5">
        {SILK_COLORS.map((color) => {
          const active = sameColor(color.hex, value);
          return (
            <button
              key={color.hex}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={color.name}
              title={color.name}
              onClick={() => onChange(color.hex)}
              className={cx(
                "flex size-8 cursor-pointer items-center justify-center rounded-full border transition-transform hover:scale-110",
                active ? "border-ink ring-2 ring-ink ring-offset-2 ring-offset-card" : "border-ink/30",
              )}
              style={{ backgroundColor: color.hex }}
            >
              {active && <Check className={cx("size-4", isDark(color.hex) ? "text-white" : "text-term-bg")} aria-hidden />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function PatternPicker<Pattern extends string>({
  label,
  value,
  onChange,
  patterns,
}: {
  label: string;
  value: Pattern;
  onChange: (pattern: Pattern) => void;
  patterns: readonly Pattern[];
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value as Pattern)}
        className="block w-full rounded-md border border-ink/25 bg-card px-3 py-2 pr-8 text-[0.95rem] text-ink focus:border-turf focus:outline-2 focus:outline-offset-0 focus:outline-turf/35"
      >
        {patterns.map((pattern) => (
          <option key={pattern} value={pattern}>
            {PATTERN_LABELS[pattern] ?? pattern}
          </option>
        ))}
      </select>
    </div>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="rounded-md border border-rule bg-card/60 p-4">
      <legend className="px-1.5 font-display text-base font-semibold">{title}</legend>
      <div className="space-y-4">{children}</div>
    </fieldset>
  );
}

export function SilksDesigner({
  value,
  onChange,
  seed,
}: {
  value: Silks;
  onChange: (silks: Silks) => void;
  /** Mixed into "Surprise me" so two stables rarely land on the same colours. */
  seed?: string;
}) {
  const set = (patch: Partial<Silks>) => onChange({ ...value, ...patch });
  // The picture sits on a wash of the jacket's own colour.
  const wash = { "--wash": `color-mix(in srgb, ${value.body} 14%, var(--color-paper-deep))` } as CSSProperties;
  return (
    <div className="grid items-start gap-6 sm:grid-cols-[11rem_minmax(0,1fr)]" style={wash}>
      {/*
        The picture stays in view while the choices scroll, so each one shows at once: as a strip under the
        site's header on a phone, and as a column beside the choices on anything wider. A page element that
        scrolls its own contents, such as a dialog, sets --silks-top to say how far down the strip should sit.
      */}
      <div className="sticky top-[var(--silks-top,4.5rem)] z-10 flex items-center gap-4 rounded-md border border-rule bg-[var(--wash)] px-4 py-3 shadow-sheet sm:top-[var(--silks-top,6rem)] sm:block sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none">
        <div className="flex items-center justify-center sm:rounded-md sm:border sm:border-rule sm:bg-[var(--wash)] sm:px-4 sm:py-5">
          <SilksIcon silks={value} className="h-24 w-auto drop-shadow-[0_6px_8px_rgb(29_27_24/0.2)] sm:h-40" title="Your colours" />
        </div>
        <Button
          variant="secondary"
          size="sm"
          className="sm:mt-3 sm:w-full"
          onClick={() => onChange(silksFromSeed(`${seed ?? ""}-${Math.random().toString(36).slice(2)}`))}
        >
          <Shuffle className="size-4" aria-hidden /> Surprise me
        </Button>
      </div>

      <div className="space-y-4">
        <Part title="Jacket">
          <PatternPicker label="Pattern" value={value.bodyPattern} onChange={(bodyPattern) => set({ bodyPattern })} patterns={SILK_BODY_PATTERNS} />
          <ColorPicker label="Main colour" value={value.body} onChange={(body) => set({ body })} />
          {value.bodyPattern !== "plain" && (
            <ColorPicker label="Pattern colour" value={value.bodyAccent} onChange={(bodyAccent) => set({ bodyAccent })} />
          )}
        </Part>
        <Part title="Sleeves">
          <PatternPicker
            label="Pattern"
            value={value.sleevePattern}
            onChange={(sleevePattern) => set({ sleevePattern })}
            patterns={SILK_SLEEVE_PATTERNS}
          />
          <ColorPicker label="Main colour" value={value.sleeves} onChange={(sleeves) => set({ sleeves })} />
          {value.sleevePattern !== "plain" && (
            <ColorPicker label="Pattern colour" value={value.sleeveAccent} onChange={(sleeveAccent) => set({ sleeveAccent })} />
          )}
        </Part>
        <Part title="Cap">
          <PatternPicker label="Pattern" value={value.capPattern} onChange={(capPattern) => set({ capPattern })} patterns={SILK_CAP_PATTERNS} />
          <ColorPicker label="Main colour" value={value.cap} onChange={(cap) => set({ cap })} />
          {value.capPattern !== "plain" && (
            <ColorPicker label="Pattern colour" value={value.capAccent} onChange={(capAccent) => set({ capAccent })} />
          )}
        </Part>
      </div>
    </div>
  );
}
