import type { ModerationCase, ModerationCaseRepository } from "./moderationCaseRepository.js";

const MAX_SANCTIONS_READ = 100;
const MAX_CHOICES = 25;
const MAX_CHOICE_LENGTH = 100;

type SanctionReader = Pick<ModerationCaseRepository, "sanctionsOf">;

export async function contestableSanction(cases: SanctionReader, userId: string, server: string): Promise<ModerationCase | null> {
  const wanted = server.trim().toLowerCase();
  if (!userId || !wanted) return null;
  const matching = (await cases.sanctionsOf(userId, MAX_SANCTIONS_READ))
    .filter(record => [record._id, record.guildId, record.guildName].some(value => value.toLowerCase() === wanted));
  return matching.find(record => record.appealStatus === "none") ?? matching[0] ?? null;
}

export async function contestableServerChoices(cases: SanctionReader, userId: string, typed: string): Promise<Array<{ name: string; value: string }>> {
  if (!userId) return [];
  const wanted = typed.trim().toLowerCase();
  return (await cases.sanctionsOf(userId, MAX_SANCTIONS_READ))
    .filter(record => record.appealStatus === "none" && record.guildName.toLowerCase().includes(wanted))
    .slice(0, MAX_CHOICES)
    .map(record => {
      const suffix = ` - ${record.sanction} ${record.appliedAt.toISOString().slice(0, 10)}`;
      return { name: `${record.guildName.slice(0, MAX_CHOICE_LENGTH - suffix.length)}${suffix}`, value: record._id };
    });
}
