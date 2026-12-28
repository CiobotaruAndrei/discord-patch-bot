import type { DiscordChannel, SubscriptionFamily, SubscriptionInteraction, SubscriptionInteractionDeps } from "./subscriptionCommandContracts.js";
import { handledCommandError } from "../command-security/admin-access/commandOutcome.js";
import { errorDetail } from "../../shared/errors.js";
import { isTimeZone } from "../../shared/localDay.js";
import { DEFAULT_DIGEST_HOUR, firstDigestToday } from "../notifications/dailyDigestSchedule.js";
import { tr } from "../../shared/language/botLanguage.js";

const LOCAL_TIME_ZONE = "Europe/Bucharest";

export function createDigestSubscriptionFamily(deps: SubscriptionInteractionDeps, now: () => Date = () => new Date()): SubscriptionFamily {
  const { GuildModel, OP_UPDATE_OPTS, safeEdit, formatUserError } = deps;

  async function start(interaction: SubscriptionInteraction, guildId: string, channel: DiscordChannel) {
    try {
      const settings = await deps.getGuildSettings(guildId);
      const hour = interaction.options.getInteger?.("ora") ?? settings?.digestHour ?? DEFAULT_DIGEST_HOUR;
      const chosenBefore = settings?.digestEnabled === true || (settings?.timezone ?? "UTC") !== "UTC";
      const saved = chosenBefore && settings?.timezone ? settings.timezone : LOCAL_TIME_ZONE;
      const timezone = interaction.options.getString?.("fus-orar") ?? saved;
      if (!isTimeZone(timezone)) return safeEdit(interaction, tr`Eroare: fusul orar \`${timezone.slice(0, 60)}\` nu exista. Exemplu: Europe/Bucharest.`);
      const first = firstDigestToday(hour, timezone, now());
      await GuildModel.updateOne(
        { _id: guildId },
        {
          $set: { digestEnabled: true, digestChannelId: channel.id, digestHour: hour, timezone, digestLastSentDay: first.today ? null : first.day },
          $unset: { digestLastError: "" }
        },
        { upsert: true, ...OP_UPDATE_OPTS }
      );
      const sources = [settings?.subscribed ? tr`update-urile` : "", settings?.discountsSubscribed ? tr`reducerile` : ""].filter(Boolean);
      const covered = sources.length
        ? tr`De acum ${sources.join(tr` si `)} nu mai vin pe rand, ci intr-un singur mesaj pe zi.`
        : tr`Rezumatul strange update-urile si reducerile; porneste-le cu \`/start updates\` si \`/start reduceri\`.`;
      return safeEdit(interaction, tr`OK: rezumatul zilnic vine in <#${channel.id}> la ora ${hour}:00 (${timezone}), primul ${first.today ? tr`azi` : tr`maine`}. ${covered}`);
    } catch (err: unknown) {
      await safeEdit(interaction, formatUserError(err, tr`Eroare la pornirea rezumatului zilnic.`));
      return handledCommandError(errorDetail(err));
    }
  }

  async function stop(interaction: SubscriptionInteraction, guildId: string) {
    await GuildModel.updateOne({ _id: guildId }, { $set: { digestEnabled: false, digestChannelId: null, digestLastSentDay: null } }, OP_UPDATE_OPTS);
    return safeEdit(interaction, tr`OK: rezumatul zilnic a fost oprit. Update-urile si reducerile vin din nou imediat, in canalele lor.`);
  }

  return { start, stop };
}
