import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import { exportedTypeNames, importedModules, indexSignaturesOf, loadModule, loadModulesIn, loadModulesUnder, membersOf } from "./sourceStructureQueries.js";
import { entryAt } from "../itemAt.js";

const OWNERS: Readonly<Record<string, readonly string[]>> = {
  "app/health/metricsTypes": ["BotMetrics"],
  "app/health/rateLimitTypes": ["RateLimitBucket", "RateLimitRequest", "RateLimiter"],
  "app/lifecycle/lifecycleContracts": ["LifecycleState"],
  "app/scheduler/schedulerTypes": ["CronController", "CronHealthSnapshot"],
  "config/configTypes": ["BotConfig", "ConfigLoadResult", "GameConfig", "GameSourceFallback", "GameType"],
  "features/command-presentation/paginationTypes": ["PaginationButtonInteraction", "ComponentCollector", "InteractionMessage"],
  "features/guild-config/guildSettingsTypes": ["GuildSettings"],
  "features/guild-config/notificationSettingsTypes": ["LastErrorInfo", "NotificationMode", "PendingDiscount", "PendingUpdate", "PriceAlertRule"],
  "infra/mongo/locks": ["ActiveLocks", "LockToken"],
  "infra/mongo/systemState": ["SystemTimes"],
  "shared/botRole": ["BotRole"],
  "shared/concurrentWork": ["MaybePromise"],
  "shared/currencyTypes": ["CurrencyCode", "CurrencyConfig", "CurrencyRegistry", "PriceValue"],
  "shared/discordReplyPayload": ["DiscordReplyPayload"],
  "shared/envNumberTypes": ["ParseEnvNumber", "ParseEnvNumberLimits"],
  "shared/logging": ["LogLevel", "LoggerFunction"],
  "shared/persistenceOutcome": ["WriteCounts"],
  "sources/sourceTypes": ["AbortPredicate", "DealInfo", "FetchResult", "NormalizedUpdate"]
};

const LAYERS = ["app", "config", "domain", "features", "infra", "native", "scripts", "shared", "sources", "test"];

const modules = [...loadModulesIn([], () => true), ...LAYERS.flatMap(layer => loadModulesUnder([layer]))];

function modulePath(label: string): string {
  return label.replace(/\.ts$/, "");
}

test("fiecare tip comun este exportat de un singur modul: proprietarul lui", () => {
  const exporters = new Map<string, string[]>();
  for (const module of modules) {
    for (const name of exportedTypeNames(module)) exporters.set(name, [...exporters.get(name) ?? [], modulePath(module.relativePath)]);
  }
  const misplaced = Object.entries(OWNERS).flatMap(([owner, names]) => names
    .filter(name => (exporters.get(name) ?? []).join() !== owner)
    .map(name => `${name}: ${(exporters.get(name) ?? []).join(", ") || "nicaieri"} in loc de ${owner}`));
  assert.deepEqual(misplaced, [], "o a doua declaratie a aceleiasi forme poate devia tacut de prima");
});

test("nu exista un fisier de tipuri comun la radacina, prin care un modul isi ascunde dependinta reala", () => {
  assert.ok(modules.length > 300, `interogarea nu mai gaseste modulele (${modules.length})`);
  assert.ok(!modules.some(module => modulePath(module.relativePath) === "types"), "tipul se declara in modulul care il detine");
  const importers = modules
    .filter(module => importedModules(module).some(specifier => path.posix.join(path.posix.dirname(modulePath(module.relativePath)), specifier) === "types.js"))
    .map(module => module.relativePath);
  assert.deepEqual(importers, []);
});

test("contractele de paginare au o forma, nu doar un nume", () => {
  const pagination = loadModule("features", "command-presentation", "paginationTypes.ts");
  for (const name of entryAt(OWNERS, "features/command-presentation/paginationTypes")) {
    assert.ok(membersOf(pagination, name).length > 0, `${name} nu are niciun camp`);
  }
});

test("DealInfo este un tip inchis: o abatere a unei surse nu trece neobservata prin filtrare si mesaj", () => {
  const sourceTypes = loadModule("sources", "sourceTypes.ts");
  assert.ok(membersOf(sourceTypes, "DealInfo").length > 10, "DealInfo exista si are campuri");
  assert.deepEqual(indexSignaturesOf(sourceTypes, "DealInfo"), []);
});
