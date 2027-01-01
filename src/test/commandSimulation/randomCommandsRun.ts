import { ApplicationCommandOptionType } from "discord.js";

import { recordsIn } from "../../shared/unknownValues.js";
import type { CommandSimulation, SimulatedCommand, SimulatedRun } from "./commandSimulation.js";
import { pressableComponents } from "./simulatedDiscordApi.js";
import { SIMULATED_IDS } from "./simulatedGuild.js";
import { resolveAttachment, resolveChannel, resolveRole, resolveUser, type OptionDefinition, type ResolvedOptions } from "./optionValues.js";
import { romanianText } from "./romanianWords.js";
import { itemAt } from "../itemAt.js";
import { describeValue } from "../../shared/plainValues.js";
import { requiredText } from "../requiredValues.js";

interface RandomCommandsPlan {
  seed: number;
  actions: number;
  english: boolean;
  allowLogs: boolean;
}

const NEVER_RANDOM = new Set(["set language", "reset-config"]);
const REMEMBERED_IDS = 40;
const REMEMBERED_BUTTONS = 24;
const STORED_ID = /[0-9a-f]{8}-[0-9a-f-]{27}|\b[0-9a-f]{24}\b/g;
const ODD_TEXTS = [
  "dbd", "Dead by Daylight", "witcher 3", "skyrim", "terraria", "marvel", "381210", "", "   ", "@everyone salut", "<@&900000000000000300>", "`cod` **x**", "https://example.com/a", "12", "0", "-5",
  "1e9", "20.5", "9,99", "30s", "10m", "1h", "7d", "999999d", "steam,epic", "gog", "2027-03-01", "2026-02-30", "01/02/2027", "Europe/Bucharest", "Mars/Phobos",
  "žluťoučký kůň", "🎮🎮", "$where", "__proto__", "constructor", "x".repeat(300), "y".repeat(2000), SIMULATED_IDS.channel, SIMULATED_IDS.target, "\n\n", "a|b",
  "[x](https://y.z)", "ban", "youtube subscribe", "{game} {title}", "UCxxxxxxxxxxxxxxxxxxxxxx", "https://www.youtube.com/@proba"
];

export function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
}

export async function runRandomCommands(simulation: CommandSimulation, plan: RandomCommandsPlan): Promise<string[]> {
  const random = seededRandom(plan.seed);
  const pick = <Item>(items: readonly Item[]): Item => itemAt(items, Math.floor(random() * items.length));
  const commands = simulation.commands.filter(command => !NEVER_RANDOM.has(command.path));
  const storedIds: string[] = [];
  const found = new Map<string, string>();
  let buttons: ReturnType<typeof pressableComponents> = [];

  function oddValue(option: OptionDefinition, resolved: ResolvedOptions): string | number | boolean {
    const { guild } = simulation;
    switch (option.type) {
      case ApplicationCommandOptionType.User: return resolveUser(guild, resolved, pick(guild.members).user.id);
      case ApplicationCommandOptionType.Channel: {
        const allowed = guild.channels.filter(channel => option.channelTypes.length === 0 || option.channelTypes.includes(channel.type));
        return resolveChannel(guild, resolved, pick(allowed).id);
      }
      case ApplicationCommandOptionType.Role: return resolveRole(guild, resolved, SIMULATED_IDS.role);
      case ApplicationCommandOptionType.Attachment: return resolveAttachment(resolved);
      case ApplicationCommandOptionType.Boolean: return random() < 0.5;
    }
    if (option.choices.length) return pick(option.choices);
    if (option.type === ApplicationCommandOptionType.String) {
      const text = storedIds.length && random() < 0.3 ? pick(storedIds) : pick(ODD_TEXTS);
      return text.slice(0, option.maxLength).padEnd(option.minLength, "a");
    }
    const low = option.minValue ?? -5;
    const high = option.maxValue ?? 1_000_000;
    return pick([low, high, Math.floor(low + random() * (high - low))]);
  }

  function inspect(action: string, run: SimulatedRun, privately: boolean): void {
    const problems = plan.allowLogs ? [...run.problems] : [...run.problems, ...run.logged];
    const untranslated = plan.english && !privately ? romanianText(run.texts) : undefined;
    if (untranslated) problems.push(`text ramas in romana: ${untranslated}`);
    for (const problem of problems) {
      const kind = `${describeValue(action.split(" {")[0])} ${problem.replace(/\d+/g, "#").slice(0, 90)}`;
      if (!found.has(kind)) found.set(kind, `${action}: ${problem}`);
    }
    for (const { message } of run.activity.messages) storedIds.push(...JSON.stringify([message.content, recordsIn(message.embeds)]).match(STORED_ID) ?? []);
    storedIds.splice(0, storedIds.length - REMEMBERED_IDS);
    buttons = [...buttons, ...pressableComponents(run.activity)].slice(-REMEMBERED_BUTTONS);
  }

  async function runCommand(command: SimulatedCommand): Promise<void> {
    const by = random() < 0.85 ? SIMULATED_IDS.owner : pick(simulation.guild.members).user.id;
    const privately = random() < 0.03;
    const used: Record<string, unknown> = {};
    const run = await simulation.run(command, (option, resolved) => {
      if (!option.required && random() < 0.5) return undefined;
      const value = oddValue(option, resolved);
      used[option.name] = value;
      return value;
    }, { by, privately });
    inspect(`/${command.path} ${JSON.stringify(used).slice(0, 300)}`, run, privately);
  }

  async function pressButton(): Promise<void> {
    const { component, shownIn } = pick(buttons);
    const by = random() < 0.8 ? SIMULATED_IDS.owner : pick(simulation.guild.members).user.id;
    inspect(`butonul ${requiredText(component.custom_id)}`, await simulation.press(component, shownIn, { by }), false);
  }

  for (let action = 0; action < plan.actions; action += 1) {
    if (buttons.length && random() < 0.35) await pressButton();
    else await runCommand(pick(commands));
    if (random() < 0.01) {
      const checks = await simulation.runPeriodicChecks();
      for (const problem of plan.allowLogs ? checks.problems : [...checks.problems, ...checks.logged]) found.set(`periodic ${problem.slice(0, 90)}`, `verificarile periodice: ${problem}`);
    }
  }
  return [...found.values()];
}
