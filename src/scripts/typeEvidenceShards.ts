import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

import { isRecord, listOf, numberOrNull, recordOf } from "../shared/unknownValues.js";
import { analyzeTypeEvidence, emptyEvidence } from "./typeEvidenceAnalysis.js";

import type { AnalysisShard, TypeEvidence, TypeFinding } from "./typeEvidenceAnalysis.js";

const SHARDS = 3;
const FINDING_CATEGORIES = ["declarations", "expressions", "assertions", "predicates", "indexLosses", "nonNull", "writes", "directives"] as const;

function decodeFinding(value: unknown): TypeFinding {
  const { file, line, subject, detail } = recordOf(value);
  if (typeof file !== "string" || typeof line !== "number" || typeof subject !== "string" || typeof detail !== "string") {
    throw new Error("O felie a analizei de tipuri a trimis o constatare fara forma asteptata");
  }
  return { file, line, subject, detail };
}

export function decodeEvidence(value: unknown): TypeEvidence {
  if (!isRecord(value)) throw new Error("O felie a analizei de tipuri nu a trimis niciun rezultat");
  const evidence = emptyEvidence();
  const files = numberOrNull(value.files);
  const discovered = numberOrNull(value.discovered);
  if (files === null || discovered === null) throw new Error("O felie a analizei de tipuri nu spune cate fisiere a citit");
  evidence.files = files;
  evidence.discovered = discovered;
  for (const category of FINDING_CATEGORIES) {
    if (!Array.isArray(value[category])) throw new Error(`O felie a analizei de tipuri nu a trimis categoria ${category}`);
    evidence[category] = listOf(value[category]).map(decodeFinding);
  }
  return evidence;
}

export function mergeEvidence(parts: readonly TypeEvidence[]): TypeEvidence {
  const merged = emptyEvidence();
  merged.discovered = Math.max(0, ...parts.map(part => part.discovered));
  for (const part of parts) {
    merged.files += part.files;
    for (const category of FINDING_CATEGORIES) merged[category].push(...part[category]);
  }
  if (merged.files !== merged.discovered) {
    throw new Error(`Analiza de tipuri a citit ${merged.files} fisiere din ${merged.discovered}; o felie s-a pierdut sau s-a repetat`);
  }
  for (const category of FINDING_CATEGORIES) {
    merged[category].sort((left, right) => (left.file === right.file ? left.line - right.line : left.file < right.file ? -1 : 1));
  }
  return merged;
}

function analyzeShard(root: string, shard: AnalysisShard): Promise<TypeEvidence> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { root, ...shard } });
    let evidence: TypeEvidence | null = null;
    worker.once("message", (value: unknown) => {
      try {
        evidence = decodeEvidence(value);
      } catch (error: unknown) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
    worker.once("error", reject);
    worker.once("exit", code => {
      if (evidence && code === 0) resolve(evidence);
      else reject(new Error(`Felia ${shard.index + 1}/${shard.count} a analizei de tipuri s-a oprit cu codul ${code}, fara rezultat`));
    });
  });
}

export async function analyzeTypeEvidenceInParallel(root: string, count = SHARDS): Promise<TypeEvidence> {
  return mergeEvidence(await Promise.all(Array.from({ length: count }, (_, index) => analyzeShard(path.resolve(root), { index, count }))));
}

if (!isMainThread && parentPort) {
  const { root, index, count } = recordOf(workerData);
  if (typeof root === "string" && typeof index === "number" && typeof count === "number") {
    parentPort.postMessage(analyzeTypeEvidence(root, "tsconfig.json", { index, count }));
  }
}
