import type { CollectionFilter, CollectionUpdate } from "../../shared/collectionQueries.js";
import type { AdminAlertCooldowns } from "../../features/admin-alerts/adminAlerts.js";
import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";
import { errorMessage, isDuplicateKeyError } from "../../shared/errors.js";
import type { LoggerFunction } from "../../shared/logging.js";

export interface AdminAlertCooldownDoc {
  _id: string;
  lastSentAt: Date;
}

interface AdminAlertCooldownsContext {
  env: Pick<RuntimeEnv, "ADMIN_ALERT_COOLDOWN_MS">;
  AdminAlertCooldownModel: {
    updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(filter: CollectionFilter<"adminalertcooldowns", Filter>, update: CollectionUpdate<"adminalertcooldowns", Update>, options?: Record<string, unknown>) => Promise<unknown>;
    findOneAndUpdate: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(filter: CollectionFilter<"adminalertcooldowns", Filter>, update: CollectionUpdate<"adminalertcooldowns", Update>, options?: Record<string, unknown>) => Promise<AdminAlertCooldownDoc | null>;
    create: (doc: AdminAlertCooldownDoc) => Promise<unknown>;
  };
  logger: LoggerFunction;
}

export function createAdminAlertCooldowns({ env, AdminAlertCooldownModel, logger }: AdminAlertCooldownsContext): { adminAlertCooldowns: AdminAlertCooldowns } {
  const recentClaims = new Map<string, number>();

  function forgetExpiredClaims(now: number): void {
    for (const [id, claimedAt] of recentClaims) {
      if (now - claimedAt >= env.ADMIN_ALERT_COOLDOWN_MS) recentClaims.delete(id);
    }
  }

  async function claimInDatabase(id: string, now: Date): Promise<boolean> {
    const expired = await AdminAlertCooldownModel.findOneAndUpdate(
      { _id: id, lastSentAt: { $lte: new Date(now.getTime() - env.ADMIN_ALERT_COOLDOWN_MS) } },
      { $set: { lastSentAt: now } },
      { returnDocument: "before" }
    );
    if (expired) return true;
    try {
      await AdminAlertCooldownModel.create({ _id: id, lastSentAt: now });
      return true;
    } catch (err) {
      if (!isDuplicateKeyError(err)) throw err;
      return false;
    }
  }

  async function claim(id: string, now: Date): Promise<boolean> {
    forgetExpiredClaims(now.getTime());
    let claimed: boolean;
    try {
      claimed = await claimInDatabase(id, now);
    } catch (err) {
      logger("WARN", "ADMIN_ALERT", "Pauza alertelor nu a putut fi citita din baza de date; folosesc pauza din memorie", errorMessage(err));
      claimed = !recentClaims.has(id);
    }
    if (claimed) recentClaims.set(id, now.getTime());
    return claimed;
  }

  async function release(id: string): Promise<void> {
    recentClaims.delete(id);
    try {
      await AdminAlertCooldownModel.updateOne({ _id: id }, { $set: { lastSentAt: new Date(0) } });
    } catch (resetErr) {
      logger("WARN", "ADMIN_ALERT", "Nu am putut reseta cooldown-ul dupa esecul livrarii", errorMessage(resetErr));
    }
  }

  return { adminAlertCooldowns: { claim, release } };
}
