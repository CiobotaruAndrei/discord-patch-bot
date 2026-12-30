import type { ObserveSource } from "../../sources/sourceActivity.js";

export const unobservedSource: ObserveSource = (_source, request) => request();
