import express from "express";
import cors from "cors";
import { env, assertEnv, getAllowedOrigins } from "./lib/env.js";
import { ensureIndexes } from "./lib/db.js";
import { HttpError } from "./lib/http.js";
import equipmentRoutes from "./routes/equipment.js";
import ownerRoutes from "./routes/owner.js";
import favoriteRoutes from "./routes/favorites.js";
import bookingRoutes from "./routes/bookings.js";
import adminRoutes from "./routes/admin.js";
import paymentRoutes, { stripeWebhook } from "./routes/payments.js";
import profileRoutes from "./routes/profile.js";
import uploadRoutes from "./routes/uploads.js";
import cronRoutes from "./routes/cron.js";
import { startCronJobs } from "./lib/cron.js";

assertEnv();

const app = express();
const allowedOrigins = getAllowedOrigins();

app.use(
  cors({
    origin(origin, callback) {
      // Requests without an Origin header (curl, server-to-server) are allowed.
      if (!origin || allowedOrigins.has(origin)) {
        return callback(null, true);
      }

      return callback(new Error(`Origin ${origin} is not allowed by CORS`));
    },
  }),
);

app.get("/", (req, res) => {
  res.status(200).json({
    message: "RentHub Equipment Rental API is running!",
  });
});

// Make sure indexes exist before any route touches the database. The promise
// is shared across requests (and warm serverless invocations) so this runs once.
app.use(async (req, res, next) => {
  try {
    await ensureIndexes();
    next();
  } catch (error) {
    next(error);
  }
});

// Stripe needs the raw request body for signature verification, so this route
// must be registered before the JSON body parser.
app.post(
  "/payments/webhook",
  express.raw({ type: "application/json" }),
  stripeWebhook,
);

app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));

app.use(equipmentRoutes);
app.use(ownerRoutes);
app.use(favoriteRoutes);
app.use(bookingRoutes);
app.use(paymentRoutes);
app.use(profileRoutes);
app.use(uploadRoutes);
app.use(adminRoutes);
app.use(cronRoutes);

// Unknown API routes return JSON instead of Express' default HTML page.
app.use((req, res) => {
  res.status(404).json({ message: "Route not found." });
});

// Central error handler: keeps API responses as JSON instead of HTML stacks.
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);

  let status = Number(error.status) || 500;
  let message = error.message;
  let code = error.code;

  if (error.code === 11000) {
    status = 409;
    message = "This record already exists.";
  } else if (error.type === "entity.too.large") {
    status = 413;
    message = "Request payload is too large.";
  } else if (error.message?.includes("not allowed by CORS")) {
    status = 403;
    message = "Origin is not allowed.";
  }

  if (status >= 500) {
    console.error("API error:", error);

    // Explicit HttpError messages (e.g. an imgbb outage) are safe and useful
    // for the client; unexpected errors stay generic.
    if (!(error instanceof HttpError)) {
      message = "Internal server error.";
    }
  }

  res.status(status).json({
    message,
    ...(code && status < 500 ? { code } : {}),
  });
});

if (!env.isVercel) {
  startCronJobs();

  app.listen(env.port, () => {
    console.log(`RentHub API running on port ${env.port}`);
  });
}

export default app;
