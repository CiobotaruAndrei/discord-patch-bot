import { callMethod, hasMethod } from "../../shared/objectMethods.js";
import { tr } from "../../shared/language/botLanguage.js";

interface PermissionsLike {
  has(permission: unknown): boolean;
}

interface TextChannelLike {
  isTextBased(): boolean;
  permissionsFor(botId: string): PermissionsLike | null;
}

export interface PermissionsBitFieldLike {
  Flags: {
    ViewChannel: unknown;
    SendMessages: unknown;
    EmbedLinks: unknown;
  };
}

interface RequiredChannelPerm {
  flag: unknown;
  label: string;
}

function permissionsOf(value: unknown): PermissionsLike | null {
  return hasMethod(value, "has") ? { has: permission => callMethod(value, "has", permission) === true } : null;
}

function textChannelOf(channel: unknown): TextChannelLike | null {
  if (!hasMethod(channel, "isTextBased") || !hasMethod(channel, "permissionsFor")) return null;
  return {
    isTextBased: () => callMethod(channel, "isTextBased") === true,
    permissionsFor: botId => permissionsOf(callMethod(channel, "permissionsFor", botId))
  };
}

function requiredNotifyPerms(PermissionsBitField: PermissionsBitFieldLike): RequiredChannelPerm[] {
  return [
    { flag: PermissionsBitField.Flags.ViewChannel, label: "View Channel" },
    { flag: PermissionsBitField.Flags.SendMessages, label: "Send Messages" },
    { flag: PermissionsBitField.Flags.EmbedLinks, label: "Embed Links" }
  ];
}

export function computeMissingChannelPerms(channel: unknown, botId: string, PermissionsBitField: PermissionsBitFieldLike): string[] | null {
  const textChannel = textChannelOf(channel);
  if (!textChannel || !textChannel.isTextBased()) return null;
  const perms = textChannel.permissionsFor(botId);
  if (!perms) return null;
  return requiredNotifyPerms(PermissionsBitField).filter(perm => !perms.has(perm.flag)).map(perm => perm.label);
}

export function formatMissingChannelPerms(missing: string[] | null | undefined): string {
  if (missing && missing.length > 0) {
    return tr`Eroare: Nu pot activa notificarile pe acest canal. Lipsesc permisiunile: ${missing.map(label => `**${label}**`).join(", ")}. Adauga-le rolului botului pe acest canal si reincearca.`;
  }
  return tr`Eroare: Nu pot activa notificarile pe acest canal. Am nevoie de **View Channel**, **Send Messages** si **Embed Links**.`;
}

interface ChannelPermissionChecksDeps {
  PermissionsBitField: PermissionsBitFieldLike;
}

export function createChannelPermissionChecks({ PermissionsBitField }: ChannelPermissionChecksDeps) {
  function canSendEmbeds(channel: unknown, botId: string): boolean {
    const textChannel = textChannelOf(channel);
    if (!textChannel || !textChannel.isTextBased()) return false;
    const perms = textChannel.permissionsFor(botId);
    return !!perms && perms.has([
      PermissionsBitField.Flags.ViewChannel,
      PermissionsBitField.Flags.SendMessages,
      PermissionsBitField.Flags.EmbedLinks
    ]);
  }

  function listMissingChannelPerms(channel: unknown, botId: string): string[] | null {
    return computeMissingChannelPerms(channel, botId, PermissionsBitField);
  }

  function missingChannelPermsMessage(missing?: string[] | null): string {
    return formatMissingChannelPerms(missing);
  }

  return { canSendEmbeds, listMissingChannelPerms, missingChannelPermsMessage };
}
