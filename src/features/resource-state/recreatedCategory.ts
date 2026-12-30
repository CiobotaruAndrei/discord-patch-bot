import type { LoggerFunction } from "../../shared/logging.js";
import { errorMessage } from "../../shared/errors.js";
import { tr } from "../../shared/language/botLanguage.js";

export interface CategoryRefill {
  refillCategory?(deletedId: string, categoryId: string): Promise<string[]>;
}

export async function refillRecreatedCategory(
  guild: CategoryRefill & { id: string },
  deletedId: string,
  categoryId: string,
  { publish, logger }: { publish: (guildId: string, message: string) => Promise<unknown>; logger?: LoggerFunction }
): Promise<void> {
  const leftOut = await guild.refillCategory?.(deletedId, categoryId) ?? [];
  if (leftOut.length === 0) return;
  logger?.("WARN", "STRUCTURE_RESTORE", "Unele canale nu au putut fi puse inapoi in categoria recreata", { guildId: guild.id, categoryId, channelIds: leftOut });
  await publish(guild.id, tr`Aceste canale nu au putut fi puse inapoi in categoria recreata \`${categoryId}\`: ${leftOut.map(id => `<#${id}>`).join(", ")}. Muta-le manual.`)
    .catch((error: unknown) => logger?.("WARN", "STRUCTURE_RESTORE", "Alerta despre canalele ramase fara categorie nu a putut fi trimisa", { guildId: guild.id, error: errorMessage(error) }));
}
