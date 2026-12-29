import { recordOf } from "../../../shared/unknownValues.js";
import type { Migration, MigrationCollectionLike } from "./migrationTypes.js";

const RETIRED_FIELDS: ReadonlyArray<readonly [string, string]> = [
  ["guilds", "outboxRecoveryVerify"],
  ["guilds", "purgeAmount"],
  ["guildSecurity", "purgeAmount"],
  ["notificationOutbox", "recoveryVerify"],
  ["guildConfigBackups", "snapshot.outboxRecoveryVerify"]
];
const RETIRED_INDEX = "outboxRecoveryVerify_1";

function isNamespaceMissing(error: unknown): boolean {
  const { code, codeName } = recordOf(error);
  return code === 26 || codeName === "NamespaceNotFound";
}

async function dropRetiredIndex(guilds: MigrationCollectionLike): Promise<void> {
  if (!guilds.indexes || !guilds.dropIndex) return;
  try {
    const indexes = await guilds.indexes();
    if (indexes.some(index => index.name === RETIRED_INDEX)) await guilds.dropIndex(RETIRED_INDEX);
  } catch (error) {
    if (!isNamespaceMissing(error)) throw error;
  }
}

const m24_dropSettingsWithoutCommand: Migration = {
  id: 24,
  name: "drop-settings-without-command",
  async up(db) {
    for (const [collection, field] of RETIRED_FIELDS) {
      await db.collection(collection).updateMany({ [field]: { $exists: true } }, { $unset: { [field]: "" } });
    }
    await dropRetiredIndex(db.collection("guilds"));
  }
};

export { m24_dropSettingsWithoutCommand };
