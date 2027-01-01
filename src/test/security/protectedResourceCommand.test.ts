import test from "node:test";
import assert from "node:assert/strict";

import protectedResourceHandler from "../../features/protected-resources/commands/protectedResourceInteractionHandler.js";
import { adaptPreventionPort } from "../../features/protected-resources/protectedResourcePrevention.js";
import { moduleContext } from "../moduleContextStub.js";
import { valueAt } from "../recordedValuePath.js";
import { protectedResourceStore } from "./protectedResourceStore.js";
import { requiredText } from "../requiredValues.js";

const CHANNEL_ID = "300000000000000003";
const ROLE_ID = "400000000000000004";

type Handler = ReturnType<typeof protectedResourceHandler.buildCommandHandler>;

function setup(options: { action: string; editFails?: boolean; records?: Record<string, unknown>[]; readFails?: boolean; saveFails?: boolean }) {
  const steps: string[] = [];
  const replies: string[] = [];
  const store = protectedResourceStore(options.records);
  if (options.readFails) store.findOne = () => ({ lean: async () => { throw new Error("mongo cazut"); } });
  if (options.saveFails) {
    const insert = store.updateOne.bind(store);
    store.updateOne = async (filter, update, settings) => {
      if (!settings?.upsert) throw new Error("mongo cazut");
      return insert(filter, update, settings);
    };
  }
  const denied = new Set<string>();
  const channel = {
    id: CHANNEL_ID, name: "anunturi", type: 0,
    permissionOverwrites: {
      cache: { values: () => [...denied].map(id => ({ id, type: 0, allow: { has: () => false }, deny: { has: () => true, bitfield: 16n } })) },
      edit: async (id: string, value: Record<string, boolean | null>) => {
        steps.push("edit");
        if (options.editFails) throw new Error("rol disparut");
        if (value.ManageChannels === false) denied.add(id);
        else denied.delete(id);
      }
    }
  };
  const role = { id: ROLE_ID, name: "Staff", position: 2, permissions: { has: (flag: string) => flag === "ManageChannels" } };
  const interaction = moduleContext<Parameters<Handler["handle"]>[0]>({
    commandName: "protected-resource",
    user: { id: "owner-1" },
    guild: {
      id: "g1", ownerId: "owner-1",
      members: { me: { id: "bot", permissions: { has: () => true }, roles: { highest: { position: 10 } } } },
      channels: { cache: new Map([[CHANNEL_ID, channel]]) },
      roles: { cache: new Map([[ROLE_ID, role]]) }
    },
    options: { getString: (name: string) => ({ action: options.action, type: "channel", target: CHANNEL_ID })[name] ?? null },
    deferReply: async () => { steps.push("defer"); },
    editReply: async (payload: unknown) => { replies.push(requiredText(valueAt(payload, "content"))); },
    reply: async () => { steps.push("reply"); }
  });
  const handler = protectedResourceHandler.buildCommandHandler({ logger: () => undefined, ProtectedResourceModel: store });
  return { run: () => handler.handle(interaction, []), denied, steps, replies, store };
}

test("/protected-resource add confirma interactiunea inainte sa scrie permisiunile si salveaza starea finala", async () => {
  const command = setup({ action: "add" });

  await command.run();

  assert.deepEqual(command.steps, ["defer", "edit"], "editarile Discord pot depasi cele 3 secunde ale interactiunii");
  assert.match(command.replies[0] ?? "", /Prevenire aplicata si verificata/);
  const snapshot = command.store.records[0]?.snapshot;
  assert.match(JSON.stringify(snapshot), new RegExp(ROLE_ID), "snapshot-ul include restrictia pusa de bot, altfel propria modificare pare neautorizata");
});

test("/protected-resource add ridica restrictia cand accesul de dinainte nu poate fi salvat", async () => {
  const command = setup({ action: "add", saveFails: true });

  await command.run();

  assert.equal(command.denied.size, 0, "fara puncte de restaurare salvate, restrictia ar ramane definitiva");
  assert.equal(command.store.records.length, 0, "resursa poate fi adaugata din nou");
  assert.match(command.replies[0] ?? "", /nu este protejata.*a fost restaurat\. Incearca din nou/s);
});

function savedRecord(): Record<string, unknown> {
  return {
    _id: `g1:${CHANNEL_ID}`, guildId: "g1", resourceId: CHANNEL_ID, type: "channel", addedBy: "owner-1", addedAt: new Date(),
    snapshot: { name: "anunturi", overwrites: [] }, snapshotAt: new Date(), degraded: false, degradedReasons: [],
    preventionApplied: true, preventionTargets: [{ id: ROLE_ID, previous: "allow" }]
  };
}

test("/protected-resource remove numeste tintele al caror acces nu a putut fi restaurat", async () => {
  const command = setup({ action: "remove", editFails: true, records: [savedRecord()] });

  await command.run();

  assert.match(command.replies[0] ?? "", /1 din 1 tinte accesul NU a putut fi restaurat/);
  assert.match(command.replies[0] ?? "", new RegExp(ROLE_ID));
});

test("/protected-resource remove nu sterge evidenta cand punctele de restaurare nu pot fi citite", async () => {
  const command = setup({ action: "remove", readFails: true, records: [savedRecord()] });

  await assert.rejects(async () => await command.run(), /ramane protejata/);
  assert.equal(command.store.records.length, 1);
});

test("verificarea prevenirii citeste canalul de la Discord, nu cache-ul dinaintea evenimentului gateway", async () => {
  let cached: unknown[] = [];
  const port = adaptPreventionPort({
    permissionOverwrites: { get cache() { return cached; }, edit: async () => undefined },
    fetch: async (force: boolean) => {
      if (force) cached = [{ id: ROLE_ID, type: 0, deny: { has: () => true } }];
    }
  });

  assert.deepEqual(await port?.readDeniedTargets(), [ROLE_ID]);
});
