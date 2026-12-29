import { msg, tr, translated, type DeferredText } from "../../shared/language/botLanguage.js";
import { technicalText } from "../../shared/language/operatorText.js";

const DETAIL_WORDS = new Map([
  msg("tinta"), msg("tinte"), msg("tip"), msg("resursa"), msg("revenire"), msg("sanctiune"), msg("retrase"), msg("blocate"),
  msg("ramase"), msg("verificata"), msg("modificari"), msg("necorectate"), msg("banuriRidicate"), msg("banuriEsuate"),
  msg("banRidicat"), msg("aplicata"), msg("neincercata"), msg("confirmata"), msg("neconfirmata"), msg("necunoscut"),
  msg("da"), msg("nu")
].map(word => [word.romanian, word]));

const UNTIL = "pana la ";
const STATUS_FIELDS = new Set(["actor", "banRidicat", "revenire", "sanctiune"]);

const RESULTS: ReadonlyMap<string, DeferredText> = new Map([
  ["Access granted.", msg("acces permis")],
  ["Access denied.", msg("acces refuzat")],
  ["Command refused.", msg("comanda refuzata")],
  ["Command error.", msg("comanda a dat eroare")],
  ["Error.", msg("eroare")]
]);

const BACKUP_ACTIONS: ReadonlyMap<string, DeferredText> = new Map([
  ["Saved backup", msg("Backup salvat")],
  ["Loaded backup", msg("Backup incarcat")],
  ["Deleted backup", msg("Backup sters")]
]);

function shownWord(word: string): string {
  const known = DETAIL_WORDS.get(word);
  return known ? translated(known) : word;
}

function shownPair(pair: string): string {
  const separator = pair.indexOf("=");
  if (separator < 0) return pair.startsWith(UNTIL) ? tr`pana la ${pair.slice(UNTIL.length)}` : shownWord(pair);
  const field = pair.slice(0, separator);
  const value = pair.slice(separator + 1);
  const shownValue = STATUS_FIELDS.has(field) ? value.split(":").map(shownWord).join(":") : value;
  return `${shownWord(field)}=${shownValue}`;
}

export function auditResultText(result: string): string {
  const known = RESULTS.get(result);
  return known ? translated(known) : technicalText(result);
}

export function auditDetailText(details: string): string {
  const backup = /^(\w+ backup) (.+)$/s.exec(details);
  const action = BACKUP_ACTIONS.get(backup?.[1] ?? "");
  if (action) return `${translated(action)} ${backup?.[2] ?? ""}`;
  if (/^\w+=/.test(details)) return details.split("; ").map(shownPair).join("; ");
  return technicalText(details);
}
