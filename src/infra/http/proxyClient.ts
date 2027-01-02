"use strict";

import { recordOf } from "../../shared/unknownValues.js";
import type { HttpRequestOptions } from "../../sources/httpRequestTypes.js";
import { textFrom } from "../../shared/plainValues.js";
import { errorMessage } from "../../shared/errors.js";

interface ProxyClientDeps {
  proxyTemplates: readonly string[];
  httpReq: (method: string, url: string, options?: HttpRequestOptions) => Promise<{ data: unknown }>;
  assertSafeTarget: (rawUrl: string, label: string) => Promise<string>;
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
          return textFrom(recordOf(res.data).contents);
        }
        return typeof res.data === "string" ? res.data : JSON.stringify(res.data);
      } catch (err) { lastErr = err; }
    }
    const lastMessage = errorMessage(lastErr);
    throw new Error(`Proxy fallback epuizat: ${lastMessage}`);
  }

  return { fetchWithProxy };
}
