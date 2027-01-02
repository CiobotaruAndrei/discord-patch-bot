import { requiredText } from "./requiredValues.js";
import requireGuildAdmin from "../features/admin-access/adminPermissionGuard.js";
import { modalCustomIdOf } from "./typedTestBuilders.js";
import { moduleContext } from "./moduleContextStub.js";
import adminCommandGuard from "../features/admin-access/adminCommandRouterGuard.js";
import { createAccessCodeAttempts } from "../features/admin-access/accessCodeAttempts.js";
import assert from "node:assert/strict";

export type TestInteraction = {
  commandName: string;
  guild: {
    id: string;
    ownerId?: string | null;
    fetchOwner?: () => Promise<{ id?: string; user?: { id?: string } | null } | null>;
    roles?: { cache?: { has: (roleId: string) => boolean; get?: (roleId: string) => { position?: number } | undefined } };
  } | null;
  user?: { id: string };
  globalAccessCodeAuthorized?: boolean;
  deferred: boolean;
  replied: boolean;
  isChatInputCommand: () => boolean;
  memberPermissions: { has: (permission?: unknown) => boolean };
  member?: { roles?: { has?: (roleId: string) => boolean; cache?: { has: (roleId: string) => boolean }; highest?: { position?: number } } | readonly string[] };
  options?: {
    getSubcommand?: (required?: boolean) => string;
    getSubcommandGroup?: (required?: boolean) => string | null;
  };
  reply: (payload: unknown) => Promise<void>;
  followUp: (payload: unknown) => Promise<void>;
  deferReply?: (payload?: unknown) => Promise<void>;
  editReply?: (payload: unknown) => Promise<void>;
  showModal?: (modal: unknown) => Promise<void>;
  awaitModalSubmit?: (options: { filter: (interaction: TestModalSubmit) => boolean; time: number }) => Promise<TestModalSubmit>;
};
export type TestGame = { key: string };
type TestModalSubmit = {
  customId: string;
  user: { id: string };
  deferred: boolean;
  replied: boolean;
  fields: { getTextInputValue: (customId: string) => string };
  reply: (payload: unknown) => Promise<void>;
  followUp: (payload: unknown) => Promise<void>;
  deferReply: (payload?: unknown) => Promise<void>;
  editReply: (payload: unknown) => Promise<void>;
};
type GuardedTarget = Record<string, unknown> & {
  handleInteraction: (interaction: TestInteraction, games: readonly TestGame[]) => Promise<unknown>;
};

type GuardContext = Parameters<typeof adminCommandGuard.requireGuildAdminWithConfiguredAccess>[0];
export function buildGuardedHandleInteraction(target: GuardedTarget) {
  const next = target.handleInteraction;
  const context = moduleContext<GuardContext>({ env: { BOT_SENSITIVE_USER_IDS: [] }, accessCodeAttempts: createAccessCodeAttempts(), ...target });
  const guard = adminCommandGuard.createAdminCommandGuard({
    requireGuildAdmin: interaction => adminCommandGuard.requireGuildAdminWithConfiguredAccess(context, interaction)
  }, context);
  return async (interaction: TestInteraction, games: readonly TestGame[]) =>
    adminCommandGuard.isAdminProtectedCommand(interaction)
      ? guard.handleAdminProtectedCommand(interaction, games, next)
      : next(interaction, games);
}
export { default as globalAccessCode } from "../features/admin-access/globalAccessCode.js";

export function makeInteraction(isAdmin: boolean, deferred = false): { interaction: TestInteraction; replies: unknown[]; followUps: unknown[] } {
  const replies: unknown[] = [];
  const followUps: unknown[] = [];
  return {
    interaction: {
      commandName: "set",
      guild: { id: "guild-1" },
      user: { id: "user-1" },
      deferred,
      replied: false,
      isChatInputCommand: () => true,
      memberPermissions: { has: () => isAdmin },
      member: { roles: { has: (_roleId: string) => false } },
      options: {
        getSubcommand: () => "",
        getSubcommandGroup: () => null
      },
      reply: async (payload: unknown) => { replies.push(payload); },
      followUp: async (payload: unknown) => { followUps.push(payload); }
    },
    replies,
    followUps
  };
}



export function attachAccessCodeModal(interaction: TestInteraction, code: string, modalReplies: unknown[], modalEdits: unknown[]): void {
  let customId = "";
  interaction.showModal = async modal => { customId = modalCustomIdOf(modal); };
  interaction.awaitModalSubmit = async options => {
    const submit: TestModalSubmit = {
      customId,
      user: { id: requiredText(interaction.user?.id) },
      deferred: false,
      replied: false,
      fields: { getTextInputValue: () => code },
      reply: async payload => { submit.replied = true; modalReplies.push(payload); },
      followUp: async payload => { modalReplies.push(payload); },
      deferReply: async () => { submit.deferred = true; },
      editReply: async payload => { modalEdits.push(payload); }
    };
    assert.equal(options.filter(submit), true);
    return submit;
  };
}

export { requireGuildAdmin, adminCommandGuard };
