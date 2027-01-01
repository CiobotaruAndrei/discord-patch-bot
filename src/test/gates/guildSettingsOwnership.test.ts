import test from "node:test";
import assert from "node:assert/strict";

import { loadModulesUnder, parseModule } from "./sourceStructureQueries.js";
import { guildSettingsWrites } from "./guildSettingsWrites.js";
import { GUILD_SETTINGS_OWNERS, SAME_NAME_ELSEWHERE, WHOLE_DOCUMENT_WRITERS } from "./guildSettingsOwners.js";
import { describeValue } from "../../shared/plainValues.js";

const owners = new Map(Object.entries(GUILD_SETTINGS_OWNERS));
const fields: ReadonlySet<string> = new Set(owners.keys());
const ownerFiles = new Set(owners.values());
const RESET_VALUES = "buildResetConfiguration(defaultCurrency)";
const modules = ["features", "app", "infra", "shared"]
  .flatMap(folder => loadModulesUnder([folder], relativePath => !relativePath.startsWith("infra/mongo/migrations/")))
  .map(query => ({ file: query.relativePath, writes: guildSettingsWrites(query, fields) }));

function scan(source: string) {
  return guildSettingsWrites(parseModule("proba.ts", source), fields);
}

test("documentul de setari al serverului este scris doar din fisierele-proprietar", () => {
  const strangers = modules
    .filter(({ file, writes }) => writes.writesGuildModel && !ownerFiles.has(file) && !(file in WHOLE_DOCUMENT_WRITERS))
    .map(({ file }) => file);
  assert.deepEqual(strangers, [], "scrierea se face printr-o functie din fisierul care detine campul");
});

test("fiecare camp de setari are un singur fisier care il scrie", () => {
  const foreign = modules
    .filter(({ file }) => !(file in WHOLE_DOCUMENT_WRITERS))
    .flatMap(({ file, writes }) => (ownerFiles.has(file) ? writes.ownedNames : writes.writtenFields)
      .filter(field => owners.get(field) !== file && !SAME_NAME_ELSEWHERE[file]?.includes(field))
      .map(field => `${file}: ${field} apartine de ${describeValue(owners.get(field))}`));
  assert.deepEqual(foreign, []);
});

test("proprietarii chiar scriu campurile trecute la ei", () => {
  const written = new Map(modules.map(({ file, writes }) => [file, writes.ownedNames]));
  const stale = [...owners].filter(([field, owner]) => !written.get(owner)?.includes(field));
  assert.deepEqual(stale, [], "un camp mutat sau sters se actualizeaza si in guildSettingsOwners.ts");
  for (const file of Object.keys(WHOLE_DOCUMENT_WRITERS)) {
    assert.ok(modules.some(entry => entry.file === file && entry.writes.writesGuildModel), `${file}: exceptia nu mai este necesara`);
  }
});

test("un proprietar nu primeste scrieri gata facute, cu campuri care nu se vad", () => {
  const hidden = modules
    .filter(({ file }) => ownerFiles.has(file))
    .flatMap(({ file, writes }) => writes.unreadableUpdates.filter(source => source !== RESET_VALUES).map(source => `${file}: ${source}`));
  assert.deepEqual(hidden, [], "parametrul scris are un tip declarat in fisierul-proprietar, cu numele campurilor");
});

test("verificarea vede campul oricum ar fi scris", () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ["deps.GuildModel.updateOne({ _id: id }, { $set: { currency: value } });", "currency"],
    ["mongo.GuildSecurityModel.updateOne({ _id: id }, { $set: { \"botObservations.$[x].seen\": 1 } });", "botObservations"],
    ["GuildModel.updateOne({ _id: id }, { $set: { [`commandSnoozes.${key}`]: until } });", "commandSnoozes"],
    ["model.findOneAndUpdate({ _id: id }, [{ $set: { enabledGames: { $setUnion: [\"$enabledGames\", [key]] } } }]);", "enabledGames"]
  ];
  for (const [source, field] of cases) assert.deepEqual(scan(source).writtenFields, [field], source);
});

test("verificarea nu confunda citirile, filtrele si alte colectii cu scrierile", () => {
  assert.deepEqual(scan("GuildModel.find({ subscribed: true });").ownedNames, []);
  assert.deepEqual(scan("GuildModel.updateOne({ _id: id, subscribed: true }, { $set: { language: value } });").writtenFields, ["language"]);
  const other = scan("PersonalAlertModel.updateOne({ _id: id }, { $set: { currency: value } });");
  assert.deepEqual([other.writesGuildModel, other.writtenFields], [false, []]);
});

test("o scriere generica este recunoscuta, una cu tip propriu este acceptata", () => {
  const generic = "function save(GuildModel: M, set: Record<string, unknown>) { return GuildModel.updateOne({ _id: 1 }, { $set: set }); }";
  const borrowed = "import type { Patch } from \"./altul.js\";\nfunction save(GuildModel: M, set: Patch) { return GuildModel.updateOne({ _id: 1 }, { $set: { ...set } }); }";
  const built = "import { patch } from \"./altul.js\";\nGuildModel.updateOne({ _id: 1 }, { $set: patch(value) });";
  const typed = "interface Patch { language?: string }\nfunction save(GuildModel: M, set: Patch) { return GuildModel.updateOne({ _id: 1 }, { $set: { ...set } }); }";
  const helper = "import type { Field } from \"./altul.js\";\nfunction save(GuildModel: M, field: Field) { return GuildModel.updateOne({ _id: 1 }, { $set: guildField(field, 1) }); }";
  for (const source of [generic, borrowed, built, helper]) assert.equal(scan(source).unreadableUpdates.length, 1, source);
  assert.deepEqual(scan(typed).unreadableUpdates, []);
  assert.deepEqual(scan("GuildModel.updateOne({ _id: 1 }, { $set: guildPath(\"commandSnoozes\", key, until) });").unreadableUpdates, []);
  assert.deepEqual(scan(typed).ownedNames, ["language"]);
});
