import { Router } from "express";
import { getCollections, ObjectId } from "../lib/db.js";
import { env } from "../lib/env.js";
import {
  asyncHandler,
  HttpError,
  roundMoney,
  serialize,
  toObjectId,
} from "../lib/http.js";
import { getStripe, stripeErrorMessage } from "../lib/stripe.js";
import { verifyRenter } from "../middleware/auth.js";

const router = Router();

function paymentIntentId(intent) {
  if (!intent) return null;
  return typeof intent === "string" ? intent : intent.id || null;
}

/**
 * Marks a booking as paid and records its payment. Safe to call repeatedly
 * (webhook + success-page verification) thanks to the unique session index.
 */
export async function finalizeBookingPayment(session) {
  if (!session) return null;

  const bookingId = session.metadata?.bookingId;

  if (!bookingId || !ObjectId.isValid(bookingId)) return null;

  const { bookings, payments } = await getCollections();
  const booking = await bookings.findOne({ _id: new ObjectId(bookingId) });

  if (!booking) return null;

  if (session.payment_status !== "paid") {
    return { paid: false, booking: serialize(booking), payment: null };
  }

  const now = new Date();
  const intentId = paymentIntentId(session.payment_intent);
  const updated = {
    paymentStatus: "paid",
    bookingStatus:
      booking.bookingStatus === "pending" ? "confirmed" : booking.bookingStatus,
    stripeSessionId: session.id,
    stripePaymentIntentId: intentId,
    paidAt: booking.paidAt || now,
    updatedAt: now,
  };

  await bookings.updateOne({ _id: booking._id }, { $set: updated });

  const payment = {
    bookingId: booking._id.toString(),
    customerId: booking.customerId,
    customerName: booking.customerName,
    customerEmail: booking.customerEmail,
    ownerId: booking.ownerId,
    ownerName: booking.ownerName,
    equipmentId: booking.equipmentId,
    equipmentName: booking.equipmentName,
    amount: roundMoney((session.amount_total ?? 0) / 100),
    currency: String(session.currency || "usd").toUpperCase(),
    status: "succeeded",
    stripeSessionId: session.id,
    stripePaymentIntentId: intentId,
    transactionId: intentId || session.id,
    createdAt: now,
  };

  await payments.updateOne(
    { stripeSessionId: session.id },
    { $setOnInsert: payment },
    { upsert: true },
  );

  const savedPayment = await payments.findOne({ stripeSessionId: session.id });

  return {
    paid: true,
    booking: serialize({ ...booking, ...updated }),
    payment: serialize(savedPayment),
  };
}

// POST /payments/checkout — create a Stripe Checkout Session for a booking.
router.post(
  "/payments/checkout",
  verifyRenter,
  asyncHandler(async (req, res) => {
    const { bookings } = await getCollections();
    const bookingId = toObjectId(req.body?.bookingId, "booking id");
    const booking = await bookings.findOne({ _id: bookingId });

    if (!booking) {
      throw new HttpError(404, "Booking not found.");
    }

    if (booking.customerId !== req.user.id) {
      throw new HttpError(403, "You can only pay for your own bookings.");
    }

    if (booking.paymentStatus === "paid") {
      throw new HttpError(409, "This booking has already been paid.", "ALREADY_PAID");
    }

    if (booking.bookingStatus === "cancelled") {
      throw new HttpError(400, "Cancelled bookings cannot be paid.");
    }

    const amountInCents = Math.round(Number(booking.totalAmount) * 100);

    if (!Number.isFinite(amountInCents) || amountInCents < 50) {
      throw new HttpError(400, "Booking amount is too small to charge.");
    }

    try {
      const stripe = getStripe();
      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        customer_email: booking.customerEmail,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: "usd",
              unit_amount: amountInCents,
              product_data: {
                name: `RentHub — ${booking.equipmentName}`,
                description: `${booking.quantity} unit(s) · ${booking.rentalType} rental · ${booking.startDate} to ${booking.endDate}`,
              },
            },
          },
        ],
        metadata: {
          bookingId: booking._id.toString(),
          customerId: booking.customerId,
        },
        success_url: `${env.clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${env.clientUrl}/payment/cancel?booking_id=${booking._id.toString()}`,
      });

      await bookings.updateOne(
        { _id: booking._id },
        { $set: { stripeSessionId: session.id, updatedAt: new Date() } },
      );

      res.status(200).json({ url: session.url, sessionId: session.id });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(502, stripeErrorMessage(error), "STRIPE_ERROR");
    }
  }),
);

// GET /payments/verify?session_id=... — success-page confirmation fallback.
router.get(
  "/payments/verify",
  verifyRenter,
  asyncHandler(async (req, res) => {
    const sessionId = String(req.query.session_id ?? "").trim();

    if (!sessionId) {
      throw new HttpError(400, "Missing Stripe session id.");
    }

    try {
      const stripe = getStripe();
      const session = await stripe.checkout.sessions.retrieve(sessionId);

      if (session.metadata?.customerId !== req.user.id) {
        throw new HttpError(403, "This payment does not belong to your account.");
      }

      const result = await finalizeBookingPayment(session);

      if (!result) {
        throw new HttpError(404, "Booking not found for this payment.");
      }

      res.status(200).json({
        paid: result.paid,
        booking: result.booking,
        payment: result.payment,
      });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(502, stripeErrorMessage(error), "STRIPE_ERROR");
    }
  }),
);

// POST /payments/webhook — registered with express.raw before the JSON parser.
export async function stripeWebhook(req, res) {
  try {
    const stripe = getStripe();
    let event = null;

    if (Buffer.isBuffer(req.body)) {
      if (!env.stripeWebhookSecret) {
        return res.status(503).json({ message: "Webhook secret is not configured." });
      }

      const signature = req.headers["stripe-signature"];

      try {
        event = stripe.webhooks.constructEvent(
          req.body,
          signature,
          env.stripeWebhookSecret,
        );
      } catch {
        return res.status(400).json({ message: "Invalid Stripe signature." });
      }
    } else if (req.body && typeof req.body === "object" && req.body.type) {
      // Some serverless runtimes pre-parse the JSON body. In that case the
      // event is re-verified by retrieving the session directly from Stripe.
      event = req.body;
    } else {
      return res.status(400).json({ message: "Invalid webhook payload." });
    }

    const relevantEvents = [
      "checkout.session.completed",
      "checkout.session.async_payment_succeeded",
    ];

    if (relevantEvents.includes(event.type)) {
      const sessionId = event.data?.object?.id;

      if (sessionId) {
        const session = Buffer.isBuffer(req.body)
          ? event.data.object
          : await stripe.checkout.sessions.retrieve(sessionId);

        await finalizeBookingPayment(session);
      }
    }

    res.status(200).json({ received: true });
  } catch (error) {
    console.error("Stripe webhook error:", error);
    res.status(500).json({ message: "Webhook processing failed." });
  }
}

export default router;
