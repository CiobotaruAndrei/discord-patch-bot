"use strict";

import { isRecord, recordOf } from "../../shared/unknownValues.js";
import type { HttpRequestOptions } from "../../sources/httpRequestTypes.js";

export interface ProxyClientDeps {
  proxyTemplates: readonly string[];
  httpReq(method: string, url: string, options?: HttpRequestOptions): Promise<{ data: unknown }>;
  assertSafeTarget(rawUrl: string, label: string): Promise<string>;
}

export function createProxyClient({ proxyTemplates, httpReq, assertSafeTarget }: ProxyClientDeps) {
  async function fetchWithProxy(targetUrl: string, options: HttpRequestOptions = {}): Promise<string> {
    const safeTargetUrl = await assertSafeTarget(targetUrl, "Proxy target URL");
    if (!proxyTemplates.length) {
      throw new Error("Proxy fallback neconfigurat. Seteaza PROXY_URLS pentru aceasta sursa.");
    }
    let lastErr: unknown;
    for (const template of proxyTemplates) {
      const proxyUrl = template.replace("{url}", encodeURIComponent(safeTargetUrl));
      try {
        const res = await httpReq("GET", proxyUrl, options);
        if (template.includes("allorigins")) {
          return String(recordOf(res.data).contents || "");
        }
        return typeof res.data === "string" ? res.data : JSON.stringify(res.data);
      } catch (err) { lastErr = err; }
    }
    const lastMessage = isRecord(lastErr) && "message" in lastErr ? String(lastErr.message) : String(lastErr);
    throw new Error(`Proxy fallback epuizat: ${lastMessage}`);
  }

  return { fetchWithProxy };
}
