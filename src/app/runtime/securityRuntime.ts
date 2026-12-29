"use strict";

import { createBotAddSecurityRuntime } from "../../features/account-security/botAddSecurityRuntime.js";
import { createMessageThreatRuntime } from "../../features/threat-inspection/messageThreatRuntime.js";
import { createChannelLockCleanupRuntime } from "../../features/channel-lock/channelLockCleanupRuntime.js";

import type { BotAddSecurityRuntimeDeps } from "../../features/account-security/botAddSecurityRuntime.js";
import type { ChannelLockCleanupDeps } from "../../features/channel-lock/channelLockCleanupRuntime.js";
import type { MessageThreatRuntimeDeps } from "../../features/threat-inspection/messageThreatRuntime.js";

type SecurityRuntimeDeps = BotAddSecurityRuntimeDeps & ChannelLockCleanupDeps & Omit<MessageThreatRuntimeDeps, "observeBotMessage">;
export function createSecurityRuntime(deps: SecurityRuntimeDeps) {
  const botAdd = createBotAddSecurityRuntime(deps);
  const messages = createMessageThreatRuntime({ ...deps, observeBotMessage: botAdd.observeBotMessage });
  const channels = createChannelLockCleanupRuntime(deps);

  return Object.freeze({
    handleGuildMemberAdd: botAdd.handleGuildMemberAdd,
    handleMessageCreate: messages.handleMessageCreate,
    handleChannelDelete: channels.handleChannelDelete
  });
}
