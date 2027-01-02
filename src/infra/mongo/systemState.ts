
import { storedField } from "../../shared/storedField.js";
import type { CollectionFilter, CollectionUpdate } from "../../shared/collectionQueries.js";
import { TRACKED_SOURCES, type SourceActivities, type SourceAnswer } from "../../sources/sourceActivity.js";
import { dateOrNull, isRecord, recordOf, textOf } from "../../shared/unknownValues.js";

export interface SystemTimes {
  all: number;
  single: number;
  reduceri: number;
}
type MongoQueryOptions = Record<string, unknown>;

export interface SystemStateDoc {
  _id: string;
  executionTimes?: SystemTimes | null;
  sourceActivity?: unknown;
}

interface SystemStateModelLike {
  findOneAndUpdate: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(filter: CollectionFilter<"systems", Filter>, update: CollectionUpdate<"systems", Update>, options?: MongoQueryOptions) => { lean: () => Promise<SystemStateDoc | null> };
  findByIdAndUpdate: <Update extends Record<string, unknown>>(id: string, update: CollectionUpdate<"systems", Update>, options?: MongoQueryOptions) => Promise<unknown>;
  findById: (id: string) => { lean: () => Promise<SystemStateDoc | null> };
}

type SystemTimesKey = keyof SystemTimes;

type GetSystemTimes = () => Promise<SystemTimes>;
type SaveSystemTime = (key: SystemTimesKey, value: number) => Promise<void>;

interface SystemStateContext {
  SystemModel: SystemStateModelLike;
}

const DEFAULT_SYSTEM_TIMES: SystemTimes = { all: 35000, single: 2000, reduceri: 10000 };
const SYSTEM_TIMES_KEYS: SystemTimesKey[] = ["all", "single", "reduceri"];

function defaultSystemTimes(): SystemTimes {
  return { ...DEFAULT_SYSTEM_TIMES };
}

export function createSystemState(context: SystemStateContext) {
  const SystemModel = context.SystemModel;

  const getSystemTimes: GetSystemTimes = async () => {
    const sys = await SystemModel.findOneAndUpdate(
      { _id: "system_state" },
      { $setOnInsert: { executionTimes: defaultSystemTimes() } },
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
    ).lean();
    return sys?.executionTimes || defaultSystemTimes();
  };

  const saveSystemTime: SaveSystemTime = async (key, value) => {
    if (!SYSTEM_TIMES_KEYS.includes(key)) return;
    if (!Number.isFinite(value) || value <= 0) return;
    await SystemModel.findByIdAndUpdate(
      "system_state",
      { $set: storedField(`executionTimes.${key}`, value) },
      { upsert: true }
    );
  };

  const saveSourceAnswer = async ({ source, at, failure }: SourceAnswer): Promise<void> => {
    const update = failure === null
      ? { $max: storedField(`sourceActivity.${source}.lastAnsweredAt`, at) }
      : {
        $max: storedField(`sourceActivity.${source}.lastFailedAt`, at),
        $set: storedField(`sourceActivity.${source}.lastFailure`, failure)
      };
    await SystemModel.findByIdAndUpdate("system_state", update, { upsert: true });
  };

  const loadSourceActivity = async (): Promise<SourceActivities> => {
    const stored = recordOf((await SystemModel.findById("system_state").lean())?.sourceActivity);
    return Object.fromEntries(TRACKED_SOURCES.filter(source => isRecord(stored[source])).map(source => {
      const activity = recordOf(stored[source]);
      return [source, {
        lastAnsweredAt: dateOrNull(activity.lastAnsweredAt),
        lastFailedAt: dateOrNull(activity.lastFailedAt),
        lastFailure: textOf(activity.lastFailure)
      }];
    }));
  };

  return {
    saveSourceAnswer,
    loadSourceActivity,
    getSystemTimes,
    saveSystemTime
  };
}
