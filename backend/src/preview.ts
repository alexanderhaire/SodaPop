/**
 * Link previews.
 *
 * When someone pastes a SodaPop link into a text message or a social post, the
 * app that shows it draws a preview from tags in the page's HTML. Those apps do
 * not run the web app, so the server writes the tags into the page itself: the
 * horse's own for a horse page, the stable's for a stable page, and SodaPop's
 * for everything else.
 */

import type { AppContext } from "./context.ts";
import { toSummaryDto } from "./offerings/mappers.ts";
import { requireVisibleOffering } from "./offerings/read.ts";
import { findStableBySlug } from "./services/listings.ts";

export interface Preview {
  title: string;
  description: string;
  /** A path on this site, or a full address. */
  image: string;
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const SITE: Preview = {
  title: "SodaPop: racehorse ownership with the books open",
  description:
    "Own a share of a racehorse and see every dollar: the purse, what the jockey, trainer and track took, the month's bills, and what is left for the owners.",
  image: "/social-card.png",
};

function shorten(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= limit) return flat;
  const cut = flat.slice(0, limit - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), limit - 40)).replace(/[\s,;:.]+$/, "")}…`;
}

/** What to show for a page. Anything that is not public, or does not exist, gets the site's own preview. */
export async function previewFor(ctx: AppContext, pagePath: string): Promise<Preview> {
  const [section, slug, ...rest] = pagePath.split("/").filter(Boolean);
  if (!slug || rest.length > 0 || !SLUG.test(slug)) return SITE;
  try {
    if (section === "horses") {
      // No viewer is passed, so only listings the public can see are described.
      const offering = toSummaryDto(await requireVisibleOffering(ctx.db, { slug }, undefined));
      const { horse, stable } = offering;
      const description =
        offering.status === "live"
          ? `${stable.name} is offering shares in ${horse.name}. Read the price of a share, the monthly bills and how each purse is divided before you decide.`
          : offering.status === "wound_up"
            ? `${horse.name} raced for ${stable.name} and its partners. The partnership has been wound up and its books are closed.`
            : `${horse.name} races for ${stable.name} and its partners. See the record, the updates and how the books are kept.`;
      return {
        title: offering.status === "live" ? `Shares in ${horse.name} are open on SodaPop` : `${horse.name} on SodaPop`,
        description,
        image: horse.photoUrl ?? SITE.image,
      };
    }
    if (section === "stables") {
      const stable = await findStableBySlug(ctx.db, slug);
      if (!stable) return SITE;
      const about = typeof stable.about === "string" ? stable.about : "";
      return {
        title: `${stable.name} on SodaPop`,
        description: about.trim() ? shorten(about, 200) : `Horses listed by ${stable.name}, with the books open to their owners.`,
        image: SITE.image,
      };
    }
  } catch (error) {
    // A page that is missing or not public is the web app's to explain. Anything
    // else is worth a line in the log, but never worth failing the page over.
    if ((error as { status?: number })?.status !== 404) console.error("[preview]", error);
  }
  return SITE;
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** The app shell with the preview tags added to its head. */
export function withPreview(shell: string, preview: Preview, origin: string, pagePath: string): string {
  const image = /^https?:\/\//.test(preview.image) ? preview.image : `${origin}${preview.image}`;
  const tags = [
    ["property", "og:site_name", "SodaPop"],
    ["property", "og:type", "website"],
    ["property", "og:title", preview.title],
    ["property", "og:description", preview.description],
    ["property", "og:url", `${origin}${pagePath}`],
    ["property", "og:image", image],
    ["name", "twitter:card", "summary_large_image"],
  ]
    .map(([attribute, name, content]) => `    <meta ${attribute}="${name}" content="${escapeHtml(content!)}" />`)
    .join("\n");
  // A function, so that a "$" in someone's text is not read as a replacement pattern.
  return shell.replace("</head>", () => `${tags}\n  </head>`);
}
