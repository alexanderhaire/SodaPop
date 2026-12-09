/**
 * Racing silks: the colours a stable's jockeys wear. Used as each stable's
 * visual identity across the site.
 */

export const SILK_BODY_PATTERNS = [
  "plain",
  "hoops",
  "stripes",
  "chevrons",
  "sash",
  "cross_sashes",
  "diamonds",
  "spots",
  "stars",
  "halves",
  "quarters",
  "yoke",
  "disc",
] as const;
export type SilkBodyPattern = (typeof SILK_BODY_PATTERNS)[number];

export const SILK_SLEEVE_PATTERNS = ["plain", "hoops", "chevrons", "armlet", "spots"] as const;
export type SilkSleevePattern = (typeof SILK_SLEEVE_PATTERNS)[number];

export const SILK_CAP_PATTERNS = ["plain", "hoops", "quarters", "star"] as const;
export type SilkCapPattern = (typeof SILK_CAP_PATTERNS)[number];

export interface Silks {
  body: string;
  bodyPattern: SilkBodyPattern;
  bodyAccent: string;
  sleeves: string;
  sleevePattern: SilkSleevePattern;
  sleeveAccent: string;
  cap: string;
  capPattern: SilkCapPattern;
  capAccent: string;
}

/** Traditional silk colours. */
export const SILK_COLORS = [
  { name: "Scarlet", hex: "#C8102E" },
  { name: "Maroon", hex: "#6D1A36" },
  { name: "Orange", hex: "#F26B21" },
  { name: "Gold", hex: "#E9B824" },
  { name: "Cream", hex: "#F4E9CD" },
  { name: "White", hex: "#FFFFFF" },
  { name: "Emerald", hex: "#0B7A4B" },
  { name: "Forest", hex: "#12412F" },
  { name: "Turquoise", hex: "#1FA5A0" },
  { name: "Royal blue", hex: "#1E46A0" },
  { name: "Navy", hex: "#14213D" },
  { name: "Purple", hex: "#5B2A86" },
  { name: "Pink", hex: "#EF7FA8" },
  { name: "Brown", hex: "#6B4226" },
  { name: "Grey", hex: "#8B8D8F" },
  { name: "Black", hex: "#16161A" },
] as const;

function hash(seed: string): number {
  let h = 2_166_136_261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16_777_619);
  }
  return h >>> 0;
}

/** Deterministic silks for a name, so every stable has colours from the moment it is created. */
export function silksFromSeed(seed: string): Silks {
  let state = hash(seed || "sodapop");
  const next = (modulo: number): number => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state % modulo;
  };
  const color = (avoid: string[] = []): string => {
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const candidate = SILK_COLORS[next(SILK_COLORS.length)]?.hex ?? "#FFFFFF";
      if (!avoid.includes(candidate)) return candidate;
    }
    return "#FFFFFF";
  };
  const body = color();
  const bodyAccent = color([body]);
  const sleeves = next(3) === 0 ? bodyAccent : body;
  const sleeveAccent = color([sleeves]);
  const cap = next(2) === 0 ? bodyAccent : body;
  const capAccent = color([cap]);
  return {
    body,
    bodyPattern: SILK_BODY_PATTERNS[next(SILK_BODY_PATTERNS.length)] ?? "plain",
    bodyAccent,
    sleeves,
    sleevePattern: SILK_SLEEVE_PATTERNS[next(SILK_SLEEVE_PATTERNS.length)] ?? "plain",
    sleeveAccent,
    cap,
    capPattern: SILK_CAP_PATTERNS[next(SILK_CAP_PATTERNS.length)] ?? "plain",
    capAccent,
  };
}
