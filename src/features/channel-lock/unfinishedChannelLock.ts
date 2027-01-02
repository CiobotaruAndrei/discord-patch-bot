import type { LoggerFunction } from "../../shared/logging.js";
import { isRecord, memberOf, textOf } from "../../shared/unknownValues.js";
import type { ChannelLockCommand } from "./channelLockRecoveryRepository.js";
import { readLockedChannelPermissionState, type RecoveryChannel } from "./channelLockRecoveryRuntime.js";
import type { LockedChannelPermissionState } from "./lockedChannelsRepository.js";

export interface ChannelLockIntent {
  guildId: string;
  channelId: string;
  command: ChannelLockCommand;
  previousState: LockedChannelPermissionState;
  stateBefore: LockedChannelPermissionState;
}

interface UnfinishedChannelLockDeps {
  fetchChannel: (channelId: string) => Promise<RecoveryChannel | null>;
  persistState: (guildId: string, channelId: string, previous: LockedChannelPermissionState, locked: boolean) => Promise<unknown>;
  logger: LoggerFunction;
}

const STATES = ["allow", "deny", "inherit"] as const;

export function decodeChannelLockIntent(value: unknown): ChannelLockIntent | null {
  if (!isRecord(value)) return null;
  const guildId = textOf(value.guildId);
  const channelId = textOf(value.channelId);
  const command = memberOf(["lock-channel", "unlock-channel"], value.command);
  const previousState = memberOf(STATES, value.previousState);
  const stateBefore = memberOf(STATES, value.stateBefore);
  return guildId && channelId && command && previousState && stateBefore ? { guildId, channelId, command, previousState, stateBefore } : null;
}

export function createUnfinishedChannelLockSettlement(deps: UnfinishedChannelLockDeps) {
  return async function settleChannelLock({ guildId, channelId, command, previousState, stateBefore }: ChannelLockIntent): Promise<void> {
    const locked = command === "lock-channel";
    const channel = await deps.fetchChannel(channelId);
    const everyoneId = channel?.guild?.roles?.everyone?.id;
    if (!channel || !everyoneId) throw new Error("Canalul nu poate fi citit acum.");
    const requested = locked ? "deny" : previousState;
    if (requested === stateBefore || readLockedChannelPermissionState(channel, everyoneId) !== requested) return;
    await deps.persistState(guildId, channelId, previousState, locked);
    deps.logger("INFO", "LOCK_CHANNEL_RECOVERY", "O comanda de blocare sau deblocare intrerupta a fost inregistrata dupa starea reala a canalului", { guildId, channelId, command });
  };
}
