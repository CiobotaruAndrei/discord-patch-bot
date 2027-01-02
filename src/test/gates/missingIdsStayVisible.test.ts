import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

import { loadModulesUnder, parseModule } from "./sourceStructureQueries.js";

const FOLDERS = ["app", "config", "domain", "features", "infra", "native", "scripts", "shared", "sources", "test"];
const ID_NAME = /(?:^_?id|Id|ID|_ID|^key|Key|^hash|Hash)$/;

const EXPLAINED: Readonly<Record<string, { count: number; reason: string }>> = {
  "features/admin-records/auditLogRepository.ts": { count: 6, reason: "istoricul pastreaza actorul necunoscut ca text gol, iar afisarea scrie user necunoscut" },
  "features/dead-letters/deadLetter.ts": { count: 3, reason: "lista mesajelor nelivrate arata si intrarile cu detalii lipsa" },
  "features/future-release/futureReleaseGamesRepository.ts": { count: 1, reason: "jocul anuntat poate sa nu fie inca pe Steam, iar campul salvat este gol" },
  "features/moderation-guard/commands/permissionRequestInteractionHandler.ts": { count: 1, reason: "campul din formular este gol cat timp nu s-a cerut un bot executor" },
  "features/moderation/commands/moderationInteractionHandler.ts": { count: 1, reason: "warn limit nu are membru, iar celelalte comenzi se refuza fara el" },
  "features/personal-alerts/dealActionRow.ts": { count: 1, reason: "butonul pastreaza locul id-ului gol, iar cititorul il intoarce ca lipsa" },
  "features/personal-alerts/personalPriceAlertRepository.ts": { count: 1, reason: "jocul fara id Steam este urmarit dupa titlu, iar campul salvat este gol" },
  "features/price-alerts/priceAlertRepository.ts": { count: 1, reason: "jocul fara id Steam este urmarit dupa titlu, iar campul salvat este gol" },
  "features/threat-inspection/yaraRuleset.ts": { count: 2, reason: "fara reguli incarcate nu exista un set, iar statusul spune asta separat" },
  "features/youtube/commands/youtubeSubscriptionCommands.ts": { count: 1, reason: "canalul nou poate sa nu aiba niciun videoclip" },
  "features/youtube/youtubeErrorsRepository.ts": { count: 1, reason: "eroarea poate sa nu tina de un canal anume" },
  "features/youtube/youtubeNotificationService.ts": { count: 1, reason: "canalul poate sa nu aiba niciun videoclip" },
  "infra/mongo/migrations/m11_moveYoutubeErrorsIntoCollection.ts": { count: 1, reason: "migrare livrata, continutul ei nu se schimba" },
  "infra/mongo/migrations/m12_moveDeadLettersIntoCollection.ts": { count: 3, reason: "migrare livrata, continutul ei nu se schimba" },
  "infra/mongo/migrations/m17_movePlayerCountWatchIntoCollection.ts": { count: 1, reason: "migrare livrata, continutul ei nu se schimba" },
  "infra/mongo/migrations/m8_moveAuditLogsIntoCollection.ts": { count: 2, reason: "migrare livrata, continutul ei nu se schimba" },
  "native/nativeCalls.ts": { count: 2, reason: "amprenta ofertei din Rust citeste un id lipsa ca text gol, iar amprentele salvate raman valabile" },
  "scripts/cpuBenchmark.ts": { count: 2, reason: "masoara aceeasi amprenta ca nativeCalls" },
  "shared/env.ts": { count: 1, reason: "serverul de dezvoltare este optional" },
  "test/shared/plainValues.test.ts": { count: 1, reason: "testul verifica chiar textFrom" }
};

function isEmptyText(node: ts.Node): boolean {
  return ts.isStringLiteralLike(node) && node.text === "";
}

function calledFunction(node: ts.CallExpression): string {
  return ts.isIdentifier(node.expression) ? node.expression.text : "";
}

function givesId(node: ts.CallExpression): boolean {
  const name = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : calledFunction(node);
  return name !== "requiredId" && ID_NAME.test(name);
}

function namesId(node: ts.Expression): boolean {
  if (ts.isCallExpression(node) && givesId(node)) return true;
  if (ts.isIdentifier(node)) return ID_NAME.test(node.text);
  if (ts.isPropertyAccessExpression(node)) return ID_NAME.test(node.name.text);
  if (ts.isParenthesizedExpression(node)) return namesId(node.expression);
  if (ts.isBinaryExpression(node)) return namesId(node.left) || namesId(node.right);
  const [argument] = ts.isCallExpression(node) ? node.arguments : [];
  return ts.isCallExpression(node) && argument !== undefined && ["String", "textFrom", "idIfKnown"].includes(calledFunction(node)) && namesId(argument);
}

function becomesEmptyText(node: ts.Node): boolean {
  if (ts.isBinaryExpression(node)) {
    const fallsBack = node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || node.operatorToken.kind === ts.SyntaxKind.BarBarToken;
    return fallsBack && isEmptyText(node.right) && namesId(node.left);
  }
  if (ts.isConditionalExpression(node)) {
    return (isEmptyText(node.whenFalse) && namesId(node.whenTrue)) || (isEmptyText(node.whenTrue) && namesId(node.whenFalse));
  }
  const [argument] = ts.isCallExpression(node) ? node.arguments : [];
  return ts.isCallExpression(node) && calledFunction(node) === "textFrom" && argument !== undefined && namesId(argument);
}

function hiddenIds(source: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (becomesEmptyText(node)) found.push(node.getText(source));
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

test("un id care lipseste nu devine text gol decat unde motivul este scris aici", () => {
  const modules = FOLDERS.flatMap(folder => loadModulesUnder([folder]));
  assert.ok(modules.length > 1_000, "gate-ul citeste codul si testele");
  const found = modules.map(module => [module.relativePath, hiddenIds(module.source)] as const).filter(([, places]) => places.length > 0);
  const unexplained = found.filter(([file, places]) => EXPLAINED[file]?.count !== places.length);
  assert.deepEqual(unexplained, [], "foloseste idIfKnown sau requiredId din shared/knownIds.ts, iar in teste requiredText");
  assert.deepEqual(Object.keys(EXPLAINED).filter(file => !found.some(([path]) => path === file)), [], "motivul nu mai este folosit");
});

test("poarta vede toate felurile in care un id lipsa devine text gol", () => {
  const hidden = [
    'read(game.appId ?? "");',
    'read(String(guild.id || ""));',
    "read(textFrom(game.appId));",
    'read(idIfKnown(game.appId) ?? "");',
    'read(everyoneRoleId(guild) ?? "");',
    'read(roles.highestId() || "");',
    'read(first.appId || deal.steamAppID || "");',
    'read(appId ? String(appId) : "");',
    'read(!userId ? "" : userId);',
    "read(process.env.DISCORD_CLIENT_ID ?? ``);"
  ];
  for (const code of hidden) assert.equal(hiddenIds(parseModule("proba.ts", code).source).length, 1, code);
  const visible = [
    "read(idIfKnown(game.appId));",
    'read(requiredId(game.appId, "game.appId"));',
    'read(game.title ?? "");',
    "read(textFrom(game.title));",
    'read(appId ?? "fara-joc");'
  ];
  for (const code of visible) assert.deepEqual(hiddenIds(parseModule("proba.ts", code).source), [], code);
});
