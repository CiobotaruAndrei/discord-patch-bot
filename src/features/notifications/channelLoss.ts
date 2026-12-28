"use strict";

import { technicalText } from "../../shared/language/operatorText.js";
import { matchedDocument, type WriteCounts } from "../../shared/persistenceOutcome.js";
import { tr, type TextPerLanguage } from "../../shared/language/botLanguage.js";

export interface ChannelLossSpec {
  subscribedField: string;
  channelField: string;
  initializingField?: string;
  activationField?: string;
  lastErrorField: string;
  alertKind: string;
  alertTitle: string;
}

export const CHANNEL_LOSS_SPECS = {
  updates: {
    subscribedField: "subscribed",
    channelField: "notificationChannelId",
    initializingField: "updatesInitializing",
    lastErrorField: "updatesLastError",
    alertKind: "discord:updates-channel-disabled",
    alertTitle: "Notificarile de update-uri au fost oprite automat"
  },
  discounts: {
    subscribedField: "discountsSubscribed",
    channelField: "discountChannelId",
    initializingField: "discountsInitializing",
    lastErrorField: "discountsLastError",
    alertKind: "discord:discounts-channel-disabled",
    alertTitle: "Alertele de reduceri au fost oprite automat"
  },
  dlc: {
    subscribedField: "dlcSubscribed",
    channelField: "dlcChannelId",
    initializingField: "dlcInitializing",
    lastErrorField: "dlcLastError",
    alertKind: "discord:dlc-channel-disabled",
    alertTitle: "Notificarile DLC au fost oprite automat"
  },
  futureRelease: {
    subscribedField: "futureReleaseSubscribed",
    channelField: "futureReleaseChannelId",
    initializingField: "futureReleaseInitializing",
    activationField: "futureReleaseActivationId",
    lastErrorField: "futureReleaseLastError",
    alertKind: "discord:future-release-channel-disabled",
    alertTitle: "Notificarile future-release au fost oprite automat"
  },
  playerCount: {
    subscribedField: "playerCountSubscribed",
    channelField: "playerCountChannelId",
    initializingField: "playerCountInitializing",
    activationField: "playerCountActivationId",
    lastErrorField: "playerCountLastError",
    alertKind: "discord:player-count-channel-disabled",
    alertTitle: "Alertele player-count au fost oprite automat"
  },
  digest: {
    subscribedField: "digestEnabled",
    channelField: "digestChannelId",
    lastErrorField: "digestLastError",
    alertKind: "discord:digest-channel-disabled",
    alertTitle: "Rezumatul zilnic a fost oprit automat; notificarile vin din nou imediat"
  }
} satisfies Record<string, ChannelLossSpec>;

export type ChannelLossAlert = (kind: string, title: TextPerLanguage, body: unknown, guildId?: string, subject?: string) => Promise<unknown>;

interface ChannelLossDeps {
  GuildModel: {
    updateOne(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>): Promise<WriteCounts>;
  };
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
  const result = await deps.GuildModel.updateOne(
    { _id: guildId, [spec.channelField]: channelId },
    {
      $set: {
        [spec.subscribedField]: false,
        [spec.channelField]: null,
        ...(spec.initializingField ? { [spec.initializingField]: false } : {}),
        [spec.lastErrorField]: { message, channelId, at: new Date() }
      },
      ...(spec.activationField ? { $unset: { [spec.activationField]: "" } } : {})
    },
    deps.updateOptions
  );
  if (matchedDocument(result)) {
    deps.adminAlert?.(spec.alertKind, spec.alertTitle, () => tr`Canal: ${channelId}\nMotiv: ${technicalText(message)}`, guildId, channelId).catch(() => undefined);
  }
  return result;
}
