"use strict";

import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { DeadLetterEntry } from "../dead-letters/deadLetter.js";
import { recordDeadLetters, type DeadLetterModelLike } from "../dead-letters/deadLetterRepository.js";
import { matchedDocument } from "../../shared/persistenceOutcome.js";

export async function persistGuildCycleState(
  GuildDeadLetterModel: Pick<DeadLetterModelLike, "insertMany" | "find" | "deleteMany">,
  guildId: string,
  saveQueue: () => Promise<WriteCounts>,
  deadLettered: DeadLetterEntry[]
): Promise<void> {
  const writeResult = await saveQueue();
  if (deadLettered.length && matchedDocument(writeResult)) {
    await recordDeadLetters(GuildDeadLetterModel, guildId, deadLettered);
  }
}
