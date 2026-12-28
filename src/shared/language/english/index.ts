import notifications from "./notifications.json" with { type: "json" };

export const ENGLISH_TEXTS: Readonly<Record<string, string>> = { ...notifications };
