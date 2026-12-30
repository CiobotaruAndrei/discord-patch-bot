import type { Migration } from "./migrationTypes.js";
import { m1_addEnabledStores } from "./m1_addEnabledStores.js";
import { m2_addMaxAbsolutePrice } from "./m2_addMaxAbsolutePrice.js";
import { m3_addEnabledGames } from "./m3_addEnabledGames.js";
import { m4_trimSeenDiscounts } from "./m4_trimSeenDiscounts.js";
import { m5_backfillSeenDiscounts } from "./m5_backfillSeenDiscounts.js";
import { m6_backfillSeenUpdates } from "./m6_backfillSeenUpdates.js";
import { m7_dropLegacySeenFields } from "./m7_dropLegacySeenFields.js";
import { m8_moveAuditLogsIntoCollection } from "./m8_moveAuditLogsIntoCollection.js";
import { m9_moveConfigBackupsIntoCollection } from "./m9_moveConfigBackupsIntoCollection.js";
import { m10_moveSuggestedCommandsIntoCollection } from "./m10_moveSuggestedCommandsIntoCollection.js";
import { m11_moveYoutubeErrorsIntoCollection } from "./m11_moveYoutubeErrorsIntoCollection.js";
import { m12_moveDeadLettersIntoCollection } from "./m12_moveDeadLettersIntoCollection.js";
import { m13_backfillOutboxStatus } from "./m13_backfillOutboxStatus.js";
import { m14_moveModerationStateIntoCollection } from "./m14_moveModerationStateIntoCollection.js";
import { m15_moveYoutubeStateIntoCollection } from "./m15_moveYoutubeStateIntoCollection.js";
import { m16_dropMigratedSliceFieldsFromGuilds } from "./m16_dropMigratedSliceFieldsFromGuilds.js";
import { m17_movePlayerCountWatchIntoCollection } from "./m17_movePlayerCountWatchIntoCollection.js";
import { m18_unifyPermissionRequests } from "./m18_unifyPermissionRequests.js";
import { m19_dropLegacyBotAddFields } from "./m19_dropLegacyBotAddFields.js";
import { m21_moveFutureReleaseStateIntoCollection } from "./m21_moveFutureReleaseStateIntoCollection.js";
import { m20_reconcileSliceFieldsWrittenToGuilds } from "./m20_reconcileSliceFieldsWrittenToGuilds.js";
import { m22_scopeOutboxDedupeIndexToActive } from "./m22_scopeOutboxDedupeIndexToActive.js";
import { m23_seedCorrectedMarvelDlc } from "./m23_seedCorrectedMarvelDlc.js";
import { m24_dropSettingsWithoutCommand } from "./m24_dropSettingsWithoutCommand.js";
import { m25_moveProtectionSettingsIntoSecurity } from "./m25_moveProtectionSettingsIntoSecurity.js";
import { m26_finishMovingSettingsOutOfGuilds } from "./m26_finishMovingSettingsOutOfGuilds.js";
import { m27_dropYoutubePendingDestinations } from "./m27_dropYoutubePendingDestinations.js";
import { m28_dropPurchaseOnlyReviewHistory } from "./m28_dropPurchaseOnlyReviewHistory.js";

const ALL_MIGRATIONS: Migration[] = [
  m1_addEnabledStores,
  m2_addMaxAbsolutePrice,
  m3_addEnabledGames,
  m4_trimSeenDiscounts,
  m5_backfillSeenDiscounts,
  m6_backfillSeenUpdates,
  m7_dropLegacySeenFields,
  m8_moveAuditLogsIntoCollection,
  m9_moveConfigBackupsIntoCollection,
  m10_moveSuggestedCommandsIntoCollection,
  m11_moveYoutubeErrorsIntoCollection,
  m12_moveDeadLettersIntoCollection,
  m13_backfillOutboxStatus,
  m14_moveModerationStateIntoCollection,
  m15_moveYoutubeStateIntoCollection,
  m16_dropMigratedSliceFieldsFromGuilds,
  m17_movePlayerCountWatchIntoCollection,
  m18_unifyPermissionRequests,
  m19_dropLegacyBotAddFields,
  m20_reconcileSliceFieldsWrittenToGuilds,
  m21_moveFutureReleaseStateIntoCollection,
  m22_scopeOutboxDedupeIndexToActive,
  m23_seedCorrectedMarvelDlc,
  m24_dropSettingsWithoutCommand,
  m25_moveProtectionSettingsIntoSecurity,
  m26_finishMovingSettingsOutOfGuilds,
  m27_dropYoutubePendingDestinations,
  m28_dropPurchaseOnlyReviewHistory
];

export { ALL_MIGRATIONS };
