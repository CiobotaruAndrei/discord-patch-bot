export type SliceUpdate = Record<string, unknown> | readonly Record<string, unknown>[];
export type WriteOptions = Record<string, unknown>;

export interface SliceDomain {
  domain: string;
  fields: readonly string[];
}

export interface PlannedSliceWrite {
  domain: string | null;
  filter: Record<string, unknown>;
  update: SliceUpdate;
  options?: WriteOptions;
  role: "primary" | "mirror";
}

export interface SplitUpdate {
  own: SliceUpdate | null;
  rest: Record<string, unknown> | null;
  mirror: Record<string, unknown> | null;
}

const IDENTITY_KEYS = new Set(["_id", "guildId"]);
const LOGICAL_OPERATORS = new Set(["$and", "$or", "$nor"]);
const CREATING_OPERATORS = new Set(["$set", "$setOnInsert", "$addToSet", "$push", "$inc", "$max", "$min"]);

export class UnroutableSliceWriteError extends Error {
  readonly code = "UNROUTABLE_SLICE_WRITE";

  constructor(reason: string) {
    super(`Cererea nu poate fi rutata catre colectia care detine campurile: ${reason}`);
    this.name = "UnroutableSliceWriteError";
  }
}

function isPipeline(update: SliceUpdate): update is readonly Record<string, unknown>[] {
  return Array.isArray(update);
}

function rootOf(path: string): string {
  return path.split(".")[0];
}

function plainRecord(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

function stageRoots(stage: Record<string, unknown>): string[] {
  return Object.entries(stage).flatMap(([operator, operand]) => {
    if (!operator.startsWith("$")) return [rootOf(operator)];
    if (typeof operand === "string") return [rootOf(operand)];
    if (Array.isArray(operand)) return operand.filter((entry): entry is string => typeof entry === "string").map(rootOf);
    return Object.keys(plainRecord(operand) ?? {}).map(rootOf);
  });
}

export function updateRoots(update: SliceUpdate): string[] {
  const stages = isPipeline(update) ? update : [update];
  return [...new Set(stages.flatMap(stageRoots))];
}

export function updateTouchesSlice(fields: readonly string[], update: SliceUpdate): boolean {
  return updateRoots(update).some(root => fields.includes(root));
}

export function conditionRoots(filter: Record<string, unknown>): string[] {
  const roots = Object.entries(filter).flatMap(([key, value]) => {
    if (IDENTITY_KEYS.has(key)) return [];
    if (LOGICAL_OPERATORS.has(key) && Array.isArray(value)) {
      return value.flatMap(entry => conditionRoots(plainRecord(entry) ?? {}));
    }
    return [rootOf(key)];
  });
  return [...new Set(roots)];
}

export function guildIdOfFilter(filter: Record<string, unknown>): string | null {
  const raw = filter._id ?? filter.guildId;
  return typeof raw === "string" ? raw : null;
}

export function conditionOwner<S extends SliceDomain>(slices: readonly S[], filter: Record<string, unknown>): S | null {
  const roots = conditionRoots(filter);
  const owner = slices.find(slice => roots.some(root => slice.fields.includes(root)));
  if (!owner) return null;
  const foreign = roots.filter(root => !owner.fields.includes(root));
  if (foreign.length > 0) {
    throw new UnroutableSliceWriteError(`conditia foloseste campuri din alta colectie (${foreign.join(", ")})`);
  }
  return owner;
}

export function splitUpdateBySlice(fields: readonly string[], update: SliceUpdate): SplitUpdate {
  if (isPipeline(update)) {
    const roots = updateRoots(update);
    if (!roots.every(root => fields.includes(root))) {
      throw new UnroutableSliceWriteError(`pipeline-ul amesteca domenii (${roots.join(", ")})`);
    }
    return { own: update, rest: null, mirror: null };
  }
  const own: Record<string, unknown> = {};
  const rest: Record<string, unknown> = {};
  const mirrored: Record<string, unknown> = {};
  for (const [operator, operand] of Object.entries(update)) {
    const operands = operator.startsWith("$") ? plainRecord(operand) : null;
    if (!operands) {
      (fields.includes(rootOf(operator)) ? own : rest)[operator] = operand;
      continue;
    }
    const ownOperands: Record<string, unknown> = {};
    const restOperands: Record<string, unknown> = {};
    for (const [path, value] of Object.entries(operands)) {
      if (!fields.includes(rootOf(path))) {
        restOperands[path] = value;
        continue;
      }
      ownOperands[path] = value;
      if (operator === "$unset") mirrored[path] = value;
    }
    if (Object.keys(ownOperands).length > 0) own[operator] = ownOperands;
    if (Object.keys(restOperands).length > 0) rest[operator] = restOperands;
  }
  return {
    own: Object.keys(own).length > 0 ? own : null,
    rest: Object.keys(rest).length > 0 ? rest : null,
    mirror: Object.keys(mirrored).length > 0 ? { $unset: mirrored } : null
  };
}

function usesPositionalPath(update: Record<string, unknown>): boolean {
  return Object.values(update).some(operand => Object.keys(plainRecord(operand) ?? {}).some(path => path.includes("$")));
}

function createsDocument(update: SliceUpdate): boolean {
  if (isPipeline(update)) return false;
  if (usesPositionalPath(update)) return false;
  return Object.keys(update).some(operator => !operator.startsWith("$") || CREATING_OPERATORS.has(operator));
}

function ownedOptions(update: SliceUpdate, options: WriteOptions | undefined, conditional: boolean): WriteOptions {
  const upsert = options?.upsert ?? (!conditional && createsDocument(update));
  return { ...(options ?? {}), upsert };
}

function sessionOnly(options: WriteOptions | undefined): WriteOptions | undefined {
  return options?.session ? { session: options.session } : undefined;
}

export function planGuildWrite(
  slices: readonly SliceDomain[],
  filter: Record<string, unknown>,
  update: SliceUpdate,
  options?: WriteOptions
): PlannedSliceWrite[] | null {
  const conditions = conditionRoots(filter);
  const touched = slices.filter(slice => updateTouchesSlice(slice.fields, update));
  const conditionedOnSlice = slices.some(slice => conditions.some(root => slice.fields.includes(root)));
  if (touched.length === 0 && !conditionedOnSlice) return null;

  const guildId = guildIdOfFilter(filter);
  if (!guildId) throw new UnroutableSliceWriteError("filtrul nu identifica un singur guild");

  const primaries: PlannedSliceWrite[] = [];
  const mirrors: Record<string, unknown> = {};
  let remaining: SliceUpdate | null = update;
  for (const slice of touched) {
    if (!remaining) break;
    const split = splitUpdateBySlice(slice.fields, remaining);
    remaining = split.rest;
    if (split.mirror) Object.assign(mirrors, split.mirror.$unset);
    if (split.own) {
      primaries.push({
        domain: slice.domain,
        filter,
        update: split.own,
        options: ownedOptions(split.own, options, conditions.length > 0),
        role: "primary"
      });
    }
  }
  if (remaining) primaries.push({ domain: null, filter, update: remaining, options, role: "primary" });

  if (primaries.length > 1 && (conditions.length > 0 || options?.arrayFilters)) {
    throw new UnroutableSliceWriteError("o scriere conditionata nu poate fi atomica peste mai multe colectii");
  }
  const owner = slices.find(slice => slice.domain === primaries[0].domain);
  const foreign = conditions.filter(root => owner ? !owner.fields.includes(root) : slices.some(slice => slice.fields.includes(root)));
  if (foreign.length > 0) {
    throw new UnroutableSliceWriteError(`conditia foloseste campuri din alta colectie (${foreign.join(", ")})`);
  }
  if (Object.keys(mirrors).length > 0) {
    primaries.push({ domain: null, filter: { _id: guildId }, update: { $unset: mirrors }, options: sessionOnly(options), role: "mirror" });
  }
  return primaries;
}import { isRecord } from "./unknownValues.js";

