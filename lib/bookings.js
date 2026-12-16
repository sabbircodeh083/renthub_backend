import { roundMoney } from "./http.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Inclusive rental duration expressed in the equipment's billing unit. */
export function calculateRentalUnits(startDate, endDate, rentalType) {
  const start = new Date(`${startDate}T00:00:00Z`).getTime();
  const end = new Date(`${endDate}T00:00:00Z`).getTime();
  const days = Math.max(1, Math.floor((end - start) / DAY_MS) + 1);

  if (rentalType === "Weekly") return Math.ceil(days / 7);
  if (rentalType === "Monthly") return Math.ceil(days / 30);
  return days;
}

export function calculateTotalAmount(rentalPrice, units, quantity) {
  return roundMoney(Number(rentalPrice) * units * quantity);
}

/** Quantity already reserved by paid, active bookings that overlap the dates. */
export async function getBookedQuantity(
  bookings,
  equipmentId,
  startDate,
  endDate,
) {
  const rows = await bookings
    .aggregate([
      {
        $match: {
          equipmentId,
          startDate: { $lte: endDate },
          endDate: { $gte: startDate },
          paymentStatus: "paid",
          bookingStatus: { $in: ["confirmed", "active"] },
        },
      },
      { $group: { _id: null, total: { $sum: "$quantity" } } },
    ])
    .toArray();

  return rows[0]?.total || 0;
}

export function bookingStatusLabel(status) {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

export const CANCELLABLE_STATUSES = ["pending", "confirmed"];

export const OWNER_TRANSITIONS = {
  confirmed: ["active", "completed", "cancelled"],
  active: ["completed", "cancelled"],
  pending: ["cancelled"],
};
