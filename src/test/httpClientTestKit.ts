import type { LookupFunction } from "node:net";
import attachHttpClient from "../infra/http/client.js";
import { moduleContext } from "./moduleContextStub.js";

export type HttpClientDeps = Parameters<typeof attachHttpClient.buildFrom>[0];

export function stubHttpClientDeps(stub: Record<string, unknown>): HttpClientDeps & Record<string, unknown> {
  return moduleContext<HttpClientDeps>(stub);
}

export const fakeDnsLookup: LookupFunction = (hostname, options, cb) => {
  const address = hostname === "private.example" ? "127.0.0.1" : "93.184.216.34";
  if (options.all) cb(null, [{ address, family: 4 }]);
  else cb(null, address, 4);
};
