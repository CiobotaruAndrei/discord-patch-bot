import { tr } from "../../shared/language/botLanguage.js";

export function missedChangeNote(madeAt: number | null): string[] {
  return madeAt === null ? [] : [tr`Schimbarea a fost facuta <t:${Math.floor(madeAt / 1000)}:R> si a fost verificata abia acum: botul era oprit sau nu a putut citi baza de date ori Discord.`];
}
