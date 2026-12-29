"use strict";

import type { PermissionRequestType } from "./permissionRequestTypes.js";

export const MODERATION_GUARD_TYPES: readonly PermissionRequestType[] = [
  "bot-add",
  "permission-grant",
  "moderation-mass",
  "webhook",
  "server-structure",
  "protected-resource-change"
];
