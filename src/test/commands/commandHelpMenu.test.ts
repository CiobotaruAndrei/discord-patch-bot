import test from "node:test";
import assert from "node:assert/strict";
import { COMMAND_CATALOG_HELP } from "../../features/command-catalog/commandCatalog.js";
import { buildHelpMenuSections, compactCommandPaths } from "../../features/command-help/commandHelpMenu.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

function commandsIn(text: string): string[] {
  return Array.from(text.matchAll(/`([^`]+)`/g), match => itemAt(match, 1)).flatMap(path => {
    const split = path.lastIndexOf(" ");
    return split < 0 ? [path] : path.slice(split + 1).split("|").map(ending => `${path.slice(0, split)} ${ending}`);
  });
}

test("meniul /help listeaza fiecare comanda din catalog, o singura data", () => {
  const listed = buildHelpMenuSections().flatMap(section => commandsIn(section.value));
  assert.deepEqual(listed.toSorted(), COMMAND_CATALOG_HELP.map(entry => entry.command).toSorted());
});

test("meniul /help respecta limitele Discord pentru embed", () => {
  const sections = buildHelpMenuSections();
  assert.ok(sections.length <= 25);
  for (const section of sections) assert.ok(section.value.length <= 1024, `${section.name}: ${section.value.length}`);
  assert.ok(sections.reduce((sum, section) => sum + section.name.length + section.value.length, 0) <= 5500);
});

test("meniul /help separa comenzile de admin de cele pentru toti", () => {
  const moderation = buildHelpMenuSections().find(section => section.name === "Moderare");
  assert.match(requiredText(moderation?.value), /^Admin: .*`\/ban`/m);
  assert.doesNotMatch(requiredText(moderation?.value), /^Toti: .*`\/ban`/m);
  const games = buildHelpMenuSections().find(section => section.name === "Jocuri, preturi si update-uri");
  assert.match(requiredText(games?.value), /^Toti: .*latest updates\|reduceri\|update\|pret/);
});

test("comenzile cu acelasi prefix se scriu compact", () => {
  assert.deepEqual(compactCommandPaths(["/ping", "/start updates", "/start dlc", "/youtube notify on"]), ["`/ping`", "`/start updates|dlc`", "`/youtube notify on`"]);
});
