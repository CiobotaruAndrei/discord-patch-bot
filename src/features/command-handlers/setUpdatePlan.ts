import type { SubcommandOf } from "../command-catalog/commandPaths.js";
import { BOT_LANGUAGES, inLanguage, tr } from "../../shared/language/botLanguage.js";
import type { GuildPreferences } from "../guild-config/guildConfigRepository.js";
import type { DiscountFilters } from "../notifications/subscriptionStateRepository.js";
import { memberOf } from "../../shared/unknownValues.js";

export type SetPlanInteraction = {
  options: {
    getString(name: string): string | null;
    getInteger(name: string): number | null;
  };
};

export interface SetUpdatePlan {
  preferences: GuildPreferences;
  discountFilters: DiscountFilters;
  confirmMsg: string;
  earlyReply?: string;
}

export const SET_PLAN_SUBCOMMANDS = ["mode", "language", "mindiscount", "maxprice", "free", "paid", "currency", "stores"] as const satisfies readonly SubcommandOf<"set">[];

export function buildSetUpdatePlan(
  sub: (typeof SET_PLAN_SUBCOMMANDS)[number] | null,
  interaction: SetPlanInteraction,
  supportedCurrencies: Record<string, unknown>
): SetUpdatePlan {
  const plan: SetUpdatePlan = { preferences: {}, discountFilters: {}, confirmMsg: "" };

  if (sub === "mode") {
    const value = interaction.options.getString("value");
    if (value !== "compact" && value !== "detailed") {
      plan.earlyReply = tr`Eroare: \`mode\` accepta doar \`compact\` sau \`detailed\`.`;
      return plan;
    }
    plan.preferences.notificationMode = value;
    plan.confirmMsg = tr`OK: Mod setat: **${value}**`;
    return plan;
  }

  if (sub === "language") {
    const language = memberOf(BOT_LANGUAGES, interaction.options.getString("value"));
    if (language === null) {
      plan.earlyReply = tr`Eroare: \`language\` accepta doar \`ro\` sau \`en\`.`;
      return plan;
    }
    plan.preferences.language = language;
    plan.confirmMsg = inLanguage(language, () => tr`OK: de acum botul raspunde si trimite notificarile in romana.`);
    return plan;
  }

  if (sub === "mindiscount") {
    const min = interaction.options.getInteger("value");
    if (typeof min !== "number" || !Number.isFinite(min) || min < 0 || min > 100) {
      plan.earlyReply = tr`Eroare: \`mindiscount\` trebuie sa fie un intreg intre 0 si 100.`;
      return plan;
    }
    plan.discountFilters.minDiscountPercent = min;
    plan.confirmMsg = tr`OK: Reducere minima: **${min}%**`;
    return plan;
  }

  if (sub === "maxprice") {
    const val = interaction.options.getInteger("value");
    if (typeof val !== "number" || !Number.isFinite(val) || val < 0 || val > 10000) {
      plan.earlyReply = tr`Eroare: \`maxprice\` trebuie sa fie un intreg intre 0 si 10000 (0 = dezactivat).`;
      return plan;
    }
    plan.discountFilters.maxAbsolutePrice = val;
    plan.confirmMsg = val === 0
      ? tr`OK: Filtru pret maxim dezactivat.`
      : tr`OK: Pret maxim setat: **${val}**`;
    return plan;
  }

  if (sub === "free") {
    const value = String(interaction.options.getString("value") || "");
    if (value !== "on" && value !== "off") {
      plan.earlyReply = tr`Eroare: \`free\` accepta doar \`on\` sau \`off\`.`;
      return plan;
    }
    plan.discountFilters.includeFreeGames = value === "on";
    plan.confirmMsg = tr`OK: Jocuri free: **${value.toUpperCase()}**`;
    return plan;
  }

  if (sub === "paid") {
    const value = String(interaction.options.getString("value") || "");
    if (value !== "on" && value !== "off") {
      plan.earlyReply = tr`Eroare: \`paid\` accepta doar \`on\` sau \`off\`.`;
      return plan;
    }
    plan.discountFilters.includePaidDiscounts = value === "on";
    plan.confirmMsg = tr`OK: Oferte platite: **${value.toUpperCase()}**`;
    return plan;
  }

  if (sub === "currency") {
    const value = interaction.options.getString("value");
    if (typeof value !== "string" || !value || !Object.hasOwn(supportedCurrencies, value)) {
      const supported = Object.keys(supportedCurrencies).join(", ");
      plan.earlyReply = tr`Eroare: \`currency\` trebuie sa fie una dintre: ${supported}.`;
      return plan;
    }
    plan.discountFilters.currency = value;
    plan.confirmMsg = tr`OK: Valuta setata: **${value}**`;
    return plan;
  }

  if (sub === "stores") {
    const raw = String(interaction.options.getString("value") || "").trim().toLowerCase();
    if (raw === "reset" || raw === "") {
      plan.discountFilters.enabledStores = [];
      plan.confirmMsg = tr`OK: Filtru store-uri resetat (toate active).`;
      return plan;
    }
    const tokens = raw.split(",").map(s => s.trim()).filter(Boolean);
    if (tokens.length === 0) {
      plan.discountFilters.enabledStores = [];
      plan.confirmMsg = tr`OK: Filtru store-uri resetat (toate active).`;
      return plan;
    }
    const selected: string[] = [];
    for (const t of tokens) {
      if (t === "steam") selected.push("Steam");
      else if (t === "gog") selected.push("GOG");
      else if (t === "epic" || t === "epicgames" || t === "epic games") selected.push("Epic Games");
      else {
        plan.earlyReply = tr`Eroare: Store necunoscut: \`${t}\`. Valori valide: \`steam\`, \`epic\`, \`gog\`. Pentru reset: \`reset\`.`;
        return plan;
      }
    }
    const enabledStores = Array.from(new Set(selected));
    plan.discountFilters.enabledStores = enabledStores;
    plan.confirmMsg = tr`OK: Store-uri active: **${enabledStores.join(", ")}**`;
    return plan;
  }

  return plan;
}
