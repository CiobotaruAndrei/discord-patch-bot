import fs from "node:fs";
import path from "node:path";
import { recordOf } from "../shared/unknownValues.js";

export function readJsonFile(filePath: string): unknown {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

export function scriptsIn(parsed: unknown): Record<string, string> {
  const scripts: Record<string, string> = {};
  for (const [name, value] of Object.entries(recordOf(recordOf(parsed).scripts))) {
    if (typeof value === "string") scripts[name] = value;
  }
  return scripts;
}

export function packageScripts(packageDir: string = process.cwd()): Record<string, string> {
  return scriptsIn(readJsonFile(path.join(packageDir, "package.json")));
}
