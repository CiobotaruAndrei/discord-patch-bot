export const COLLECTION_FIELDS = {
  circuitbreakers: [
    "_id", "fails", "cooldownUntil", "alertSent", "schemaDriftFails", "schemaDriftAlertSent"
  ],
  systems: [
    "_id", "executionTimes", "executionTimes.all", "executionTimes.single", "executionTimes.reduceri", "sourceActivity", "sourceActivity.*"
  ],
  joblocks: [
    "_id", "lockedUntil", "ownerToken"
  ],
  adminalertcooldowns: [
    "_id", "lastSentAt"
  ],
  guildDepartures: [
    "_id", "leftAt"
  ],
  fetchsnapshots: [
    "_id", "payload", "fetchedAt"
  ],
  operatorActivity: [
    "_id", "week", "kind", "title", "count", "failures", "purgeAt"
  ],
  guildYoutubeState: [
    "_id", "schemaVersion", "youtubeChannels", "youtubeChannels.channelId", "youtubeChannels.channelName", "youtubeChannels.channelUrl",
    "youtubeChannels.subscribedAt", "youtubeChannels.lastCheckedAt", "youtubeChannels.announceAfter", "youtubeChannels.lastVideoId",
    "youtubeChannels.lastError", "youtubeNotificationChannelId", "youtubeNotificationsEnabled", "youtubeHasActivated", "youtubeFilters",
    "youtubeFilters.excludeShorts", "youtubeFilters.excludeLives", "youtubeFilters.excludePremieres", "youtubeFilters.minDurationSeconds",
    "youtubeMessageTemplate", "youtubeChannelRoutes", "youtubeChannelRoutes.channelId", "youtubeChannelRoutes.discordChannelIds",
    "youtubeTitleIncludeWords", "createdAt", "updatedAt"
  ],
  guildFutureReleaseState: [
    "_id", "schemaVersion", "futureReleaseGames", "futureReleaseGames.gameName", "futureReleaseGames.addedBy", "futureReleaseGames.addedAt",
    "futureReleaseGames.releaseDate", "futureReleaseGames.manualReleaseDate", "futureReleaseGames.preorderPrice", "futureReleaseGames.sourceAppId",
    "futureReleaseGames.baselineDone", "futureReleaseGames.notifiedThresholdDays", "futureReleaseGames.preorderSeen",
    "futureReleaseGames.observedPreorderPrice", "futureReleaseGames.stateRevision", "futureReleaseGames.lastCheckedAt", "futureReleaseSubscribed",
    "futureReleaseChannelId", "futureReleaseInitializing", "futureReleaseActivationId", "futureReleaseLastError", "futureReleaseLastError.message",
    "futureReleaseLastError.channelId", "futureReleaseLastError.at", "createdAt", "updatedAt"
  ],
  playerCountSnapshots: [
    "_id", "gameKey", "playerCount", "fetchedAt"
  ],
  playerCountHistory: [
    "appId", "gameKey", "playerCount", "fetchedAt", "_id"
  ],
  reviewTrendSnapshots: [
    "_id", "appId", "gameKey", "totalReviews", "qualityPercent", "fetchedAt"
  ],
  dealPriceSnapshots: [
    "_id", "gameKey", "title", "store", "currency", "price", "fetchedAt"
  ],
  newAccountAlertDeliveries: [
    "_id", "guildId", "userId", "status", "claimToken", "leaseUntil", "sendingAt", "deliveredAt", "reconciledAt", "expiresAt"
  ],
  channelLockRecoveries: [
    "_id", "guildId", "channelId", "command", "previousState", "divergedState", "desiredState", "desiredLocked", "attempts", "lastError", "createdAt",
    "expiresAt"
  ],
  playerCountRecords: [
    "_id", "gameKey", "playerCount", "reachedAt", "announcedAt", "missedAnnouncement"
  ],
  guildPlayerCountWatch: [
    "guildId", "gameKey", "appId", "playerCount", "fetchedAt", "lastNotifiedAt", "lastDirection", "_id"
  ],
  guildPermissionRequests: [
    "_id", "guildId", "type", "requesterId", "target", "action", "amount", "permissions", "botId", "reason", "status", "approvedTarget",
    "approvedAction", "approvedAmount", "approvedPermissions", "approvedBotId", "remainingAmount", "requestedTtlMs", "resourceKind", "ownerId",
    "requestedAt", "respondedAt", "usedAt", "claimBatchId", "spentOn", "cancelReason", "expiresAt"
  ],
  guildProtectedResources: [
    "_id", "guildId", "resourceId", "type", "addedBy", "addedAt", "snapshot", "snapshotAt", "degraded", "degradedReasons", "preventionApplied",
    "lastRestoredAt", "recreatedFromId", "deletedDuringRaidAt", "ownerInterventionAt", "preventionTargets", "preventionTargets.id",
    "preventionTargets.previous"
  ],
  guildWebhookSnapshots: [
    "_id", "guildId", "channelId", "entries", "entries.webhookId", "entries.channelId", "entries.name", "entries.avatar", "entries.creatorId",
    "capturedAt", "ownerInterventionAt"
  ],
  guildMassModerationWindows: [
    "_id", "guildId", "actorId", "events", "events.auditId", "events.targetId", "events.action", "events.at", "sanctionedAt", "updatedAt"
  ],
  guildRaidSnapshots: [
    "_id", "guildId", "snapshot", "operations", "remaps", "permittedChanges", "capturedAt", "frozenAt"
  ],
  guildAuditEntryClaims: [
    "_id", "guildId", "entryId", "claimedAt", "settledAt", "expiresAt"
  ],
  guildUnfinishedSanctions: [
    "_id", "guildId", "actorId", "reason", "expiresAt"
  ],
  guildChangeReviews: [
    "_id", "guildId", "guardedSince", "reviewedUntil"
  ],
  guildRaidIncidents: [
    "_id", "guildId", "activeKey", "raidWebhookIds", "openChannelIds", "raidCreatedChannelIds", "raidCreatedRoleIds", "temporaryMutes",
    "temporaryMutes.userId", "temporaryMutes.expiresAt", "closeRequested", "sanctionsStoppedAt", "stage", "startedAt", "confirmedAt", "resolvedAt",
    "lastActivityAt", "triggerReason", "manual", "dryRun", "participants", "participants.userId", "participants.state", "participants.lastError", "participants.appliedSteps", "participants.failedSteps",
     "lockedChannels", "lockedChannels.channelId", "lockedChannels.restoredAt", "lockedChannels.previousSendMessages", "lockedChannels.previousAccess",
    "lockedChannels.lockedAt", "pendingActions", "errors", "restoreProgress"
  ],
  guildAdRequests: [
    "_id", "guildId", "requesterId", "adText", "fingerprint", "link", "invite", "attachmentUrl", "target", "status", "ownerId", "requestedAt",
    "respondedAt", "usedAt", "expiresAt"
  ],
  guildAdAttempts: [
    "_id", "guildId", "userId", "strikes", "totalDeleted", "totalDetected", "totalWarns", "lastAttemptAt", "lastChannelId", "history", "history.at", "history.warned"
  ],
  personalPriceAlerts: [
    "_id", "userId", "gameKey", "gameName", "appId", "aliases", "threshold", "currency", "language", "createdAt", "pausedAt", "purgeAt"
  ],
  guildModerationCases: [
    "_id", "guildId", "guildName", "userId", "sanction", "reason", "appliedAt", "expiresAt", "liftAt", "banReason", "warningId", "appealStatus",
    "appealText", "appealedAt", "appealDecidedBy", "purgeAt"
  ],
  bugReports: [
    "guildId", "reportType", "gameKey", "description", "authorId", "dedupeKey", "createdAt", "_id"
  ],
  userComplaints: [
    "guildId", "reporterId", "targetId", "reason", "dedupeKey", "createdAt", "_id"
  ],
  operationJournal: [
    "_id", "kind", "payload", "schemaVersion", "resourceKey", "resourceVersion", "status", "attempts", "leaseVersion", "lockedBy", "lockedUntil",
    "lastError", "createdAt", "updatedAt"
  ],
  guildAuditLogs: [
    "operationId", "guildId", "kind", "userId", "actorId", "targetId", "command", "action", "result", "details", "at", "_id"
  ],
  guildConfigBackups: [
    "guildId", "name", "createdBy", "createdAt", "snapshot", "_id"
  ],
  guildSuggestedCommands: [
    "guildId", "commandName", "description", "createdBy", "createdAt", "_id"
  ],
  guildYoutubeErrors: [
    "guildId", "channelId", "channelName", "message", "at", "_id"
  ],
  guildDeadLetters: [
    "guildId", "kind", "itemId", "title", "channelId", "dedupeKey", "reason", "attempts", "failedAt", "_id"
  ],
  guildSeenDiscounts: [
    "guildId", "dealHash", "seenAt", "_id"
  ],
  guildSeenUpdates: [
    "guildId", "gameKey", "updateId", "publishedAt", "seenAt", "_id"
  ],
  guildSeenYoutube: [
    "guildId", "channelId", "videoId", "seenAt", "_id"
  ],
  guildSeenDlc: [
    "guildId", "gameKey", "dlcKey", "seenAt", "_id"
  ],
  notificationOutbox: [
    "guildId", "channelId", "kind", "payload", "attempts", "deliveries", "availableAt", "lockedUntil", "lockedBy", "leaseVersion", "dedupeKey",
    "itemKey", "announces", "manual", "deliveryAcceptedAt", "status", "statusChangedAt", "createdAt", "_id"
  ],
  notificationOutboxSent: [
    "dedupeKey", "sentAt", "_id"
  ]
} as const;

export type CollectionName = keyof typeof COLLECTION_FIELDS;
