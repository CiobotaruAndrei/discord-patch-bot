import test from "node:test";
import assert from "node:assert/strict";

import { buildResetConfiguration } from "../../features/guild-config/guildConfigDefaults.js";
import { RESET_PRESERVED_FIELDS } from "../../features/guild-config/resetPreservedFields.js";
import { recordOf } from "../../shared/unknownValues.js";
import { testMongoModels } from "../mongoModelsTestKit.js";

const DOCUMENT_METADATA = new Set(["_id", "__v", "schemaVersion", "createdAt", "updatedAt"]);

function serverStateModels() {
  const models = testMongoModels();
  return [
    models.GuildModel,
    models.GuildModerationModel,
    models.GuildSecurityModel,
    models.GuildYoutubeStateModel,
    models.GuildFutureReleaseModel
  ];
}

function storedDefaults(): Map<string, unknown> {
  const defaults = new Map<string, unknown>();
  for (const model of serverStateModels()) {
    const document = recordOf(new model({ _id: "g1" }).toObject({ flattenMaps: true }));
    const fields = new Set(Object.keys(model.schema.paths).map(path => path.split(".")[0] ?? path));
    for (const field of fields) {
      if (!DOCUMENT_METADATA.has(field)) defaults.set(field, document[field]);
    }
  }
  return defaults;
}

test("fiecare camp al serverului este fie resetat, fie pastrat explicit cu un motiv", () => {
  const reset = buildResetConfiguration("USD");
  const undecided = [...storedDefaults().keys()].filter(field => !(field in reset) && !(field in RESET_PRESERVED_FIELDS));
  assert.deepEqual(undecided, [], "un camp nou se adauga in buildResetConfiguration sau in RESET_PRESERVED_FIELDS");

  const both = Object.keys(RESET_PRESERVED_FIELDS).filter(field => field in reset);
  assert.deepEqual(both, [], "/reset-config nu are voie sa stearga un camp pastrat");
});

test("lista campurilor pastrate si resetarea nu contin campuri care nu mai exista in schema", () => {
  const stored = storedDefaults();
  const unknownFields = [...Object.keys(RESET_PRESERVED_FIELDS), ...Object.keys(buildResetConfiguration("USD"))]
    .filter(field => !stored.has(field));
  assert.deepEqual(unknownFields, []);
});

test("valorile puse de /reset-config sunt cele implicite din schema, adica ale unui server nou", () => {
  const stored = storedDefaults();
  for (const [field, value] of Object.entries(buildResetConfiguration("USD"))) {
    assert.deepEqual(value, stored.get(field), `${field}: resetarea si serverul nou trebuie sa inceapa la fel`);
  }
});

test("fiecare camp pastrat spune de ce", () => {
  for (const [field, reason] of Object.entries(RESET_PRESERVED_FIELDS)) {
    assert.ok(reason.length >= 20, `${field} are nevoie de un motiv`);
  }
});
