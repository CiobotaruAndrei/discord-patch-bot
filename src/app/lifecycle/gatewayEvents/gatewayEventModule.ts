import type { AdminAlertKind } from "../../../shared/adminAlertKinds.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import type { SecurityMetricRecorder } from "../../../shared/metricRecorderPorts.js";
import type { TextPerLanguage } from "../../../shared/language/botLanguage.js";
import type { GuildEventFeed } from "../guildEventFeed.js";
import type { IncomingMessageFeed } from "../incomingMessageFeed.js";

export type AdminAlert = (kind: AdminAlertKind, title: TextPerLanguage, body: TextPerLanguage, guildId?: string) => Promise<unknown>;

export interface GatewayEventContext {
  guildEvents: GuildEventFeed;
  messages: IncomingMessageFeed;
  logger: LoggerFunction;
  adminAlert: AdminAlert;
  security: SecurityMetricRecorder;
  errorMessage: (error: unknown) => string;
  errorDetail: (error: unknown) => string;
  track: <T>(label: string, work: Promise<T>) => Promise<T>;
}

export interface GatewayEventModule {
  readonly name: string;
  register: (context: GatewayEventContext) => void;
}
