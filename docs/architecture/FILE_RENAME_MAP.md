# File rename map

Repo-ul de pe `main` foloseste deja nume descriptive pentru agregatoarele care erau doar fisiere `index.ts`. Harta de mai jos noteaza redenumirile active si importurile care trebuie pastrate asa.

## Redenumiri facute

- `src/infra/mongo/index.ts` -> `src/infra/mongo/mongoContext.ts`: construieste si exporta contextul comun Mongo + shared utilities.
- `src/sources/index.ts` -> `src/sources/sourceRegistry.ts`: ataseaza HTTP, Steam, update sources si deals sources pe contextul scraperelor.
- `src/features/commands/index.ts` -> `src/features/command-registry/commandRegistry.ts`: ataseaza modulele de comenzi pe contextul runtime.

- `src/features/command-security/` -> 16 module proprii in `src/features/`: `admin-access`, `account-security`, `ad-protection`, `anti-raid`, `approval-requests`, `channel-lock`, `mass-moderation`, `moderation-guard`, `permission-delegation`, `protected-resources`, `protection-settings`, `security-alerts`, `security-overview`, `server-structure`, `threat-inspection`, `webhook-guard`. Codul comun a mers la proprietarul lui: `securityEventContext.ts` in `securityAlertChannel.ts`, `botAddRequester.ts` si `inspectedMessage.ts`; `securityRecordDecoders.ts` in cate un decodor langa fiecare tip de inregistrare; `securityRuntime.ts` (compunere) in `src/app/runtime/`; `userTextPolicy.ts` in `src/shared/`. Dependentele circulare sunt oprite de `test/gates/featureModuleDependencies.test.ts`.

- Module fara cercuri: `operationJournalRuntime` si `operationCodec` -> `features/operation-journal/`; `configBackupRepository` si `backupResourceRestore*` -> `features/config-backup/`; `futureReleaseGamesRepository` -> `features/future-release/`; `commandMatch` si `commandHandler` -> `features/command-routing/`; `dlcSourceService` si `dlcSteamPage` -> `features/dlc/`; `outboundChannel`, `outboxTypes`, `rollbackReporter`, `channelLoss` si `interruptedActivations` -> `features/notification-delivery/`; `notificationTypes` -> `features/guild-config/notificationSettingsTypes`; `textPagination` -> `shared/`; resetarea configuratiei -> `features/config-reset/`.

- Sursele langa surse: `features/youtube/youtubeSource.ts` si `youtubeTypes.ts` -> `sources/youtube/`; `features/dlc/dlcSourceService.ts` si `dlcSteamPage.ts` -> `sources/steam/steamDlcSource.ts` si `steamDlcPage.ts`; filtrele YouTube raman in `features/youtube/youtubeVideoFilters.ts`.

- Alertele administrative langa functia lor: `infra/mongo/adminAlerts.ts` si `adminAlertContent.ts` -> `features/admin-alerts/`; pauza dintre alerte a ramas in `infra/mongo/adminAlertCooldowns.ts`.

## Importuri actualizate

- `src/app/main.ts` foloseste `mongoContext`, `commandRegistry` si `sourceRegistry` direct.
- `src/features/command-runtime/commandRuntimeDependencies.ts` si `src/sources/runtime.ts` folosesc noile nume, ca sa nu mai depinda de importuri implicite pe folder.
- Testele care foloseau agregatoarele importa fisierele cu nume explicit.

## Comenzile langa functia lor

- `src/features/command-handlers/<fisier>` -> `src/features/<modul>/commands/<fisier>`: 78 de fisiere, dupa functia pe care o deserveste fiecare comanda.
- `discordInteractionPorts.ts`, `interactionErrorPayload.ts` si `fallbackInteractionHandler.ts` -> `src/features/command-routing/`.
- 9 fisiere de mesaje folosite de o singura comanda, din `src/features/command-presentation/` -> folderul `commands` al comenzii lor.

## Ce ramane intentionat

Fisierele `src/sources/steam/index.ts`, `src/sources/deals/index.ts` si `src/sources/updates/index.ts` raman inca fisiere mari de implementare. Ele nu sunt simple re-exporturi; contin logica efectiva a modulelor respective.

`src/features/notifications/index.ts` nu mai este in aceeasi categorie: acum doar leaga modulele de notificari, iar fiecare functie are folderul ei (`src/features/update-notifications`, `src/features/discount-notifications` si celelalte).

Daca se cere zero fisiere `index.ts` peste tot, urmatorul pas sigur este mutarea lor pe rand in `steamSource.ts`, `dealSources.ts` si `updateSources.ts`, cu aceleasi teste dupa fiecare mutare.
