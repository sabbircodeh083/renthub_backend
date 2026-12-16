import Stripe from "stripe";
import { env } from "./env.js";
import { HttpError } from "./http.js";

let stripeClient = null;

export function getStripe() {
  if (!env.stripeSecretKey) {
    throw new HttpError(
      500,
      "Stripe is not configured on the server.",
      "STRIPE_NOT_CONFIGURED",
    );
  }

  if (!stripeClient) {
    stripeClient = new Stripe(env.stripeSecretKey);
  }

  return stripeClient;
}

export function stripeErrorMessage(error) {
  if (error?.type === "StripeAuthenticationError") {
    return "Stripe credentials are invalid. Check STRIPE_SECRET_KEY.";
  }

  return error?.message || "Payment provider request failed.";
}
