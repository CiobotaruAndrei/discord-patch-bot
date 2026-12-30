import type { PersonalAlertRecipient } from "../features/notification-outbox/outboxDelivery.js";

export const noPersonalAlerts: PersonalAlertRecipient = {
  isWaiting: async () => false,
  finish: async () => undefined,
  pause: async () => undefined
};
