import dns from "node:dns";
import { mock } from "node:test";

import axios, { AxiosError, getAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";

import { systemTime } from "../../shared/clock.js";
import { readRecording, requestKey, usefulBody, type RecordedResponse, type Recording } from "./recordedResponses.js";

const PUBLIC_ADDRESS = "93.184.215.14";
const NOT_RECORDED: RecordedResponse = { status: 404, contentType: "text/plain", body: "" };

function keyOf(config: InternalAxiosRequestConfig): string {
  return requestKey(config.method, axios.getUri({ url: config.url, params: config.params }));
}

function answer(config: InternalAxiosRequestConfig, { status, contentType, body }: RecordedResponse): AxiosResponse {
  const data = typeof body === "string" ? body : JSON.stringify(body);
  const response: AxiosResponse = { data, status, statusText: String(status), headers: { "content-type": contentType }, config };
  if (config.validateStatus?.(status) ?? true) return response;
  throw new AxiosError(`Request failed with status code ${status}`, AxiosError.ERR_BAD_REQUEST, config, null, response);
}

export function answerFromRecording(recording: Recording = readRecording()): { unknownRequests: string[] } {
  const unknownRequests: string[] = [];
  const startedAt = performance.now();
  const recordedAt = Date.parse(recording.recordedAt);
  mock.method(systemTime, "read", () => recordedAt + Math.floor(performance.now() - startedAt));
  mock.method(dns, "lookup", (_host: string, _options: unknown, done: (error: null, address: dns.LookupAddress[]) => void) => {
    setImmediate(done, null, [{ address: PUBLIC_ADDRESS, family: 4 }]);
  });
  axios.defaults.adapter = async config => {
    const recorded = recording.responses[keyOf(config)];
    if (!recorded) unknownRequests.push(keyOf(config));
    return answer(config, recorded ?? NOT_RECORDED);
  };
  return { unknownRequests };
}

export function recordNetwork(): Map<string, RecordedResponse> {
  const responses = new Map<string, RecordedResponse>();
  const network = getAdapter(["http"]);
  const keep = (config: InternalAxiosRequestConfig, response: AxiosResponse): void => {
    const contentType = String(response.headers["content-type"] ?? "");
    const body = response.status < 300 && typeof response.data === "string" ? usefulBody(contentType, response.data) : "";
    responses.set(keyOf(config), { status: response.status, contentType, body });
  };
  axios.defaults.adapter = async config => {
    try {
      const response = await network(config);
      keep(config, response);
      return response;
    } catch (error: unknown) {
      if (axios.isAxiosError(error) && error.response) keep(config, error.response);
      throw error;
    }
  };
  return responses;
}
