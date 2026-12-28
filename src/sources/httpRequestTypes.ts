"use strict";

export interface HttpRequestOptions {
  timeout?: number;
  headers?: Record<string, string>;
  data?: unknown;
  responseType?: "arraybuffer" | "json" | "text";
  largeBody?: boolean;
  maxContentLength?: number;
  maxBodyLength?: number;
  leadingBytesOnly?: number;
  signal?: AbortSignal;
  acceptNotModified?: boolean;
  [key: string]: unknown;
}
