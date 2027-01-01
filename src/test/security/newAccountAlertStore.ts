import { requiredText } from "../requiredValues.js";

export const FIXED_NOW = Date.parse("2026-07-18T12:00:00.000Z");

interface Row {
  guildId?: string;
  userId?: string;
  status: string;
  claimToken?: string;
  leaseUntil: Date;
  sendingAt?: Date;
  deliveredAt?: Date;
}

interface MemoryOptions {
  failStatuses?: string[];
}

function statusMatches(expected: unknown, actual: string): boolean {
  if (typeof expected === "string") return expected === actual;
  if (expected && typeof expected === "object" && "$in" in expected) {
    const allowed = (expected as { $in?: unknown }).$in;
    return Array.isArray(allowed) && allowed.includes(actual);
  }
  return false;
}

function duplicateKey(): Error {
  return Object.assign(new Error("duplicate key"), { code: 11000 });
}

export function newAccountAlertStore(nowFn: () => number = () => FIXED_NOW, opts: MemoryOptions = {}) {
  const rows = new Map<string, Row>();
  const failing = new Set(opts.failStatuses ?? []);
  return {
    rows,
    model: {
      findOneAndUpdate: async (filter: Record<string, object | string | object[]>, update: { $set?: Record<string, string | Date> }) => {
        const id = requiredText(filter._id);
        const current = rows.get(id);
        const now = nowFn();
        if (current && ["delivered", "sent-unconfirmed", "sending"].includes(current.status)) throw duplicateKey();
        if (current && current.leaseUntil.getTime() > now) throw duplicateKey();
        const row: Row = {
          guildId: String(update.$set?.guildId ?? ""),
          userId: String(update.$set?.userId ?? ""),
          status: requiredText(update.$set?.status),
          claimToken: requiredText(update.$set?.claimToken),
          leaseUntil: new Date(requiredText(update.$set?.leaseUntil))
        };
        rows.set(id, row);
        return row;
      },
      updateOne: async (filter: Record<string, unknown>, update: { $set?: Record<string, string | Date>; $unset?: Record<string, string> }) => {
        const nextStatus = update.$set?.status;
        if (typeof nextStatus === "string" && failing.has(nextStatus)) throw new Error("mongo down");
        const row = rows.get(requiredText(filter._id));
        if (!row || row.claimToken !== filter.claimToken || !statusMatches(filter.status, row.status)) return { modifiedCount: 0 };
        if (update.$set?.status) row.status = String(update.$set.status);
        if (update.$set?.deliveredAt) row.deliveredAt = new Date(String(update.$set.deliveredAt));
        if (update.$set?.leaseUntil) row.leaseUntil = new Date(String(update.$set.leaseUntil));
        if (update.$set?.sendingAt) row.sendingAt = new Date(String(update.$set.sendingAt));
        if (update.$unset?.claimToken !== undefined) delete row.claimToken;
        if (update.$unset?.sendingAt !== undefined) delete row.sendingAt;
        return { modifiedCount: 1 };
      },
      updateMany: async (filter: Record<string, unknown>, update: { $set?: Record<string, string | Date>; $unset?: Record<string, string> }) => {
        const before = filter.sendingAt && typeof filter.sendingAt === "object" && "$lte" in filter.sendingAt
          ? new Date(requiredText((filter.sendingAt as { $lte?: unknown }).$lte)).getTime()
          : Number.POSITIVE_INFINITY;
        let modifiedCount = 0;
        for (const row of rows.values()) {
          if (row.status !== filter.status) continue;
          if (!row.sendingAt || row.sendingAt.getTime() > before) continue;
          row.status = requiredText(update.$set?.status);
          delete row.sendingAt;
          modifiedCount++;
        }
        return { modifiedCount };
      },
      countDocuments: async (filter: Record<string, unknown>) => {
        let total = 0;
        for (const row of rows.values()) {
          if (row.guildId === filter.guildId && row.status === filter.status) total++;
        }
        return total;
      }
    }
  };
}
