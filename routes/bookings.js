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

export default router;
