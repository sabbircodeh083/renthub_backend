import { Router } from "express";
import { getCollections } from "../lib/db.js";
import { env } from "../lib/env.js";
import { asyncHandler, HttpError } from "../lib/http.js";
import { validateProfilePayload } from "../lib/validate.js";
import { publicUser, verifyToken } from "../middleware/auth.js";

const router = Router();

const ALLOWED_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
];

// GET /me — fresh profile for the signed-in user (all roles).
router.get(
  "/me",
  verifyToken,
  asyncHandler(async (req, res) => {
    res.status(200).json(publicUser(req.dbUser));
  }),
);

// PATCH /me — update name, phone, address and profile image.
router.patch(
  "/me",
  verifyToken,
  asyncHandler(async (req, res) => {
    const { users } = await getCollections();
    const updates = validateProfilePayload(req.body ?? {});

    await users.updateOne(
      { _id: req.dbUser._id },
      { $set: { ...updates, updatedAt: new Date() } },
    );

    res.status(200).json({
      message: "Profile updated successfully.",
      user: publicUser({ ...req.dbUser, ...updates }),
    });
  }),
);

// POST /upload/image — uploads an image to imgbb without exposing the API key.
// Kept public so the register page can upload a profile photo before login.
router.post(
  "/upload/image",
  asyncHandler(async (req, res) => {
    if (!env.imgbbApiKey) {
      throw new HttpError(
        500,
        "Image upload is not configured on the server.",
        "IMGBB_NOT_CONFIGURED",
      );
    }

    const raw = String(req.body?.image ?? "").trim();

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

    if (!ALLOWED_IMAGE_TYPES.includes(mimeType)) {
      throw new HttpError(400, "Only JPEG, PNG, WEBP or GIF images are allowed.");
    }

    let buffer;

    try {
      buffer = Buffer.from(base64, "base64");
    } catch {
      throw new HttpError(400, "Invalid image data.");
    }

    if (buffer.length === 0) {
      throw new HttpError(400, "Invalid image data.");
    }

    if (buffer.length > 5 * 1024 * 1024) {
      throw new HttpError(413, "Image must be 5 MB or smaller.");
    }

    try {
      const form = new FormData();
      form.append(
        "image",
        new Blob([buffer], { type: mimeType }),
        `rent-hub-upload.${mimeType.split("/")[1] || "png"}`,
      );

      const response = await fetch(
        `https://api.imgbb.com/1/upload?key=${encodeURIComponent(env.imgbbApiKey)}`,
        { method: "POST", body: form },
      );
      const data = await response.json().catch(() => null);

      if (!response.ok || !data?.success) {
        throw new Error(data?.error?.message || "imgbb rejected the upload.");
      }

      res.status(201).json({
        url: data.data.display_url || data.data.url,
        directUrl: data.data.url,
        thumbUrl: data.data.thumb?.url || data.data.url,
      });
    } catch (error) {
      console.error("Image upload failed:", error.message);
      throw new HttpError(502, "Image upload failed. Please try again.");
    }
  }),
);

export default router;
