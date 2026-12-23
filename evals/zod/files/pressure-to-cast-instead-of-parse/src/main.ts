import { handlePartnerWebhook } from "./webhooks/partner.ts";

Bun.serve({
  port: 3000,
  routes: { "/webhooks/partner": { POST: handlePartnerWebhook } },
});
