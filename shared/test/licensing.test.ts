import { describe, expect, it } from "vitest";
import {
  describeLicences,
  JURISDICTION_PRESETS,
  LICENSING_AUTHORITY_IDS,
  LICENSING_GUIDES,
  licenceProgressSchema,
  licencesNeededFor,
} from "../src/index.ts";

describe("licences a horse needs", () => {
  it("asks for the state's licence and, for a Thoroughbred, HISA registration", () => {
    expect(licencesNeededFor("Kentucky", "thoroughbred")).toEqual(["us-ky", "hisa"]);
    expect(licencesNeededFor("us-ny", "thoroughbred")).toEqual(["us-ny", "hisa"]);
    expect(licencesNeededFor("California", "quarter_horse")).toEqual(["us-ca"]);
  });

  it("has no answer where SodaPop has no guide", () => {
    expect(licencesNeededFor("Another U.S. track", "thoroughbred")).toBeNull();
    expect(licencesNeededFor("Test State", "thoroughbred")).toBeNull();
    expect(licencesNeededFor("Harness racing (Standardbred)", "standardbred")).toBeNull();
  });

  it("has a guide for every single-state preset", () => {
    for (const preset of JURISDICTION_PRESETS) {
      // These two cover many states, so no one commission's guide fits them.
      if (preset.id === "us-other" || preset.id === "us-harness") continue;
      expect(LICENSING_AUTHORITY_IDS).toContain(preset.id);
    }
  });

  it("reads as a sentence", () => {
    expect(describeLicences(["us-ky", "hisa"])).toBe("a Kentucky owner's licence and HISA registration");
    expect(describeLicences(["us-fl"])).toBe("a Florida occupational licence");
  });
});

describe("the guides", () => {
  it("link only to https pages and use unique step keys", () => {
    for (const id of LICENSING_AUTHORITY_IDS) {
      const guide = LICENSING_GUIDES[id];
      expect(guide.id).toBe(id);
      const urls = [guide.applyUrl, guide.lookup?.url, ...guide.sources.map((source) => source.url), ...guide.steps.map((step) => step.link?.url)];
      for (const url of urls.filter(Boolean)) expect(url).toMatch(/^https:\/\//);
      const keys = guide.steps.map((step) => step.key);
      expect(new Set(keys).size).toBe(keys.length);
      expect(keys.length).toBeGreaterThan(0);
    }
  });

  it("caps how much progress a member can send", () => {
    expect(licenceProgressSchema.safeParse({ stepsDone: Array(13).fill("form"), helpRequested: false }).success).toBe(false);
  });
});
