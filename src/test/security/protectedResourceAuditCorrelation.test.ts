import { silentFailures } from "../silentFailures.js";
import { authorId } from "./authoredBy.js";
import test from "node:test";
import assert from "node:assert/strict";
import { captureSnapshot } from "../../features/resource-state/resourceState.js";
import { AuditLogEvent } from "discord.js";

import { createOwnStructureChanges } from "../../app/runtime/ownStructureChanges.js";
import { adaptProtectedResourceGuild } from "../../app/runtime/protectedResourceGuildAdapter.js";
import { auditEventsFor } from "../../features/resource-state/changeEvidence.js";
import { moduleContext } from "../moduleContextStub.js";


const NO_TRACKING = { found: () => undefined, settle: async () => undefined };

const NOW = Date.parse("2026-08-23T12:00:00.000Z");
const NO_WAIT = async (): Promise<void> => undefined;

interface Entry {
  id: string;
  executorId: string;
  targetId: string;
  at: number;
}

function guildWith(byType: Readonly<Record<number, readonly Entry[]>>, asked: number[]) {
  return moduleContext<object>({
    id: "g1",
    async fetchAuditLogs(this: { id: string }, options?: Record<string, unknown>) {
      assert.equal(this.id, "g1", "discord.js cere jurnalul prin this");
      const type = typeof options?.type === "number" ? options.type : -1;
      asked.push(type);
      const entries = byType[type] ?? [];
      return {
        entries: entries.map(entry => ({
          id: entry.id,
          executor: { id: entry.executorId },
          target: { id: entry.targetId },
          createdTimestamp: entry.at
        }))
      };
    }
  });
}

test("stergerea unei resurse se coreleaza cu evenimentul de stergere, nu cu orice intrare (F-23)", () => {
  assert.deepEqual(auditEventsFor("channel", ["delete"]), [AuditLogEvent.ChannelDelete]);
  assert.deepEqual(auditEventsFor("role", ["delete"]), [AuditLogEvent.RoleDelete]);
  assert.deepEqual(auditEventsFor("role", ["rename"]), [AuditLogEvent.RoleUpdate]);
  assert.ok(auditEventsFor("channel", ["permissions"]).includes(AuditLogEvent.ChannelOverwriteUpdate));
  assert.ok(
    auditEventsFor("channel", ["permissions"]).includes(AuditLogEvent.ChannelUpdate),
    "sincronizarea permisiunilor cu categoria e inregistrata de Discord ca ChannelUpdate; fara el, autorul ramane necunoscut si canalul nu se restaureaza (review PR #970)"
  );
});

test("se interogheaza exact tipurile de eveniment cerute (F-23)", async () => {
  const asked: number[] = [];
  const guild = guildWith({ [AuditLogEvent.ChannelDelete]: [{ id: "e1", executorId: "mod-1", targetId: "c1", at: NOW }] }, asked);

  const actor = await authorId(adaptProtectedResourceGuild(guild, "g1", createOwnStructureChanges(), silentFailures, NOW, new Set(), { wait: NO_WAIT, tracker: NO_TRACKING }).findAuditActor("c1", [AuditLogEvent.ChannelDelete]));

  assert.equal(actor, "mod-1");
  assert.deepEqual(asked, [AuditLogEvent.ChannelDelete], "fara tip explicit, o alta operatiune recenta pe aceeasi resursa era atribuita gresit");
});

test("doua redenumiri in aceeasi clipa isi gasesc fiecare autorul dupa numele pus", async () => {
  const renamed = (id: string, author: string, name: string, at: number) => ({
    id, executor: { id: author }, target: { id: "c1" }, createdTimestamp: at, changes: [{ key: "name", old: "vechi", new: name }]
  });
  const entries = [renamed("e2", "mod-2", "al-doilea", NOW + 40), renamed("e1", "mod-1", "primul", NOW)];
  const adapted = adaptProtectedResourceGuild({ fetchAuditLogs: async () => ({ entries }) }, "g1", createOwnStructureChanges(), silentFailures, NOW, new Set(), { wait: NO_WAIT, tracker: NO_TRACKING });
  const authorOf = (name: string) => authorId(adapted.findAuditActor("c1", [AuditLogEvent.ChannelUpdate], ["rename"], captureSnapshot({ name })));

  assert.equal(await authorOf("primul"), "mod-1");
  assert.equal(await authorOf("al-doilea"), "mod-2");
  assert.equal(await authorOf("al-treilea"), null, "nimeni nu raspunde pentru un nume pe care nu l-a pus");
});

test("mutarea unui canal se leaga de categoria in care a ajuns", async () => {
  const moved = (id: string, author: string, parent: string | null) => ({
    id, executor: { id: author }, target: { id: "c1" }, createdTimestamp: NOW, changes: [{ key: "parent_id", new: parent }]
  });
  const guild = { fetchAuditLogs: async () => ({ entries: [moved("e2", "mod-2", null), moved("e1", "mod-1", "categorie")] }) };
  const adapted = adaptProtectedResourceGuild(guild, "g1", createOwnStructureChanges(), silentFailures, NOW, new Set(), { wait: NO_WAIT, tracker: NO_TRACKING });
  const authorOf = (parentId: string | null) => authorId(adapted.findAuditActor("c1", [AuditLogEvent.ChannelUpdate], ["move"], captureSnapshot({ parentId })));

  assert.equal(await authorOf("categorie"), "mod-1");
  assert.equal(await authorOf(null), "mod-2");
});

test("o schimbare de subiect nu face din autorul ei si autorul unei mutari", async () => {
  const guildWithChange = (key: string) => ({
    fetchAuditLogs: async () => ({
      entries: [{ id: key, executor: { id: "mod-1" }, target: { id: "c1" }, createdTimestamp: NOW, changes: [{ key }] }]
    })
  });
  const actorFor = (key: string) => authorId(adaptProtectedResourceGuild(
    guildWithChange(key), "g1", createOwnStructureChanges(), silentFailures, NOW, new Set(), { wait: NO_WAIT, tracker: NO_TRACKING }
  ).findAuditActor("c1", [AuditLogEvent.ChannelUpdate], ["reposition"]));

  assert.equal(await actorFor("topic"), null);
  assert.equal(await actorFor("position"), "mod-1");
});

test("se alege intrarea cea mai apropiata de moment, nu cea mai recenta absoluta (F-23)", async () => {
  const asked: number[] = [];
  const guild = guildWith({
    [AuditLogEvent.ChannelUpdate]: [
      { id: "departe", executorId: "mod-departe", targetId: "c1", at: NOW - 50_000 },
      { id: "aproape", executorId: "mod-aproape", targetId: "c1", at: NOW - 500 }
    ]
  }, asked);

  const actor = await authorId(adaptProtectedResourceGuild(guild, "g1", createOwnStructureChanges(), silentFailures, NOW, new Set(), { wait: NO_WAIT, tracker: NO_TRACKING }).findAuditActor("c1", [AuditLogEvent.ChannelUpdate]));

  assert.equal(actor, "mod-aproape");
});

test("aceeasi intrare nu e atribuita de doua ori la doua evenimente (F-23)", async () => {
  const asked: number[] = [];
  const guild = guildWith({ [AuditLogEvent.ChannelUpdate]: [{ id: "e1", executorId: "mod-1", targetId: "c1", at: NOW }] }, asked);
  const shared = new Set<string>();
  const adapted = adaptProtectedResourceGuild(guild, "g1", createOwnStructureChanges(), silentFailures, NOW, shared, { wait: NO_WAIT, tracker: NO_TRACKING });

  assert.equal(await authorId(adapted.findAuditActor("c1", [AuditLogEvent.ChannelUpdate])), "mod-1");
  assert.equal(
    await authorId(adapted.findAuditActor("c1", [AuditLogEvent.ChannelUpdate])),
    null,
    "fara dedup, o singura intrare de audit ar acuza acelasi autor pentru doua modificari diferite"
  );
});

test("cand doua intrari apropiate au autori diferiti, corelarea refuza conservator (F-23)", async () => {
  const asked: number[] = [];
  const guild = guildWith({
    [AuditLogEvent.ChannelUpdate]: [
      { id: "a", executorId: "mod-1", targetId: "c1", at: NOW - 200 },
      { id: "b", executorId: "mod-2", targetId: "c1", at: NOW - 400 }
    ]
  }, asked);

  const actor = await authorId(adaptProtectedResourceGuild(guild, "g1", createOwnStructureChanges(), silentFailures, NOW, new Set(), { wait: NO_WAIT, tracker: NO_TRACKING }).findAuditActor("c1", [AuditLogEvent.ChannelUpdate]));

  assert.equal(actor, null, "specificatia interzice sanctionarea cuiva ales dintr-o corelare ambigua");
});

test("intrarile din afara ferestrei nu sunt luate in seama (F-23)", async () => {
  const asked: number[] = [];
  const guild = guildWith({
    [AuditLogEvent.ChannelUpdate]: [{ id: "vechi", executorId: "mod-1", targetId: "c1", at: NOW - 5 * 60_000 }]
  }, asked);

  assert.equal(await authorId(adaptProtectedResourceGuild(guild, "g1", createOwnStructureChanges(), silentFailures, NOW, new Set(), { wait: NO_WAIT, tracker: NO_TRACKING }).findAuditActor("c1", [AuditLogEvent.ChannelUpdate])), null);
});

test("stergerea isi gaseste autorul chiar daca intrarea enumera si numele resursei", async () => {
  const deleted = {
    fetchAuditLogs: async () => ({
      entries: [{ id: "e1", executor: { id: "mod-1" }, target: { id: "c1" }, createdTimestamp: NOW, changes: [{ key: "name" }, { key: "type" }] }]
    })
  };
  const adapted = adaptProtectedResourceGuild(deleted, "g1", createOwnStructureChanges(), silentFailures, NOW, new Set(), { wait: NO_WAIT, tracker: NO_TRACKING });

  assert.equal(await authorId(adapted.findAuditActor("c1", [AuditLogEvent.ChannelDelete], ["delete"])), "mod-1");
});
