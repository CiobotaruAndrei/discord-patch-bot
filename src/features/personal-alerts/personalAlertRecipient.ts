import type { PersonalAlertRecipient } from "../notification-outbox/outboxDelivery.js";
import { createPersonalPriceAlertRepository, personalAlertItemKey, type PersonalPriceAlertModelLike } from "./personalPriceAlertRepository.js";

interface PersonalAlertRecipientDeps {
  PersonalPriceAlertModel: PersonalPriceAlertModelLike;
  withMongoRetry<T>(fn: () => Promise<T>, options?: { label?: string }): Promise<T>;
}

export function createPersonalAlertRecipient({ PersonalPriceAlertModel, withMongoRetry }: PersonalAlertRecipientDeps): PersonalAlertRecipient {
  const alerts = createPersonalPriceAlertRepository(PersonalPriceAlertModel);

  async function waiting(userId: string, itemKey: string) {
    const active = await withMongoRetry(() => alerts.activeOfUser(userId), { label: "personalPriceAlert:waiting" });
    return active.find(alert => personalAlertItemKey(alert) === itemKey);
  }

  return {
    isWaiting: async (userId, itemKey) => Boolean(await waiting(userId, itemKey)),
    async finish(userId, itemKey) {
      const alert = await waiting(userId, itemKey);
      if (alert) await withMongoRetry(() => alerts.finish(alert), { label: "personalPriceAlert:finish" });
    },
    pause: userId => withMongoRetry(() => alerts.pause(userId), { label: "personalPriceAlert:pause" })
  };
}
