import express from "express";
import cors from "cors";
import { env, assertEnv, getAllowedOrigins } from "./lib/env.js";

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

if (!env.isVercel) {
  app.listen(env.port, () => {
    console.log(`RentHub API running on port ${env.port}`);
  });
}

export default app;
