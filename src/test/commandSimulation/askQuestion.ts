import type { CommandSimulation } from "./commandSimulation.js";
import { wrongAnswer, type LiveQuestion } from "./liveAnswers.js";
import { everydayValue } from "./optionValues.js";

export async function askQuestion(simulation: CommandSimulation, question: LiveQuestion): Promise<string | null> {
  const command = simulation.commands.find(candidate => candidate.path === question.command);
  if (!command) return "comanda nu exista";
  const run = await simulation.run(command, (option, resolved) =>
    question.options?.[option.name] ?? (option.required ? everydayValue(command.path, option, simulation.guild, resolved) : undefined));
  return wrongAnswer(question, run);
}
