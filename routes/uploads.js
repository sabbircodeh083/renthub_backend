import { Router } from "express";
import { getCollections, ObjectId } from "../lib/db.js";
import { asyncHandler, HttpError } from "../lib/http.js";

const router = Router();

const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

// Base64 adds ~33% overhead and Vercel caps request bodies at 4.5 MB, so keep
// the decoded image comfortably below that limit.
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

function parseImagePayload(body) {
  const raw = String(body?.image ?? "").trim();

  if (!raw) {
    throw new HttpError(400, "An image is required.");
  }

  let base64 = raw;
  let mimeType = "image/png";

  const dataUrlMatch = raw.match(/^data:([a-z0-9.+/-]+);base64,(.+)$/i);

  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1].toLowerCase();
    base64 = dataUrlMatch[2];
  }

  if (!ALLOWED_IMAGE_TYPES.has(mimeType)) {
    throw new HttpError(400, "Only JPEG, PNG, WEBP or GIF images are allowed.");
  }

  const buffer = Buffer.from(base64, "base64");

  if (buffer.length === 0) {
    throw new HttpError(400, "Invalid image data.");
  }

  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new HttpError(413, "Image must be 3 MB or smaller.");
  }

  return { buffer, mimeType };
}

/** Absolute public URL for the current deployment (works on Vercel + local). */
function publicBaseUrl(req) {
  const proto = String(
    req.headers["x-forwarded-proto"] || req.protocol || "https",
  )
    .split(",")[0]
    .trim();
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "")
    .split(",")[0]
    .trim();

  return host ? `${proto}://${host}` : "";
}

// POST /upload/image — store an uploaded image in MongoDB and return its URL.
// Kept public so the registration form can upload a profile photo before login.
router.post(
  "/upload/image",
  asyncHandler(async (req, res) => {
    const { buffer, mimeType } = parseImagePayload(req.body ?? {});
    const { uploads } = await getCollections();
    const now = new Date();

    const result = await uploads.insertOne({
      data: buffer,
      contentType: mimeType,
      size: buffer.length,
      createdAt: now,
    });

    const base = publicBaseUrl(req);
    const path = `/uploads/${result.insertedId.toString()}`;
    const url = base ? `${base}${path}` : path;

    res.status(201).json({
      url,
      directUrl: url,
      thumbUrl: url,
      provider: "database",
    });
  }),
);

// GET /uploads/:id — serve a stored image with long-lived immutable caching.
router.get(
  "/uploads/:id",
  asyncHandler(async (req, res) => {
    if (!ObjectId.isValid(req.params.id)) {
      throw new HttpError(404, "Image not found.");
    }

    const { uploads } = await getCollections();
    const file = await uploads.findOne({ _id: new ObjectId(req.params.id) });

    if (!file) {
      throw new HttpError(404, "Image not found.");
    }

    const data = Buffer.isBuffer(file.data)
      ? file.data
      : Buffer.from(file.data?.buffer ?? file.data?.value?.() ?? []);

    res.set("Content-Type", file.contentType || "application/octet-stream");
    res.set("Content-Length", String(data.length));
    res.set("Cache-Control", "public, max-age=31536000, immutable");
    res.status(200).send(data);
  }),
);

export default router;
