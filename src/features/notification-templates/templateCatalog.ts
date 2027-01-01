"use strict";

import type { CommandMention } from "../command-catalog/commandPaths.js";
import { DEFAULT_YOUTUBE_MESSAGE_TEMPLATE } from "../youtube/youtubeDeliveryPolicy.js";
import type { DeferredText } from "../../shared/language/botLanguage.js";
import type { MessageTemplateField } from "../guild-config/guildConfigRepository.js";
import { textFrom } from "../../shared/plainValues.js";

export interface NotificationTemplateSpec {
  command: CommandMention;
  field: MessageTemplateField;
  defaultTemplate: string | DeferredText;
  placeholders: readonly string[];
  maxLength: number;
}

export const NOTIFICATION_TEMPLATE_SPECS: readonly NotificationTemplateSpec[] = [
  { command: "/start updates", field: "updateMessageTemplate", defaultTemplate: "", placeholders: ["count"], maxLength: 500 },
  { command: "/start reduceri", field: "discountMessageTemplate", defaultTemplate: "", placeholders: ["count"], maxLength: 500 },
  { command: "/youtube notify on", field: "youtubeMessageTemplate", defaultTemplate: DEFAULT_YOUTUBE_MESSAGE_TEMPLATE, placeholders: ["channel", "title", "url"], maxLength: 1000 }
];

function normalizeTemplateCommand(value: unknown): string {
  return `/${textFrom(value).replace(/^\/+/, "").replace(/\s+/g, " ").trim().toLocaleLowerCase("ro-RO")}`;
}

export function templateSpecFor(value: unknown): NotificationTemplateSpec | null {
  const command = normalizeTemplateCommand(value);
  return NOTIFICATION_TEMPLATE_SPECS.find(spec => spec.command === command) ?? null;
}

export function invalidTemplatePlaceholders(text: string, allowed: readonly string[]): string[] {
  const found = Array.from(text.matchAll(/\{([^{}]+)\}/g), ([, name = ""]) => name);
  return Array.from(new Set(found.filter(name => !allowed.includes(name))));
}
