import test from "node:test";
import assert from "node:assert/strict";

import * as mod from "../infra/mongo/adminAlertContent.js";
const { getAlertGuidance, alertKindFamily, buildAdminAlertEmbed, toAdminAlertChannelPayload, toAdminAlertWebhookPayload } = mod;

test("alertKindFamily extrage prefixul inainte de ':'", () => {
  assert.equal(alertKindFamily("drift:minecraft"), "drift");
  assert.equal(alertKindFamily("cb:fortnite"), "cb");
  assert.equal(alertKindFamily("http:listen"), "http");
  assert.equal(alertKindFamily("plainkind"), "plainkind");
});

test("getAlertGuidance: kind exact (boot:fatal) e fatal cu remediere proprie", () => {
  const g = getAlertGuidance("boot:fatal");
  assert.equal(g.severity, "fatal");
  assert.match(g.action, /MONGO_URI|DISCORD_TOKEN|log/i);
});

test("getAlertGuidance: boot:migrations e warning si pomeneste fail-fast/migrare", () => {
  const g = getAlertGuidance("boot:migrations");
  assert.equal(g.severity, "warning");
  assert.match(g.action, /MIGRATIONS_CONTINUE_ON_ERROR|migrar/i);
});

test("getAlertGuidance: kind dinamic foloseste familia (drift:<joc>)", () => {
  const g = getAlertGuidance("drift:some-game-key");
  assert.equal(g.severity, "warning");
  assert.match(g.meaning, /schema drift|HTML|API/i);
});

test("getAlertGuidance: familia cb si process", () => {
  assert.match(getAlertGuidance("cb:abc").meaning, /[Cc]ircuit breaker/);
  assert.match(getAlertGuidance("process:SIGTERM").action, /SIGTERM|stack|oprire/i);
});

test("getAlertGuidance: cron:lock spune ca baza de date nu a raspuns, fiindca alerta pleaca numai la eroare", () => {
  const guidance = getAlertGuidance("cron:lock");
  assert.equal(guidance.severity, "warning");
  assert.match(guidance.meaning, /Baza de date nu a raspuns/);
});

test("getAlertGuidance: curatarea sanctiunilor are explicatie proprie", () => {
  for (const kind of ["moderation:cleanup-failed", "moderation:cleanup-periodic"]) {
    assert.match(getAlertGuidance(kind).meaning, /sanctiunilor expirate/);
  }
});

test("getAlertGuidance: http:listen indruma catre env-ul real PORT, nu spre variabile inexistente", () => {
  const g = getAlertGuidance("http:listen");
  assert.match(g.action, /env PORT/, "ghidajul mentioneaza variabila reala PORT");
  assert.ok(!g.action.includes("HEALTH_PORT"), "regresie: ghidajul trimitea operatorul la HEALTH_PORT, variabila care nu exista in cod/.env.example");
});

test("getAlertGuidance: kind necunoscut => default warning", () => {
  const g = getAlertGuidance("ceva:necunoscut");
  assert.equal(g.severity, "warning");
  assert.equal(g.meaning, "Alerta de sistem.");
});

test("buildAdminAlertEmbed: are fields 'Ce inseamna' + 'Ce trebuie facut', culoare si footer cu kind+severity", () => {
  const now = new Date("2026-06-06T12:00:00.000Z");
  const payload = buildAdminAlertEmbed("boot:fatal", "Botul nu a putut porni", "ReferenceError: x", now);
  const embed = payload.embeds[0];
  assert.equal(embed.color, 0xe74c3c);
  assert.match(embed.title, /FATAL/);
  assert.match(embed.title, /Botul nu a putut porni/);
  assert.match(embed.description, /Cauza/);
  assert.match(embed.description, /ReferenceError: x/);
  const fieldNames = embed.fields.map(f => f.name);
  assert.deepEqual(fieldNames, ["Ce inseamna", "Ce trebuie facut"]);
  assert.match(embed.footer.text, /kind=boot:fatal/);
  assert.match(embed.footer.text, /severity=fatal/);
  assert.equal(embed.timestamp, now.toISOString());
});

test("adaptoarele de alerta admin dezactiveaza explicit mention-urile (parse: []), separat pe cele doua cai", () => {
  const embed = buildAdminAlertEmbed("feedback:report", "Raport nou", "@everyone please ping <@123>", new Date());
  assert.ok(!("allowedMentions" in embed) && !("allowed_mentions" in embed), "embed-ul de baza nu mai cupleaza ambele forme de transport");

  const channelPayload = toAdminAlertChannelPayload(embed);
  assert.deepEqual(channelPayload.allowedMentions, { parse: [] }, "channel.send (discord.js): camelCase, nicio mentiune nu pinga");
  assert.ok(!("allowed_mentions" in channelPayload), "payload-ul de canal nu poarta forma de webhook");

  const webhookPayload = toAdminAlertWebhookPayload(embed);
  assert.deepEqual(webhookPayload.allowed_mentions, { parse: [] }, "webhook (REST): snake_case, nicio mentiune nu pinga");
  assert.ok(!("allowedMentions" in webhookPayload), "payload-ul de webhook nu poarta forma de channel.send");

  assert.deepEqual(channelPayload.embeds, embed.embeds, "ambele adaptoare pastreaza embed-ul");
});

test("buildAdminAlertEmbed: body gol => '(fara detalii)' si culoare warning pentru kind necunoscut", () => {
  const payload = buildAdminAlertEmbed("x:y", "T", null, new Date());
  assert.match(payload.embeds[0].description, /\(fara detalii\)/);
  assert.equal(payload.embeds[0].color, 0xe67e22);
});

test("buildAdminAlertEmbed: trunchiaza cauza foarte lunga la <= 1024 in field/description", () => {
  const longBody = "x".repeat(5000);
  const payload = buildAdminAlertEmbed("cron:fatal", "Eroare cron", longBody, new Date());
  const embed = payload.embeds[0];
  assert.ok(embed.description.length <= 4096);
  for (const field of embed.fields) assert.ok(field.value.length <= 1024);
});

test("getAlertGuidance: familia rollback-failed are ghidaj propriu (cauza + remediere), R21 #3", () => {
  const guidance = getAlertGuidance("rollback-failed:youtube");
  assert.equal(guidance.severity, "warning");
  assert.match(guidance.meaning, /rollback|revendic/i, "explica ce inseamna esecul de rollback");
  assert.match(guidance.action, /MongoDB|repeta:true|re-arma|ciclu/i, "spune ce trebuie facut");
  assert.equal(getAlertGuidance("rollback-failed:price-alert").meaning, guidance.meaning, "aceeasi familie pentru price-alert");
});

test("getAlertGuidance: rapoartele si protectiile spun ce are de facut administratorul, nu 'verifica log-urile'", () => {
  const report = getAlertGuidance("report:complaint");
  assert.equal(report.severity, "info");
  assert.match(report.action, /\/report list/);
  assert.match(getAlertGuidance("security:permission-delegation").action, /\/security-log/);
});
