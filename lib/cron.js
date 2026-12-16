import cron from "node-cron";
import { env } from "./env.js";
import { completeExpiredBookings } from "../routes/cron.js";

/**
 * node-cron only runs on a long-lived server. On Vercel the same job is
 * triggered by Vercel Cron through the /cron/complete-rentals route.
 */
export function startCronJobs() {
  if (env.isVercel) return;

  cron.schedule(
    "5 0 * * *",
    async () => {
      try {
        const updated = await completeExpiredBookings();
        console.log(`[cron] completed ${updated} expired rental(s)`);
      } catch (error) {
        console.error("[cron] failed to complete expired rentals:", error);
      }
    },
    { timezone: "Asia/Dhaka" },
  );
}
