import "dotenv/config";

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

const clientUrl = clean(process.env.CLIENT_URL).replace(/\/+$/, "");

export const env = {
  port: Number(process.env.PORT) || 8000,
  clientUrl,
  mongoUri: clean(process.env.MONGODB_URI),
  dbName: clean(process.env.MONGODB_DB_NAME) || "Renthub",
  stripeSecretKey: clean(process.env.STRIPE_SECRET_KEY),
  stripeWebhookSecret: clean(process.env.STRIPE_WEBHOOK_SECRET),
  imgbbApiKey: clean(process.env.IMGBB_API_KEY),
  cronSecret: clean(process.env.CRON_SECRET),
  isVercel: Boolean(process.env.VERCEL),
};

export function assertEnv() {
  const missing = [];

  if (!env.clientUrl) missing.push("CLIENT_URL");
  if (!env.mongoUri) missing.push("MONGODB_URI");

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missing.join(", ")}`,
    );
  }
}

export function getAllowedOrigins() {
  const origins = new Set();

  if (env.clientUrl) origins.add(env.clientUrl);

  if (!env.isVercel) {
    origins.add("http://localhost:3000");
    origins.add("http://127.0.0.1:3000");
  }

  return origins;
}
