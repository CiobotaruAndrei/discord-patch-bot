import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

import { loadModulesUnder, parseModule, type ModuleQuery } from "./sourceStructureQueries.js";

const DEPENDENCY_TYPE = /(Deps|Dependencies|Context|Ports|Services)$/;
const TEST_KNOB = /^(now|wait|sleep|setTimer|clearTimer|setIntervalFn|clearIntervalFn|spawnProcess|dnsLookup|shouldAbort|selfBotId)$|(Ms|Limit|Size|Attempts|Failures|Errors|Restarts|Signals|Resources|Concurrency)$/;

const OPTIONAL_WITH_REASON: Record<string, string> = {
  "AuditCorrelationDeps.claimAuditEntry": "schimbarile gasite dupa o pauza isi revendica intrarile prin missed.settled",
  "AuditCorrelationDeps.missed": "exista doar cand se cauta schimbari petrecute cat timp botul era oprit",
  "ChannelLossDeps.updateOptions": "canalele pierdute la lansari si jucatori se scriu cu optiunile implicite Mongo",
  "CreateOperationJournalDeps.ownerId": "implicit un identificator nou pe proces; testele simuleaza doua procese",
  "CreateScheduledTaskRunnerDeps.onResult": "unele sarcini isi raporteaza singure rezultatul",
  "CreateShutdownControllerDeps.cronController": "rolul web nu porneste cron",
  "CreateShutdownControllerDeps.outboxWorker": "rolul web nu livreaza notificari",
  "InterruptedActivationDeps.forgetMeasurements": "doar modulul player-count are masuratori de sters",
  "MessageThreatRuntimeDeps.reputationScan": "serviciul de reputatie este optional in .env",
  "OperationJournalRuntimeDeps.GuildConfigBackupModel": "fiecare comanda da doar colectiile operatiei ei; lipsa opreste operatia cu eroare",
  "OperationJournalRuntimeDeps.GuildDeadLetterModel": "fiecare comanda da doar colectiile operatiei ei; lipsa opreste operatia cu eroare",
  "OperationJournalRuntimeDeps.GuildYoutubeErrorModel": "fiecare comanda da doar colectiile operatiei ei; lipsa opreste operatia cu eroare",
  "OperationJournalRuntimeDeps.PlayerCountWatchModel": "fiecare comanda da doar colectiile operatiei ei; lipsa opreste operatia cu eroare",
  "OperationJournalRuntimeDeps.approvalModels": "doar /reset-config inchide cererile de aprobare",
  "RegisterDiscordEventsDeps.scheduleNextCron": "rolul web nu porneste cron",
  "RegisterDiscordEventsDeps.startOutboxWorker": "rolul web nu livreaza notificari",
  "ThreatInspectionDeps.reputationScan": "serviciul de reputatie este optional in .env"
};

function dependencyMembers(node: ts.TypeNode): readonly ts.TypeElement[] {
  if (ts.isTypeLiteralNode(node)) return node.members;
  return ts.isIntersectionTypeNode(node) ? node.types.flatMap(dependencyMembers) : [];
}

function optionalDependencies(modules: readonly ModuleQuery[]): string[] {
  const found: string[] = [];
  for (const { source } of modules) {
    const visit = (node: ts.Node): void => {
      if ((ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) && DEPENDENCY_TYPE.test(node.name.text)) {
        for (const member of ts.isInterfaceDeclaration(node) ? node.members : dependencyMembers(node.type)) {
          const name = member.name?.getText(source) ?? "";
          if (member.questionToken && !TEST_KNOB.test(name)) found.push(`${node.name.text}.${name}`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return [...new Set(found)].sort();
}

test("o dependinta optionala are un motiv scris, altfel cablarea uitata trece neobservata", () => {
  const modules = ["app", "features", "infra", "shared", "sources", "native", "config", "domain"].flatMap(folder => loadModulesUnder([folder]));
  assert.deepEqual(optionalDependencies(modules), Object.keys(OPTIONAL_WITH_REASON).sort());
});

test("gate-ul vede membrii optionali din interfete si tipuri compuse, dar nu ceasul sau limitele", () => {
  const sample = parseModule("proba.ts", `
    interface AlertDeps { logger?: Logger; send(): void; now?: () => number; retryMs?: number }
    type SendContext = Base & { claim?: () => void };
    interface AlertInput { note?: string }
  `);
  assert.deepEqual(optionalDependencies([sample]), ["AlertDeps.logger", "SendContext.claim"]);
});
