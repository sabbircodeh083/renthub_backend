import { Router } from "express";
import { getCollections, ObjectId } from "../lib/db.js";
import {
  asyncHandler,
  HttpError,
  serializeList,
  toObjectId,
} from "../lib/http.js";
import { verifyRenter } from "../middleware/auth.js";

const router = Router();

// GET /favorites — the customer's saved equipment, newest favorite first.
router.get(
  "/favorites",
  verifyRenter,
  asyncHandler(async (req, res) => {
    const { favorites, equipment } = await getCollections();

    const saved = await favorites
      .find({ userId: req.user.id })
      .sort({ createdAt: -1 })
      .toArray();

    if (saved.length === 0) {
      return res.status(200).json([]);
    }

    const ids = saved
      .map((row) => row.equipmentId)
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));

    const items = await equipment.find({ _id: { $in: ids } }).toArray();
    const byId = new Map(items.map((item) => [item._id.toString(), item]));

    const ordered = saved
      .map((row) => {
        const item = byId.get(row.equipmentId);
        if (!item) return null;
        return { ...item, favoritedAt: row.createdAt };
      })
      .filter(Boolean);

    res.status(200).json(serializeList(ordered));
  }),
);

// POST /favorites — add an equipment item to favorites (idempotent per user).
router.post(
  "/favorites",
  verifyRenter,
  asyncHandler(async (req, res) => {
    const { favorites, equipment } = await getCollections();
    const equipmentId = toObjectId(req.body?.equipmentId, "equipment id");
    const item = await equipment.findOne({ _id: equipmentId });

    if (!item) {
      throw new HttpError(404, "Equipment not found.");
    }

    const existing = await favorites.findOne({
      userId: req.user.id,
      equipmentId: equipmentId.toString(),
    });

    if (existing) {
      return res.status(200).json({ message: "Already in favorites." });
    }

    await favorites.insertOne({
      userId: req.user.id,
      equipmentId: equipmentId.toString(),
      createdAt: new Date(),
    });

    res.status(201).json({ message: "Added to favorites." });
  }),
);

// DELETE /favorites/:equipmentId — remove an item from favorites.
router.delete(
  "/favorites/:equipmentId",
  verifyRenter,
  asyncHandler(async (req, res) => {
    const { favorites } = await getCollections();
    const equipmentId = toObjectId(req.params.equipmentId, "equipment id");

    await favorites.deleteOne({
      userId: req.user.id,
      equipmentId: equipmentId.toString(),
    });

    res.status(200).json({ message: "Removed from favorites." });
  }),
);

export default router;
