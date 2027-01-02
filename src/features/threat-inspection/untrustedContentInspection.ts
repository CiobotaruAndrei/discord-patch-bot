import { callNativeAsync } from "../../native/nativeCalls.js";
import { recordNativeFallback } from "../../native/nativeFallbackMetrics.js";
import type { NativeInspectionReport } from "../../native/nativeAddon.js";
import type { CoverageGapRecorder } from "../../shared/metricRecorderPorts.js";
import { resolveLimits } from "./archiveInspectionBudget.js";
import type { IsolatedInspectionRouter } from "./isolatedInspection.js";
import { inspectUntrustedContentFallback, type InspectionLimits, type InspectionMode, type InspectionReport } from "./passiveArchiveInspection.js";

interface UntrustedContentInspectionDeps {
  isolated: IsolatedInspectionRouter | null;
  coverageGaps: CoverageGapRecorder;
}

export type InspectContent = (
  buffer: Buffer,
  filename: string,
  mime: string,
  mode?: InspectionMode,
  limits?: Partial<InspectionLimits>
) => Promise<InspectionReport>;

export interface UntrustedContentInspection {
  inspect: InspectContent;
  stop: () => void;
}

function readInspectionReport(report: NativeInspectionReport): InspectionReport | null {
  if (report.status !== "inspected" && report.status !== "uncertain") return null;
  return {
    status: report.status,
    indicators: Array.isArray(report.indicators) ? report.indicators.map(indicator => String(indicator)) : [],
    reason: String(report.reason || ""),
    entriesInspected: Number(report.entriesInspected) || 0,
    expandedBytes: Number(report.expandedBytes) || 0,
    elapsedMs: Number(report.elapsedMs) || 0,
    uninspectableFormat: typeof report.uninspectableFormat === "string" ? report.uninspectableFormat : undefined,
    analysisBlindSpots: Array.isArray(report.analysisBlindSpots) ? report.analysisBlindSpots.map(spot => String(spot)) : undefined
  };
}

export function createUntrustedContentInspection({ isolated, coverageGaps }: UntrustedContentInspectionDeps): UntrustedContentInspection {
  function withCoverageGaps(report: InspectionReport): InspectionReport {
    if (typeof report.uninspectableFormat === "string") coverageGaps.uninspectableFormat(report.uninspectableFormat);
    for (const spot of report.analysisBlindSpots ?? []) coverageGaps.analysisBlindSpot(String(spot));
    return report;
  }

  async function inspect(
    buffer: Buffer,
    filename: string,
    mime: string,
    mode: InspectionMode = "auto",
    limits: Partial<InspectionLimits> = {}
  ): Promise<InspectionReport> {
    if (isolated?.isolated) {
      const report = await isolated.inspect(buffer, String(filename || ""), String(mime || ""), mode, resolveLimits(limits));
      if (report) return withCoverageGaps(report);
      recordNativeFallback("inspectUntrustedContent", new Error("procesul izolat nu a produs verdict"));
      return inspectUntrustedContentFallback(buffer, filename, mime, mode, limits);
    }
    const report = await callNativeAsync("inspectUntrustedContent", addon => addon.inspectUntrustedContent?.({
      bytes: buffer,
      filename: String(filename || ""),
      mime: String(mime || ""),
      mode,
      maxDepth: limits.maxDepth ?? 0,
      maxEntries: limits.maxEntries ?? 0,
      maxExpandedBytes: limits.maxExpandedBytes ?? 0,
      maxCompressionRatio: limits.maxCompressionRatio ?? 0,
      timeoutMs: limits.timeoutMs ?? 0
    }), readInspectionReport);
    if (report) return withCoverageGaps(report);
    return inspectUntrustedContentFallback(buffer, filename, mime, mode, limits);
  }

  return { inspect, stop: () => isolated?.stop() };
}
