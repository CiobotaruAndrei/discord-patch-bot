import { tr } from "../../shared/language/botLanguage.js";
import { discordTime } from "../../shared/discordMoment.js";

export function missedChangeNote(madeAt: number | null): string[] {
  return madeAt === null ? [] : [tr`Schimbarea a fost facuta ${discordTime(madeAt, "R")} si a fost verificata abia acum: botul era oprit sau nu a putut citi baza de date ori Discord.`];
}
