/**
 * File uploads: horse photos and supporting documents.
 *
 * Photos are decoded and re-encoded before they are stored. That proves the
 * file really is an image, bakes in the camera's rotation, caps the size, and
 * – importantly for pictures taken at a barn – drops embedded metadata such
 * as GPS coordinates. PDFs are stored as they are and always download rather
 * than render in the page.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import sharp from "sharp";
import { requireUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { audit } from "../lib/audit.ts";
import { badRequest, notFound } from "../lib/errors.ts";
import { newId } from "../lib/security.ts";

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_EDGE = 2_400;
const STORED_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|pdf)$/;

const CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
};

type Kind = "jpg" | "png" | "webp" | "pdf";

/** Identify a file by its first bytes; the browser-supplied name and type are not trusted. */
function sniff(buffer: Buffer): Kind | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpg";
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "png";
  }
  if (buffer.length >= 12 && buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WEBP") {
    return "webp";
  }
  if (buffer.length >= 5 && buffer.toString("latin1", 0, 5) === "%PDF-") return "pdf";
  return null;
}

async function cleanImage(buffer: Buffer, kind: Exclude<Kind, "pdf">): Promise<Buffer> {
  try {
    const image = sharp(buffer, { failOn: "error", limitInputPixels: 60_000_000 })
      .rotate()
      .resize({ width: MAX_IMAGE_EDGE, height: MAX_IMAGE_EDGE, fit: "inside", withoutEnlargement: true });
    if (kind === "jpg") return await image.jpeg({ quality: 84, mozjpeg: true }).toBuffer();
    if (kind === "png") return await image.png({ compressionLevel: 9 }).toBuffer();
    return await image.webp({ quality: 84 }).toBuffer();
  } catch {
    throw badRequest("That image could not be read. Try saving it again as a JPEG or PNG.");
  }
}

export function uploadRoutes(ctx: AppContext): { api: Router; files: Router } {
  const api = Router();
  const files = Router();

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_BYTES, files: 1, fields: 4 },
  });
  const limiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 80,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: () => ctx.config.env === "test",
    message: { error: { code: "rate_limited", message: "Too many uploads. Please try again later." } },
  });

  api.post("/uploads", limiter, (req, _res, next) => {
    // Check the session before reading a 10 MB body.
    requireUser(req);
    next();
  }, upload.single("file"), async (req, res) => {
    const user = requireUser(req);
    const file = req.file;
    if (!file || file.size === 0) throw badRequest("Choose a file to upload.");
    const kind = sniff(file.buffer);
    if (!kind) throw badRequest("Upload a JPEG, PNG or WebP image, or a PDF document.");

    const data = kind === "pdf" ? file.buffer : await cleanImage(file.buffer, kind);
    const name = `${newId()}.${kind}`;
    await fs.mkdir(ctx.config.uploadDir, { recursive: true });
    await fs.writeFile(path.join(ctx.config.uploadDir, name), data, { flag: "wx", mode: 0o640 });
    await audit(ctx.db, {
      actorUserId: user.id,
      action: "upload.create",
      entity: "upload",
      entityId: name,
      detail: { bytes: data.length, kind },
    });
    res.status(201).json({ url: `/uploads/${name}`, contentType: CONTENT_TYPES[kind], bytes: data.length });
  });

  /**
   * Serve a stored file. A file attached only to owners-only documents or to
   * ledger entries is served to that horse's owners and managers, nobody else.
   */
  files.get("/:name", async (req, res) => {
    const name = String(req.params.name);
    if (!STORED_NAME.test(name)) throw notFound("That file");
    const url = `/uploads/${name}`;

    const references = await ctx.db.query(
      `SELECT offering_id, visibility FROM offering_documents WHERE url = $1
       UNION ALL
       SELECT offering_id, 'owners' AS visibility FROM ledger_entries WHERE document_url = $1`,
      [url],
    );
    const restricted = references.length > 0 && references.every((reference) => reference.visibility === "owners");
    if (restricted) {
      const user = req.user;
      if (!user) throw notFound("That file");
      if (user.role !== "admin") {
        const allowed = await ctx.db.query(
          `SELECT 1
             FROM offerings o JOIN stables s ON s.id = o.stable_id
            WHERE o.id IN (
                    SELECT offering_id FROM offering_documents WHERE url = $1
                    UNION SELECT offering_id FROM ledger_entries WHERE document_url = $1)
              AND (s.owner_user_id = $2
                   OR EXISTS (SELECT 1 FROM holdings h WHERE h.offering_id = o.id AND h.user_id = $2 AND h.units > 0))
            LIMIT 1`,
          [url, user.id],
        );
        if (allowed.length === 0) throw notFound("That file");
      }
    }

    const extension = name.slice(name.lastIndexOf(".") + 1);
    res.set({
      "Content-Type": CONTENT_TYPES[extension] ?? "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": restricted ? "private, no-store" : "public, max-age=31536000, immutable",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cross-Origin-Resource-Policy": "same-origin",
    });
    if (extension === "pdf") res.set("Content-Disposition", "attachment");
    res.sendFile(name, { root: ctx.config.uploadDir, dotfiles: "deny" }, (error) => {
      if (error && !res.headersSent) {
        res.status(404).json({ error: { code: "not_found", message: "That file could not be found." } });
      }
    });
  });

  return { api, files };
}
