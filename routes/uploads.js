import { Router } from "express";
import { env } from "../lib/env.js";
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

// POST /upload/image — uploads an image to imgbb and returns its public URL.
// Kept public so the registration form can upload a profile photo before login.
router.post(
  "/upload/image",
  asyncHandler(async (req, res) => {
    if (env.imgbbApiKey.length < 20) {
      throw new HttpError(
        503,
        "Image upload is not configured. Set IMGBB_API_KEY on the server.",
        "IMG_UPLOAD_NOT_CONFIGURED",
      );
    }

    const { buffer, mimeType } = parseImagePayload(req.body ?? {});
    const extension = mimeType.split("/")[1] || "png";

    try {
      const form = new FormData();
      form.append(
        "image",
        new Blob([buffer], { type: mimeType }),
        `rent-hub-upload.${extension}`,
      );

      const response = await fetch(
        `https://api.imgbb.com/1/upload?key=${encodeURIComponent(env.imgbbApiKey)}`,
        { method: "POST", body: form },
      );
      const data = await response.json().catch(() => null);

      if (!response.ok || !data?.success) {
        throw new Error(
          data?.error?.message || `imgbb responded with HTTP ${response.status}.`,
        );
      }

      const url = data.data?.display_url || data.data?.url;

      if (!url) {
        throw new Error("imgbb did not return an image URL.");
      }

      res.status(201).json({
        url,
        directUrl: data.data.url || url,
        thumbUrl: data.data.thumb?.url || data.data.url || url,
        provider: "imgbb",
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Unknown error";
      console.error("Image upload failed:", reason);
      throw new HttpError(
        502,
        `Image upload failed: ${reason}`,
        "IMG_UPLOAD_FAILED",
      );
    }
  }),
);

export default router;
