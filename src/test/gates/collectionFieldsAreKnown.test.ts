import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import ts from "typescript";

import { COLLECTION_FIELDS } from "../../shared/collectionFields.js";
import type { CollectionFilter, CollectionUpdate } from "../../shared/collectionQueries.js";
import { storedField } from "../../shared/storedField.js";
import attachModels from "../../infra/mongo/models.js";
import { createGuildSettingsEventBus } from "../../infra/mongo/guildSettingsEventBus.js";
import { DEFAULT_CURRENCY, SUPPORTED_CURRENCIES } from "../../shared/domain.js";
import { testRuntimeEnv } from "../runtimeEnvTestKit.js";
import { eachNode, loadModulesUnder, parseModule, type ModuleQuery } from "./sourceStructureQueries.js";

type Fields = Record<string, unknown>;
type Expect<T extends true> = T;
type Every<Checks extends readonly boolean[]> = false extends Checks[number] ? false : true;
type Same<Given, Checked> = Given extends Checked ? true : false;
type Found<Filter extends Fields> = Same<Filter, CollectionFilter<"guildRaidIncidents", Filter>>;
type Saved<Update extends Fields | readonly Fields[]> = Same<Update, CollectionUpdate<"guildRaidIncidents", Update>>;
type Refused<Accepted extends boolean> = Accepted extends true ? false : true;

export type _Accepted = Expect<Every<[
  Found<{ guildId: string; stage: { $ne: string } }>,
  Found<{ "lockedChannels.channelId": string; $or: Array<{ activeKey: null } | { dryRun: boolean }> }>,
  Found<{ [path: `participants.${number}`]: { $exists: false } }>,
  Saved<{ $set: { "lockedChannels.$.restoredAt": Date }; $push: { errors: string } }>
]>>;
export type _Refused = Expect<Every<[
  Refused<Found<{ guildld: string }>>,
  Refused<Found<{ $or: Array<{ guildId: string } | { stagee: string }> }>>,
  Refused<Found<{ $and: [{ $or: [{ activKey: null }] }] }>>,
  Refused<Found<Fields>>,
  Refused<Saved<{ $set: { stages: string } }>>,
  Refused<Saved<{ $set: { "lockedChannels.$.restoredOn": Date } }>>,
  Refused<Saved<{ $sett: { stage: string } }>>,
  Refused<Saved<{ $set: Fields }>>,
  Refused<Saved<[{ $set: { stages: string } }]>>
]>>;

const CHECKED_BY_GUILD_TYPES = new Set(["guilds", "guildModeration", "guildSecurity"]);

test("lista campurilor este aceeasi cu schema fiecarei colectii", () => {
  const models = attachModels.buildFrom({
    mongoose, SUPPORTED_CURRENCIES, DEFAULT_CURRENCY, ONE_DAY_MS: 86_400_000,
    guildSettingsBus: createGuildSettingsEventBus(),
    env: testRuntimeEnv({ GUILD_SEEN_DISCOUNT_TTL_DAYS: 60, GUILD_AUDIT_LOG_TTL_DAYS: 180, NOTIFICATION_OUTBOX_SENT_TTL_HOURS: 24 })
  });
  const stored = new Map<string, { roots: string[]; known: (path: string) => boolean }>();
  for (const model of Object.values(models)) {
    const { schema } = model;
    stored.set(model.collection.name, {
      roots: [...new Set(["_id", ...Object.keys(schema.paths).filter(path => path !== "__v").map(path => path.replace(/\..*$/, ""))])].sort(),
      known: path => {
        const [root = "", ...rest] = path.split(".");
        const parent = schema.path(root);
        if (schema.paths[path]) return true;
        return parent?.schema ? Boolean(parent.schema.path(rest.join("."))) : parent?.instance === "Mixed" || parent?.instance === "Array";
      }
    });
  }
  const described = new Map(Object.entries(COLLECTION_FIELDS));
  assert.deepEqual([...described.keys()].sort(), [...stored.keys()].filter(name => !CHECKED_BY_GUILD_TYPES.has(name)).sort());
  for (const [name, fields] of described) {
    const schema = stored.get(name);
    assert.ok(schema, name);
    assert.deepEqual(fields.filter(field => !field.includes(".")).sort(), schema.roots, name);
    assert.deepEqual(fields.filter(field => field.includes(".") && !schema.known(field)), [], name);
  }
});

const DATABASE_CALLS = new Set([
  "updateOne", "updateMany", "findOneAndUpdate", "findOne", "find", "deleteOne", "deleteMany", "countDocuments", "exists", "distinct", "create", "findByIdAndUpdate"
]);
const QUERY = /^(filter|query|update|doc|document|projection)$/i;
const VERIFIED = /\b(Collection(Filter|Update|Document|Condition|Projection)<|Guild(Filter|Update|Projection|SnapshotUpdate)\b)|^\{|^Record<string, never>$|^[A-Z]\w+(Record|Doc)$/;
const EXPLAINED: Readonly<Record<string, string>> = {
  "shared/guildDomainSliceStore.ts": "imparte scrierile serverului pe colectii dupa numele campului, iar apelantii folosesc tipurile verificate",
  "infra/mongo/sliceRoutedGuildModel.ts": "intrarea aceluiasi repartizor; apelantii folosesc tipurile verificate",
  "infra/mongo/departedGuildStore.ts": "sterge serverul parasit din fiecare colectie, dupa guildId sau _id, verificat pe schema"
};

function uncheckedCalls(query: ModuleQuery): string[] {
  const found: string[] = [];
  eachNode(query, node => {
    if (!ts.isPropertySignature(node) || !node.type || !ts.isFunctionTypeNode(node.type) || !DATABASE_CALLS.has(node.name.getText())) return;
    for (const parameter of node.type.parameters) {
      const type = parameter.type?.getText() ?? "";
      if (QUERY.test(parameter.name.getText()) && !VERIFIED.test(type)) found.push(`${query.relativePath}: ${node.name.getText()}(${parameter.name.getText()}: ${type})`);
    }
  });
  return found;
}

test("orice cerere catre baza de date isi verifica numele de campuri", () => {
  const modules = ["app", "features", "infra", "shared", "sources"]
    .flatMap(folder => loadModulesUnder([folder], relativePath => !relativePath.startsWith("infra/mongo/migrations/")));
  const unchecked = modules.flatMap(module => uncheckedCalls(module));
  const fileOf = (place: string): string => place.replace(/:.*$/s, "");
  assert.deepEqual(unchecked.filter(place => !EXPLAINED[fileOf(place)]), [], "foloseste tipurile din shared/collectionQueries.ts");
  assert.deepEqual(Object.keys(EXPLAINED).filter(file => !unchecked.some(place => fileOf(place) === file)), [], "motivul nu mai este folosit");
});

test("verificarea vede un filtru sau o scriere fara nume cunoscute", () => {
  for (const source of [
    "interface M { find: (filter: Record<string, unknown>) => unknown }",
    "type M = { updateOne: (filter: CollectionFilter<\"systems\", F>, update: MongoUpdate) => unknown };",
    "function count(model: { countDocuments: (filter: object) => unknown }) {}"
  ]) assert.equal(uncheckedCalls(parseModule("proba.ts", source)).length, 1, source);
  assert.deepEqual(uncheckedCalls(parseModule("proba.ts", "interface M { find: <F>(filter: CollectionFilter<\"systems\", F>) => unknown; remove: (filter: object) => void }")), []);
});

test("un camp ales in timpul rularii isi pastreaza numele", () => {
  assert.deepEqual(storedField("participants.$.appliedSteps", "ban"), { "participants.$.appliedSteps": "ban" });
});
