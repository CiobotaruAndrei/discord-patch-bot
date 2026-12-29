"use strict";

import { guildPath, type GuildReadWriteModel } from "./guildDocumentWrites.js";
import type { GuildSettings } from "./guildSettingsTypes.js";
import { MAX_ALIASES_PER_GAME, MAX_TOTAL_GAME_ALIASES, gameAliasRecord } from "./gameAliasService.js";
import { updatedDocument } from "../../shared/persistenceOutcome.js";

export type GameAliasGuildModel = GuildReadWriteModel<Promise<Pick<GuildSettings, "gameAliases"> | null>>;

export function buildAddGameAliasPipeline(gameKey: string, alias: string) {
  const field = `gameAliases.${gameKey}`;
  return [{
    $set: {
      ...guildPath("gameAliases", gameKey, {
        $let: {
          vars: {
            existing: { $ifNull: [`$${field}`, []] },
            total: {
              $reduce: {
                input: { $objectToArray: { $ifNull: ["$gameAliases", {}] } },
                initialValue: 0,
                in: { $add: ["$$value", { $size: { $ifNull: ["$$this.v", []] } }] }
              }
            }
          },
          in: {
            $cond: [
              {
                $and: [
                  { $not: [{ $in: [{ $literal: alias }, "$$existing"] }] },
                  { $lt: [{ $size: "$$existing" }, MAX_ALIASES_PER_GAME] },
                  { $lt: ["$$total", MAX_TOTAL_GAME_ALIASES] }
                ]
              },
              { $concatArrays: ["$$existing", [{ $literal: alias }]] },
              "$$existing"
            ]
          }
        }
      })
    }
  }];
}

export async function addGameAlias(
  GuildModel: GameAliasGuildModel,
  guildId: string,
  gameKey: string,
  alias: string
): Promise<{ saved: boolean }> {
  const updated = await GuildModel.findOneAndUpdate(
    { _id: guildId },
    buildAddGameAliasPipeline(gameKey, alias),
    { upsert: true, returnDocument: "after", updatePipeline: true }
  );
  const record = gameAliasRecord(updated?.gameAliases);
  return { saved: (record[gameKey] || []).includes(alias) };
}

export async function removeGameAlias(
  GuildModel: GameAliasGuildModel,
  guildId: string,
  gameKey: string,
  alias: string
): Promise<{ removed: boolean }> {
  const result = await GuildModel.updateOne(
    { _id: guildId },
    { $pull: guildPath("gameAliases", gameKey, alias) }
  );
  return { removed: updatedDocument(result) };
}
