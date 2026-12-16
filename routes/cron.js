import { Router } from "express";
import { getCollections } from "../lib/db.js";
import { env } from "../lib/env.js";
import { asyncHandler, HttpError, todayString } from "../lib/http.js";

const router = Router();

/** Marks paid bookings whose rental end date has passed as completed. */
export async function completeExpiredBookings() {
  const { bookings } = await getCollections();
  const today = todayString();

  const result = await bookings.updateMany(
    {
      paymentStatus: "paid",
      bookingStatus: { $in: ["confirmed", "active"] },
      endDate: { $lt: today },
    },
    { $set: { bookingStatus: "completed", completedAt: new Date(), updatedAt: new Date() } },
  );

  return result.modifiedCount || 0;
}

// GET|POST /cron/complete-rentals — Vercel Cron target (also callable manually).
router.all(
  "/cron/complete-rentals",
  asyncHandler(async (req, res) => {
    if (env.cronSecret) {
      const header = req.headers.authorization || "";
      const bearer = header.startsWith("Bearer ") ? header.slice(7) : "";
      const provided = bearer || String(req.query.secret || "");

      if (provided !== env.cronSecret) {
        throw new HttpError(401, "Invalid cron secret.");
      }
    } else if (env.isVercel) {
      throw new HttpError(503, "CRON_SECRET is not configured.");
    }

    const updated = await completeExpiredBookings();

    res.status(200).json({
      message: "Expired rentals processed.",
      updated,
      date: todayString(),
    });
  }),
);

export default router;
