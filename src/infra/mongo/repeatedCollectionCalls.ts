import mongoose from "mongoose";

import { REPEATABLE_WRITE } from "../../shared/repeatableWrite.js";
import { fieldOf } from "../../shared/unknownValues.js";
import type { RepeatOperation } from "./mongoRetry.js";
import { callMethod } from "../../shared/objectMethods.js";
import { numberFrom } from "../../shared/plainValues.js";

type SingleOperation = (typeof SINGLE_READS)[number] | (typeof ATOMIC_WRITES)[number]
  | "updateOne" | "updateMany" | "deleteOne" | "deleteMany" | "bulkWrite" | "insertOne";
type RepeatableCollection = { readonly name: string }
  & Record<SingleOperation | (typeof CURSOR_READS)[number], (...args: never[]) => unknown>;
type Arguments = readonly unknown[];

interface EffectProof {
  confirm?: (result: unknown, args: Arguments) => unknown;
  findApplied?: (args: Arguments) => Promise<unknown>;
}

const REPEATABLE_OPERATORS: ReadonlySet<string> = new Set(["$set", "$unset", "$setOnInsert", "$max", "$min", "$addToSet", "$pull", "$currentDate"]);
const SINGLE_READS = ["findOne", "countDocuments", "estimatedDocumentCount", "distinct"] as const;
const CURSOR_READS = ["find", "aggregate"] as const;
const ATOMIC_WRITES = ["findOneAndUpdate", "findOneAndDelete", "findOneAndReplace", "replaceOne", "insertMany"] as const;

function methodNow(target: object, name: string): (...args: Arguments) => unknown {
  const method: unknown = Reflect.get(target, name);
  if (typeof method !== "function") throw new Error(`Driverul MongoDB nu are operatia ${name}`);
  return (...args) => {
    const result: unknown = Reflect.apply(method, target, args);
    return result;
  };
}

function operatorsOf(update: unknown): string[] | null {
  return update && typeof update === "object" && !Array.isArray(update) ? Object.keys(update) : null;
}

function repeatableUpdate(update: unknown): boolean {
  return operatorsOf(update)?.every(operator => REPEATABLE_OPERATORS.has(operator)) ?? false;
}

function declaredRepeatable([, , options]: Arguments): boolean {
  return fieldOf(options, "comment") === REPEATABLE_WRITE.comment;
}

function namesOneDocument(filter: unknown): boolean {
  const id = fieldOf(filter, "_id");
  return typeof id === "string" || id instanceof mongoose.Types.ObjectId;
}

function positive(result: unknown, field: string): boolean {
  return numberFrom(fieldOf(result, field) ?? 0) > 0;
}

function confirmedUpdate(result: unknown, update: unknown, upsert: boolean): unknown {
  if (positive(result, "modifiedCount") || positive(result, "upsertedCount")) return result;
  const setsValues = operatorsOf(update)?.some(operator => operator !== "$setOnInsert");
  if (!result || typeof result !== "object" || upsert || !setsValues || !positive(result, "matchedCount")) return undefined;
  return { ...result, modifiedCount: fieldOf(result, "matchedCount") };
}

function repeatableBulk(operations: unknown): boolean {
  return Array.isArray(operations) && operations.every(operation => {
    const updateOne = fieldOf(operation, "updateOne");
    return fieldOf(updateOne, "upsert") === true && repeatableUpdate(fieldOf(updateOne, "update"));
  });
}

function insideTransaction(args: Arguments): boolean {
  return args.some(arg => Boolean(fieldOf(arg, "session")));
}

export function repeatCollectionCalls(collection: RepeatableCollection, repeatOperation: RepeatOperation): void {
  function repeat(method: SingleOperation, repeatable: (args: Arguments) => boolean, proof: EffectProof = {}): void {
    const call = methodNow(collection, method);
    const { confirm, findApplied } = proof;
    const repeated = async (...args: Arguments): Promise<unknown> => insideTransaction(args)
      ? call(...args)
      : repeatOperation<unknown>(async () => call(...args), {
        label: `${collection.name}.${method}`,
        repeatable: repeatable(args),
        ...(confirm ? { confirm: result => confirm(result, args) } : {}),
        ...(findApplied ? { findApplied: () => findApplied(args) } : {})
      });
    collection[method] = repeated;
  }

  function repeatRead(method: (typeof CURSOR_READS)[number]): void {
    const open = methodNow(collection, method);
    const repeated = (...args: Arguments): unknown => {
      const opened = open(...args);
      if (insideTransaction(args)) return opened;
      const withRetries = (cursor: unknown): unknown => {
        if (typeof cursor !== "object" || cursor === null) return cursor;
        const read = methodNow(cursor, "toArray");
        let first = true;
        const toArray = (): Promise<unknown> => repeatOperation(async () => {
          if (!first) return callMethod(await open(...args), "toArray");
          first = false;
          return read();
        }, { label: `${collection.name}.${method}`, repeatable: true });
        return Object.assign(cursor, { toArray });
      };
      return opened instanceof Promise ? opened.then(withRetries) : withRetries(opened);
    };
    collection[method] = repeated;
  }

  const isUpsert = ([, , options]: Arguments): boolean => fieldOf(options, "upsert") === true;
  const confirmUpdate = (result: unknown, args: Arguments): unknown => declaredRepeatable(args) ? result : confirmedUpdate(result, args[1], isUpsert(args));
  const confirmDelete = (result: unknown): unknown => positive(result, "deletedCount") ? result : undefined;
  const findInserted = async ([document]: Arguments): Promise<unknown> => {
    const insertedId = fieldOf(document, "_id");
    if (!(insertedId instanceof mongoose.Types.ObjectId)) return undefined;
    return await findOne({ _id: insertedId }, { projection: { _id: 1 } }) ? { acknowledged: true, insertedId } : undefined;
  };

  for (const method of SINGLE_READS) repeat(method, () => true);
  const findOne = methodNow(collection, "findOne");
  for (const method of CURSOR_READS) repeatRead(method);
  for (const method of ATOMIC_WRITES) repeat(method, declaredRepeatable);
  repeat("updateOne", args => declaredRepeatable(args) || repeatableUpdate(args[1]) && (isUpsert(args) || namesOneDocument(args[0])), { confirm: confirmUpdate });
  repeat("updateMany", args => repeatableUpdate(args[1]), { confirm: confirmUpdate });
  repeat("deleteOne", args => namesOneDocument(args[0]), { confirm: confirmDelete });
  repeat("deleteMany", () => true, { confirm: confirmDelete });
  repeat("bulkWrite", args => repeatableBulk(args[0]));
  repeat("insertOne", () => true, { findApplied: findInserted });
}
