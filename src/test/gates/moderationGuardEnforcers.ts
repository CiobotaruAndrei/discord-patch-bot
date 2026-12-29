"use strict";

import { createBotAddSecurityRuntime } from "../../features/account-security/botAddSecurityRuntime.js";
import { createRoleDelegationRuntime } from "../../features/permission-delegation/roleDelegationRuntime.js";
import { createMassModerationRuntime } from "../../features/mass-moderation/massModerationRuntime.js";
import { createWebhookGuardRuntime } from "../../features/webhook-guard/webhookGuardRuntime.js";
import { createServerStructureGuardRuntime } from "../../features/server-structure/serverStructureGuardRuntime.js";
import { createProtectedResourceRuntime } from "../../features/protected-resources/protectedResourceRuntime.js";
import { MODERATION_GUARD_TYPES } from "../../features/moderation-guard/moderationGuardDecision.js";

import type { PermissionRequestType } from "../../features/moderation-guard/permissionRequestTypes.js";

export interface ModerationGuardEnforcer {
  type: PermissionRequestType;
  modules: readonly string[];
  factory: (...args: never[]) => unknown;
  sanctionsAuthor: boolean;
}

export const MODERATION_GUARD_ENFORCERS: readonly ModerationGuardEnforcer[] = [
  { type: "bot-add", modules: ["account-security/botAddSecurityRuntime"], factory: createBotAddSecurityRuntime, sanctionsAuthor: true },
  { type: "permission-grant", modules: ["permission-delegation/roleDelegationRuntime", "permission-delegation/channelDelegationRuntime"], factory: createRoleDelegationRuntime, sanctionsAuthor: true },
  { type: "moderation-mass", modules: ["mass-moderation/massModerationRuntime"], factory: createMassModerationRuntime, sanctionsAuthor: true },
  { type: "webhook", modules: ["webhook-guard/webhookGuardRuntime"], factory: createWebhookGuardRuntime, sanctionsAuthor: true },
  { type: "server-structure", modules: ["server-structure/serverStructureGuardRuntime"], factory: createServerStructureGuardRuntime, sanctionsAuthor: true },
  { type: "protected-resource-change", modules: ["protected-resources/protectedResourceRuntime"], factory: createProtectedResourceRuntime, sanctionsAuthor: true }
];

export function enforcerFor(type: PermissionRequestType): ModerationGuardEnforcer | undefined {
  return MODERATION_GUARD_ENFORCERS.find(enforcer => enforcer.type === type);
}

export function typesWithoutEnforcer(): PermissionRequestType[] {
  return MODERATION_GUARD_TYPES.filter(type => enforcerFor(type) === undefined);
}
