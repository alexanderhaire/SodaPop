/**
 * Uploaded files: only real images and PDFs get in, photos lose their
 * location data, and owners-only paperwork stays with the owners.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import sharp from "sharp";
import {
  ADMIN,
  acknowledgements,
  createTestApp,
  createVerifiedMember,
  createVerifiedStable,
  goLive,
  sampleListing,
  signIn,
  signUp,
  type Agent,
  type TestApp,
} from "./helpers.ts";

const PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
  "latin1",
);

/** A photo the way a phone takes it: sideways, and tagged with where it was taken. */
function barnPhoto(): Promise<Buffer> {
  return sharp({ create: { width: 640, height: 320, channels: 3, background: { r: 120, g: 80, b: 40 } } })
    .withExif({
      IFD0: { Copyright: "Secret Barn Photography" },
      IFD3: {
        GPSLatitudeRef: "N",
        GPSLatitude: "38/1 2/1 5900/100",
        GPSLongitudeRef: "W",
        GPSLongitude: "84/1 30/1 1500/100",
      },
    })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
}

/** The EXIF tag (0x8825) that points at a photo's GPS block. */
const hasGpsBlock = (exif: Buffer | undefined) =>
  exif !== undefined && (exif.includes(Buffer.from([0x25, 0x88])) || exif.includes(Buffer.from([0x88, 0x25])));

let test: TestApp;
let admin: Agent;
let member: Agent;

beforeAll(async () => {
  test = await createTestApp();
  admin = await signIn(test.app, ADMIN.email, ADMIN.password);
  member = (await signUp(test.app, "uploader@example.test", "Uploader Example")).agent;
});
afterAll(async () => {
  await test.close();
  await fs.rm(test.ctx.config.uploadDir, { recursive: true, force: true });
});

describe("uploads", () => {
  it("needs an account", async () => {
    await request(test.app).post("/api/uploads").attach("file", PDF, "paper.pdf").expect(401);
  });

  it("removes location data and camera rotation from photos", async () => {
    const original = await barnPhoto();
    const before = await sharp(original).metadata();
    expect(hasGpsBlock(before.exif)).toBe(true);
    expect(before.orientation).toBe(6);
    expect(original.includes(Buffer.from("Secret Barn"))).toBe(true);

    const response = await member.post("/api/uploads").attach("file", original, "IMG_0042.JPG").expect(201);
    expect(response.body.url).toMatch(/^\/uploads\/[0-9a-f-]{36}\.jpg$/);
    expect(response.body.contentType).toBe("image/jpeg");

    const stored = await fs.readFile(path.join(test.ctx.config.uploadDir, path.basename(response.body.url)));
    const after = await sharp(stored).metadata();
    expect(after.exif).toBeUndefined();
    expect(after.orientation).toBeUndefined();
    expect(stored.includes(Buffer.from("Secret Barn"))).toBe(false);
    expect(stored.includes(Buffer.from("Exif"))).toBe(false);
    // Orientation 6 means "rotate a quarter turn": the stored picture is upright.
    expect([after.width, after.height]).toEqual([320, 640]);

    const served = await request(test.app).get(response.body.url).expect(200);
    expect(served.headers["content-type"]).toBe("image/jpeg");
    expect(served.headers["x-content-type-options"]).toBe("nosniff");
    expect(served.headers["content-security-policy"]).toMatch(/sandbox/);
    expect(served.headers["cache-control"]).toMatch(/immutable/);
  });

  it("shrinks very large photos", async () => {
    const huge = await sharp({ create: { width: 5_000, height: 2_500, channels: 3, background: "#336655" } }).png().toBuffer();
    const response = await member.post("/api/uploads").attach("file", huge, "huge.png").expect(201);
    expect(response.body.contentType).toBe("image/png");
    const stored = await fs.readFile(path.join(test.ctx.config.uploadDir, path.basename(response.body.url)));
    const meta = await sharp(stored).metadata();
    expect([meta.width, meta.height]).toEqual([2_400, 1_200]);
  });

  it("goes by what a file is, not what it is called", async () => {
    const page = Buffer.from("<html><script>alert(1)</script></html>");
    const refused = await member.post("/api/uploads").attach("file", page, { filename: "photo.jpg", contentType: "image/jpeg" }).expect(400);
    expect(refused.body.error.message).toMatch(/JPEG, PNG or WebP image, or a PDF/);
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
    await member.post("/api/uploads").attach("file", svg, { filename: "logo.svg", contentType: "image/svg+xml" }).expect(400);
    // The right first bytes but not a picture.
    const fake = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("not really a jpeg at all")]);
    await member.post("/api/uploads").attach("file", fake, "fake.jpg").expect(400);
    await member.post("/api/uploads").attach("file", Buffer.alloc(0), "empty.png").expect(400);
    await member.post("/api/uploads").send({}).expect(400);

    // A real PDF under a misleading name is stored as a PDF.
    const renamed = await member.post("/api/uploads").attach("file", PDF, { filename: "holiday.png", contentType: "image/png" }).expect(201);
    expect(renamed.body.url).toMatch(/\.pdf$/);
    const served = await request(test.app).get(renamed.body.url).expect(200);
    expect(served.headers["content-type"]).toBe("application/pdf");
    expect(served.headers["content-disposition"]).toBe("attachment");
  });

  it("refuses files over 10 MB", async () => {
    const big = Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)]);
    const response = await member.post("/api/uploads").attach("file", big, "big.pdf").expect(413);
    expect(response.body.error.code).toBe("too_large");
  });

  it("serves nothing but stored files", async () => {
    await request(test.app).get("/uploads/..%2F..%2Fpackage.json").expect(404);
    await request(test.app).get("/uploads/.env").expect(404);
    await request(test.app).get("/uploads/00000000-0000-0000-0000-000000000000.jpg").expect(404);
    await request(test.app).get("/uploads/00000000-0000-0000-0000-000000000000.exe").expect(404);
  });

  it("keeps owners-only paperwork with the owners", async () => {
    const stable = await createVerifiedStable(test, admin, "papers@example.test", "Paper Stable");
    const listing = await goLive(stable.agent, admin, sampleListing(stable.stableId, {}, "Paper Trail"));
    const vetReport = await stable.agent.post("/api/uploads").attach("file", PDF, "vet.pdf").expect(201);
    const papers = await stable.agent.post("/api/uploads").attach("file", PDF, "papers.pdf").expect(201);
    await stable.agent
      .post(`/api/manage/offerings/${listing.id}/documents`)
      .send({ kind: "vet_exam", title: "Vet report", url: vetReport.body.url, visibility: "owners" })
      .expect(201);
    await stable.agent
      .post(`/api/manage/offerings/${listing.id}/documents`)
      .send({ kind: "registration", title: "Registration", url: papers.body.url, visibility: "public" })
      .expect(201);

    // Public paperwork is public.
    await request(test.app).get(papers.body.url).expect(200);

    // The vet report is not.
    await request(test.app).get(vetReport.body.url).expect(404);
    await member.get(vetReport.body.url).expect(404);
    const forManager = await stable.agent.get(vetReport.body.url).expect(200);
    expect(forManager.headers["cache-control"]).toBe("private, no-store");
    await admin.get(vetReport.body.url).expect(200);

    // Reserving is not owning; paying is.
    const buyer = await createVerifiedMember(test, admin, "buyer@example.test", "Buyer Example");
    const reservation = await buyer.agent.post(`/api/offerings/${listing.id}/reservations`).send({ units: 5, acknowledgements }).expect(201);
    await buyer.agent.get(vetReport.body.url).expect(404);
    await stable.agent.post(`/api/manage/subscriptions/${reservation.body.id}/fund`).send({ paymentMethod: "ach", paymentReference: null }).expect(200);
    await buyer.agent.get(vetReport.body.url).expect(200);
  });
});
