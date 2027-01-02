"use strict";

import type { AdminAlertKind } from "../../shared/adminAlertKinds.js";
import { technicalText } from "../../shared/language/operatorText.js";
import { shownText, tr, translated, type TextPerLanguage } from "../../shared/language/botLanguage.js";
import { textFrom } from "../../shared/plainValues.js";

type AdminAlertSeverity = "fatal" | "warning" | "info";

export interface AdminAlertGuidance {
  severity: AdminAlertSeverity;
  meaning: string;
  action: string;
}

const CHANNEL_LOST: AdminAlertGuidance = {
  severity: "warning",
  meaning: "Botul a pierdut accesul la un canal configurat sau canalul nu mai permite trimiterea mesajelor necesare.",
  action: "Verifica daca acel canal mai exista si acorda botului View Channel, Send Messages si Embed Links, apoi reactiveaza notificarile sau seteaza din nou canalul."
};

const YOUTUBE_PROBLEM: AdminAlertGuidance = {
  severity: "warning",
  meaning: "Monitorizarea YouTube nu a putut rezolva un canal, citi feed-ul sau metadatele unui videoclip.",
  action: "Ruleaza /youtube status, verifica /maintenance, linkul canalului si conectivitatea catre youtube.com, apoi curata erorile cu /youtube clear-errors dupa remediere."
};

const REPORT_RECEIVED: AdminAlertGuidance = {
  severity: "info",
  meaning: "Un membru a trimis un raport prin comanda /report.",
  action: "Citeste raportul cu /report list si sterge-l dupa rezolvare cu /report remove."
};

const SANCTION_CLEANUP_FAILED: AdminAlertGuidance = {
  severity: "warning",
  meaning: "Curatarea sanctiunilor expirate a esuat, deci inregistrarile terminate raman in baza de date.",
  action: "Verifica conexiunea catre MongoDB si log-urile [MODERATION_LIFECYCLE]. Curatarea se reia singura la fiecare 5 minute."
};

const PROTECTION_PROBLEM: AdminAlertGuidance = {
  severity: "warning",
  meaning: "O protectie a serverului a intervenit sau nu si-a putut termina interventia.",
  action: "Verifica in Audit Log-ul Discord autorul si resursa din mesaj, apoi ce rol sau permisiune a ramas. Istoricul protectiilor este in /security-log."
};

const UNEXPECTED_FAILURE: AdminAlertGuidance = {
  severity: "warning",
  meaning: "O eroare neasteptata a ajuns la nivelul procesului, iar botul se opreste ca sa fie repornit curat.",
  action: "Citeste eroarea din aceasta alerta si log-urile [PROCESS]. Daca botul nu revine singur, verifica serviciul care il reporneste."
};

const ALERT_GUIDANCE: Readonly<Record<AdminAlertKind, AdminAlertGuidance>> = {
  "boot:fatal": {
    severity: "fatal",
    meaning: "Botul nu a putut porni (eroare fatala in bootstrap) si procesul a iesit non-zero.",
    action: "Verifica log-urile de pornire si variabilele de mediu (MONGO_URI, DISCORD_TOKEN, DISCORD_CLIENT_ID). Orchestratorul ar trebui sa reporneasca procesul; daca intra in crash-loop, cauza e persistenta. Vezi OPERATIONS.md."
  },
  "boot:migrations": {
    severity: "warning",
    meaning: "Migrari DB au esuat la boot, dar botul a pornit oricum (MIGRATIONS_CONTINUE_ON_ERROR=true).",
    action: "Schema poate fi inconsistenta (risc de notificari duplicate). Remediaza datele/migrarea, apoi scoate MIGRATIONS_CONTINUE_ON_ERROR ca sa revii la fail-fast. Vezi OPERATIONS.md - 'Migrari DB la boot'."
  },
  "boot:housekeeping": {
    severity: "warning",
    meaning: "Job-ul de housekeeping (curatare periodica) nu a pornit.",
    action: "Curatarea de baza ramane pe indexurile TTL, dar verifica log-urile [HOUSEKEEPING] si reporneste daca persista."
  },
  "boot:cron": {
    severity: "fatal",
    meaning: "Cron-ul de fetch nu a putut fi programat — botul nu va mai cauta update-uri/reduceri.",
    action: "Verifica configuratia cron si log-urile de pornire, apoi reporneste botul."
  },
  "boot:outbox": {
    severity: "warning",
    meaning: "Worker-ul outbox nu a pornit — notificarile din coada nu se vor drena.",
    action: "Verifica log-urile [OUTBOX]; reporneste. Vezi OPERATIONS.md - sectiunile de outbox."
  },
  "http:listen": {
    severity: "warning",
    meaning: "Serverul HTTP de health/metrics nu a putut asculta (probabil portul e ocupat).",
    action: "Verifica portul de health (env PORT, implicit 3000) si daca alt proces il foloseste deja; health/metrics raman indisponibile pana la remediere."
  },
  "slash:register-failed": {
    severity: "warning",
    meaning: "Inregistrarea slash command-urilor a esuat — comenzile pot lipsi in Discord.",
    action: "Verifica DISCORD_TOKEN / DISCORD_CLIENT_ID si permisiunile aplicatiei (scope applications.commands), apoi reporneste."
  },
  "cron:lock": {
    severity: "warning",
    meaning: "Baza de date nu a raspuns cand botul a cerut dreptul de a rula o verificare periodica, asa ca verificarea a fost sarita. Cand alta instanta o ruleaza deja, nu se trimite nicio alerta.",
    action: "Verifica conexiunea catre MongoDB si log-urile [CRON]. Verificarea urmatoare porneste singura; daca alerta se repeta, notificarile nu se mai trimit pana revine baza de date."
  },
  "cron:timeout": {
    severity: "warning",
    meaning: "O verificare periodica a rulat mai mult decat CRON_CHECK_TIME_LIMIT_MS si a fost oprita. Celelalte verificari isi continua programul; ce nu a apucat se reia la rularea urmatoare.",
    action: "Verifica pe /metrics durata ei (bot_cron_job_duration_ms) si sursele lente din log-uri. Daca botul are multe servere, mareste CRON_CHECK_TIME_LIMIT_MS."
  },
  "cron:fatal": {
    severity: "warning",
    meaning: "O verificare periodica a esuat complet (nu doar o sursa). Celelalte verificari isi continua programul.",
    action: "Verifica reteaua si log-urile [CRON]; daca persista, sursele sau Mongo pot fi indisponibile."
  },
  "outbox:recovery-read": {
    severity: "warning",
    meaning: "Recovery-verify nu a putut citi istoricul canalului (lipseste probabil Read Message History).",
    action: "Acorda botului permisiunea Read Message History pe canalele de notificari sau dezactiveaza recovery-verify. Vezi OPERATIONS.md - 'bot_outbox_recovery_verify_failures'."
  },
  "outbox:mark-sent": {
    severity: "warning",
    meaning: "Un mesaj a fost trimis dar nu a putut fi marcat in istoricul de dedup (risc de re-trimitere).",
    action: "Verifica conectivitatea Mongo si conditiile de scriere. Vezi OPERATIONS.md - 'bot_outbox_mark_sent_failures'."
  },
  "outbox:delete": {
    severity: "warning",
    meaning: "Job-uri outbox procesate nu au putut fi sterse din coada (raman deduse/reluate la urmatorul ciclu).",
    action: "Verifica disponibilitatea Mongo. Drain-ul nu se mai opreste din cauza stergerii esuate, dar persistenta ei indica probleme de scriere. Vezi OPERATIONS.md."
  },
  "outbox:deadletter-write": {
    severity: "warning",
    meaning: "Scrierea unui audit dead-letter a esuat. Pe caile terminale (expirare/permanent/max-attempts) jobul NU e sters (ramane in coada pana se reia auditul); pentru un job DEJA LIVRAT cu markSent esuat, jobul e sters chiar fara audit (ca sa nu se duplice mesajul), deci se pierde doar urma de dedupe-degradat a acelui mesaj.",
    action: "Verifica disponibilitatea Mongo si scrierile in colectia de dead-letter. Coreleaza cu `bot_outbox_mark_sent_failures` pentru cazul deja-livrat. Vezi OPERATIONS.md."
  },
  "security:protection-channel": {
    severity: "warning",
    meaning: "O protectie a actionat, dar alerta ei nu a putut fi trimisa in canalul configurat.",
    action: "Verifica daca exista canalul din /set anti-raid-alert-channel, /set permission-request-channel sau /set ad-alert-channel si daca botul poate scrie in el. Vezi /security-status."
  },
  drift: {
    severity: "warning",
    meaning: "O sursa raspunde HTTP OK dar intoarce 0 rezultate valide mai multe cicluri la rand — probabil s-a schimbat HTML-ul/API-ul (schema drift).",
    action: "Verifica selectorii CSS / endpoint-ul sursei pentru jocul din titlu. Ruleaza canary:sources ca sa confirmi. Sursa intra in cooldown automat. Vezi OPERATIONS.md - 'Canary surse'."
  },
  cb: {
    severity: "warning",
    meaning: "Circuit breaker activat — o sursa a esuat repetat si a fost pusa in cooldown.",
    action: "Verifica daca site-ul sursa e down sau a blocat/limitat botul; revine automat dupa cooldown. Daca persista, sursa poate necesita un proxy sau un adaptor nou."
  },
  "database:backup-failed": {
    severity: "warning",
    meaning: "Copia zilnica a bazei de date nu s-a putut face de mai multe ori la rand, deci ultima copie buna se invecheste.",
    action: "Verifica spatiul pe disc, dreptul de scriere in folderul din DATABASE_BACKUP_DIR si log-urile [DATABASE_BACKUP]. Botul incearca din nou singur."
  },
  "guilds:departed-cleanup": {
    severity: "warning",
    meaning: "Botul nu a putut verifica sau sterge datele serverelor din care a fost scos, deci ele raman deocamdata in baza de date.",
    action: "Verifica conexiunea catre MongoDB si log-urile [DEPARTED_GUILDS]. Verificarea se reia singura."
  },
  "moderation:temporary-ban": {
    severity: "warning",
    meaning: "Un ban temporar a expirat, dar Discord nu a acceptat ridicarea lui, deci utilizatorul este inca banat.",
    action: "Verifica permisiunea Ban Members a botului sau ridica banul cu /unban. Botul incearca din nou peste o ora."
  },
  "moderation:appealed-timeout": {
    severity: "warning",
    meaning: "O contestatie a fost acceptata, dar timeout-ul membrului revenit pe server nu a putut fi ridicat.",
    action: "Verifica permisiunea Moderate Members a botului sau ridica sanctiunea cu /timeout remove."
  },
  "security:access-code": {
    severity: "warning",
    meaning: "Un utilizator a gresit de mai multe ori codul de acces global, iar incercarile lui au fost blocate temporar.",
    action: "Daca nu recunosti utilizatorul, schimba codul de acces global al botului. Daca este un admin care l-a gresit, asteapta sa treaca blocarea."
  },
  "security:lock-recovery": {
    severity: "warning",
    meaning: "Botul nu a putut verifica daca blocarile de canale au ramas la fel pe Discord si in baza de date.",
    action: "Verifica conexiunea catre MongoDB si log-urile [LOCK_CHANNEL_RECOVERY]. Verificarea se reia singura la fiecare 2 minute."
  },
  "process:uncaughtException": UNEXPECTED_FAILURE,
  "process:unhandledRejection": UNEXPECTED_FAILURE,
  "discord:digest-channel-disabled": CHANNEL_LOST,
  "discord:discounts-channel-disabled": CHANNEL_LOST,
  "discord:dlc-channel-disabled": CHANNEL_LOST,
  "discord:future-release-channel-disabled": CHANNEL_LOST,
  "discord:player-count-channel-disabled": CHANNEL_LOST,
  "discord:updates-channel-disabled": CHANNEL_LOST,
  "discord:youtube-channel": CHANNEL_LOST,
  "discord:youtube-route": CHANNEL_LOST,
  "youtube:source": YOUTUBE_PROBLEM,
  "report:bug": REPORT_RECEIVED,
  "report:complaint": REPORT_RECEIVED,
  "moderation:cleanup-failed": SANCTION_CLEANUP_FAILED,
  "moderation:cleanup-periodic": SANCTION_CLEANUP_FAILED,
  "security:ad-protection": PROTECTION_PROBLEM,
  "security:anti-raid": PROTECTION_PROBLEM,
  "security:bot-observation-burst": PROTECTION_PROBLEM,
  "security:bot-webhook-observation": PROTECTION_PROBLEM,
  "security:channel-delete": PROTECTION_PROBLEM,
  "security:channel-update": PROTECTION_PROBLEM,
  "security:guild-member-add": PROTECTION_PROBLEM,
  "security:member-role-update": PROTECTION_PROBLEM,
  "security:message-create": PROTECTION_PROBLEM,
  "security:message-update": PROTECTION_PROBLEM,
  "security:owner-intervention-required": PROTECTION_PROBLEM,
  "security:permission-delegation": PROTECTION_PROBLEM,
  "security:protected-resource": PROTECTION_PROBLEM,
  "security:role-create": PROTECTION_PROBLEM,
  "security:role-update": PROTECTION_PROBLEM,
  "security:webhook-guard": PROTECTION_PROBLEM,
  "security:webhook-update": PROTECTION_PROBLEM
};

const SEVERITY_META: Record<AdminAlertSeverity, { color: number; emoji: string; label: string }> = {
  fatal: { color: 0xe74c3c, emoji: "⛔", label: "FATAL" },
  warning: { color: 0xe67e22, emoji: "⚠️", label: "WARNING" },
  info: { color: 0x3498db, emoji: "ℹ️", label: "INFO" }
};

export function getAlertGuidance(kind: AdminAlertKind): AdminAlertGuidance {
  return ALERT_GUIDANCE[kind];
}

export interface AdminAlertEmbedField {
  name: string;
  value: string;
}

export interface AdminAlertEmbedPayload {
  embeds: Array<{
    title: string;
    description: string;
    color: number;
    timestamp: string;
    fields: AdminAlertEmbedField[];
    footer: { text: string };
  }>;
}

export interface AdminAlertChannelPayload extends AdminAlertEmbedPayload {
  allowedMentions: { parse: string[] };
}

export interface AdminAlertWebhookPayload extends AdminAlertEmbedPayload {
  allowed_mentions: { parse: string[] };
}

export function toAdminAlertChannelPayload(payload: AdminAlertEmbedPayload): AdminAlertChannelPayload {
  return { ...payload, allowedMentions: { parse: [] } };
}

export function toAdminAlertWebhookPayload(payload: AdminAlertEmbedPayload): AdminAlertWebhookPayload {
  return { ...payload, allowed_mentions: { parse: [] } };
}

export function buildAdminAlertEmbed(kind: AdminAlertKind, title: TextPerLanguage, body: unknown, now: Date): AdminAlertEmbedPayload {
  const guidance = getAlertGuidance(kind);
  const meta = SEVERITY_META[guidance.severity];
  const cause = (typeof body === "function" ? textFrom(body()) : technicalText(textFrom(body))).slice(0, 1024) || tr`(fara detalii)`;
  return {
    embeds: [{
      title: `${meta.emoji} [${meta.label}] ${shownText(title)}`.slice(0, 256),
      description: tr`**Cauza:**\n${cause}`.slice(0, 4096),
      color: meta.color,
      timestamp: now.toISOString(),
      fields: [
        { name: tr`Ce inseamna`, value: translated(guidance.meaning).slice(0, 1024) },
        { name: tr`Ce trebuie facut`, value: translated(guidance.action).slice(0, 1024) }
      ],
      footer: { text: `kind=${kind} - severity=${guidance.severity}` }
    }]
  };
}
