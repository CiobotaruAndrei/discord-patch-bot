import { dateNow } from "../../../shared/clock.js";
import type { DiscordChannel, SubscriptionFamily, SubscriptionInteraction, SubscriptionInteractionDeps } from "./subscriptionCommandContracts.js";
import { isTimeZone } from "../../../shared/localDay.js";
import { disableDigest, enableDigest } from "../../daily-digest/digestSettingsRepository.js";
import { DEFAULT_DIGEST_HOUR, firstDigestToday } from "../../daily-digest/dailyDigestSchedule.js";
import { commandFailure } from "../../command-routing/commandFailure.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";
import { refusal, success } from "../../../shared/commandReply.js";

const LOCAL_TIME_ZONE = "Europe/Bucharest";

export function createDigestSubscriptionFamily(deps: SubscriptionInteractionDeps, now: () => Date = dateNow): SubscriptionFamily {
  const { GuildModel, OP_UPDATE_OPTS, safeEdit } = deps;

  async function start(interaction: SubscriptionInteraction, guildId: string, channel: DiscordChannel) {
    try {
      const settings = await deps.getGuildSettings(guildId);
      const hour = optionsOf(interaction, "start daily-digest").integerIfGiven("ora") ?? settings?.digestHour ?? DEFAULT_DIGEST_HOUR;
      const chosenBefore = settings?.digestEnabled === true || (settings?.timezone ?? "UTC") !== "UTC";
      const saved = chosenBefore && settings?.timezone ? settings.timezone : LOCAL_TIME_ZONE;
      const timezone = optionsOf(interaction, "start daily-digest").textIfGiven("fus-orar") ?? saved;
      if (!isTimeZone(timezone)) throw refusal(tr`fusul orar \`${timezone.slice(0, 60)}\` nu exista. Exemplu: Europe/Bucharest.`);
      const first = firstDigestToday(hour, timezone, now());
      await enableDigest(
        GuildModel, guildId,
        { channelId: channel.id, hour, timezone, lastSentDay: first.today ? null : first.day },
        OP_UPDATE_OPTS
      );
      const sources = [settings?.subscribed ? tr`update-urile` : "", settings?.discountsSubscribed ? tr`reducerile` : ""].filter(Boolean);
      const covered = sources.length
        ? tr`De acum ${sources.join(tr` si `)} nu mai vin pe rand, ci intr-un singur mesaj pe zi.`
        : tr`Rezumatul strange update-urile si reducerile; porneste-le cu \`/start updates\` si \`/start reduceri\`.`;
      return safeEdit(interaction, success(tr`rezumatul zilnic vine in <#${channel.id}> la ora ${hour}:00 (${timezone}), primul ${first.today ? tr`azi` : tr`maine`}. ${covered}`));
    } catch (err: unknown) {
      throw commandFailure(err, tr`Eroare la pornirea rezumatului zilnic.`);
    }
  }

  async function stop(interaction: SubscriptionInteraction, guildId: string) {
    await disableDigest(GuildModel, guildId, OP_UPDATE_OPTS);
    return safeEdit(interaction, success(tr`rezumatul zilnic a fost oprit. Update-urile si reducerile vin din nou imediat, in canalele lor.`));
  }

  return { start, stop };
}
