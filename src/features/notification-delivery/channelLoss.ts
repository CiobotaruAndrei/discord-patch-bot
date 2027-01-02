"use strict";

import type { AdminAlertKind } from "../../shared/adminAlertKinds.js";
import { technicalText } from "../../shared/language/operatorText.js";
import { matchedDocument, type WriteCounts } from "../../shared/persistenceOutcome.js";
import type { GuildWriteModel } from "../guild-config/guildDocumentWrites.js";
import { tr, type TextPerLanguage } from "../../shared/language/botLanguage.js";

type StopAfterChannelLoss = (
  GuildModel: GuildWriteModel,
  guildId: string,
  channelId: string,
  message: string,
  options?: Record<string, unknown>
) => Promise<WriteCounts>;

export interface ChannelLossSpec {
  stop: StopAfterChannelLoss;
  alertKind: AdminAlertKind;
  alertTitle: string;
}

export type ChannelLossAlert = (kind: AdminAlertKind, title: TextPerLanguage, body: unknown, guildId?: string, subject?: string) => Promise<unknown>;

interface ChannelLossDeps {
  GuildModel: GuildWriteModel;
  adminAlert: ChannelLossAlert;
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
    deps.adminAlert(spec.alertKind, spec.alertTitle, () => tr`Canal: ${channelId}\nMotiv: ${technicalText(message)}`, guildId, channelId).catch(() => undefined);
  }
  return result;
}
