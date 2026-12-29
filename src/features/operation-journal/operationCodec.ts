"use strict";

type OperationCodec<Payload> = {
  schemaVersion: number;
  decode: (value: unknown) => Payload | null;
  execute: (payload: Payload, operationId: string) => Promise<void>;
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

type OperationExecutorTable = Record<string, (value: unknown, operationId: string) => Promise<void>>;
function executorOf<Payload>(kind: string, codec: OperationCodec<Payload>): (value: unknown, operationId: string) => Promise<void> {
  return async (value, operationId) => {
    await codec.execute(decodeOrThrow(kind, codec, value), operationId);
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
