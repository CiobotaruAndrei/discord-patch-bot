"use strict";

import type { PriceValue } from "../../shared/currencyTypes.js";
import type { CommandColors } from "../command-cache/runtimeLimits.js";
import { dealPriceText } from "../../domain/deals/comparablePrice.js";
import { dealEndLabel } from "../../domain/deals/dealEndDate.js";
import type { NotificationMode } from "../guild-config/notificationSettingsTypes.js";
import type { DealInfo, EmbeddableUpdate } from "../../sources/sourceTypes.js";
import { timeNow } from "../../shared/clock.js";
import type { ChainableEmbed } from "./presentationContracts.js";
import { tr } from "../../shared/language/botLanguage.js";
import { numberFrom, textFrom } from "../../shared/plainValues.js";

interface NotificationEmbedsDeps<E extends ChainableEmbed = ChainableEmbed> {
  EmbedBuilder: new () => E;
  COLORS: CommandColors;
  truncate: (value: unknown, maxLen: number) => string;
  DEFAULT_CURRENCY: string;
  formatPrice: (value: PriceValue, currencyCode?: string) => string;
}

export function createNotificationEmbeds<E extends ChainableEmbed>({ EmbedBuilder, COLORS, truncate, DEFAULT_CURRENCY, formatPrice }: NotificationEmbedsDeps<E>) {
  function buildUpdateEmbed(gameName: string, latest: EmbeddableUpdate, mode: NotificationMode = "detailed"): E {
    const isCompact = mode === "compact";
    const embed = new EmbedBuilder();
    embed
      .setColor(COLORS.SUCCESS)
      .setTitle(truncate(latest.title, 256))
      .setFooter({ text: truncate(gameName, 2048) });
    if (latest.link) embed.setURL(latest.link);
    if (isCompact) {
      embed.setDescription(latest.link ? tr`Apasa pe titlu pentru a citi patch-ul.` : tr`A aparut un nou update pentru ${gameName}.`);
    } else {
      embed.setDescription(truncate(latest.excerpt || tr`A aparut un nou update pentru ${gameName}.`, 4096));
      if (latest.image) embed.setImage(latest.image);
      if (latest.thumbnail) embed.setThumbnail(latest.thumbnail);
      if (latest.timestamp) {
        const d = new Date(latest.timestamp);
        if (!Number.isNaN(d.getTime())) embed.setTimestamp(d);
      }
    }
    return embed;
  }

  function lowestPriceText(deal: DealInfo, currency: string): string | null {
    if (!deal.lowestSeen) return null;
    const { price, isCurrent, days } = deal.lowestSeen;
    return isCurrent
      ? tr`Acum este la cel mai mic pret vazut de bot in ultimul an (${days} zile urmarite).`
      : tr`${formatPrice(price, currency)} in ultimul an (${days} zile urmarite).`;
  }

  function buildDealEmbed(deal: DealInfo, mode: NotificationMode = "detailed", currency?: string): E {
    const requested = String(currency || deal.currency || DEFAULT_CURRENCY);
    const cur = deal.currency || requested;
    const salePrice = dealPriceText(deal, requested, formatPrice);
    const isFree = parseFloat(textFrom(deal.salePrice)) === 0;
    const oldPrice = deal.normalPrice !== undefined && numberFrom(deal.normalPrice) > 0 ? `~~${formatPrice(deal.normalPrice, String(cur))}~~` : null;
    const store = deal.store || tr`magazin`;
    const title = deal.title || tr`Oferta fara titlu`;
    const isCompact = mode === "compact";
    const lowest = lowestPriceText(deal, String(cur));
    const embed = new EmbedBuilder();
    embed
      .setColor(isFree ? COLORS.FREE : COLORS.ERROR)
      .setTitle(truncate(`${isFree ? tr`Gratuit: ` : tr`Reducere: `}${title}`, 256));
    if (deal.link) embed.setURL(deal.link);
    if (isCompact) {
      embed.setDescription(tr`**${store}** | ${oldPrice ? `${oldPrice} -> ` : ""}**${isFree ? tr`GRATUIT` : salePrice}**`
        + (deal.link ? tr`\n[Apasa aici pentru link](${deal.link})` : "")
        + (lowest ? `\n${tr`Cel mai mic pret`}: ${lowest}` : ""));
      return embed;
    }

    const qualityNum = numberFrom(deal.qualityScore);
    const reviewsNum = numberFrom(deal.totalReviews);
    const savingsNum = numberFrom(deal.savings);
    const savingsDisplay = Number.isFinite(savingsNum) ? Math.min(100, Math.max(0, Math.round(savingsNum))) : 0;
    const ends = dealEndLabel(deal, timeNow());
    let statsStr = "";
    if (qualityNum > 0 && reviewsNum > 0) {
      statsStr = tr`**Calitate:** ${Math.round(qualityNum)}% aprecieri | **Popularitate:** ${reviewsNum} recenzii\n\n`;
    }
    embed.setAuthor({ name: truncate(store, 256) })
      .setDescription(truncate((oldPrice || !isFree ? tr`**${store}** ofera o reducere de **${savingsDisplay}%**!\n\n` : tr`**${store}** il ofera gratuit!\n\n`)
        + statsStr + (ends
          ? `**${isFree ? tr`Gratis pana la` : tr`Expira la`}:** ${ends}\n\n`
          : ""), 4096))
      .addFields(
        ...(oldPrice ? [{ name: tr`Pret Vechi`, value: oldPrice, inline: true }] : []),
        { name: tr`Pret Nou`, value: isFree ? tr`GRATUIT` : salePrice, inline: true },
        ...(deal.link ? [{ name: tr`Link`, value: tr`[Apasa aici](${deal.link})`, inline: false }] : [])
      );
    if (typeof deal.thumbnail === "string" && deal.thumbnail.startsWith("http")) embed.setThumbnail(deal.thumbnail);
    if (lowest) embed.addFields({ name: tr`Cel mai mic pret`, value: lowest, inline: false });
    if (deal.extraDetails) embed.addFields({ name: tr`Platforme`, value: truncate(deal.extraDetails.trim(), 1024), inline: false });
    return embed;
  }

  return { buildUpdateEmbed, buildDealEmbed };
}
