
import { TRACKED_SOURCES, type SourceActivities, type SourceAnswer } from "../../sources/sourceActivity.js";
import { dateOrNull, isRecord, recordOf, textOf } from "../../shared/unknownValues.js";

export interface SystemTimes {
  all: number;
  single: number;
  reduceri: number;
  [key: string]: number;
}
type MongoFilter = Record<string, unknown>;
type MongoUpdate = Record<string, unknown>;
type MongoQueryOptions = Record<string, unknown>;

interface SystemStateDoc {
  _id: string;
  executionTimes?: SystemTimes;
  outboxPaused?: boolean;
  sourceActivity?: unknown;
}

interface SystemStateModelLike {
  findOneAndUpdate(filter: MongoFilter, update: MongoUpdate, options?: MongoQueryOptions): { lean(): Promise<SystemStateDoc | null> };
  findByIdAndUpdate(id: string, update: MongoUpdate, options?: MongoQueryOptions): Promise<unknown>;
  findById(id: string): { lean(): Promise<SystemStateDoc | null> };
}

type SystemTimesKey = keyof SystemTimes;

type GetSystemTimes = () => Promise<SystemTimes>;
type SaveSystemTimes = (times: SystemTimes) => Promise<void>;
type SaveSystemTime = (key: SystemTimesKey, value: number) => Promise<void>;
type GetOutboxPaused = () => Promise<boolean>;
type SetOutboxPaused = (paused: boolean) => Promise<void>;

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

  const saveSystemTimes: SaveSystemTimes = async (times) => {
    await SystemModel.findByIdAndUpdate("system_state", { $set: { executionTimes: times } }, { upsert: true });
  };

  const saveSystemTime: SaveSystemTime = async (key, value) => {
    if (!SYSTEM_TIMES_KEYS.includes(key)) return;
    if (!Number.isFinite(value) || value <= 0) return;
    await SystemModel.findByIdAndUpdate(
      "system_state",
      { $set: { [`executionTimes.${key}`]: value } },
      { upsert: true }
    );
  };

  const getOutboxPaused: GetOutboxPaused = async () => {
    const sys = await SystemModel.findById("system_state").lean();
    return sys?.outboxPaused === true;
  };

  const setOutboxPaused: SetOutboxPaused = async (paused) => {
    await SystemModel.findByIdAndUpdate(
      "system_state",
      { $set: { outboxPaused: paused === true } },
      { upsert: true }
    );
  };

  const saveSourceAnswer = async ({ source, at, failure }: SourceAnswer): Promise<void> => {
    const field = `sourceActivity.${source}`;
    const update = failure === null
      ? { $max: { [`${field}.lastAnsweredAt`]: at } }
      : { $max: { [`${field}.lastFailedAt`]: at }, $set: { [`${field}.lastFailure`]: failure } };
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
    saveSystemTimes,
    saveSystemTime,
    getOutboxPaused,
    setOutboxPaused
  };
}
