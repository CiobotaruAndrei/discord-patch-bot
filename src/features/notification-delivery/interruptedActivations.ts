import { requiredId } from "../../shared/knownIds.js";
import { timeNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { activationStartedAt } from "../../shared/activationId.js";
import { errorMessage } from "../../shared/errors.js";
import { matchedDocument } from "../../shared/persistenceOutcome.js";
import { recordOf, textOf } from "../../shared/unknownValues.js";

import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import { guildField, type GuildFieldHolding, type GuildFindModel, type GuildWriteModel } from "../guild-config/guildDocumentWrites.js";

export const INTERRUPTED_ACTIVATION_AFTER_MS = 20 * 60_000;

export interface ActivationRecoverySpec {
  kind: string;
  initializing: GuildFieldHolding<boolean>;
  activationId: GuildFieldHolding<string | null>;
  resume: (GuildModel: GuildWriteModel, guildId: string, activationId: string | null) => Promise<WriteCounts>;
}

interface InterruptedActivationDeps {
  GuildModel: GuildFindModel<object> & Partial<GuildWriteModel>;
  logger: LoggerFunction;
  now?: () => number;
  forgetMeasurements: ((guildId: string) => Promise<void>) | null;
}

function interrupted(activationId: string, now: number): boolean {
  const startedAt = activationStartedAt(activationId, now);
  return startedAt === null || now - startedAt >= INTERRUPTED_ACTIVATION_AFTER_MS;
}

export async function resumeInterruptedActivations(deps: InterruptedActivationDeps, spec: ActivationRecoverySpec): Promise<void> {
  const { GuildModel, logger } = deps;
  const { kind, initializing, activationId: activationField, resume } = spec;
  const now = (deps.now ?? timeNow)();
  try {
    const guilds = await GuildModel.find(guildField(initializing, true)).lean();
    for (const guild of guilds) {
      const fields = recordOf(guild);
      const activationId = textOf(fields[activationField]);
      if (fields[initializing] !== true || !interrupted(activationId, now)) continue;
      const guildId = requiredId(fields._id, "guild._id");
      await deps.forgetMeasurements?.(guildId);
      const updateOne = GuildModel.updateOne?.bind(GuildModel);
      if (!updateOne) return;
      const resumed = await resume({ updateOne }, guildId, activationId || null);
      if (matchedDocument(resumed)) {
        logger("WARN", "ACTIVATION_RECOVERY", `Pornirea ${kind} a ramas neterminata pentru guild ${guildId}; notificarile pornesc acum, cu linie de start noua`);
      }
    }
  } catch (error: unknown) {
    logger("WARN", "ACTIVATION_RECOVERY", `Pornirile ${kind} neterminate nu au putut fi verificate; se reincearca la ciclul urmator`, errorMessage(error));
  }
}
