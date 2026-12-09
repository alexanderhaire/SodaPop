import { describe, expect, it } from "vitest";
import {
  canBeOwnersOnly,
  INSIDER_LABELS,
  INSIDER_ROLES,
  RISK_ACKNOWLEDGEMENT_KEYS,
  subscriptionInputSchema,
  UPDATE_KINDS,
  updateInputSchema,
  type UpdateKind,
} from "../src/index.ts";

const update = (kind: UpdateKind, visibility: "public" | "owners") =>
  updateInputSchema.safeParse({ kind, title: "A headline", body: "Ten letters or more of news.", visibility });

describe("news for everyone", () => {
  it("lets only a note for owners be kept to owners", () => {
    const material = (Object.keys(UPDATE_KINDS) as UpdateKind[]).filter((kind) => kind !== "owners_note");
    expect(material.length).toBeGreaterThan(4);
    for (const kind of material) {
      expect(canBeOwnersOnly(kind)).toBe(false);
      expect(update(kind, "public").success).toBe(true);
      const refused = update(kind, "owners");
      expect(refused.success).toBe(false);
      expect(refused.error?.issues[0]?.path).toEqual(["visibility"]);
    }
    expect(canBeOwnersOnly("owners_note")).toBe(true);
    expect(update("owners_note", "owners").success).toBe(true);
    expect(update("owners_note", "public").error?.issues[0]?.path).toEqual(["kind"]);
  });
});

describe("insiders", () => {
  it("names every role in words for the member and for the horse's page", () => {
    expect(Object.keys(INSIDER_LABELS).sort()).toEqual(Object.keys(INSIDER_ROLES).sort());
    for (const [role, question] of Object.entries(INSIDER_ROLES)) {
      expect(question, role).toMatch(/^I /);
    }
  });

  it("treats a reservation without an answer as not an insider, and refuses a role it does not know", () => {
    const base = { units: 3, acknowledgements: [...RISK_ACKNOWLEDGEMENT_KEYS] };
    expect(subscriptionInputSchema.parse(base).insiderRole).toBeNull();
    expect(subscriptionInputSchema.parse({ ...base, insiderRole: null }).insiderRole).toBeNull();
    expect(subscriptionInputSchema.parse({ ...base, insiderRole: "vet" }).insiderRole).toBe("vet");
    expect(subscriptionInputSchema.safeParse({ ...base, insiderRole: "owner" }).success).toBe(false);
  });
});
