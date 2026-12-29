"use strict";

import { technicalText } from "../../shared/language/operatorText.js";
import { matchedDocument, type WriteCounts } from "../../shared/persistenceOutcome.js";
import { stopFutureReleaseAfterChannelLoss } from "../admin-records/futureReleaseGamesRepository.js";
import type { GuildConfigWriteModelLike } from "../guild-config/guildConfigRepository.js";
import { stopPlayerCountAfterChannelLoss } from "../player-count/playerCountSubscriptionRepository.js";
import { stopDigestAfterChannelLoss } from "./digestSettingsRepository.js";
import { stopSubscriptionAfterChannelLoss } from "./subscriptionStateRepository.js";
import { tr, type TextPerLanguage } from "../../shared/language/botLanguage.js";

type StopAfterChannelLoss = (
  GuildModel: GuildConfigWriteModelLike,
  guildId: string,
  channelId: string,
  message: string,
  options?: Record<string, unknown>
) => Promise<WriteCounts>;

export interface ChannelLossSpec {
  stop: StopAfterChannelLoss;
  alertKind: string;
  alertTitle: string;
}

export const CHANNEL_LOSS_SPECS = {
  updates: {
    stop: (model, guildId, channelId, message, options) => stopSubscriptionAfterChannelLoss(model, "updates", guildId, channelId, message, options),
    alertKind: "discord:updates-channel-disabled",
    alertTitle: "Notificarile de update-uri au fost oprite automat"
  },
  discounts: {
    stop: (model, guildId, channelId, message, options) => stopSubscriptionAfterChannelLoss(model, "discounts", guildId, channelId, message, options),
    alertKind: "discord:discounts-channel-disabled",
    alertTitle: "Alertele de reduceri au fost oprite automat"
  },
  dlc: {
    stop: (model, guildId, channelId, message, options) => stopSubscriptionAfterChannelLoss(model, "dlc", guildId, channelId, message, options),
    alertKind: "discord:dlc-channel-disabled",
    alertTitle: "Notificarile DLC au fost oprite automat"
  },
  futureRelease: {
    stop: stopFutureReleaseAfterChannelLoss,
    alertKind: "discord:future-release-channel-disabled",
    alertTitle: "Notificarile future-release au fost oprite automat"
  },
  playerCount: {
    stop: stopPlayerCountAfterChannelLoss,
    alertKind: "discord:player-count-channel-disabled",
    alertTitle: "Alertele player-count au fost oprite automat"
  },
  digest: {
    stop: stopDigestAfterChannelLoss,
    alertKind: "discord:digest-channel-disabled",
    alertTitle: "Rezumatul zilnic a fost oprit automat; notificarile vin din nou imediat"
  }
} satisfies Record<string, ChannelLossSpec>;

export type ChannelLossAlert = (kind: string, title: TextPerLanguage, body: unknown, guildId?: string, subject?: string) => Promise<unknown>;

interface ChannelLossDeps {
  GuildModel: GuildConfigWriteModelLike;
  adminAlert?: ChannelLossAlert;
  updateOptions?: Record<string, unknown>;
}

export async function stopModuleAfterChannelLoss(
  deps: ChannelLossDeps,
  spec: ChannelLossSpec,
  guildId: string,
  channelId: string,
  message: string
): Promise<WriteCounts> {
  const result = await spec.stop(deps.GuildModel, guildId, channelId, message, deps.updateOptions);
  if (matchedDocument(result)) {
    deps.adminAlert?.(spec.alertKind, spec.alertTitle, () => tr`Canal: ${channelId}\nMotiv: ${technicalText(message)}`, guildId, channelId).catch(() => undefined);
  }
  return result;
}
