import { mock } from "node:test";
import mongoose from "mongoose";

import type { CommandSimulation, SimulatedCommand, SimulatedRun } from "./commandSimulation.js";
import { preparedFirst } from "./everyCommandRun.js";
import { everydayValue } from "./optionValues.js";
import { SIMULATED_IDS } from "./simulatedGuild.js";
import { pressableComponents } from "./simulatedDiscordApi.js";
import { requiredText } from "../requiredValues.js";

const CURSOR_READS = ["find", "aggregate"] as const;
const DATABASE_OPERATIONS = [
  ...CURSOR_READS, "findOne", "countDocuments", "distinct", "updateOne", "updateMany", "findOneAndUpdate", "findOneAndDelete",
  "findOneAndReplace", "replaceOne", "deleteMany", "deleteOne", "insertOne", "insertMany", "bulkWrite"
] as const;
const SENT_BY_INTERACTION = /^\/(?:interactions|webhooks)\//;
const CHANGING_PARTS = /[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-f]{24}|\d+/g;
const COMMAND_WITHOUT_DATA = "ping";
const COMMAND_HISTORY = "guildAuditLogs.insertOne";
const REFUSED = 13;
const APPEAL_BUTTON = "moderation-appeal:open";
const ASKED_BY_MEMBERS: ReadonlySet<string> = new Set(["contest", "ad request"]);
const NOT_FOR_THIS_REQUEST: ReadonlySet<string> = new Set(["permission-request.amount", "permission-request.bot"]);

type Documents = readonly mongoose.mongo.BSON.Document[];

interface Action {
  name: string;
  run: () => Promise<SimulatedRun>;
}

interface Observation {
  recording: boolean;
  used: Set<string>;
  failing: string | null;
  failed: boolean;
}

function interceptDatabase(observation: Observation): void {
  for (const name of DATABASE_OPERATIONS) {
    const original: unknown = Reflect.get(mongoose.mongo.Collection.prototype, name);
    if (typeof original !== "function") throw new Error(`Operatia Mongo ${name} nu exista.`);
    mock.method(mongoose.mongo.Collection.prototype, name, function intercepted(this: mongoose.mongo.Collection, ...args: unknown[]): unknown {
      if (!observation.recording) return Reflect.apply(original, this, args);
      const operation = `${this.collectionName}.${name}`;
      observation.used.add(operation);
      if (observation.failing !== operation) return Reflect.apply(original, this, args);
      const refuse = async (): Promise<never> => {
        observation.failed = true;
        throw new mongoose.mongo.MongoServerError({ message: "operatie refuzata de proba", code: REFUSED });
      };
      if (!CURSOR_READS.some(read => read === name)) return refuse();
      const cursor: unknown = Reflect.apply(original, this, args);
      if (cursor instanceof mongoose.mongo.FindCursor || cursor instanceof mongoose.mongo.AggregationCursor) mock.method(cursor, "toArray", refuse);
      return cursor;
    });
  }
}

function interceptDiscord(simulation: CommandSimulation, observation: Observation): void {
  simulation.failRequests(path => {
    if (!observation.recording || SENT_BY_INTERACTION.test(path)) return null;
    const request = path.replace(CHANGING_PARTS, "#");
    observation.used.add(request);
    if (observation.failing !== request) return null;
    observation.failed = true;
    return { status: 403, code: 50013, message: "Missing Permissions" };
  });
}

async function readDatabase(): Promise<ReadonlyMap<string, Documents>> {
  const names = Object.values(mongoose.connection.collections).map(({ collectionName }) => collectionName);
  return new Map(await Promise.all(names.map(async name => [name, await mongoose.connection.collection(name).find().toArray()] as const)));
}

async function restoreDatabase(saved: ReadonlyMap<string, Documents>): Promise<void> {
  await Promise.all(Array.from(saved, async ([name, documents]) => {
    const collection = mongoose.connection.collection(name);
    await collection.deleteMany({});
    if (documents.length > 0) await collection.insertMany([...documents]);
  }));
}

function buttonName(id: string): string {
  return id.includes(":") ? id.split(":").slice(0, 2).join(":") : id.replace(/_[0-9a-f]{16}$/, "");
}

function answerOf(run: SimulatedRun): string {
  return run.replies.join("\n").replace(CHANGING_PARTS, "#");
}

export async function findHiddenFailures(simulation: CommandSimulation): Promise<string[]> {
  const observation: Observation = { recording: false, used: new Set(), failing: null, failed: false };
  interceptDatabase(observation);
  interceptDiscord(simulation, observation);

  async function answer(action: Action, saved: ReadonlyMap<string, Documents>, failing: string | null = null): Promise<SimulatedRun> {
    await restoreDatabase(saved);
    simulation.forgetCachedSettings();
    observation.used = new Set();
    observation.failing = failing;
    observation.failed = false;
    observation.recording = true;
    const run = await action.run();
    observation.recording = false;
    return run;
  }

  const commandAction = (command: SimulatedCommand): Action => ({
    name: `/${command.path}`,
    run: () => simulation.run(command, (option, resolved) => NOT_FOR_THIS_REQUEST.has(`${command.path}.${option.name}`) ? undefined : everydayValue(command.path, option, simulation.guild, resolved), ASKED_BY_MEMBERS.has(command.path) ? { by: SIMULATED_IDS.target } : {})
  });
  const buttonActions = (command: string, run: SimulatedRun): Action[] => pressableComponents(run.activity).map(({ component, shownIn }) => ({
    name: `${command} -> ${buttonName(requiredText(component.custom_id))}`,
    run: () => simulation.press(component, shownIn, requiredText(component.custom_id).startsWith(APPEAL_BUTTON) ? { by: SIMULATED_IDS.target, privately: true } : {})
  }));
  const unfinished = (run: SimulatedRun): boolean => run.failure !== null || run.refusal !== null;
  const withoutData = simulation.commands.find(command => command.path === COMMAND_WITHOUT_DATA);
  if (!withoutData) throw new Error(`Comanda ${COMMAND_WITHOUT_DATA} nu exista.`);
  await answer(commandAction(withoutData), await readDatabase());
  const usedByEveryCommand = new Set([...observation.used, COMMAND_HISTORY]);

  const hidden: string[] = [];
  async function examine(action: Action): Promise<SimulatedRun> {
    const saved = await readDatabase();
    const usual = await answer(action, saved);
    const operations = [...observation.used].filter(operation => !usedByEveryCommand.has(operation));
    if (unfinished(usual) || operations.length === 0) return usual;
    for (const operation of operations) {
      const run = await answer(action, saved, operation);
      if (observation.failed && !unfinished(run) && answerOf(run) === answerOf(usual)) hidden.push(`${action.name}: ${operation}`);
    }
    return answer(action, saved);
  }

  async function examineWithButtons(command: string, action: Action, examined: Set<string>): Promise<void> {
    examined.add(action.name);
    const run = await examine(action);
    const saved = await readDatabase();
    for (const button of buttonActions(command, run)) {
      if (examined.has(button.name)) continue;
      await restoreDatabase(saved);
      await examineWithButtons(command, button, examined);
    }
  }

  for (const command of preparedFirst(simulation.commands)) {
    const action = commandAction(command);
    await examineWithButtons(action.name, action, new Set());
  }
  simulation.failRequests(null);
  return hidden;
}
