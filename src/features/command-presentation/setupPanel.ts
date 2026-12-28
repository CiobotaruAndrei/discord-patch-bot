import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import { activeSubscriptionChannel } from "../notifications/subscriptionService.js";
import { START_STOP_TOGGLE_FIELDS } from "../command-security/securityCommandFields.js";

export const SETUP_MODULES = [
  {
    key: "updates",
    label: "Update-uri de jocuri",
    description: "Patch-uri si noutati pentru jocurile urmarite",
    channelOf: settings => activeSubscriptionChannel({ subscribed: settings.subscribed, channelId: settings.notificationChannelId, initializing: settings.updatesInitializing }),
    roleField: "notificationRoleId"
  },
  {
    key: "reduceri",
    label: "Reduceri",
    description: "Oferte noi de pe Steam si Epic",
    channelOf: settings => activeSubscriptionChannel({ subscribed: settings.discountsSubscribed, channelId: settings.discountChannelId, initializing: settings.discountsInitializing }),
    roleField: "discountRoleId"
  },
  {
    key: "dlc",
    label: "DLC-uri noi",
    description: "Continut suplimentar aparut pentru jocurile urmarite",
    channelOf: settings => activeSubscriptionChannel({ subscribed: settings.dlcSubscribed, channelId: settings.dlcChannelId, initializing: settings.dlcInitializing })
  },
  {
    key: "player-count",
    label: "Recorduri de jucatori",
    description: "Schimbari mari ale numarului de jucatori de pe Steam",
    channelOf: settings => activeSubscriptionChannel({ subscribed: settings.playerCountSubscribed, channelId: settings.playerCountChannelId, initializing: settings.playerCountInitializing })
  },
  {
    key: "daily-digest",
    label: "Rezumat zilnic",
    description: "Update-urile si reducerile intr-un singur mesaj pe zi",
    channelOf: settings => activeSubscriptionChannel({ subscribed: settings.digestEnabled, channelId: settings.digestChannelId })
  }
] as const satisfies readonly SetupModule[];

export interface SetupModule {
  key: string;
  label: string;
  description: string;
  channelOf: (settings: Partial<GuildSettings>) => string | null;
  roleField?: "notificationRoleId" | "discountRoleId";
}

export type SetupModuleKey = (typeof SETUP_MODULES)[number]["key"];

export interface SetupSelection {
  modules: readonly SetupModuleKey[];
  channelId: string;
  roleId: string | null;
}

export type SetupAction = "modules" | "channel" | "role" | "start" | "stop";

const ACTION_ROW = 1;
const BUTTON = 2;
const STRING_SELECT = 3;
const ROLE_SELECT = 6;
const CHANNEL_SELECT = 8;
const TEXT_CHANNEL_TYPES = [0, 5];
const SUCCESS_STYLE = 3;
const DANGER_STYLE = 4;
const PANEL_COLOR = 0x5865f2;
const MAX_RESULTS_LENGTH = 3500;

export function setupControlId(action: SetupAction, sessionId: string): string {
  return `setup_${action}_${sessionId}`;
}

function stateLine(module: SetupModule, settings: Partial<GuildSettings>): string {
  const channelId = module.channelOf(settings);
  const roleId = module.roleField ? settings[module.roleField] : null;
  if (!channelId) return `⚪ **${module.label}**: oprit`;
  return `🟢 **${module.label}**: <#${channelId}>${roleId ? `, rol <@&${roleId}>` : ""}`;
}

function gamesLine(settings: Partial<GuildSettings>): string {
  const count = settings.enabledGames?.length ?? 0;
  return `Jocuri urmarite: ${count ? `**${count}** alese` : "**toate**"}. Le schimbi cu \`/set add games\` si \`/set remove games\`.`;
}

function protectionsLine(settings: Partial<GuildSettings>): string {
  const protections = Object.entries(START_STOP_TOGGLE_FIELDS);
  const active = protections.filter(([, fields]) => settings[fields.enabled] === true).map(([name]) => `\`${name}\``);
  return `Protectii pornite: ${active.length ? active.join(", ") : "niciuna"}. Se pornesc separat, de exemplu cu \`/start threat-protection\`; starea lor e in \`/security-status\`.`;
}

function selectionLine(selection: SetupSelection): string {
  const chosen = SETUP_MODULES.filter(module => selection.modules.includes(module.key)).map(module => module.label);
  const role = selection.roleId ? `, cu rolul <@&${selection.roleId}> pentru update-uri si reduceri` : "";
  return chosen.length
    ? `Ales: **${chosen.join(", ")}** in <#${selection.channelId}>${role}.`
    : `Alege din primul meniu ce vrei sa pornesti sau sa opresti. Canalul ales: <#${selection.channelId}>${role}.`;
}

export interface SetupPanelView {
  settings: GuildSettings | null;
  selection: SetupSelection;
  sessionId: string;
  results: readonly string[];
  busy: boolean;
}

export function buildSetupEmbeds({ settings, selection, results, busy }: Omit<SetupPanelView, "sessionId">): Record<string, unknown>[] {
  const current = settings ?? {};
  const outcome = busy ? "Lucrez... prima pornire poate dura pana la un minut." : results.map(line => `• ${line}`).join("\n").slice(0, MAX_RESULTS_LENGTH);
  return [
    {
      title: "Configurarea botului",
      color: PANEL_COLOR,
      description: [
        ...SETUP_MODULES.map(module => stateLine(module, current)),
        "",
        gamesLine(current),
        protectionsLine(current),
        "",
        selectionLine(selection)
      ].join("\n")
    },
    ...(outcome ? [{ title: "Rezultat", color: PANEL_COLOR, description: outcome }] : [])
  ];
}

function row(...components: Record<string, unknown>[]): Record<string, unknown> {
  return { type: ACTION_ROW, components };
}

export function buildSetupComponents({ selection, sessionId, busy }: Pick<SetupPanelView, "selection" | "sessionId" | "busy">): Record<string, unknown>[] {
  const id = (action: SetupAction) => setupControlId(action, sessionId);
  const idle = busy || selection.modules.length === 0;
  return [
    row({
      type: STRING_SELECT, custom_id: id("modules"), placeholder: "Ce pornesti sau opresti?", disabled: busy,
      min_values: 0, max_values: SETUP_MODULES.length,
      options: SETUP_MODULES.map(({ key, label, description }) => ({ value: key, label, description, default: selection.modules.includes(key) }))
    }),
    row({
      type: CHANNEL_SELECT, custom_id: id("channel"), placeholder: "In ce canal?", disabled: busy,
      channel_types: TEXT_CHANNEL_TYPES, min_values: 1, max_values: 1
    }),
    row({
      type: ROLE_SELECT, custom_id: id("role"), placeholder: "Ce rol sa fie notificat? (optional)", disabled: busy,
      min_values: 0, max_values: 1
    }),
    row(
      { type: BUTTON, custom_id: id("start"), label: "Porneste", style: SUCCESS_STYLE, disabled: idle },
      { type: BUTTON, custom_id: id("stop"), label: "Opreste", style: DANGER_STYLE, disabled: idle }
    )
  ];
}
