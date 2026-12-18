import { Router } from "express";
import { getCollections } from "../lib/db.js";
import {
  asyncHandler,
  HttpError,
  paginated,
  getPagination,
  serialize,
  serializeList,
  toObjectId,
} from "../lib/http.js";
import {
  calculateRentalUnits,
  calculateTotalAmount,
  getBookedQuantity,
} from "../lib/bookings.js";
import { validateBookingPayload } from "../lib/validate.js";
import { verifyRenter } from "../middleware/auth.js";

const router = Router();

// POST /bookings — create a pending (unpaid) booking after an availability check.
router.post(
  "/bookings",
  verifyRenter,
  asyncHandler(async (req, res) => {
    const { equipment, bookings } = await getCollections();
    const payload = validateBookingPayload(req.body ?? {});
    const equipmentId = toObjectId(payload.equipmentId, "equipment id");
    const item = await equipment.findOne({ _id: equipmentId });

    if (!item) {
      throw new HttpError(404, "Equipment not found.");
    }

    if (item.status !== "approved") {
      throw new HttpError(400, "This equipment is not available for booking yet.");
    }

    const alreadyBooked = await getBookedQuantity(
      bookings,
      equipmentId.toString(),
      payload.startDate,
      payload.endDate,
    );
    const remaining = Math.max(0, item.availableQuantity - alreadyBooked);

    if (payload.quantity > remaining) {
      throw new HttpError(
        409,
        remaining === 0
          ? "This equipment is fully booked for the selected dates."
          : `Only ${remaining} unit${remaining === 1 ? "" : "s"} available for the selected dates.`,
        "INSUFFICIENT_AVAILABILITY",
      );
    }

    const units = calculateRentalUnits(
      payload.startDate,
      payload.endDate,
      item.rentalType,
    );
    const totalAmount = calculateTotalAmount(
      item.rentalPrice,
      units,
      payload.quantity,
    );
    const now = new Date();

    const booking = {
      equipmentId: equipmentId.toString(),
      equipmentName: item.name,
      equipmentImage: item.imageUrl,
      equipmentCategory: item.category,
      equipmentLocation: item.location,
      rentalPrice: item.rentalPrice,
      rentalType: item.rentalType,
      ownerId: item.ownerId,
      ownerName: item.ownerName,
      ownerEmail: item.ownerEmail,
      ownerImage: item.ownerImage || null,
      customerId: req.user.id,
      customerName: req.user.name,
      customerEmail: req.user.email,
      customerImage: req.user.image || null,
      startDate: payload.startDate,
      endDate: payload.endDate,
      quantity: payload.quantity,
      contactNumber: payload.contactNumber,
      deliveryAddress: payload.deliveryAddress,
      notes: payload.notes,
      durationUnits: units,
      totalAmount,
      paymentStatus: "unpaid",
      bookingStatus: "pending",
      stripeSessionId: null,
      stripePaymentIntentId: null,
      createdAt: now,
      updatedAt: now,
    };

    const result = await bookings.insertOne(booking);

    res.status(201).json({
      message: "Booking created. Continue to payment to confirm it.",
      booking: serialize({ ...booking, _id: result.insertedId }),
    });
  }),
);

// GET /bookings/my — the signed-in customer's bookings, newest first.
router.get(
  "/bookings/my",
  verifyRenter,
  asyncHandler(async (req, res) => {
    const { bookings } = await getCollections();
    const { page, limit, skip } = getPagination(req.query, 10, 50);
    const filter = { customerId: req.user.id };

    const [items, total, unpaidCount] = await Promise.all([
      bookings.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      bookings.countDocuments(filter),
      bookings.countDocuments({
        ...filter,
        paymentStatus: "unpaid",
        bookingStatus: { $ne: "cancelled" },
      }),
    ]);

    res.status(200).json({
      ...paginated(serializeList(items), total, page, limit),
      unpaidCount,
    });
  }),
);

// GET /bookings/:id — a single booking owned by the signed-in customer.
router.get(
  "/bookings/:id",
  verifyRenter,
  asyncHandler(async (req, res) => {
    const { bookings } = await getCollections();
    const id = toObjectId(req.params.id, "booking id");
    const booking = await bookings.findOne({ _id: id });

    if (!booking) {
      throw new HttpError(404, "Booking not found.");
    }

    if (booking.customerId !== req.user.id) {
      throw new HttpError(403, "You can only view your own bookings.");
    }

    res.status(200).json(serialize(booking));
  }),
);

// PATCH /bookings/:id/cancel — the customer can cancel a pending/confirmed booking.
router.patch(
  "/bookings/:id/cancel",
  verifyRenter,
  asyncHandler(async (req, res) => {
    const { bookings } = await getCollections();
    const id = toObjectId(req.params.id, "booking id");
    const booking = await bookings.findOne({ _id: id });

    if (!booking) {
      throw new HttpError(404, "Booking not found.");
    }

    if (booking.customerId !== req.user.id) {
      throw new HttpError(403, "You can only cancel your own bookings.");
    }

    if (!["pending", "confirmed"].includes(booking.bookingStatus)) {
      throw new HttpError(
        400,
        `Bookings that are ${booking.bookingStatus} cannot be cancelled.`,
      );
    }

    const updated = {
      bookingStatus: "cancelled",
      updatedAt: new Date(),
    };

    await bookings.updateOne({ _id: id }, { $set: updated });

    res.status(200).json({
      message: "Booking cancelled.",
      booking: serialize({ ...booking, ...updated }),
    });
  }),
);

export default router;
