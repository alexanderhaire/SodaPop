/**
 * Link previews: the tags the server writes into the page so that a pasted
 * link shows the horse or stable it points at.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { escapeHtml, withPreview } from "../src/preview.ts";
import { ADMIN, createTestApp, createVerifiedStable, goLive, sampleListing, signIn, silks, signUp, type Agent, type TestApp } from "./helpers.ts";

const SHELL = `<!doctype html>
<html lang="en">
  <head>
    <title>SodaPop</title>
  </head>
  <body><div id="root"></div></body>
</html>
`;

let webApp: string;
let test: TestApp;
let admin: Agent;
let live: { id: string; slug: string };
let waiting: { id: string; slug: string };

function tag(html: string, name: string): string | null {
  return new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)" />`).exec(html)?.[1] ?? null;
}

beforeAll(async () => {
  webApp = fs.mkdtempSync(path.join(os.tmpdir(), "sodapop-web-"));
  fs.writeFileSync(path.join(webApp, "index.html"), SHELL);
  test = await createTestApp({ frontendDist: webApp });
  admin = await signIn(test.app, ADMIN.email, ADMIN.password);

  const stable = await createVerifiedStable(test, admin, "preview@example.test", "Preview Stable");
  live = await goLive(stable.agent, admin, sampleListing(stable.stableId, {}, "Open Book"));
  const draft = await stable.agent.post("/api/manage/listings").send(sampleListing(stable.stableId, {}, "Quiet Secret")).expect(201);
  await stable.agent.post(`/api/manage/listings/${draft.body.id}/submit`).send({}).expect(200);
  waiting = draft.body;
});

afterAll(async () => {
  await test.close();
  fs.rmSync(webApp, { recursive: true, force: true });
});

describe("link previews", () => {
  it("describes the site on ordinary pages", async () => {
    const page = await request(test.app).get("/economics").set("Host", "sodapop.example").expect(200);
    expect(page.headers["content-type"]).toMatch(/text\/html/);
    expect(page.headers["cache-control"]).toBe("no-cache");
    expect(page.text).toContain('<div id="root"></div>');
    expect(tag(page.text, "og:title")).toMatch(/^SodaPop/);
    expect(tag(page.text, "og:url")).toBe("http://sodapop.example/economics");
    expect(tag(page.text, "og:image")).toBe("http://sodapop.example/social-card.png");
    expect(tag(page.text, "twitter:card")).toBe("summary_large_image");
  });

  it("names the horse and its stable on an open listing", async () => {
    const page = await request(test.app).get(`/horses/${live.slug}`).set("Host", "sodapop.example").expect(200);
    expect(tag(page.text, "og:title")).toBe("Shares in Open Book are open on SodaPop");
    expect(tag(page.text, "og:description")).toMatch(/^Preview Stable is offering shares in Open Book\./);
    expect(tag(page.text, "og:url")).toBe(`http://sodapop.example/horses/${live.slug}`);
  });

  it("says nothing about a listing that has not been approved", async () => {
    const page = await request(test.app).get(`/horses/${waiting.slug}`).expect(200);
    expect(tag(page.text, "og:title")).toMatch(/^SodaPop/);
    expect(page.text).not.toContain("Quiet Secret");
  });

  it("says nothing about a listing by invitation, even to someone holding its link", async () => {
    const owner = await signIn(test.app, "preview@example.test", "a-long-test-password");
    const stables = await owner.get("/api/my/stables").expect(200);
    const invited = await goLive(owner, admin, { ...sampleListing(stables.body[0].id, {}, "Closed Circle"), audience: "invited" });
    const view = await owner.get(`/api/manage/offerings/${invited.id}`).expect(200);
    expect(view.body.inviteCode).toBeTruthy();

    const page = await request(test.app).get(`/horses/${invited.slug}?invite=${view.body.inviteCode}`).expect(200);
    expect(tag(page.text, "og:title")).toMatch(/^SodaPop/);
    expect(page.text).not.toContain("Closed Circle");
    // The address in the preview is the page itself, without the code.
    expect(tag(page.text, "og:url")).not.toContain("invite");
  });

  it("describes a stable in its own words, and falls back when it has none", async () => {
    const page = await request(test.app).get("/stables/preview-stable").expect(200);
    expect(tag(page.text, "og:title")).toBe("Preview Stable on SodaPop");
    expect(tag(page.text, "og:description")).toBe("Horses listed by Preview Stable, with the books open to their owners.");

    const owner = await signUp(test.app, "wordy@example.test", "Wordy Owner");
    const about = `We race a small string out of the north barn & we answer the phone. ${"Every bill is posted the week it arrives. ".repeat(12)}`;
    await owner.agent.post("/api/my/stables").send({ name: "Wordy & Sons", location: "Testville", about, licenseInfo: null, silks }).expect(201);
    const wordy = await request(test.app).get("/stables/wordy-sons").expect(200);
    expect(tag(wordy.text, "og:title")).toBe("Wordy &amp; Sons on SodaPop");
    const description = tag(wordy.text, "og:description")!;
    expect(description).toMatch(/^We race a small string out of the north barn &amp; we answer the phone\./);
    expect(description.length).toBeLessThanOrEqual(220);
    expect(description.endsWith("…")).toBe(true);
  });

  it("gives unknown pages the site's preview rather than an error", async () => {
    for (const address of ["/horses/no-such-horse", "/stables/no-such-stable", "/horses/Not%20A%20Slug", "/horses/a/b"]) {
      const page = await request(test.app).get(address).expect(200);
      expect(tag(page.text, "og:title")).toMatch(/^SodaPop/);
    }
  });

  it("leaves the API and missing files alone", async () => {
    await request(test.app).get("/api/no-such-thing").expect(404);
    await request(test.app).get("/assets/missing.js").expect(404);
  });

  it("cannot be used to put markup into the page", () => {
    expect(escapeHtml(`"><script>alert('x')</script>&`)).toBe("&quot;&gt;&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;&amp;");
    const html = withPreview(SHELL, { title: `A "quoted" <b>name</b> for $& and $1`, description: "d", image: "/x.png" }, "http://h", "/p");
    expect(html).toContain('content="A &quot;quoted&quot; &lt;b&gt;name&lt;/b&gt; for $&amp; and $1"');
    expect(html.match(/<\/head>/g)).toHaveLength(1);
    expect(withPreview(SHELL, { title: "t", description: "d", image: "https://cdn.example/x.jpg" }, "http://h", "/p")).toContain(
      'content="https://cdn.example/x.jpg"',
    );
  });
});
