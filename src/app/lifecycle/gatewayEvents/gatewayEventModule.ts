import type { SecurityMetricRecorder } from "../../../shared/metricRecorderPorts.js";
import type { TextPerLanguage } from "../../../shared/language/botLanguage.js";
import type { LifecycleEventClient } from "../lifecycleContracts.js";
import type { IncomingMessageFeed } from "../incomingMessageFeed.js";

export type LifecycleLogger = (level: "INFO" | "WARN" | "ERROR", context: string, message: string, meta?: unknown) => void;
export type AdminAlert = (kind: string, title: TextPerLanguage, body: TextPerLanguage, guildId?: string) => Promise<unknown>;

export interface GatewayEventContext {
  client: LifecycleEventClient;
  messages: IncomingMessageFeed;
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
