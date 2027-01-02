import { storedField } from "../../shared/storedField.js";
import type { CollectionDocument, CollectionFilter, CollectionUpdate } from "../../shared/collectionQueries.js";
import { dateNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { weekOf, type OperatorActivityStore, type OperatorEventKind } from "../../features/operator-report/operatorActivity.js";
import { errorMessage, isDuplicateKeyError } from "../../shared/errors.js";
import { textFrom } from "../../shared/plainValues.js";

const KEPT_FOR_MS = 35 * 24 * 60 * 60 * 1000;
const LONGEST_TITLE = 200;

interface OperatorActivityModel {
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(filter: CollectionFilter<"operatorActivity", Filter>, update: CollectionUpdate<"operatorActivity", Update>, options: { upsert: true }) => PromiseLike<unknown>;
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"operatorActivity", Filter>) => { lean: () => PromiseLike<ReadonlyArray<{ kind?: unknown; title?: unknown; count?: unknown; failures?: unknown }>> };
  findOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"operatorActivity", Filter>) => { lean: () => PromiseLike<{ count?: unknown } | null> };
  create: (document: CollectionDocument<"operatorActivity">) => Promise<unknown>;
  deleteOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"operatorActivity", Filter>) => PromiseLike<unknown>;
}

interface OperatorActivityContext {
  OperatorActivityModel: OperatorActivityModel;
  logger: LoggerFunction;
}

function eventKindOf(value: unknown): OperatorEventKind | null {
  return value === "command" || value === "problem" || value === "source" ? value : null;
}

function amountOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function createOperatorActivityStore({ OperatorActivityModel: model, logger }: OperatorActivityContext, now: () => Date = dateNow): OperatorActivityStore {
  const purgeAt = () => new Date(now().getTime() + KEPT_FOR_MS);
  const reportId = (week: string) => `${week}|report`;
  const serversId = (week: string) => `${week}|servers`;

  return {
    async record({ kind, name, title, counts = "count" }) {
      const week = weekOf(now());
      try {
        await model.updateOne(
          { _id: `${week}|${kind}|${name}` },
          { $set: { week, kind, title: title.slice(0, LONGEST_TITLE), purgeAt: purgeAt() }, $inc: storedField(counts, 1) },
          { upsert: true }
        );
      } catch (err: unknown) {
        logger("WARN", "OPERATOR_REPORT", "Nu am putut numara un eveniment pentru raportul saptamanal", errorMessage(err));
      }
    },
    async recordServers(servers) {
      const week = weekOf(now());
      await model.updateOne({ _id: serversId(week) }, { $set: { week, kind: "servers", count: servers, purgeAt: purgeAt() } }, { upsert: true });
    },
    async serversIn(week) {
      const record = await model.findOne({ _id: serversId(week) }).lean();
      return typeof record?.count === "number" ? record.count : null;
    },
    async entriesOf(week) {
      const records = await model.find({ week }).lean();
      return records.flatMap(record => {
        const kind = eventKindOf(record.kind);
        return kind ? [{ kind, title: textFrom(record.title), count: amountOf(record.count), failures: amountOf(record.failures) }] : [];
      });
    },
    async claimReport(week) {
      try {
        await model.create({ _id: reportId(week), week, kind: "report", purgeAt: purgeAt() });
        return true;
      } catch (err: unknown) {
        if (isDuplicateKeyError(err)) return false;
        throw err;
      }
    },
    async releaseReport(week) {
      await model.deleteOne({ _id: reportId(week) });
    }
  };
}
