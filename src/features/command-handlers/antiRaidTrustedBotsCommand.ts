import type { createRaidIncidentRepository } from "../command-security/anti-raid/antiRaidIncidentRepository.js";
import {
  distrustRaidBot,
  MAX_TRUSTED_RAID_BOTS,
  trustedRaidBotIds,
  trustRaidBot,
  type TrustedRaidBotSettings
} from "../command-security/anti-raid/trustedRaidBots.js";
import type { GuildConfigWriteModelLike } from "../guild-config/guildConfigRepository.js";
import { tr } from "../../shared/language/botLanguage.js";

interface TrustedBotsDeps {
  GuildModel: GuildConfigWriteModelLike;
  getGuildSettings: (guildId: string) => Promise<TrustedRaidBotSettings | null>;
  incidents: Pick<ReturnType<typeof createRaidIncidentRepository>, "active" | "removeParticipant">;
}

interface TrustedBotRequest {
  guildId: string;
  target: { id?: string; bot?: boolean } | null | undefined;
  selfId: string | undefined;
}

async function leaveActiveIncident(deps: TrustedBotsDeps, guildId: string, botId: string): Promise<string> {
  const incident = await deps.incidents.active(guildId);
  const participant = incident?.participants.find(entry => entry.userId === botId);
  if (!incident || !participant) return "";
  await deps.incidents.removeParticipant(incident._id, botId);
  const applied = participant.appliedSteps.length > 0 ? participant.appliedSteps.join(", ") : tr`niciuna`;
  return tr` A fost scos si din incidentul \`${incident._id}\`; sanctiunile deja aplicate (${applied}) NU au fost anulate.`;
}

export async function addTrustedBot(deps: TrustedBotsDeps, request: TrustedBotRequest): Promise<string> {
  const { guildId, target, selfId } = request;
  if (!target?.id || target.bot !== true) return tr`Alege un bot. Lista de incredere nu accepta membri obisnuiti.`;
  if (target.id === selfId) return tr`Botul care aplica protectia nu are nevoie sa fie pe lista.`;
  const known = trustedRaidBotIds(await deps.getGuildSettings(guildId));
  const listed = known.includes(target.id);
  if (!listed && known.length >= MAX_TRUSTED_RAID_BOTS) {
    return tr`Lista are deja ${MAX_TRUSTED_RAID_BOTS} boti. Scoate unul cu \`/anti-raid trusted-bot-remove\`.`;
  }
  if (!listed) await trustRaidBot(deps.GuildModel, guildId, target.id);
  const left = await leaveActiveIncident(deps, guildId, target.id);
  return listed
    ? tr`<@${target.id}> era deja pe lista de incredere.${left}`
    : tr`<@${target.id}> este pe lista de incredere: anti-raid nu ii mai urmareste actiunile si nu il mai baneaza automat. Daca botul este compromis, anti-raid nu il va opri; scoate-l cu \`/anti-raid trusted-bot-remove\`.${left}`;
}

export async function removeTrustedBot(deps: TrustedBotsDeps, request: TrustedBotRequest): Promise<string> {
  const { guildId, target } = request;
  if (!target?.id) return tr`Alege un bot valid.`;
  if (!trustedRaidBotIds(await deps.getGuildSettings(guildId)).includes(target.id)) {
    return tr`<@${target.id}> nu este pe lista de incredere.`;
  }
  await distrustRaidBot(deps.GuildModel, guildId, target.id);
  return tr`<@${target.id}> a fost scos de pe lista de incredere. Anti-raid il urmareste din nou.`;
}

export async function listTrustedBots(deps: TrustedBotsDeps, guildId: string): Promise<string> {
  const known = trustedRaidBotIds(await deps.getGuildSettings(guildId));
  if (known.length === 0) return tr`Niciun bot nu este pe lista de incredere. Orice bot care declanseaza anti-raid primeste ban.`;
  return tr`Boti de incredere pentru anti-raid (${known.length}/${MAX_TRUSTED_RAID_BOTS}): ${known.map(id => `<@${id}>`).join(", ")}.`;
}
