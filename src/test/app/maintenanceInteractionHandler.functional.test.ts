import test from "node:test";
import assert from "node:assert/strict";
import { listOf } from "../../shared/unknownValues.js";

import type { GuildSettings } from "../../features/guild-config/guildSettingsTypes.js";
import type { GuildConfigBackupRecord } from "../../features/config-backup/configBackupRepository.js";

import { inLanguage } from "../../shared/language/botLanguage.js";
import installMaintenance from "../../features/bot-status/commands/maintenanceInteractionHandler.js";
import maintenanceHandler from "../../features/bot-status/commands/maintenanceInteractionHandler.js";

function makeBackupModel(docs: GuildConfigBackupRecord[]) {
  return {
    find: (filter: Record<string, unknown>) => {
      let sorted = docs.filter(doc => doc.guildId === filter.guildId);
      let skipped = 0;
      let limited = Number.POSITIVE_INFINITY;
      const chain = {
        sort: () => {
          sorted = [...sorted].sort((a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime());
          return chain;
        },
        skip: (count: number) => { skipped = count; return chain; },
        limit: (count: number) => { limited = count; return chain; },
        lean: async () => sorted.slice(skipped, skipped + limited)
      };
      return chain;
    }
  };
}

function makeDeps(settings: GuildSettings | null, outboxCount: number, paused: boolean, backups: GuildConfigBackupRecord[] = [], youtubeErrorCount = 0, deadLetterCount = 0, unresolvedAlertSends = 0, lockRecoveries = 0) {
  return {
    logger: () => undefined,
    enforceCooldown: async () => true,
    startCommandLog: () => () => undefined,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction: unknown, payload: unknown) => payload,
    getGuildSettings: async () => settings,
    getOutboxPaused: async () => paused,
    NotificationOutboxModel: {
      countDocuments: async () => outboxCount
    },
    GuildConfigBackupModel: makeBackupModel(backups),
    GuildYoutubeErrorModel: { countDocuments: async () => youtubeErrorCount },
    GuildDeadLetterModel: { countDocuments: async () => deadLetterCount },
    NewAccountAlertDeliveryModel: { countDocuments: async () => unresolvedAlertSends },
    ChannelLockRecoveryModel: { countDocuments: async () => lockRecoveries },
    MessageFlags: { Ephemeral: 64 }
  };
}

test("buildMaintenanceReport semnaleaza outbox, dead-letter, backup vechi si canal lipsa", async () => {
  const settings: GuildSettings = {
    _id: "guild-1",
    subscribed: true,
    notificationChannelId: null
  };
  const backups: GuildConfigBackupRecord[] = [{
    guildId: "guild-1",
    name: "old",
    createdBy: "admin",
    createdAt: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000),
    snapshot: {}
  }];

  const report = await installMaintenance.buildMaintenanceReport(makeDeps(settings, 3, true, backups, 1, 1), "guild-1");

  assert.match(report, /ATENTIE: surse YouTube - 1 erori recente/, "numaratoarea vine din colectia guildYoutubeErrors, nu din setari");
  assert.match(report, /ATENTIE: outbox - 3 joburi/);
  assert.match(report, /ATENTIE: dead-letter - 1/, "numaratoarea dead-letter vine din colectia guildDeadLetters, nu din setari");
  assert.match(report, /ATENTIE: drenare outbox - pe pauza/);
  assert.match(report, /ATENTIE: backup configuratie/, "cel mai nou backup din colectia guildConfigBackups e mai vechi de 30 zile");
  assert.match(report, /ATENTIE: canale notificari/);
  assert.match(report, /lipseste canalul pentru: update-uri/, "raportul (P5) listeaza exact ce modul are canalul lipsa, nu generic");
});

test("buildMaintenanceReport raporteaza OK cand cel mai nou backup din colectie e recent (si ATENTIE cand nu exista deloc)", async () => {
  const settings: GuildSettings = { _id: "guild-1", discountsSubscribed: true, discountChannelId: "deals" };
  const backups: GuildConfigBackupRecord[] = [
    { guildId: "guild-1", name: "vechi", createdBy: "admin", createdAt: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000), snapshot: {} },
    { guildId: "guild-1", name: "proaspat", createdBy: "admin", createdAt: new Date(), snapshot: {} }
  ];

  const freshReport = await installMaintenance.buildMaintenanceReport(makeDeps(settings, 0, false, backups), "guild-1");
  assert.match(freshReport, /OK: backup configuratie - recent/, "conteaza cel mai NOU backup, nu cel mai vechi");

  const emptyReport = await installMaintenance.buildMaintenanceReport(makeDeps(settings, 0, false, []), "guild-1");
  assert.match(emptyReport, /ATENTIE: backup configuratie - lipseste/);
});

test("buildMaintenanceReport enumera toate modulele cu canal lipsa", async () => {
  const settings: GuildSettings = {
    _id: "guild-1",
    subscribed: true,
    notificationChannelId: null,
    futureReleaseSubscribed: true,
    futureReleaseChannelId: null,
    dlcSubscribed: true,
    dlcChannelId: "dlc-ok"
  };
  const report = await installMaintenance.buildMaintenanceReport(makeDeps(settings, 0, false), "guild-1");
  assert.match(report, /lipseste canalul pentru: update-uri, future-release/);
  assert.doesNotMatch(report, /lipseste canalul pentru:[^\n]*DLC/, "DLC are canal configurat, deci nu apare ca lipsa");
});

test("buildMaintenanceReport acopera player-count, alerte cont nou, amenintari si adaugare boti (audit 154 #9)", async () => {
  const settings: GuildSettings = {
    _id: "guild-1",
    playerCountSubscribed: true,
    playerCountChannelId: null,
    newAccountAlertsEnabled: true,
    newAccountAlertChannelId: null,
    threatProtectionEnabled: true,
    threatAlertChannelId: null
  };

  const report = await installMaintenance.buildMaintenanceReport(makeDeps(settings, 0, false), "guild-1");

  assert.match(
    report,
    /lipseste canalul pentru: player-count, alerte cont nou, protectie amenintari/,
    "modulele de protectie/monitorizare fara canal trebuie semnalate, nu doar cele clasice de notificare"
  );
  assert.match(
    report,
    /OK: notificari - cel putin un modul de notificare este activ/,
    "un modul de protectie activ (fara vreun modul clasic) conteaza ca modul activ"
  );
});

test("MAINTENANCE_MODULES include modulele de protectie ca sa nu poata fi uitate la extindere (audit 154 #9)", () => {
  const enabledFields = installMaintenance.MAINTENANCE_MODULES.map(module => module.enabledField);
  for (const field of ["playerCountSubscribed", "newAccountAlertsEnabled", "threatProtectionEnabled"]) {
    assert.ok(enabledFields.some(enabled => enabled === field), `inventarul de mentenanta trebuie sa contina ${field}`);
  }
});

test("buildMaintenanceReport raporteaza ultima eroare DLC din inventarul declarativ (audit 154 #9)", async () => {
  const settings: GuildSettings = {
    _id: "guild-1",
    dlcSubscribed: true,
    dlcChannelId: "dlc-ok",
    dlcLastError: { message: "steam dlc feed 503" }
  };

  const report = await installMaintenance.buildMaintenanceReport(makeDeps(settings, 0, false), "guild-1");

  assert.match(report, /ATENTIE: DLC - steam dlc feed 503/, "linia de ultima-eroare acopera si DLC, nu doar update-uri/reduceri");
});

test("/maintenance ruleaza cooldown, log si returneaza raport ephemeral", async () => {
  const replies: unknown[] = [];
  const statuses: string[] = [];
  const handler = installMaintenance.createMaintenanceInteractionHandler({
    ...makeDeps({ _id: "guild-1", discountsSubscribed: true, discountChannelId: "deals" }, 0, false),
    startCommandLog: () => (status?: string) => { if (status) statuses.push(status); },
    safeEdit: async (_interaction, payload) => { replies.push(payload); return payload; }
  });

  await handler.handleMaintenance({
    commandName: "maintenance",
    guild: { id: "guild-1" },
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    reply: async payload => payload,
    followUp: async payload => payload
  });

  assert.deepEqual(statuses, ["ok"]);
  assert.match(JSON.stringify(replies[0]), /Maintenance check/);
});

test("buildMaintenanceReport expune alertele de cont nou ramase cu stare nedeterminata (audit 154c #2)", async () => {
  const settings = { _id: "guild-1", subscribed: true, notificationChannelId: "chan-1" } as GuildSettings;

  const clean = await installMaintenance.buildMaintenanceReport(makeDeps(settings, 0, false, [], 0, 0, 0), "guild-1");
  assert.match(clean, /OK: alerte cont nou nefinalizate - fara trimiteri cu stare nedeterminata/);

  const stuck = await installMaintenance.buildMaintenanceReport(makeDeps(settings, 0, false, [], 0, 0, 2), "guild-1");
  assert.match(stuck, /ATENTIE: alerte cont nou nefinalizate - 2 trimise cu stare nedeterminata/);
  assert.match(stuck, /nu se retrimit/, "raportul spune explicit ca nu exista risc de duplicat");
});

test("buildMaintenanceReport expune divergentele lock/unlock ramase in asteptare (audit 154c #3)", async () => {
  const settings = { _id: "guild-1", subscribed: true, notificationChannelId: "chan-1" } as GuildSettings;

  const clean = await installMaintenance.buildMaintenanceReport(makeDeps(settings, 0, false, [], 0, 0, 0, 0), "guild-1");
  assert.match(clean, /OK: recovery lock\/unlock - fara divergente in asteptare/);

  const pending = await installMaintenance.buildMaintenanceReport(makeDeps(settings, 0, false, [], 0, 0, 0, 3), "guild-1");
  assert.match(pending, /ATENTIE: recovery lock\/unlock - 3 canale cu divergenta/);
  assert.match(pending, /reincercate automat pana la convergenta/, "raportul spune ca recuperarea e automata, nu manuala");
});

test("buildMaintenanceReport semnaleaza canalele sterse de pe server si verifica si protectiile", async () => {
  const settings: GuildSettings = {
    _id: "guild-1",
    subscribed: true,
    notificationChannelId: "sters",
    antiRaidEnabled: true,
    antiRaidAlertChannelId: "sters",
    adProtectionEnabled: true,
    adAlertChannelId: "viu",
    moderationGuardEnabled: true,
    permissionRequestChannelId: null
  };

  const report = await installMaintenance.buildMaintenanceReport(makeDeps(settings, 0, false), "guild-1", id => id === "viu");

  assert.match(report, /lipseste canalul pentru: moderation-guard; canalul configurat nu mai este accesibil botului pentru: update-uri, anti-raid/);
});

test("coada din /maintenance numara doar mesajele nelivrate, nu si pe cele pastrate dupa livrare", async () => {
  const filters: Array<Record<string, unknown>> = [];
  const deps = {
    ...makeDeps({ _id: "guild-1" }, 0, false),
    NotificationOutboxModel: { countDocuments: async (filter: Record<string, unknown> = {}) => { filters.push(filter); return 0; } }
  };
  await installMaintenance.buildMaintenanceReport(deps, "guild-1");
  const undelivered = { $or: [{ status: { $in: ["queued", "leased", "delivered-pending"] } }, { status: { $exists: false } }] };
  assert.deepEqual(filters[0], { guildId: "guild-1", ...undelivered });
  assert.deepEqual(listOf(filters[1].$and)[0], undelivered, "si joburile intarziate se numara numai intre cele nelivrate");
  assert.equal(filters.length, 2);
});

test("/maintenance accepta YouTube livrat doar prin rute speciale, dar verifica si canalele rutelor", async () => {
  const channel = { channelId: "UC1", channelName: "Unu", channelUrl: "https://youtube.com/@unu", subscribedAt: new Date() };
  const settings: GuildSettings = {
    _id: "guild-1",
    youtubeNotificationsEnabled: true,
    youtubeNotificationChannelId: null,
    youtubeChannels: [channel],
    youtubeChannelRoutes: [{ channelId: "UC1", discordChannelIds: ["ruta"] }]
  };
  const routed = await installMaintenance.buildMaintenanceReport(makeDeps(settings, 0, false), "guild-1", () => true);
  assert.match(routed, /OK: canale notificari/);
  const deleted = await installMaintenance.buildMaintenanceReport(makeDeps(settings, 0, false), "guild-1", () => false);
  assert.match(deleted, /nu mai este accesibil botului pentru: YouTube/);
  const uncovered = await installMaintenance.buildMaintenanceReport(makeDeps({ ...settings, youtubeChannels: [channel, { ...channel, channelId: "UC2" }] }, 0, false), "guild-1");
  assert.match(uncovered, /lipseste canalul pentru: YouTube/);
});

test("raportul spune ca nu a putut citi backup-urile, nu ca lipsesc", async () => {
  const deps = {
    ...makeDeps({ _id: "guild-1" }, 0, false),
    GuildConfigBackupModel: { find: () => { throw new Error("Mongo picat"); } }
  };

  const report = await installMaintenance.buildMaintenanceReport(deps, "guild-1");

  assert.match(report, /ATENTIE: backup configuratie - nu am putut citi backup-urile/);
  assert.doesNotMatch(report, /lipseste sau e mai vechi/);
});

test("/maintenance arata de ce s-au oprit singure player-count si future-release", async () => {
  const report = await installMaintenance.buildMaintenanceReport(makeDeps({
    _id: "guild-1",
    playerCountSubscribed: false,
    playerCountLastError: { message: "Unknown Channel" },
    futureReleaseSubscribed: false,
    futureReleaseLastError: { message: "Missing Access" }
  }, 0, false), "guild-1");
  assert.match(report, /ATENTIE: player-count - Unknown Channel/);
  assert.match(report, /ATENTIE: future-release - Missing Access/);
});

test("buildMaintenanceReport nu alarmeaza pentru joburi aflate normal in coada, doar pentru cele intarziate", async () => {
  const filters: Record<string, unknown>[] = [];
  const report = (delayed: number) => installMaintenance.buildMaintenanceReport({
    ...makeDeps({ _id: "guild-1" }, 0, false),
    NotificationOutboxModel: {
      countDocuments: async (filter: Record<string, unknown> = {}) => {
        filters.push(filter);
        return "$and" in filter ? delayed : 3;
      }
    }
  }, "guild-1");
  assert.match(await report(0), /OK: outbox - 3 joburi in coada, in curs de livrare/);
  assert.match(await report(1), /ATENTIE: outbox - 3 joburi in coada, din care 1 intarziate/);
  assert.ok(filters.every(filter => filter.guildId === "guild-1"));

  const unreadable = await installMaintenance.buildMaintenanceReport({
    ...makeDeps({ _id: "guild-1" }, 0, false),
    NotificationOutboxModel: { countDocuments: async () => { throw new Error("mongo down"); } }
  }, "guild-1");
  assert.match(unreadable, /ATENTIE: outbox - nu am putut citi coada/);
});

test("ultima eroare salvata se afiseaza in limba serverului", async () => {
  const report = await inLanguage("en", () => installMaintenance.buildMaintenanceReport(
    makeDeps({ _id: "guild-1", dlcLastError: { message: "Feed RSS gol pentru demo." } }, 0, false), "guild-1"
  ));
  assert.doesNotMatch(report, /gol pentru/);
});

test("maintenanceInteractionHandler raporteaza ATENTIE cand getOutboxPaused() esueaza (null)", async () => {
  const edits: string[] = [];
  const handler = maintenanceHandler.createMaintenanceInteractionHandler({ logger: () => undefined,
    enforceCooldown: async () => true,
    startCommandLog: () => () => undefined,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction, payload) => {
      edits.push(typeof payload === "string" ? payload : JSON.stringify(payload));
      return payload;
    },
    getGuildSettings: async () => ({ _id: "g1", subscribed: true, notificationChannelId: "c1" }),
    getOutboxPaused: async () => { throw new Error("redis down"); },
    NotificationOutboxModel: { countDocuments: async () => 0 },
    GuildConfigBackupModel: {
      find: () => {
        const query = {
          sort: () => query,
          skip: () => query,
          limit: () => query,
          lean: async () => [{ guildId: "g1", name: "b1", createdAt: new Date() }]
        };
        return query;
      }
    },
    GuildYoutubeErrorModel: { countDocuments: async () => 0 },
    GuildDeadLetterModel: { countDocuments: async () => 0 },
  });

  await handler.handleMaintenance({
    guild: { id: "g1" }
  });
  assert.equal(edits.length, 1);
  assert.match(edits[0], /ATENTIE: drenare outbox - stare necunoscuta/);
});
