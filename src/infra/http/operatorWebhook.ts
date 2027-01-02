import type { OperatorWebhook } from "../../features/admin-alerts/adminAlertDestinations.js";

interface OperatorWebhookDeps {
  url: string;
  http: { post: (url: string, data: unknown, config: { timeout: number }) => Promise<unknown> };
}

const WEBHOOK_TIMEOUT_MS = 5_000;

export function createOperatorWebhook({ url, http }: OperatorWebhookDeps): OperatorWebhook {
  return {
    configured: Boolean(url),
    async post(payload) {
      await http.post(url, payload, { timeout: WEBHOOK_TIMEOUT_MS });
    }
  };
}
