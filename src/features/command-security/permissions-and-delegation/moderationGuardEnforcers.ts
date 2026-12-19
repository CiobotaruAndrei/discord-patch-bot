"use strict";

import { createBotAddSecurityRuntime } from "../bot-and-account-security/botAddSecurityRuntime.js";
import { createRoleDelegationRuntime } from "./roleDelegationRuntime.js";
import { createMassModerationRuntime } from "../guards/massModerationRuntime.js";
import { createWebhookGuardRuntime } from "../guards/webhookGuardRuntime.js";
import { createServerStructureGuardRuntime } from "../guards/serverStructureGuardRuntime.js";
import { createProtectedResourceRuntime } from "../guards/protectedResourceRuntime.js";
import { MODERATION_GUARD_TYPES } from "./moderationGuardDecision.js";

import type { PermissionRequestType } from "./permissionRequestTypes.js";

export interface ModerationGuardEnforcer {
  type: PermissionRequestType;
  modules: readonly string[];
  factory: (...args: never[]) => unknown;
  sanctionsAuthor: boolean;
}

export const MODERATION_GUARD_ENFORCERS: readonly ModerationGuardEnforcer[] = [
  { type: "bot-add", modules: ["bot-and-account-security/botAddSecurityRuntime"], factory: createBotAddSecurityRuntime, sanctionsAuthor: true },
  { type: "permission-grant", modules: ["permissions-and-delegation/roleDelegationRuntime", "permissions-and-delegation/channelDelegationRuntime"], factory: createRoleDelegationRuntime, sanctionsAuthor: true },
  { type: "moderation-mass", modules: ["guards/massModerationRuntime"], factory: createMassModerationRuntime, sanctionsAuthor: true },
  { type: "webhook", modules: ["guards/webhookGuardRuntime"], factory: createWebhookGuardRuntime, sanctionsAuthor: true },
  { type: "server-structure", modules: ["guards/serverStructureGuardRuntime"], factory: createServerStructureGuardRuntime, sanctionsAuthor: true },
  { type: "protected-resource-change", modules: ["guards/protectedResourceRuntime"], factory: createProtectedResourceRuntime, sanctionsAuthor: true }
];

export function enforcerFor(type: PermissionRequestType): ModerationGuardEnforcer | undefined {
  return MODERATION_GUARD_ENFORCERS.find(enforcer => enforcer.type === type);
}

export function typesWithoutEnforcer(): PermissionRequestType[] {
  return MODERATION_GUARD_TYPES.filter(type => enforcerFor(type) === undefined);
}
