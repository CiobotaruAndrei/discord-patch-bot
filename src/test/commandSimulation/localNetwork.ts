import dns from "node:dns";
import { once } from "node:events";
import http from "node:http";
import net from "node:net";
import { mock } from "node:test";

import { recordOf } from "../../shared/unknownValues.js";
import { callNow } from "../callNow.js";
import { requiredNumber } from "../requiredValues.js";

const IMAGE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

export interface SimulatedAttachment {
  url: string;
  close: () => void;
}

export async function startSimulatedAttachment(): Promise<SimulatedAttachment> {
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { "content-type": "image/png", "content-length": IMAGE.length, connection: "close" });
    response.end(IMAGE);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  server.unref();
  return {
    url: `http://127.0.0.1:${requiredNumber(recordOf(server.address()).port)}/p.png`,
    close: () => { server.close(); }
  };
}

export function refuseInternet(localHosts: readonly string[], report: (problem: string) => void): void {
  const lookup = dns.lookup;
  mock.method(dns, "lookup", (hostname: string, ...rest: unknown[]) => {
    if (net.isIP(hostname) || hostname === "localhost" || localHosts.includes(hostname)) {
      callNow({ lookup }, "lookup", hostname, ...rest);
      return;
    }
    const error = new Error(`simularea a cerut ${hostname} de pe internet`);
    report(`ERROR NETWORK: ${error.message}`);
    const answer = rest.at(-1);
    if (typeof answer === "function") setImmediate(() => { callNow({ answer }, "answer", error); });
  });
}
