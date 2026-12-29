import { MODERATION_FIELDS } from "../../../shared/guildModerationFields.js";
import { YOUTUBE_FIELDS } from "../../../shared/guildYoutubeFields.js";
import { SECURITY_FIELDS_BEFORE_PROTECTIONS } from "./securityFieldsBeforeProtections.js";

import type { Migration } from "./migrationTypes.js";

interface ReconciledDomain {
  collection: string;
  fields: readonly string[];
  latestWriter: "guilds" | "dedicated";
}

const DOMAINS: readonly ReconciledDomain[] = [
  { collection: "guildModeration", fields: MODERATION_FIELDS, latestWriter: "guilds" },
  { collection: "guildSecurity", fields: SECURITY_FIELDS_BEFORE_PROTECTIONS, latestWriter: "guilds" },
  { collection: "guildYoutubeState", fields: YOUTUBE_FIELDS, latestWriter: "dedicated" }
];

const DATE_FIELDS = new Set(["appliedAt", "expiresAt", "warnedAt", "subscribedAt", "lastCheckedAt"]);
const DATED_LISTS = ["moderationTimeouts", "moderationMutes", "moderationWarnings", "youtubeChannels"];

function withRealDates(entry: unknown): unknown {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
  return Object.fromEntries(Object.entries(entry).map(([key, value]: [string, unknown]) => {
    if (!DATE_FIELDS.has(key) || typeof value !== "string") return [key, value];
    const parsed = new Date(value);
    return [key, Number.isNaN(parsed.getTime()) ? value : parsed];
  }));
}

function hasTextDates(entry: unknown): boolean {
  return entry instanceof Object
    && Object.entries(entry).some(([key, value]: [string, unknown]) => DATE_FIELDS.has(key) && typeof value === "string");
}

const m20_reconcileSliceFieldsWrittenToGuilds: Migration = {
  id: 20,
  name: "reconcile-slice-fields-written-to-guilds",
  async up(db) {
    const guilds = db.collection("guilds");
    for (const { collection, fields, latestWriter } of DOMAINS) {
      const dedicated = db.collection(collection);
      const projection = Object.fromEntries(fields.map(field => [field, 1]));
      const anyField = fields.map(field => ({ [field]: { $exists: true } }));

      for await (const guild of guilds.find({ $or: anyField }, { projection })) {
        const current = latestWriter === "dedicated" ? await dedicated.findOne({ _id: guild._id }) : null;
        const moved = Object.fromEntries(
          fields
            .filter(field => guild[field] !== undefined && current?.[field] === undefined)
            .map(field => [field, guild[field]])
        );
        if (Object.keys(moved).length > 0) {
          await dedicated.updateOne({ _id: guild._id }, { $set: moved }, { upsert: true });
        }
        await guilds.updateOne({ _id: guild._id }, { $unset: Object.fromEntries(fields.map(field => [field, ""])) });
      }

      const datedLists = DATED_LISTS.filter(field => fields.includes(field));
      if (datedLists.length === 0) continue;
      const listed = datedLists.map(field => ({ [`${field}.0`]: { $exists: true } }));
      for await (const document of dedicated.find({ $or: listed })) {
        const repaired: Record<string, unknown> = {};
        for (const field of datedLists) {
          const entries = document[field];
          if (Array.isArray(entries) && entries.some(hasTextDates)) repaired[field] = entries.map(withRealDates);
        }
        if (Object.keys(repaired).length > 0) await dedicated.updateOne({ _id: document._id }, { $set: repaired });
      }
    }
  }
};

export { m20_reconcileSliceFieldsWrittenToGuilds };
