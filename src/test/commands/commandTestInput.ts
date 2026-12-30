import mongoose from "mongoose";

const WITHOUT_DATABASE_WAIT_MS = 20;

mongoose.set("bufferTimeoutMS", WITHOUT_DATABASE_WAIT_MS);
process.env.MONGO_URI ||= "mongodb://localhost:27017/discord-patch-bot-test";
process.env.DISCORD_TOKEN ||= "test_discord_token";
process.env.DISCORD_CLIENT_ID ||= "test_discord_client_id";
process.env.METRICS_PUBLIC ||= "true";

const { commandRuntimeInput } = await import("../../app/runtimeComposition.js");

function commandInputWith(overrides: Partial<Pick<typeof commandRuntimeInput.mongo, "getGuildSettings" | "guildLanguages">>): typeof commandRuntimeInput {
  return { ...commandRuntimeInput, mongo: { ...commandRuntimeInput.mongo, ...overrides } };
}

export { commandInputWith, commandRuntimeInput };
