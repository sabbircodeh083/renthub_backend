import { Router } from "express";
import { getCollections } from "../lib/db.js";
import {
  asyncHandler,
  getPagination,
  HttpError,
  paginated,
  serialize,
  serializeList,
  toObjectId,
} from "../lib/http.js";
import { monthlySeries } from "../lib/analytics.js";
import { OWNER_TRANSITIONS } from "../lib/bookings.js";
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

// GET /owner/bookings — rental requests for the owner's equipment.
router.get(
  "/owner/bookings",
  verifyOwner,
  asyncHandler(async (req, res) => {
    const { bookings } = await getCollections();
    const { page, limit, skip } = getPagination(req.query, 10, 50);
    const filter = { ownerId: req.user.id };

    const [items, total] = await Promise.all([
      bookings.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      bookings.countDocuments(filter),
    ]);

    res.status(200).json(paginated(serializeList(items), total, page, limit));
  }),
);

// PATCH /owner/bookings/:id — owner updates the booking status for their item.
router.patch(
  "/owner/bookings/:id",
  verifyOwner,
  asyncHandler(async (req, res) => {
    const { bookings } = await getCollections();
    const id = toObjectId(req.params.id, "booking id");
    const booking = await bookings.findOne({ _id: id });

    if (!booking) {
      throw new HttpError(404, "Booking not found.");
    }

    if (booking.ownerId !== req.user.id) {
      throw new HttpError(403, "You can only manage bookings for your own equipment.");
    }

    const nextStatus = String(req.body?.bookingStatus ?? "").trim();
    const allowed = OWNER_TRANSITIONS[booking.bookingStatus] || [];

    if (!allowed.includes(nextStatus)) {
      throw new HttpError(
        400,
        `A ${booking.bookingStatus} booking cannot be changed to ${nextStatus || "that status"}.`,
      );
    }

    if (
      booking.paymentStatus !== "paid" &&
      ["active", "completed"].includes(nextStatus)
    ) {
      throw new HttpError(400, "Only paid bookings can be activated or completed.");
    }

    const updated = { bookingStatus: nextStatus, updatedAt: new Date() };

    await bookings.updateOne({ _id: id }, { $set: updated });

    res.status(200).json({
      message: `Booking marked as ${nextStatus}.`,
      booking: serialize({ ...booking, ...updated }),
    });
  }),
);

// GET /owner/analytics — dashboard metrics for the signed-in owner.
router.get(
  "/owner/analytics",
  verifyOwner,
  asyncHandler(async (req, res) => {
    const { equipment, bookings, payments } = await getCollections();
    const ownerId = req.user.id;

    const [
      totalEquipment,
      approvedEquipment,
      pendingEquipment,
      totalBookings,
      completedRentals,
      revenueRows,
      monthlyEarnings,
      monthlyBookings,
      recentBookings,
    ] = await Promise.all([
      equipment.countDocuments({ ownerId }),
      equipment.countDocuments({ ownerId, status: "approved" }),
      equipment.countDocuments({ ownerId, status: "pending" }),
      bookings.countDocuments({ ownerId }),
      bookings.countDocuments({ ownerId, bookingStatus: "completed" }),
      payments
        .aggregate([
          { $match: { ownerId, status: "succeeded" } },
          { $group: { _id: null, total: { $sum: "$amount" } } },
        ])
        .toArray(),
      monthlySeries(
        payments,
        { ownerId, status: "succeeded" },
        "createdAt",
        "amount",
      ),
      monthlySeries(bookings, { ownerId }, "createdAt", null),
      bookings.find({ ownerId }).sort({ createdAt: -1 }).limit(5).toArray(),
    ]);

    res.status(200).json({
      totalEquipment,
      approvedEquipment,
      pendingEquipment,
      totalBookings,
      completedRentals,
      totalEarnings: Math.round((revenueRows[0]?.total || 0) * 100) / 100,
      monthlyEarnings,
      monthlyBookings,
      recentBookings: serializeList(recentBookings),
    });
  }),
);

export default router;
