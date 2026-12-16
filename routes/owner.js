import { Router } from "express";
import { getCollections } from "../lib/db.js";
import {
  asyncHandler,
  HttpError,
  serialize,
  serializeList,
  toObjectId,
} from "../lib/http.js";
import { validateEquipmentPayload } from "../lib/validate.js";
import { verifyOwner } from "../middleware/auth.js";

const router = Router();

// POST /equipment — owners list new equipment (always starts as pending).
router.post(
  "/equipment",
  verifyOwner,
  asyncHandler(async (req, res) => {
    const { equipment } = await getCollections();
    const values = validateEquipmentPayload(req.body);
    const now = new Date();

    const document = {
      ...values,
      status: "pending",
      ownerId: req.user.id,
      ownerName: req.user.name,
      ownerEmail: req.user.email,
      ownerImage: req.user.image || null,
      createdAt: now,
      updatedAt: now,
    };

    const result = await equipment.insertOne(document);

    res.status(201).json({
      message: "Equipment submitted for approval.",
      equipment: serialize({ ...document, _id: result.insertedId }),
    });
  }),
);

// GET /owner/equipment — every item belonging to the signed-in owner.
router.get(
  "/owner/equipment",
  verifyOwner,
  asyncHandler(async (req, res) => {
    const { equipment } = await getCollections();
    const items = await equipment
      .find({ ownerId: req.user.id })
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).json(serializeList(items));
  }),
);

// PATCH /equipment/:id — owners can edit only their own equipment.
router.patch(
  "/equipment/:id",
  verifyOwner,
  asyncHandler(async (req, res) => {
    const { equipment } = await getCollections();
    const id = toObjectId(req.params.id, "equipment id");
    const existing = await equipment.findOne({ _id: id });

    if (!existing) {
      throw new HttpError(404, "Equipment not found.");
    }

    if (existing.ownerId !== req.user.id) {
      throw new HttpError(403, "You can only update your own equipment.");
    }

    const updates = validateEquipmentPayload(req.body, { partial: true });
    const updated = {
      ...updates,
      // Edited listings go back through admin approval.
      status: "pending",
      updatedAt: new Date(),
    };

    await equipment.updateOne({ _id: id }, { $set: updated });

    res.status(200).json({
      message: "Equipment updated and sent for re-approval.",
      equipment: serialize({ ...existing, ...updated }),
    });
  }),
);

// DELETE /equipment/:id — remove an owner's own equipment and its favorites.
router.delete(
  "/equipment/:id",
  verifyOwner,
  asyncHandler(async (req, res) => {
    const { equipment, favorites } = await getCollections();
    const id = toObjectId(req.params.id, "equipment id");
    const existing = await equipment.findOne({ _id: id });

    if (!existing) {
      throw new HttpError(404, "Equipment not found.");
    }

    if (existing.ownerId !== req.user.id) {
      throw new HttpError(403, "You can only delete your own equipment.");
    }

    await Promise.all([
      equipment.deleteOne({ _id: id }),
      favorites.deleteMany({ equipmentId: id.toString() }),
    ]);

    res.status(200).json({ message: "Equipment deleted successfully." });
  }),
);

export default router;
