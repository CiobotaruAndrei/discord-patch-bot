import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

import { loadModulesUnder, parseModule } from "./sourceStructureQueries.js";

const FOLDERS = ["app", "config", "domain", "features", "infra", "native", "shared", "sources"];

const DISCORD_ANSWERS = new Set(["awaitModalSubmit", "deferUpdate", "editReply", "followUp", "replyModal", "reply", "respond"]);

const EXPLAINED: Readonly<Record<string, { count: number; reason: string }>> = {
  "app/bootstrap.ts": { count: 1, reason: "pornirea si-a scris deja eroarea in jurnal; aici doar se inchide procesul" },
  "app/scheduler/scheduleRunner.ts": { count: 1, reason: "se asteapta doar terminarea verificarii, care isi scrie singura erorile" },
  "features/admin-access/adminAccessResolver.ts": { count: 1, reason: "fara owner citit accesul se refuza, iar membrul vede refuzul" },
  "features/admin-access/adminAuditRecorder.ts": { count: 1, reason: "istoricul comenzilor nu opreste comanda, iar modulul nu are jurnal" },
  "features/admin-access/adminCommandRouterGuard.ts": { count: 1, reason: "fara setari citite accesul prin rol se refuza, iar membrul vede refuzul" },
  "features/admin-access/commands/adminCommandAccessHandler.ts": { count: 1, reason: "fara owner citit comanda se refuza, iar membrul vede refuzul" },
  "features/admin-access/globalAccessCodeModal.ts": { count: 1, reason: "alertele isi scriu singure esecul in jurnal" },
  "features/admin-access/runtimeAdminAudit.ts": { count: 1, reason: "istoricul comenzilor nu opreste refuzul, iar modulul nu are jurnal" },
  "features/autocomplete/commands/autocompleteInteractionHandler.ts": { count: 1, reason: "eroarea este deja scrisa; Discord nu mai primeste sugestii expirate" },
  "features/channel-lock/channelLockUseCase.ts": { count: 1, reason: "eroarea care a oprit comanda este cea intoarsa si scrisa in jurnal" },
  "features/command-runtime/commandRuntimeDependencies.ts": { count: 2, reason: "comanda spune ca nu a gasit canalul sau permisiunile lui" },
  "features/config-backup/backupResourceRestoreRuntime.ts": { count: 1, reason: "numarul resurselor ramase este aratat adminului" },
  "features/game-info/commands/dealsEmbeds.ts": { count: 1, reason: "oferta se arata fara detaliile in plus" },
  "features/game-info/commands/gameInfoInteractionHandler.ts": { count: 1, reason: "raspunsul spune ca marimea update-ului nu este cunoscuta" },
  "features/game-info/gameInfoDataAssembly.ts": { count: 4, reason: "raspunsul se arata fara istoricul care nu a putut fi citit" },
  "features/moderation/moderationSanctionUseCase.ts": { count: 5, reason: "moderatorul vede in raspuns ce pas nu a reusit" },
  "features/moderation/warnLimitBan.ts": { count: 2, reason: "moderatorul vede in raspuns ca banul automat nu a reusit" },
  "features/notification-cycle/notificationFeedLoader.ts": { count: 1, reason: "copia de rezerva lipseste, iar eroarea sursei se arunca mai departe" },
  "features/notification-delivery/channelLoss.ts": { count: 1, reason: "alertele isi scriu singure esecul in jurnal" },
  "features/notification-delivery/outboundChannel.ts": { count: 1, reason: "oprirea se reia la ciclul urmator, cu motivul scris in jurnal" },
  "features/notification-outbox/discordRateLimiter.ts": { count: 1, reason: "cel care a cerut trimiterea primeste aceeasi eroare" },
  "features/notification-outbox/notificationOutbox.ts": { count: 2, reason: "cel care scrie auditul si-a trecut deja eroarea in jurnal" },
  "features/notification-outbox/outboxChannelLanes.ts": { count: 1, reason: "cel care a cerut randul primeste aceeasi eroare" },
  "features/notification-outbox/outboxDelivery.ts": { count: 1, reason: "istoricul necitit este numarat si anuntat de coada" },
  "features/player-count/commands/playerCountAnalyticsHandler.ts": { count: 1, reason: "raspunsul spune ca numarul curent nu este disponibil" },
  "features/seen-items/seenRepository.ts": { count: 2, reason: "verificari ajutatoare: noutatea se anunta si fara ele" },
  "features/threat-inspection/threatInspectionService.ts": { count: 2, reason: "verdictul spune ca resursa nu a putut fi inspectata" },
  "features/youtube/youtubeMetadataResolver.ts": { count: 1, reason: "cel care a cerut datele primeste aceeasi eroare" },
  "infra/http/attachmentBytes.ts": { count: 2, reason: "atasamentul necitit este tratat ca neverificat" },
  "infra/mongo/mongoRetry.ts": { count: 2, reason: "eroarea scrierii este cea aruncata mai departe" },
  "infra/mongo/transactionRunner.ts": { count: 1, reason: "fara raspuns se lucreaza fara tranzactii, cu jurnalul de operatii" },
  "infra/redis/redisConnectivityCheck.ts": { count: 1, reason: "rezultatul verificarii este deja aflat" },
  "shared/keyedSerial.ts": { count: 1, reason: "cel care a cerut lucrul primeste aceeasi eroare" },
  "shared/language/guildLanguage.ts": { count: 1, reason: "ramane limba cunoscuta, iar citirea se reia" },
  "shared/operationJournalExecution.ts": { count: 1, reason: "pierderea randului opreste operatia, cu motivul ei" },
  "sources/steam/steamLookupCache.ts": { count: 1, reason: "cererea se face din nou, iar eroarea ei se arunca" }
};

function waits(block: ts.Node): boolean {
  let found = false;
  const visit = (node: ts.Node): void => {
    if (ts.isAwaitExpression(node)) found = true;
    if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit);
  };
  visit(block);
  return found;
}

function calledName(node: ts.Expression): string {
  if (ts.isCallExpression(node)) return calledName(node.expression);
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  return ts.isIdentifier(node) ? node.text : "";
}

function rejectionHandler(call: ts.CallExpression): ts.Expression | undefined {
  if (!ts.isPropertyAccessExpression(call.expression) || DISCORD_ANSWERS.has(calledName(call.expression.expression))) return undefined;
  if (call.expression.name.text === "catch") return call.arguments[0];
  return call.expression.name.text === "then" ? call.arguments[1] : undefined;
}

function ignoresError(handler: ts.Expression | undefined): boolean {
  if (!handler || !(ts.isArrowFunction(handler) || ts.isFunctionExpression(handler))) return false;
  const [error] = handler.parameters;
  return !error || error.name.getText().startsWith("_");
}

function swallowedErrors(source: ts.SourceFile): number {
  let found = 0;
  const visit = (node: ts.Node): void => {
    if (ts.isTryStatement(node) && node.catchClause && !node.catchClause.variableDeclaration && waits(node.tryBlock)) found += 1;
    if (ts.isCallExpression(node) && ignoresError(rejectionHandler(node))) found += 1;
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

test("o eroare a unei operatii asteptate ajunge in jurnal sau are motivul scris aici", () => {
  const modules = FOLDERS.flatMap(folder => loadModulesUnder([folder]));
  assert.ok(modules.length > 300, "gate-ul chiar citeste sursele");
  const counted = Object.fromEntries(modules.map(module => [module.relativePath, swallowedErrors(module.source)] as const).filter(([, count]) => count > 0));
  const explained = Object.fromEntries(Object.entries(EXPLAINED).map(([file, { count }]) => [file, count]));
  assert.deepEqual(counted, explained, "scrie eroarea cu createFailureLog din shared/failureLog.ts; daca nu ascunde nimic, trece fisierul aici cu motivul");
});

test("poarta vede toate felurile de a pierde o eroare, dar nu si raspunsurile catre Discord", () => {
  const swallowed = [
    "work().catch(() => null);",
    "work().catch(_error => null);",
    "work().then(done, () => false);",
    "async function run() { try { await work(); } catch { return false; } }"
  ];
  for (const code of swallowed) assert.equal(swallowedErrors(parseModule("proba.ts", code).source), 1, code);
  const visible = [
    'work().catch(failures.instead("work", null));',
    "work().catch(error => report(error));",
    "interaction.reply(payload).catch(() => null);",
    "try { JSON.parse(text); } catch { fallback(); }",
    "async function run() { try { await work(); } catch (error) { report(error); } }"
  ];
  for (const code of visible) assert.equal(swallowedErrors(parseModule("proba.ts", code).source), 0, code);
});
