import type { SlashCommandJsonSource, SlashDefinitionTools } from "./slashDefinitionTools.js";

export function buildModerationCommandDefinitions({ SlashCommandBuilder, PermissionsBitField }: SlashDefinitionTools): SlashCommandJsonSource[] {
  const admin = <T extends { setDefaultMemberPermissions: (value: string) => T }>(builder: T): T => builder.setDefaultMemberPermissions(PermissionsBitField.Flags.Administrator.toString());
  return [
    new SlashCommandBuilder().setName("timeout").setDescription("Gestioneaza timeout-urile membrilor").setDMPermission(false)
      .addSubcommand(subcommand => subcommand.setName("add").setDescription("Aplica timeout unui utilizator").addUserOption(option => option.setName("utilizator").setDescription("Utilizatorul").setRequired(true)).addStringOption(option => option.setName("durata").setDescription("Durata: 30m, 2h, 1d").setRequired(true).setMaxLength(15)).addStringOption(option => option.setName("motiv").setDescription("Motiv optional").setRequired(false).setMaxLength(500)).addAttachmentOption(option => option.setName("atasament").setDescription("Atasament direct optional").setRequired(false)))
      .addSubcommand(subcommand => subcommand.setName("remove").setDescription("Elimina timeout-ul unui utilizator").addUserOption(option => option.setName("utilizator").setDescription("Utilizatorul").setRequired(true)))
      .addSubcommand(subcommand => subcommand.setName("list").setDescription("Afiseaza timeout-urile active")),
    new SlashCommandBuilder().setName("mute").setDescription("Gestioneaza mute-urile membrilor").setDMPermission(false)
      .addSubcommand(subcommand => subcommand.setName("add").setDescription("Aplica mute unui utilizator").addUserOption(option => option.setName("utilizator").setDescription("Utilizatorul").setRequired(true)).addStringOption(option => option.setName("durata").setDescription("Durata: 30m, 2h, 1d").setRequired(true).setMaxLength(15)).addStringOption(option => option.setName("motiv").setDescription("Motiv optional").setRequired(false).setMaxLength(500)).addAttachmentOption(option => option.setName("atasament").setDescription("Atasament direct optional").setRequired(false)))
      .addSubcommand(subcommand => subcommand.setName("remove").setDescription("Elimina mute-ul unui utilizator").addUserOption(option => option.setName("utilizator").setDescription("Utilizatorul").setRequired(true)))
      .addSubcommand(subcommand => subcommand.setName("list").setDescription("Afiseaza mute-urile active")),
    admin(new SlashCommandBuilder().setName("kick").setDescription("Elimina un utilizator de pe server").addUserOption(option => option.setName("utilizator").setDescription("Utilizatorul").setRequired(true)).addStringOption(option => option.setName("motiv").setDescription("Motiv optional").setRequired(false).setMaxLength(500)).addAttachmentOption(option => option.setName("atasament").setDescription("Atasament direct optional").setRequired(false))),
    admin(new SlashCommandBuilder().setName("ban").setDescription("Baneaza un utilizator").addUserOption(option => option.setName("utilizator").setDescription("Utilizatorul").setRequired(true)).addStringOption(option => option.setName("durata").setDescription("Durata: 12h, 7d, 4w; fara durata, ban-ul e permanent").setRequired(false).setMaxLength(15)).addStringOption(option => option.setName("motiv").setDescription("Motiv optional").setRequired(false).setMaxLength(500)).addAttachmentOption(option => option.setName("atasament").setDescription("Atasament direct optional").setRequired(false))),
    admin(new SlashCommandBuilder().setName("unban").setDescription("Debaneaza un utilizator").addUserOption(option => option.setName("utilizator").setDescription("Utilizatorul").setRequired(true)).addStringOption(option => option.setName("motiv").setDescription("Motiv optional").setRequired(false).setMaxLength(500)).addAttachmentOption(option => option.setName("atasament").setDescription("Atasament direct optional").setRequired(false))),
    new SlashCommandBuilder().setName("warn").setDescription("Gestioneaza avertismentele membrilor").setDMPermission(false)
      .addSubcommand(subcommand => subcommand.setName("add").setDescription("Avertizeaza un utilizator").addUserOption(option => option.setName("utilizator").setDescription("Utilizatorul").setRequired(true)).addStringOption(option => option.setName("motiv").setDescription("Motiv optional daca exista atasament").setRequired(false).setMaxLength(500)).addAttachmentOption(option => option.setName("atasament").setDescription("Atasament direct optional").setRequired(false)).addChannelOption(option => option.setName("canal").setDescription("Canalul de warn, necesar la prima configurare").setRequired(false)))
      .addSubcommand(subcommand => subcommand.setName("remove").setDescription("Elimina cel mai recent warn").addUserOption(option => option.setName("utilizator").setDescription("Utilizatorul").setRequired(true)))
      .addSubcommand(subcommand => subcommand.setName("list").setDescription("Afiseaza avertismentele active"))
      .addSubcommand(subcommand => subcommand.setName("ban-limit").setDescription("Seteaza limita de warn-uri pentru ban automat").addIntegerOption(option => option.setName("numar").setDescription("Limita pozitiva").setRequired(true).setMinValue(1).setMaxValue(100)))

    ,new SlashCommandBuilder().setName("contest").setDescription("Contesta o sanctiune primita pe un server; merge si in mesajele private cu botul")
      .addStringOption(option => option.setName("server").setDescription("Serverul de unde ai fost sanctionat").setRequired(true).setAutocomplete(true).setMaxLength(100))
      .addStringOption(option => option.setName("motiv").setDescription("De ce crezi ca ai fost sanctionat pe nedrept").setRequired(true).setMinLength(5).setMaxLength(1000))
    ,admin(new SlashCommandBuilder().setName("contest-list").setDescription("Afiseaza contestatiile de pe acest server si cine le-a facut")
      .addStringOption(option => option.setName("stare").setDescription("Implicit cele in asteptare").setRequired(false)
        .addChoices(
          { name: "in asteptare", value: "pending" },
          { name: "acceptate", value: "accepted" },
          { name: "respinse", value: "rejected" },
          { name: "toate", value: "all" }
        )))
    ,new SlashCommandBuilder().setName("permission-request").setDescription("Cere aprobarea ownerului pentru o operatiune de securitate").setDMPermission(false)
      .addStringOption(option => option.setName("type").setDescription("Tipul operatiunii").setRequired(true)
        .addChoices(
          { name: "bot-add", value: "bot-add" },
          { name: "permission-grant", value: "permission-grant" },
          { name: "moderation-mass", value: "moderation-mass" },
          { name: "webhook", value: "webhook" },
          { name: "server-structure", value: "server-structure" },
          { name: "protected-resource-change", value: "protected-resource-change" }
        ))
      .addStringOption(option => option.setName("target").setDescription("Resursa vizata: mentiune sau ID (bot, rol, canal, membru)").setRequired(true).setMaxLength(120))
      .addStringOption(option => option.setName("action").setDescription("Actiunea ceruta (add, grant, create, delete, rename)").setRequired(true).setMaxLength(60))
      .addStringOption(option => option.setName("reason").setDescription("Motivul cererii").setRequired(true).setMaxLength(500))
      .addIntegerOption(option => option.setName("amount").setDescription("Cantitatea ceruta, unde se aplica").setRequired(false).setMinValue(1).setMaxValue(1000))
      .addStringOption(option => option.setName("permissions").setDescription("Permisiunile cerute, separate prin virgula").setRequired(false).setMaxLength(300))
      .addStringOption(option => option.setName("bot").setDescription("Botul executor, daca exista").setRequired(false).setMaxLength(25))
      .addStringOption(option => option.setName("duration").setDescription("Valabilitatea ceruta (ex. 30m, 2h, 1d)").setRequired(false).setMaxLength(15))
    ,admin(new SlashCommandBuilder().setName("permission-requests").setDescription("Afiseaza cererile de aprobare de securitate")
      .addSubcommand(subcommand => subcommand.setName("list").setDescription("Listeaza cererile de securitate")
        .addStringOption(option => option.setName("status").setDescription("Filtreaza dupa status").setRequired(false)
          .addChoices(
            { name: "pending", value: "pending" },
            { name: "approved", value: "approved" },
            { name: "rejected", value: "rejected" },
            { name: "used", value: "used" },
            { name: "expired", value: "expired" },
            { name: "cancelled", value: "cancelled" }
          ))
        .addStringOption(option => option.setName("type").setDescription("Filtreaza dupa tipul operatiunii").setRequired(false)
          .addChoices(
            { name: "bot-add", value: "bot-add" },
            { name: "permission-grant", value: "permission-grant" },
            { name: "moderation-mass", value: "moderation-mass" },
            { name: "webhook", value: "webhook" },
            { name: "server-structure", value: "server-structure" },
            { name: "protected-resource-change", value: "protected-resource-change" }
          ))))
    ,admin(new SlashCommandBuilder().setName("protected-resource").setDescription("Marcheaza canale, categorii si roluri ca resurse critice")
      .addStringOption(option => option.setName("action").setDescription("Ce faci cu resursa").setRequired(true)
        .addChoices(
          { name: "add", value: "add" },
          { name: "remove", value: "remove" },
          { name: "list", value: "list" }
        ))
      .addStringOption(option => option.setName("type").setDescription("Tipul resursei (necesar la add, optional la remove)").setRequired(false)
        .addChoices(
          { name: "channel", value: "channel" },
          { name: "category", value: "category" },
          { name: "role", value: "role" }
        ))
      .addStringOption(option => option.setName("target").setDescription("ID-ul resursei (necesar la add si remove)").setRequired(false).setMaxLength(20)))
    ,admin(new SlashCommandBuilder().setName("security-log").setDescription("Afiseaza cronologia incidentelor de securitate")
      .addStringOption(option => option.setName("sursa").setDescription("Filtreaza dupa sursa").setRequired(false)
        .addChoices(
          { name: "audit", value: "audit" },
          { name: "anti-raid", value: "raid" },
          { name: "reclame", value: "ad" },
          { name: "aprobari", value: "approval" }
        ))
      .addIntegerOption(option => option.setName("pagina").setDescription("Pagina de afisat").setRequired(false).setMinValue(1).setMaxValue(100)))
    ,admin(new SlashCommandBuilder().setName("security-status").setDescription("Arata starea fiecarei protectii si a subprotectiilor moderation-guard"))
    ,admin(new SlashCommandBuilder().setName("anti-raid").setDescription("Administreaza incidentele anti-raid")
      .addSubcommand(subcommand => subcommand.setName("status").setDescription("Arata incidentul activ: etapa, canale blocate, participanti, sanctiuni si erori"))
      .addSubcommand(subcommand => subcommand.setName("participant-list").setDescription("Listeaza participantii unui incident")
        .addStringOption(option => option.setName("incident-id").setDescription("ID-ul incidentului; implicit cel activ sau ultimul").setRequired(false).setMaxLength(40)))
      .addSubcommand(subcommand => subcommand.setName("force-start").setDescription("Confirma manual un raid si porneste interventia"))
      .addSubcommand(subcommand => subcommand.setName("force-stop").setDescription("Incheie manual interventia si porneste restaurarea controlata")
        .addBooleanOption(option => option.setName("confirm").setDescription("Confirma incheierea interventiei").setRequired(true)))
      .addSubcommand(subcommand => subcommand.setName("participant-add").setDescription("Adauga manual un participant omis")
        .addUserOption(option => option.setName("utilizator").setDescription("Membrul de adaugat in incident").setRequired(true)))
      .addSubcommand(subcommand => subcommand.setName("participant-remove").setDescription("Elimina din incident un participant identificat gresit")
        .addUserOption(option => option.setName("utilizator").setDescription("Membrul de scos din incident").setRequired(true)))
      .addSubcommand(subcommand => subcommand.setName("trusted-bot-add").setDescription("Adauga un bot pe care anti-raid nu il baneaza automat")
        .addUserOption(option => option.setName("bot").setDescription("Botul de incredere").setRequired(true)))
      .addSubcommand(subcommand => subcommand.setName("trusted-bot-remove").setDescription("Scoate un bot de pe lista de incredere")
        .addUserOption(option => option.setName("bot").setDescription("Botul de scos de pe lista").setRequired(true)))
      .addSubcommand(subcommand => subcommand.setName("trusted-bot-list").setDescription("Arata botii de incredere pentru anti-raid")))
    ,new SlashCommandBuilder().setName("ad").setDescription("Cereri, aprobari si tentative de reclama").setDMPermission(false)
      .addSubcommand(subcommand => subcommand.setName("request").setDescription("Cere aprobarea proprietarului inainte sa publici o reclama")
        .addStringOption(option => option.setName("reclama").setDescription("Textul exact al reclamei").setRequired(true).setMaxLength(1000))
        .addAttachmentOption(option => option.setName("atasament").setDescription("Imaginea sau fisierul reclamei").setRequired(false)))
      .addSubcommand(subcommand => subcommand.setName("permissions").setDescription("Afiseaza cererile si aprobarile pentru reclame"))
      .addSubcommand(subcommand => subcommand.setName("attempts").setDescription("Afiseaza tentativele de reclama neautorizata")
        .addUserOption(option => option.setName("utilizator").setDescription("Membrul verificat").setRequired(true)))
  ];
}
