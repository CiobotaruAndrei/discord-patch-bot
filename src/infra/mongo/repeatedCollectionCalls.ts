import mongoose from "mongoose";

import { REPEATABLE_WRITE } from "../../shared/repeatableWrite.js";
import { fieldOf } from "../../shared/unknownValues.js";
import type { RepeatOperation } from "./mongoRetry.js";
import { numberFrom } from "../../shared/plainValues.js";

interface ReadCursor {
  toArray(): Promise<unknown[]>;
}

interface RepeatableCollection {
  name: string;
  findOne(...args: unknown[]): Promise<unknown>;
  countDocuments(...args: unknown[]): Promise<unknown>;
  estimatedDocumentCount(...args: unknown[]): Promise<unknown>;
  distinct(...args: unknown[]): Promise<unknown>;
  find(...args: unknown[]): ReadCursor | Promise<ReadCursor>;
  aggregate(...args: unknown[]): ReadCursor | Promise<ReadCursor>;
  findOneAndUpdate(...args: unknown[]): Promise<unknown>;
  findOneAndDelete(...args: unknown[]): Promise<unknown>;
  findOneAndReplace(...args: unknown[]): Promise<unknown>;
  replaceOne(...args: unknown[]): Promise<unknown>;
  insertMany(...args: unknown[]): Promise<unknown>;
  updateOne(...args: unknown[]): Promise<unknown>;
  updateMany(...args: unknown[]): Promise<unknown>;
  deleteOne(...args: unknown[]): Promise<unknown>;
  deleteMany(...args: unknown[]): Promise<unknown>;
  bulkWrite(...args: unknown[]): Promise<unknown>;
  insertOne(...args: unknown[]): Promise<unknown>;
}

type SingleOperation = Exclude<keyof RepeatableCollection, "name" | "find" | "aggregate">;
type Arguments = readonly unknown[];

interface EffectProof {
  confirm?(result: unknown, args: Arguments): unknown;
  findApplied?(args: Arguments): Promise<unknown>;
}

const REPEATABLE_OPERATORS: ReadonlySet<string> = new Set(["$set", "$unset", "$setOnInsert", "$max", "$min", "$addToSet", "$pull", "$currentDate"]);
const SINGLE_READS = ["findOne", "countDocuments", "estimatedDocumentCount", "distinct"] as const;
const CURSOR_READS = ["find", "aggregate"] as const;
const ATOMIC_WRITES = ["findOneAndUpdate", "findOneAndDelete", "findOneAndReplace", "replaceOne", "insertMany"] as const;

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
    const call = collection[method].bind(collection);
    const { confirm, findApplied } = proof;
    collection[method] = async (...args) => insideTransaction(args)
      ? call(...args)
      : repeatOperation<unknown>(async () => call(...args), {
        label: `${collection.name}.${method}`,
        repeatable: repeatable(args),
        ...(confirm ? { confirm: result => confirm(result, args) } : {}),
        ...(findApplied ? { findApplied: () => findApplied(args) } : {})
      });
  }

  function repeatRead(method: (typeof CURSOR_READS)[number]): void {
    const open = collection[method].bind(collection);
    collection[method] = (...args) => {
      const opened = open(...args);
      if (insideTransaction(args)) return opened;
      const withRetries = (cursor: ReadCursor): ReadCursor => {
        const read = cursor.toArray.bind(cursor);
        let first = true;
        cursor.toArray = () => repeatOperation(async () => {
          if (!first) return (await open(...args)).toArray();
          first = false;
          return read();
        }, { label: `${collection.name}.${method}`, repeatable: true });
        return cursor;
      };
      return opened instanceof Promise ? opened.then(withRetries) : withRetries(opened);
    };
  }

  const isUpsert = ([, , options]: Arguments): boolean => fieldOf(options, "upsert") === true;
  const confirmUpdate = (result: unknown, args: Arguments): unknown => declaredRepeatable(args) ? result : confirmedUpdate(result, args[1], isUpsert(args));
  const confirmDelete = (result: unknown): unknown => positive(result, "deletedCount") ? result : undefined;
  const findInserted = async ([document]: Arguments): Promise<unknown> => {
    const insertedId = fieldOf(document, "_id");
    if (!(insertedId instanceof mongoose.Types.ObjectId)) return undefined;
    return await collection.findOne({ _id: insertedId }, { projection: { _id: 1 } }) ? { acknowledged: true, insertedId } : undefined;
  };

  for (const method of SINGLE_READS) repeat(method, () => true);
  for (const method of CURSOR_READS) repeatRead(method);
  for (const method of ATOMIC_WRITES) repeat(method, declaredRepeatable);
  repeat("updateOne", args => declaredRepeatable(args) || repeatableUpdate(args[1]) && (isUpsert(args) || namesOneDocument(args[0])), { confirm: confirmUpdate });
  repeat("updateMany", args => repeatableUpdate(args[1]), { confirm: confirmUpdate });
  repeat("deleteOne", args => namesOneDocument(args[0]), { confirm: confirmDelete });
  repeat("deleteMany", () => true, { confirm: confirmDelete });
  repeat("bulkWrite", args => repeatableBulk(args[0]));
  repeat("insertOne", () => true, { findApplied: findInserted });
}
