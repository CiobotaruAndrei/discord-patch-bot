"use strict";

import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { createNativeInspectorClient } from "./nativeInspectorProcess.js";
import {
  decideIsolation,
  findInspectorBinary,
  inspectorBinaryCandidates,
  readIsolationSetting,
  readProcessCount
} from "./nativeInspectorRouting.js";
import type { IsolationSetting } from "./nativeInspectorRouting.js";
import type { InspectorMetricRecorder } from "../../shared/metricRecorderPorts.js";
import type { InspectionLimits, InspectionReport } from "./passiveArchiveInspection.js";

export interface IsolatedInspectorClient {
  inspect(
    content: Buffer,
    filename: string,
    mime: string,
    mode: string,
    limits: InspectionLimits
  ): Promise<{ report: InspectionReport | null; sandboxed: boolean; failure: string }>;
  stop(): void;
}

interface IsolatedInspectionDeps {
  setting: IsolationSetting;
  platform: string;
  production: boolean;
  binaryPath: string | null;
  processCount: number;
  createClient(binaryPath: string): IsolatedInspectorClient;
  logger?: LoggerFunction;
}

export interface IsolatedInspectionRouter {
  isolated: boolean;
  reason: string;
  inspect(
    content: Buffer,
    filename: string,
    mime: string,
    mode: string,
    limits: InspectionLimits
  ): Promise<InspectionReport | null>;
  stop(): void;
}

export function createIsolatedInspectionRouter(deps: IsolatedInspectionDeps): IsolatedInspectionRouter {
  const decision = decideIsolation({
    setting: deps.setting,
    platform: deps.platform,
    production: deps.production,
    binaryPath: deps.binaryPath
  });
  const binaryPath = deps.binaryPath;
  const clients: IsolatedInspectorClient[] = [];
  const idle: IsolatedInspectorClient[] = [];
  const waiting: Array<(client: IsolatedInspectorClient | null) => void> = [];
  let stopped = false;

  function acquire(): Promise<IsolatedInspectorClient | null> {
    if (stopped) return Promise.resolve(null);
    const free = idle.pop();
    if (free) return Promise.resolve(free);
    if (binaryPath && clients.length < deps.processCount) {
      const created = deps.createClient(binaryPath);
      clients.push(created);
      return Promise.resolve(created);
    }
    return new Promise(resolve => { waiting.push(resolve); });
  }

  function release(client: IsolatedInspectorClient): void {
    if (stopped) return;
    const next = waiting.shift();
    if (next) next(client);
    else idle.push(client);
  }

  async function inspect(
    content: Buffer,
    filename: string,
    mime: string,
    mode: string,
    limits: InspectionLimits
  ): Promise<InspectionReport | null> {
    if (!decision.isolated || stopped) return null;
    const client = await acquire();
    if (!client) return null;
    let outcome: { report: InspectionReport | null; failure: string };
    try {
      outcome = await client.inspect(content, filename, mime, mode, limits);
    } catch (error) {
      release(client);
      deps.logger?.("WARN", "NATIVE-INSPECTOR", "Procesul izolat a aruncat; inspectia cade pe parserul TypeScript", error);
      return null;
    }
    release(client);
    if (outcome.report) return outcome.report;
    deps.logger?.(
      "WARN",
      "NATIVE-INSPECTOR",
      "Procesul izolat nu a produs verdict; inspectia cade pe parserul TypeScript, nu pe addon-ul in-proces",
      outcome.failure
    );
    return null;
  }

  function stop(): void {
    stopped = true;
    for (const resolve of waiting.splice(0)) resolve(null);
    for (const client of clients) client.stop();
    clients.length = 0;
    idle.length = 0;
  }

  return { isolated: decision.isolated, reason: decision.reason, inspect, stop };
}

type IsolationEnv = Pick<RuntimeEnv, "NATIVE_INSPECTOR_BINARY" | "NATIVE_INSPECTOR_ISOLATION" | "NATIVE_INSPECTOR_PROCESSES" | "isProd">;

export function createIsolatedInspectionFromEnvironment(options: { env: IsolationEnv; metrics?: InspectorMetricRecorder; logger?: LoggerFunction }): IsolatedInspectionRouter {
  const binaryPath = findInspectorBinary(
    inspectorBinaryCandidates(import.meta.url, options.env.NATIVE_INSPECTOR_BINARY)
  );
  return createIsolatedInspectionRouter({
    setting: readIsolationSetting(options.env.NATIVE_INSPECTOR_ISOLATION),
    platform: process.platform,
    production: options.env.isProd,
    binaryPath,
    processCount: readProcessCount(options.env.NATIVE_INSPECTOR_PROCESSES),
    createClient: path => createNativeInspectorClient({ binaryPath: path, metrics: options.metrics, logger: options.logger }),
    logger: options.logger
  });
}
