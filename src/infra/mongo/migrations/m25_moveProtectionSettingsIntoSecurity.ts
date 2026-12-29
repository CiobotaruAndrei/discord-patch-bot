import type { Migration } from "./migrationTypes.js";

const PROTECTION_FIELDS = [
  "permissionRequestChannelId",
  "moderationGuardEnabled",
  "antiRaidAlertChannelId",
  "antiRaidEnabled",
  "antiRaidDryRunEnabled",
  "antiRaidThresholds",
  "antiRaidTrustedBotIds",
  "adAlertChannelId",
  "adProtectionEnabled"
] as const;

const m25_moveProtectionSettingsIntoSecurity: Migration = {
  id: 25,
  name: "move-protection-settings-into-security",
  async up(db) {
    const guilds = db.collection("guilds");
    const security = db.collection("guildSecurity");
    const projection = Object.fromEntries(PROTECTION_FIELDS.map(field => [field, 1]));
    const anyField = PROTECTION_FIELDS.map(field => ({ [field]: { $exists: true } }));

    for await (const guild of guilds.find({ $or: anyField }, { projection })) {
      const current = await security.findOne({ _id: guild._id });
      const moved = Object.fromEntries(
        PROTECTION_FIELDS
          .filter(field => guild[field] !== undefined && current?.[field] === undefined)
          .map(field => [field, guild[field]])
      );
      if (Object.keys(moved).length > 0) {
        await security.updateOne({ _id: guild._id }, { $set: moved }, { upsert: true });
      }
      await guilds.updateOne({ _id: guild._id }, { $unset: Object.fromEntries(PROTECTION_FIELDS.map(field => [field, ""])) });
    }
  }
};

export { m25_moveProtectionSettingsIntoSecurity };
