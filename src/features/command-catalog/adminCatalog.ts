import type { CommandAccessRule, CommandCatalogHelpEntry } from "./commandCatalogTypes.js";

export const ADMIN_COMMAND_ACCESS: readonly CommandAccessRule[] = [
  { command: "delete", access: "admin", discordAdminPermissions: true, ownerOnlySubcommands: ["admin-command-access"] },
  { command: "reset-config", access: "admin", discordAdminPermissions: true, sensitiveSubcommands: "all" },
  { command: "backup", access: "admin", discordAdminPermissions: true, sensitiveSubcommands: ["load", "delete"] },
  { command: "bot-log", access: "admin", discordAdminPermissions: true },
  { command: "server-log", access: "admin", discordAdminPermissions: true },
  { command: "admin-alerts", access: "admin", discordAdminPermissions: true },
  { command: "admin-command-access", access: "admin", discordAdminPermissions: true, ownerOnly: true },
  { command: "maintenance", access: "admin", discordAdminPermissions: true },
  { command: "template", access: "admin", discordAdminPermissions: true },
  { command: "game-alias", access: "admin", discordAdminPermissions: true },
  { command: "notification", access: "admin", discordAdminPermissions: true }
  ,{ command: "lock-channel", access: "admin", discordAdminPermissions: true }
  ,{ command: "unlock-channel", access: "admin", discordAdminPermissions: true }
  ,{ command: "purge", access: "admin", discordAdminPermissions: true }
  ,{ command: "purge-amount", access: "admin", discordAdminPermissions: true }
  ,{ command: "timeout", access: "admin", discordAdminPermissions: true }
  ,{ command: "remove-timeout", access: "admin", discordAdminPermissions: true }
  ,{ command: "timeout-list", access: "public", discordAdminPermissions: false }
  ,{ command: "mute", access: "admin", discordAdminPermissions: true }
  ,{ command: "unmute", access: "admin", discordAdminPermissions: true }
  ,{ command: "mute-list", access: "public", discordAdminPermissions: false }
  ,{ command: "kick", access: "admin", discordAdminPermissions: true }
  ,{ command: "ban", access: "admin", discordAdminPermissions: true }
  ,{ command: "unban", access: "admin", discordAdminPermissions: true }
  ,{ command: "warn", access: "admin", discordAdminPermissions: true }
  ,{ command: "remove-warn", access: "admin", discordAdminPermissions: true }
  ,{ command: "warn-list", access: "public", discordAdminPermissions: false }
  ,{ command: "warn-ban-limit", access: "admin", discordAdminPermissions: true }
  ,{ command: "security-log", access: "admin", discordAdminPermissions: true }
  ,{ command: "security-status", access: "admin", discordAdminPermissions: true }
  ,{ command: "contest", access: "public", discordAdminPermissions: false }
  ,{ command: "contest-list", access: "admin", discordAdminPermissions: true }
  ,{ command: "permission-request", access: "public", discordAdminPermissions: false }
  ,{ command: "permission-requests", access: "admin", discordAdminPermissions: true, ownerOnly: true, ownerOnlySubcommands: ["list"], sensitiveSubcommands: "all" }
  ,{ command: "protected-resource", access: "admin", discordAdminPermissions: true, ownerOnly: true, sensitiveSubcommands: "all" }
  ,{ command: "anti-raid", access: "admin", discordAdminPermissions: true, sensitiveSubcommands: "all", ownerOnlySubcommands: ["force-start", "force-stop", "participant-add", "participant-remove", "trusted-bot-add", "trusted-bot-remove"] }
  ,{ command: "ad-request", access: "public", discordAdminPermissions: false }
  ,{ command: "ad-permissions", access: "admin", discordAdminPermissions: true, ownerOnly: true, ownerOnlySubcommands: ["list"], sensitiveSubcommands: "all" }
  ,{ command: "ad-attempts", access: "admin", discordAdminPermissions: true, sensitiveSubcommands: "all" }
];

export const ADMIN_CATALOG_HELP: readonly CommandCatalogHelpEntry[] = [
  { command: "/backup list", topic: "administration", description: "Afiseaza backup-urile salvate pentru server si cine le-a creat.", example: "/backup list" },
  { command: "/backup add", topic: "administration", description: "Salveaza configuratia curenta a botului intr-un backup numit; foloseste aceeasi logica precum aliasul /add backup. Un server poate avea cel mult 20 de backup-uri; la limita comanda refuza si nu sterge niciunul. Setarile protectiilor, limita de warn-uri si regulile de acces admin nu intra in backup.", example: "/backup add name:inainte-youtube" },
  { command: "/backup preview", topic: "administration", description: "Arata ce setari, canale si roluri vor fi restaurate daca incarci backup-ul ales.", example: "/backup preview name:inainte-youtube" },
  { command: "/backup load", topic: "administration", description: "Incarca un backup salvat si restaureaza configuratia botului pentru server. Cere confirmare explicita.", example: "/backup load name:inainte-youtube confirm:true" },
  { command: "/backup delete", topic: "administration", description: "Sterge un backup salvat. Cere confirmare explicita ca sa nu fie sters accidental.", example: "/backup delete name:inainte-youtube confirm:true" },
  { command: "/bot-log recent", topic: "administration", description: "Afiseaza cele mai recente comenzi admin executate pe server, cu user, comanda, data si rezultat.", example: "/bot-log recent numar:10" },
  { command: "/bot-log older", topic: "administration", description: "Afiseaza comenzi admin dintr-o zi, o saptamana sau o luna anume. Pentru luna foloseste start in format YYYY-MM; pentru zi si saptamana foloseste YYYY-MM-DD.", example: "/bot-log older period:luna start:2025-08" },
  { command: "/server-log recent", topic: "administration", description: "Afiseaza cele mai recente schimbari importante salvate pentru server.", example: "/server-log recent numar:10" },
  { command: "/server-log older", topic: "administration", description: "Afiseaza schimbari server dintr-o zi, o saptamana sau o luna anume. Pentru luna foloseste start in format YYYY-MM; pentru zi si saptamana foloseste YYYY-MM-DD.", example: "/server-log older period:luna start:2025-08" },
  { command: "/reset-config", topic: "preferences", description: "Reseteaza toate setarile botului pentru server la valorile implicite. Cererile de aprobare active sunt anulate. Istoricul rapoartelor ramane pastrat, la fel timeout-urile, mute-urile si canalele blocate active, ca sa poata fi ridicate dupa reset cu /remove-timeout, /unmute si /unlock-channel. Avertismentele membrilor raman si ele in /warn-list, dar canalul lor si limita din /warn-ban-limit se reseteaza, deci banul automat ramane oprit pana setezi din nou o limita.", example: "/reset-config confirm:true", notes: ["Resetarea ruleaza numai cand confirm este true."] },
  { command: "/admin-alerts set", topic: "administration", description: "Seteaza canalul in care botul trimite alerte administrative despre erori operationale, dead-letter, permisiuni si rapoarte noi.", example: "/admin-alerts set channel:#bot-logs" },
  { command: "/admin-alerts off", topic: "administration", description: "Opreste livrarea alertelor administrative in Discord pentru server.", example: "/admin-alerts off" },
  { command: "/admin-command-access list", topic: "administration", description: "Afiseaza regula globala si regulile dedicate pe comenzi admin. Cu command afiseaza regula exacta pentru comanda aleasa sau fallback-ul global folosit.", example: "/admin-command-access list command:/start updates" },
  { command: "/delete admin-command-access", topic: "administration", description: "Sterge regula de rol globala sau regula dedicata unei comenzi admin si revine la fallback-ul ramas: regula globala, Administrator sau cod global de acces.", example: "/delete admin-command-access confirm:true command:/start updates" },
  { command: "/delete suggest-command", topic: "feedback", description: "Sterge o comanda sugerata din lista serverului impreuna cu descrierea ei.", example: "/delete suggest-command name:calendar" },
  { command: "/delete watchlist-game", topic: "feedback", description: "Sterge un joc din lista propunerilor pentru watchlist; foloseste aceeasi logica precum /watchlist-game delete.", example: "/delete watchlist-game game:silksong" },
  { command: "/maintenance", topic: "administration", description: "Afiseaza zonele operationale care trebuie verificate: surse cu erori, outbox, dead-letter, backup vechi, canale lipsa sau devenite inaccesibile (inclusiv pentru anti-raid, moderation-guard si reclame) si notificari oprite.", example: "/maintenance" },
  { command: "/template set", topic: "notifications", description: "Seteaza template-ul unei comenzi si valideaza placeholder-ele acceptate. Limita este de 500 caractere pentru updates/reduceri si 1000 pentru YouTube.", example: "/template set command:/start updates text:{count} update-uri noi" },
  { command: "/template reset", topic: "notifications", description: "Sterge template-ul personalizat si revine la valoarea implicita.", example: "/template reset command:/start updates" },
  { command: "/template status", topic: "notifications", description: "Afiseaza template-ul activ, valoarea implicita si placeholder-ele disponibile.", example: "/template status command:/youtube notify on" },
  { command: "/game-alias add", topic: "watchlist", description: "Adauga un nume alternativ unic pentru un joc pe server.", example: "/game-alias add joc:counter-strike-2 alias:cs2" },
  { command: "/game-alias remove", topic: "watchlist", description: "Sterge un alias personalizat al jocului.", example: "/game-alias remove joc:counter-strike-2 alias:cs2" },
  { command: "/game-alias list", topic: "watchlist", description: "Listeaza aliasurile personalizate salvate pentru joc.", example: "/game-alias list joc:counter-strike-2" },
  { command: "/notification preview", topic: "notifications", description: "Previzualizeaza continutul si embed-ul unei notificari cu template-ul activ, fara livrare sau modificarea starii.", example: "/notification preview command:/start updates" }
  ,{ command: "/lock-channel", topic: "moderation", description: "Blocheaza mesajele membrilor, salveaza starea exacta allow/deny/inherit si accepta motiv text fara linkuri sau atasament direct.", example: "/lock-channel canal:#general motiv:mentenanta" }
  ,{ command: "/unlock-channel", topic: "moderation", description: "Restaureaza exact permisiunea Send Messages existenta inainte de blocare.", example: "/unlock-channel canal:#general" }
  ,{ command: "/purge", topic: "moderation", description: "Sterge pana la 50 de mesaje recente si explica limita Discord de 14 zile si mesajele omise.", example: "/purge" }
  ,{ command: "/purge-amount", topic: "moderation", description: "Sterge pana la numarul indicat de mesaje recente si raporteaza mesajele omise.", example: "/purge-amount numar:50" }
  ,{ command: "/timeout", topic: "moderation", description: "Aplica timeout atomic fata de persistenta; motivul poate fi text fara linkuri sau atasament direct. Membrul afla in privat motivul, termenul si cum poate contesta.", example: "/timeout utilizator:@user durata:30m" }
  ,{ command: "/remove-timeout", topic: "moderation", description: "Elimina timeout-ul unui membru.", example: "/remove-timeout utilizator:@user" }
  ,{ command: "/timeout-list", topic: "moderation", ephemeral: true, description: "Afiseaza timeout-urile active din starea persistata a botului (nu reconciliaza live cu Discord).", example: "/timeout-list" }
  ,{ command: "/mute", topic: "moderation", description: "Aplica mute atomic fata de persistenta; motivul poate fi text fara linkuri sau atasament direct. Membrul afla in privat motivul, termenul si cum poate contesta.", example: "/mute utilizator:@user durata:1h" }
  ,{ command: "/unmute", topic: "moderation", description: "Elimina mute-ul unui membru.", example: "/unmute utilizator:@user" }
  ,{ command: "/mute-list", topic: "moderation", ephemeral: true, description: "Afiseaza mute-urile active din starea persistata a botului (nu reconciliaza live cu Discord).", example: "/mute-list" }
  ,{ command: "/kick", topic: "moderation", description: "Elimina un membru de pe server. Membrul afla in privat motivul si cum poate contesta. In motivul din Audit Log apare moderatorul care a rulat comanda; moderation-guard il numara pe el, nu botul.", example: "/kick utilizator:@user" }
  ,{ command: "/ban", topic: "moderation", description: "Baneaza un membru; cu durata (pana la 365 de zile), botul il debaneaza singur in cel mult cateva minute dupa termen. Membrul afla in privat motivul, termenul si cum poate contesta. In motivul din Audit Log apare moderatorul care a rulat comanda; moderation-guard il numara pe el, nu botul.", example: "/ban utilizator:@user" }
  ,{ command: "/unban", topic: "moderation", description: "Debaneaza utilizatorul prin API-ul guild.bans.remove. In motivul din Audit Log apare moderatorul care a rulat comanda.", example: "/unban utilizator:@user" }
  ,{ command: "/warn", topic: "moderation", description: "Publica dovada intr-un canal dedicat si poate declansa auto-ban. Botul pastreaza motivul 180 de zile, pentru contestatie. Membrul afla in privat motivul si cum poate contesta.", example: "/warn utilizator:@user motiv:spam" }
  ,{ command: "/remove-warn", topic: "moderation", description: "Elimina cel mai recent avertisment.", example: "/remove-warn utilizator:@user" }
  ,{ command: "/warn-list", topic: "moderation", ephemeral: true, description: "Afiseaza sumarul avertismentelor grupat pe utilizator: totalul de warn-uri active, sortat descrescator, cu data ultimului warn.", example: "/warn-list" }
  ,{ command: "/warn-ban-limit", topic: "moderation", description: "Seteaza limita de avertismente pentru ban automat.", example: "/warn-ban-limit numar:3" }
  ,{ command: "/contest", topic: "moderation", ephemeral: true, description: "Contesta o sanctiune primita prin bot: alegi serverul si scrii de ce crezi ca este pe nedrept. Contestatia ajunge doar la moderatorii acelui server, o singura data pentru fiecare sanctiune, iar raspunsul vine in privat.", example: "/contest server:Serverul meu motiv:Nu eu am scris mesajul" }
  ,{ command: "/contest-list", topic: "moderation", description: "Afiseaza contestatiile facute pe acest server: cine contesta, ce sanctiune, motivul ei si ce spune membrul. Cele in asteptare au butoane de acceptare si respingere; acceptarea ridica sanctiunea.", example: "/contest-list stare:toate" }
  ,{ command: "/security-log", topic: "security", description: "Afiseaza paginat cronologia incidentelor tuturor protectiilor, cu date periculoase redactate.", example: "/security-log sursa:anti-raid pagina:2" }
  ,{ command: "/security-status", topic: "security", description: "Arata pornit/oprit/incomplet/degradat pentru fiecare protectie si pentru cele sase subprotectii moderation-guard.", example: "/security-status" }
  ,{ command: "/permission-request", topic: "security", ephemeral: true, description: "Cere aprobarea ownerului pentru o operatiune de securitate: bot-add, permission-grant, moderation-mass, webhook, server-structure sau protected-resource-change.", example: "/permission-request type:webhook target:#anunturi action:create reason:integrare RSS" }
  ,{ command: "/permission-requests list", topic: "security", description: "Listeaza cererile de aprobare de securitate, cu filtre optionale dupa status si tip; cele active apar inaintea istoricului.", example: "/permission-requests list status:pending" }
  ,{ command: "/ad-request", topic: "security", ephemeral: true, description: "Cere aprobarea proprietarului inainte sa publici o reclama. Cererea salveaza utilizatorul, textul exact, linkul, invitatia si atasamentul; aprobarea e legata de reclama si utilizatorul exacte, acopera cel mult un atasament, se foloseste o singura data si expira. Decizia iti este trimisa in privat, iar o reclama aprobata poate fi publicata timp de o ora.", example: "/ad-request reclama:Intra pe serverul meu" }
  ,{ command: "/ad-permissions list", topic: "security", description: "Afiseaza cererile si aprobarile pentru reclame, cu ID, utilizator, rezumatul reclamei, status, data solicitarii, decizia ownerului, expirarea si folosirea. Cererile active apar inaintea istoricului.", example: "/ad-permissions list" }
  ,{ command: "/ad-attempts list", topic: "security", description: "Afiseaza tentativele active 0/3, 1/3 sau 2/3 ale unui membru, totalul reclamelor sterse, warn-urile automate, ultima tentativa, canalul si istoricul grupurilor de trei tentative.", example: "/ad-attempts list utilizator:@membru" }
  ,{ command: "/anti-raid status", topic: "security", description: "Arata incidentul anti-raid activ sau ultimul: ID, etapa, canalele blocate acum, participantii opriti si cei ramasi, durata lockdown-ului, timpul ramas din perioada de siguranta, progresul restaurarii, operatiunile ramase si erorile.", example: "/anti-raid status" }
  ,{ command: "/anti-raid participant-list", topic: "security", description: "Listeaza participantii incidentului activ, ai ultimului raid sau ai incidentului indicat, cu sanctiunile aplicate, cele esuate si ultima eroare.", example: "/anti-raid participant-list incident-id:raid-abc" }
  ,{ command: "/anti-raid force-start", topic: "security", description: "Confirma manual un raid, genereaza un ID de incident si porneste interventia. Owner-only.", example: "/anti-raid force-start" }
  ,{ command: "/anti-raid force-stop", topic: "security", description: "Incheie manual interventia si porneste restaurarea controlata. Se poate folosi numai dupa un raid confirmat si nu anuleaza sanctiunile aplicate. Owner-only.", example: "/anti-raid force-stop confirm:true" }
  ,{ command: "/anti-raid participant-add", topic: "security", description: "Adauga manual un participant omis si il introduce in fluxul Mute 24h -> Timeout 24h -> Ban. Owner-only.", example: "/anti-raid participant-add utilizator:@membru" }
  ,{ command: "/anti-raid participant-remove", topic: "security", description: "Elimina din incident un participant identificat gresit. NU anuleaza automat sanctiunile deja aplicate. Owner-only.", example: "/anti-raid participant-remove utilizator:@membru" }
  ,{ command: "/anti-raid trusted-bot-add", topic: "security", description: "Adauga un bot pe lista de incredere: anti-raid nu ii mai urmareste actiunile si nu il mai baneaza automat. Accepta doar boti, cel mult 25. Daca botul este deja intr-un incident activ, il scoate din incident, fara sa anuleze sanctiunile aplicate. Owner-only.", example: "/anti-raid trusted-bot-add bot:@bot" }
  ,{ command: "/anti-raid trusted-bot-remove", topic: "security", description: "Scoate un bot de pe lista de incredere, iar anti-raid il urmareste din nou. Owner-only.", example: "/anti-raid trusted-bot-remove bot:@bot" }
  ,{ command: "/anti-raid trusted-bot-list", topic: "security", description: "Arata botii de pe lista de incredere.", example: "/anti-raid trusted-bot-list" }
  ,{ command: "/protected-resource", topic: "security", description: "Marcheaza canale, categorii si roluri ca resurse critice. add salveaza snapshot-ul si evalueaza daca prevenirea poate fi garantata, remove scoate resursa din protectie fara sa o stearga si restaureaza accesul restrictionat preventiv, numind tintele la care nu a reusit, list arata resursele, starea snapshot-ului si cauzele exacte pentru cele degraded.", example: "/protected-resource action:add type:channel target:123456789012345678", notes: ["Aplicarea in afara raidurilor porneste doar cand /start moderation-guard este activ.", "O resursa e marcata degraded cand prevenirea nu poate fi garantata, de exemplu roluri cu Administrator care ignora overwrite-urile canalului sau un rol protejat mai sus decat rolul botului."] }
];
