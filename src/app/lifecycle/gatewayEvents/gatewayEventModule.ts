import type { SecurityMetricRecorder } from "../../../shared/metricRecorderPorts.js";
import type { TextPerLanguage } from "../../../shared/language/botLanguage.js";
import type { LifecycleDiscordMessage, LifecycleEventClient } from "../lifecycleContracts.js";

const FRESH_EDIT_WINDOW_MS = 5 * 60_000;

export type LifecycleLogger = (level: "INFO" | "WARN" | "ERROR", context: string, message: string, meta?: unknown) => void;
export type AdminAlert = (kind: string, title: TextPerLanguage, body: TextPerLanguage, guildId?: string) => Promise<unknown>;

export interface GatewayEventContext {
  client: LifecycleEventClient;
  logger: LifecycleLogger;
  adminAlert: AdminAlert;
  security: SecurityMetricRecorder;
  errorMessage(error: unknown): string;
  errorDetail(error: unknown): string;
  track<T>(label: string, work: Promise<T>): Promise<T>;
}

export interface GatewayEventModule {
  readonly name: string;
  register(context: GatewayEventContext): void;
}

export function memberEditedContent(previous: LifecycleDiscordMessage, next: LifecycleDiscordMessage): boolean {
  if (next.author?.bot === true) return false;
  if (previous.partial === true) return typeof next.editedTimestamp === "number" && Date.now() - next.editedTimestamp <= FRESH_EDIT_WINDOW_MS;
  return (previous.content ?? "") !== (next.content ?? "");
}
