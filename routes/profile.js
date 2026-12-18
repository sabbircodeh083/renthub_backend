import { Router } from "express";
import { getCollections } from "../lib/db.js";
import { asyncHandler } from "../lib/http.js";
import { validateProfilePayload } from "../lib/validate.js";
import { publicUser, verifyToken } from "../middleware/auth.js";

const router = Router();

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

export default router;
