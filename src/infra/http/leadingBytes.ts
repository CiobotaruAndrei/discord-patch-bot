"use strict";

import { Readable } from "node:stream";
import { textFrom } from "../../shared/plainValues.js";

export function discardBody(body: unknown): void {
  if (body instanceof Readable) body.destroy();
}

export function readLeadingBytes(body: unknown, limit: number, timeoutMs: number): Promise<Buffer> {
  if (!(body instanceof Readable)) return Promise.reject(new Error("raspunsul nu poate fi citit pe bucati"));
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let received = 0;
    let settled = false;

    const settle = (finish: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      finish();
      body.destroy();
    };
    const timer = setTimeout(() => settle(() => reject(new Error(`citirea raspunsului a depasit ${timeoutMs}ms`))), timeoutMs);
    const complete = (): void => settle(() => resolve(Buffer.concat(chunks, received)));

    body.on("error", (error: Error) => settle(() => reject(error)));
    body.on("close", () => settle(() => reject(new Error("conexiunea s-a inchis inainte de finalul raspunsului"))));
    body.on("end", complete);
    body.on("data", (chunk: unknown) => {
      if (settled) return;
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(textFrom(chunk));
      const kept = bytes.subarray(0, limit - received);
      chunks.push(kept);
      received += kept.length;
      if (received >= limit) complete();
    });
  });
}
