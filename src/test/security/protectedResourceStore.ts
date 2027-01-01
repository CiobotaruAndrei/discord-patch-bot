import type { ProtectedResourceModelLike } from "../../features/protected-resources/protectedResourceRepository.js";
import { isRecord, recordOf } from "../../shared/unknownValues.js";

type Doc = Record<string, unknown>;

export interface ProtectedResourceStore extends ProtectedResourceModelLike {
  records: Doc[];
}

function matches(record: Doc, filter: Doc): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = record[key];
    return expected instanceof Date && actual instanceof Date ? expected.getTime() === actual.getTime() : actual === expected;
  });
}

export function protectedResourceStore(records: Doc[] = []): ProtectedResourceStore {
  return {
    records,
    findOne(filter: Doc) {
      const found = records.find(record => matches(record, filter)) ?? null;
      return { lean: async (): Promise<Doc | null> => (found ? { ...found } : null) };
    },
    find(filter: Doc) {
      const found = records.filter(record => matches(record, filter));
      return { sort: () => ({ limit: (count: number) => ({ lean: async (): Promise<Doc[]> => found.slice(0, count).map(record => ({ ...record })) }) }) };
    },
    async updateOne(filter: Doc, update: Doc, options?: Doc) {
      const existing = records.find(record => matches(record, filter));
      if (!existing) {
        const inserted = update.$setOnInsert;
        if (options?.upsert && isRecord(inserted)) {
          records.push(inserted);
          return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
        }
        return { matchedCount: 0, modifiedCount: 0 };
      }
      for (const [path, value] of Object.entries(isRecord(update.$set) ? update.$set : {})) {
        const [field = "", nested] = path.split(".");
        existing[field] = nested ? { ...recordOf(existing[field]), [nested]: value } : value;
      }
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async deleteOne(filter: Doc) {
      const index = records.findIndex(record => matches(record, filter));
      if (index < 0) return { deletedCount: 0 };
      records.splice(index, 1);
      return { deletedCount: 1 };
    }
  };
}
