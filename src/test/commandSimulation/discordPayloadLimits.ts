import { recordOf, recordsIn, textOf } from "../../shared/unknownValues.js";

type Payload = Record<string, unknown>;

const MAX_CONTENT = 2000;
const MAX_EMBEDS = 10;
const MAX_EMBED_TOTAL = 6000;
const MAX_FIELDS = 25;
const MAX_ROW_COMPONENTS = 5;
const MAX_ROWS = 5;
const MAX_LABEL = 80;
const MAX_CUSTOM_ID = 100;
const BROKEN_VALUE = /\bundefined\b|\bNaN\b|\[object |Invalid Date/;

function embedParts(embed: Payload): { name: string; value: unknown; max: number }[] {
  return [
    { name: "titlul", value: embed.title, max: 256 },
    { name: "descrierea", value: embed.description, max: 4096 },
    { name: "subsolul", value: recordOf(embed.footer).text, max: 2048 },
    { name: "autorul", value: recordOf(embed.author).name, max: 256 },
    ...recordsIn(embed.fields).flatMap(field => [
      { name: "numele campului", value: field.name, max: 256 },
      { name: "campul", value: field.value, max: 1024 }
    ])
  ];
}

export function componentsOf(message: Payload): Payload[] {
  return recordsIn(message.components).flatMap(row => recordsIn(row.components));
}

export function visibleTexts(message: Payload): string[] {
  return [
    textOf(message.content),
    ...recordsIn(message.embeds).flatMap(embed => embedParts(embed).map(part => textOf(part.value))),
    ...componentsOf(message).flatMap(component => [textOf(component.label), textOf(component.placeholder)])
  ].filter(text => text !== "");
}

export function payloadProblems(message: Payload): string[] {
  const problems: string[] = [];
  const content = textOf(message.content);
  const embeds = recordsIn(message.embeds);
  const rows = recordsIn(message.components);
  if (content.length > MAX_CONTENT) problems.push(`mesajul are ${content.length} caractere`);
  if (embeds.length > MAX_EMBEDS) problems.push(`mesajul are ${embeds.length} embed-uri`);
  if (rows.length > MAX_ROWS) problems.push(`mesajul are ${rows.length} randuri de butoane`);
  let total = 0;
  for (const embed of embeds) {
    if (recordsIn(embed.fields).length > MAX_FIELDS) problems.push(`embed-ul are ${recordsIn(embed.fields).length} campuri`);
    for (const { name, value, max } of embedParts(embed)) {
      if (typeof value !== "string") continue;
      if (value.trim() === "") problems.push(`${name} este gol`);
      if (value.length > max) problems.push(`${name} are ${value.length} caractere`);
      total += value.length;
    }
  }
  if (total > MAX_EMBED_TOTAL) problems.push(`embed-urile au impreuna ${total} caractere`);
  for (const row of rows) if (recordsIn(row.components).length > MAX_ROW_COMPONENTS) problems.push("prea multe butoane pe un rand");
  for (const component of componentsOf(message)) {
    if (textOf(component.label).length > MAX_LABEL) problems.push("eticheta unui buton este prea lunga");
    if (textOf(component.custom_id).length > MAX_CUSTOM_ID) problems.push("identificatorul unui buton este prea lung");
  }
  if (!content && embeds.length === 0 && rows.length === 0 && message.files !== true) problems.push("mesajul este gol");
  const broken = visibleTexts(message).find(text => BROKEN_VALUE.test(text));
  if (broken) problems.push(`textul contine o valoare tehnica: ${broken.slice(0, 200)}`);
  return problems;
}
