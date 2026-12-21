import { definePlugin } from "nitro";
import { deliverDueReminders } from "../src/cloud/reminder-delivery";

// Nitro owns the deployed Worker entrypoint, including scheduled events.
export default definePlugin((nitro) => {
  nitro.hooks.hook("cloudflare:scheduled", async ({ env }) => {
    const runtime = env as Cloudflare.Env & {
      VAPID_PUBLIC_KEY?: string;
      VAPID_PRIVATE_KEY?: string;
      VAPID_SUBJECT?: string;
    };
    if (runtime.DB) await deliverDueReminders(runtime.DB, runtime);
  });
});
