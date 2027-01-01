import test from "node:test";
import assert from "node:assert/strict";

import coverageModule from "../../features/guild-config/commands/watchlistCoverageAndAliasHandler.js";
import futureReleaseModule from "../../features/future-release/commands/futureReleaseInteractionHandler.js";
import gameFilterModule from "../../features/guild-config/commands/gameFilterHandlers.js";
import guildAdminModule from "../../features/config-reset/commands/guildConfigurationAdminHandler.js";
import maintenanceModule from "../../features/bot-status/commands/maintenanceInteractionHandler.js";
import reportModule from "../../features/feedback/commands/reportInteractionHandler.js";
import rolePingModule from "../../features/subscriptions/commands/rolePingHandlers.js";
import snoozeModule from "../../features/command-snooze/commands/snoozeInteractionHandler.js";
import suggestionModule from "../../features/admin-records/commands/watchlistGameSuggestionHandler.js";
import templateModule from "../../features/notification-templates/commands/templateAndNotificationPreviewHandler.js";
import { buildConfigSnapshot } from "../../features/config-backup/configBackupRepository.js";
import { listOf } from "../../shared/unknownValues.js";
import { moduleContext } from "../moduleContextStub.js";
import { valueAt } from "../recordedValuePath.js";
import { showingRefusal } from "../shownReplyText.js";
import type { GameConfig } from "../../config/configTypes.js";
import { firstTwo, itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

const GAMES: GameConfig[] = [
  { key: "cs2", name: "Counter-Strike 2", appId: "730", type: "steam", fallbacks: [{ type: "rss" }] } as GameConfig,
  { key: "fortnite", name: "Fortnite", type: "epic_games" } as GameConfig
];

interface CommandInput {
  commandName: string;
  sub?: string;
  group?: string | null;
  values?: Record<string, string | number | boolean | null>;
  user?: { id: string; bot?: boolean } | null;
}

function recorder(settings: Record<string, unknown> = {}) {
  const writes: Array<{ filter: unknown; update: unknown }> = [];
  const replies: unknown[] = [];
  const updateOne = async (filter: unknown, update: unknown) => { writes.push({ filter, update }); return { matchedCount: 1, modifiedCount: 1 }; };
  const deps: Record<string, unknown> = {
    logger: () => undefined,
    enforceCooldown: async () => true,
    requireGuildAdmin: async () => true,
    safeDefer: async () => undefined,
    safeEdit: async (_interaction: unknown, payload: unknown) => { replies.push(payload); return {}; },
    getGuildSettings: async () => ({ _id: "g1", ...settings }),
    GuildModel: { updateOne, findOneAndUpdate: async (filter: unknown, update: unknown) => { writes.push({ filter, update }); return settings; } },
    GuildAuditLogModel: { create: async () => undefined },
    MessageFlags: { Ephemeral: 64 },
    findGameAndSuggestion: () => ({ game: GAMES[0], suggestion: null })
  };
  const interaction = (input: CommandInput) => ({
    commandName: input.commandName,
    guild: { id: "g1" },
    user: { id: "u1" },
    isChatInputCommand: () => true,
    options: {
      getSubcommand: () => input.sub ?? "",
      getSubcommandGroup: () => input.group ?? null,
      getString: (name: string) => input.values?.[name] ?? null,
      getInteger: (name: string) => input.values?.[name] ?? null,
      getBoolean: (name: string) => input.values?.[name] ?? null,
      getRole: () => null,
      getChannel: () => null,
      getUser: () => input.user ?? null
    },
    showModal: async () => { throw new Error("formularul nu trebuia deschis"); },
    reply: async (payload: unknown) => { replies.push(payload); return payload; },
    followUp: async (payload: unknown) => { replies.push(payload); return payload; }
  });
  return { deps, writes, replies, interaction, text: () => replies.map(reply => (typeof reply === "string" ? reply : JSON.stringify(reply))).join("\n") };
}

test("backup-ul include canale, roluri, filtre, watchlist, snooze-uri, alerte de pret si YouTube", () => {
  const settings = {
    notificationChannelId: "c1", discountChannelId: "c2", notificationRoleId: "r1", discountRoleId: "r2",
    minDiscountPercent: 40, enabledStores: ["steam"], enabledGames: ["cs2"], commandSnoozes: { ping: "2026-12-23" },
    priceAlerts: [{ gameKey: "cs2" }], youtubeChannels: [{ channelId: "UC1" }], youtubeFilters: { excludeShorts: true },
    youtubeChannelRoutes: [{ channelId: "UC1" }], youtubeTitleIncludeWords: ["patch"]
  };
  assert.deepEqual(buildConfigSnapshot({ ...settings, moderationWarnings: [{}], pendingUpdates: [{}] }), settings);
});

test("/snooze accepta 30m, 2h si 1d si pune exact durata ceruta", async () => {
  for (const [duration, minutes] of [["30m", 30], ["2h", 120], ["1d", 1440]] as const) {
    const run = recorder();
    const handler = snoozeModule.createSnoozeInteractionHandler(moduleContext(run.deps));
    await handler.handleSnoozeInteraction(moduleContext(run.interaction({ commandName: "snooze", values: { command: "/ping", durata: duration } })));
    const until = valueAt(itemAt(run.writes, 0).update, "$set", "commandSnoozes.ping");
    assert.ok(until instanceof Date);
    assert.ok(Math.abs(until.getTime() - Date.now() - minutes * 60_000) < 5_000, duration);
  }
});

test("/watchlist show pe lista goala spune ca toate jocurile sunt active, iar reset goleste lista", async () => {
  const run = recorder({ enabledGames: [] });
  const handler = gameFilterModule.createGameFilterInteractionHandlers(moduleContext(run.deps));
  await handler.handleWatchlistInteraction(moduleContext(run.interaction({ commandName: "watchlist", sub: "show" })), GAMES);
  assert.match(run.text(), /toate jocurile/i);

  await handler.handleWatchlistInteraction(moduleContext(run.interaction({ commandName: "watchlist", sub: "reset" })), GAMES);
  assert.deepEqual(valueAt(itemAt(run.writes, 0).update, "$set", "enabledGames"), []);
});

test("/watchlist coverage arata pentru fiecare joc urmarit ce functii si surse are", async () => {
  const run = recorder({ enabledGames: ["cs2", "fortnite"] });
  const handler = coverageModule.createCoverageAliasHandler(moduleContext({ ...run.deps, handlePagination: async () => undefined }));
  await handler.handle(moduleContext(run.interaction({ commandName: "watchlist", sub: "coverage" })), GAMES);
  const [cs2, fortnite] = firstTwo(requiredText(valueAt(run.replies[0], "embeds", 0, "description")).split("\n\n"));
  for (const label of ["Update", "Reduceri", "Status", "Player count", "DLC", "Steam appId", "Surse"]) assert.ok(cs2.includes(label), label);
  assert.match(cs2, /Surse: steam, rss/);
  assert.notEqual(/Status (\S+)/.exec(cs2)?.[1], /Status (\S+)/.exec(fortnite)?.[1], "doar Fortnite are server status");
  assert.notEqual(/Player count (\S+)/.exec(cs2)?.[1], /Player count (\S+)/.exec(fortnite)?.[1], "doar CS2 are appId Steam");
});

test("/game-alias list arata doar aliasurile jocului cerut", async () => {
  const run = recorder({ gameAliases: { cs2: ["counter", "csgo"], fortnite: ["fn"] } });
  const handler = coverageModule.createCoverageAliasHandler(moduleContext(run.deps));
  await handler.handle(moduleContext(run.interaction({ commandName: "game-alias", sub: "list", values: { joc: "cs2" } })), GAMES);
  assert.match(run.text(), /counter[\s\S]*csgo/);
  assert.doesNotMatch(run.text(), /`fn`/);
});

test("/template set refuza peste 500 de caractere pentru updates si reduceri si peste 1000 pentru YouTube", async () => {
  for (const [command, field, limit] of [
    ["/start updates", "updateMessageTemplate", 500],
    ["/start reduceri", "discountMessageTemplate", 500],
    ["/youtube notify on", "youtubeMessageTemplate", 1000]
  ] as const) {
    const run = recorder();
    const suite = templateModule.createTemplatePreviewHandler(moduleContext(run.deps));
    await showingRefusal(suite.handle(moduleContext(run.interaction({ commandName: "template", sub: "set", values: { command, text: "a".repeat(limit + 20) } }))), text => run.replies.push(text));
    assert.equal(run.writes.length, 0, "un text taiat ar putea rupe un placeholder la mijloc");
    assert.match(run.text(), new RegExp(`are ${limit + 20} caractere, iar limita .* este ${limit}`));
    await suite.handle(moduleContext(run.interaction({ commandName: "template", sub: "set", values: { command, text: "a".repeat(limit) } })));
    assert.equal(valueAt(itemAt(run.writes, 0).update, "$set", field), "a".repeat(limit));
  }
});

test("/template reset revine la valoarea implicita, iar status arata activul, implicitul si placeholderele", async () => {
  const run = recorder({ youtubeMessageTemplate: "Personalizat {title}" });
  const suite = templateModule.createTemplatePreviewHandler(moduleContext(run.deps));
  await suite.handle(moduleContext(run.interaction({ commandName: "template", sub: "status", values: { command: "/youtube notify on" } })));
  const values = listOf(valueAt(run.replies[0], "embeds", 0, "fields")).map(field => requiredText(valueAt(field, "value")));
  assert.match(itemAt(values, 0), /Personalizat \{title\}/);
  assert.match(itemAt(values, 1), /Videoclip nou de la \{channel\}/);
  assert.equal(values[2], "`{channel}`, `{title}`, `{url}`");

  await suite.handle(moduleContext(run.interaction({ commandName: "template", sub: "reset", values: { command: "/youtube notify on" } })));
  assert.equal(valueAt(itemAt(run.writes, 0).update, "$set", "youtubeMessageTemplate"), null);
});

test("/add watchlist-game si /watchlist-game add salveaza aceeasi propunere", async () => {
  const saved: string[] = [];
  for (const route of [{ commandName: "add", sub: "watchlist-game" }, { commandName: "watchlist-game", sub: "add" }]) {
    const run = recorder({ watchlistGameSuggestions: [] });
    const handler = suggestionModule.createWatchlistGameSuggestionHandler(moduleContext(run.deps));
    await handler.handleWatchlistGameSuggestion(moduleContext(run.interaction({ ...route, values: { game: "Hollow Knight" } })));
    assert.equal(run.writes.length, 1);
    saved.push(JSON.stringify(itemAt(run.writes, 0).update).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "data"));
  }
  assert.match(itemAt(saved, 0), /hollow knight/i);
  assert.equal(saved[0], saved[1]);
});

test("/delete watchlist-game sterge propunerea la fel ca /watchlist-game delete", async () => {
  const removed: string[] = [];
  const settings = { watchlistGameSuggestions: [{ gameName: "hollow knight", name: "hollow knight", suggestedBy: "u2", createdAt: new Date(0) }] };
  for (const route of [{ commandName: "delete", sub: "watchlist-game" }, { commandName: "watchlist-game", sub: "delete" }]) {
    const run = recorder(settings);
    const handler = suggestionModule.createWatchlistGameSuggestionHandler(moduleContext(run.deps));
    await handler.handleWatchlistGameSuggestion(moduleContext(run.interaction({ ...route, values: { numar: 1, game: "hollow knight" } })));
    assert.equal(run.writes.length, 1);
    removed.push(JSON.stringify([run.writes[0], run.replies]));
  }
  assert.equal(removed[0], removed[1]);
});

test("/admin-alerts off scoate canalul de alerte administrative", async () => {
  const run = recorder({ adminAlertChannelId: "c1" });
  const handler = guildAdminModule.createGuildConfigurationAdminHandler(moduleContext(run.deps));
  await handler.handleGuildConfigurationAdmin(moduleContext(run.interaction({ commandName: "admin-alerts", sub: "off" })));
  assert.deepEqual(itemAt(run.writes, 0).update, { $set: { adminAlertChannelId: null } });
});

test("/set role opreste ping-ul fara rol si il seteaza cu rol, separat pentru updates si reduceri", async () => {
  for (const [sub, field] of [["updates", "notificationRoleId"], ["discounts", "discountRoleId"]] as const) {
    for (const role of [{ id: "r1" }, null]) {
      const run = recorder();
      const interaction = run.interaction({ commandName: "set", group: "role", sub });
      const { command } = { command: rolePingModule.buildCommandHandler(moduleContext(run.deps)) };
      await command.handle(moduleContext({ ...interaction, options: { ...interaction.options, getRole: () => role } }), GAMES);
      assert.deepEqual(itemAt(run.writes, 0).update, { $set: { [field]: role?.id ?? null } });
    }
  }
});

test("/future-release list arata data lansarii si pretul de preorder salvate", () => {
  const lines = futureReleaseModule.futureReleaseListLines([
    { gameName: "silksong", addedBy: "u1", addedAt: new Date(0), releaseDate: "2027-02-01", preorderPrice: "19.99 EUR" },
    { gameName: "gta 6", addedBy: "u1", addedAt: new Date(0) }
  ]).join("\n");
  assert.match(lines, /silksong` \| lansare: 2027-02-01 \| preorder: 19\.99 EUR/);
  assert.match(lines, /gta 6` \| lansare: indisponibila \| preorder: indisponibil/);
});

test("/maintenance semnaleaza cand toate notificarile sunt oprite", async () => {
  const emptyBackups = { sort: () => emptyBackups, skip: () => emptyBackups, limit: () => emptyBackups, lean: async () => [] };
  const none = { countDocuments: async () => 0 };
  const run = recorder();
  const report = await maintenanceModule.buildMaintenanceReport(moduleContext({
    ...run.deps, NotificationOutboxModel: none, GuildYoutubeErrorModel: none,
    GuildDeadLetterModel: none, NewAccountAlertDeliveryModel: none, ChannelLockRecoveryModel: none, GuildConfigBackupModel: { find: () => emptyBackups }
  }), "g1");
  assert.match(report, /ATENTIE: notificari - niciun modul de notificare nu este activ/);

  const onlyProtections = await maintenanceModule.buildMaintenanceReport(moduleContext({
    ...run.deps, getGuildSettings: async () => ({ _id: "g1", antiRaidEnabled: true, adProtectionEnabled: true }),
    NotificationOutboxModel: none, GuildYoutubeErrorModel: none,
    GuildDeadLetterModel: none, NewAccountAlertDeliveryModel: none, ChannelLockRecoveryModel: none, GuildConfigBackupModel: { find: () => emptyBackups }
  }), "g1");
  assert.match(onlyProtections, /ATENTIE: notificari - niciun modul de notificare nu este activ/, "protectiile nu sunt notificari");
});

const CREATED = new Date("2026-12-01T00:00:00Z");

function reportHarness() {
  const run = recorder();
  const calls: string[] = [];
  const pages: string[] = [];
  const handler = reportModule.createReportInteractionHandler(moduleContext({
    ...run.deps,
    listBugs: async () => { calls.push("listBugs"); return Array.from({ length: 10 }, (_, index) => ({ id: `bug-${index}`, guildId: "g1", reportType: "altceva", gameKey: "cs2", description: "x", authorId: "u2", createdAt: CREATED })); },
    listComplaints: async () => { calls.push("listComplaints"); return Array.from({ length: 10 }, (_, index) => ({ id: `user-${index}`, guildId: "g1", reporterId: "u2", targetId: "u3", reason: "x", createdAt: CREATED })); },
    removeBug: async (_guild: string, id: string) => { calls.push(`removeBug:${id}`); return true; },
    removeComplaint: async (_guild: string, id: string) => { calls.push(`removeComplaint:${id}`); return true; },
    handlePagination: async (_message: unknown, _user: string, _prefix: string, items: unknown[], size: number, render: (page: number, total: number) => unknown[]) => {
      const total = Math.ceil(items.length / size);
      for (let page = 0; page < total; page += 1) pages.push(requiredText(valueAt(render(page, total), 0, "description")));
    }
  }));
  const send = (input: CommandInput) => handler.handle(moduleContext(run.interaction(input)), GAMES);
  return { ...run, calls, pages, send };
}

test("/report list citeste numai lista ceruta, pagineaza si arata ID-ul folosit la stergere", async () => {
  for (const [sub, reader, prefix] of [["bugs", "listBugs", "bug"], ["users", "listComplaints", "user"]] as const) {
    const harness = reportHarness();
    await harness.send({ commandName: "report", group: "list", sub });
    assert.deepEqual(harness.calls, [reader]);
    assert.equal(harness.pages.length, 2);
    assert.ok(itemAt(harness.pages, 0).includes(`\`${prefix}-0\``) && itemAt(harness.pages, 1).includes(`\`${prefix}-9\``));
  }
});

test("/report remove bug si remove user sterg numai din lista lor", async () => {
  for (const [sub, expected] of [["bug", "removeBug:x1"], ["user", "removeComplaint:x1"]] as const) {
    const harness = reportHarness();
    await harness.send({ commandName: "report", group: "remove", sub, values: { id: "x1" } });
    assert.deepEqual(harness.calls, [expected]);
  }
});

test("/report complaint refuza reclamarea unui bot fara sa deschida formularul", async () => {
  const harness = reportHarness();
  await showingRefusal(harness.send({ commandName: "report", sub: "complaint", user: { id: "b1", bot: true } }), text => harness.replies.push(text));
  assert.match(harness.text(), /botii nu pot fi reclamati/);
});
