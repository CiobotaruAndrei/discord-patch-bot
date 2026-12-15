"use strict";

export type OperationCodec<Payload> = {
  schemaVersion: number;
  decode: (value: unknown) => Payload | null;
  execute: (payload: Payload, operationId: string) => Promise<void>;
  resourceKey: (payload: Payload) => string;
};

export type OperationCodecTable<KindMap> = {
  [K in keyof KindMap & string]: OperationCodec<KindMap[K]>;
};

export function decodeOrThrow<Payload>(kind: string, codec: OperationCodec<Payload>, value: unknown): Payload {
  const payload = codec.decode(value);
  if (payload === null) {
    throw new Error(`operationJournal: payload invalid pentru operatia '${kind}' (schemaVersion ${codec.schemaVersion})`);
  }
  return payload;
}

export type OperationExecutorTable = Record<string, (value: unknown, operationId: string) => Promise<void>>;
export type ResourceKeyTable = Record<string, (value: unknown) => string | null>;

function executorOf<Payload>(kind: string, codec: OperationCodec<Payload>): (value: unknown, operationId: string) => Promise<void> {
  return async (value, operationId) => {
    await codec.execute(decodeOrThrow(kind, codec, value), operationId);
  };
}

function resourceKeyOf<Payload>(codec: OperationCodec<Payload>): (value: unknown) => string | null {
  return value => {
    const payload = codec.decode(value);
    return payload === null ? null : codec.resourceKey(payload);
  };
}

export function executorsFrom<KindMap, Table extends OperationCodecTable<KindMap> = OperationCodecTable<KindMap>>(table: Table): OperationExecutorTable {
  const executors: OperationExecutorTable = {};
  for (const kind in table) executors[kind] = executorOf(kind, table[kind]);
  return executors;
}

export function schemaVersionsFrom<KindMap, Table extends OperationCodecTable<KindMap> = OperationCodecTable<KindMap>>(table: Table): Record<string, number> {
  const versions: Record<string, number> = {};
  for (const kind in table) versions[kind] = table[kind].schemaVersion;
  return versions;
}

export function resourceKeysFrom<KindMap, Table extends OperationCodecTable<KindMap> = OperationCodecTable<KindMap>>(table: Table): ResourceKeyTable {
  const keys: ResourceKeyTable = {};
  for (const kind in table) keys[kind] = resourceKeyOf(table[kind]);
  return keys;
}
