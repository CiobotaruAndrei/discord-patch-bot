import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { isOneOf, jsonRecord, recordOf } from "../shared/unknownValues.js";
import { analyzeTypeEvidenceInParallel } from "./typeEvidenceShards.js";

import { FINDING_CATEGORIES, type FindingCategory, type TypeEvidence, type TypeFinding } from "./typeEvidenceAnalysis.js";

const RATCHET_CATEGORIES = ["assertions", "predicates", "indexLosses", "nonNull", "writes"] as const;

const FORBIDDEN_CATEGORIES = FINDING_CATEGORIES.filter(category => !isOneOf(RATCHET_CATEGORIES, category));

type RatchetCategory = typeof RATCHET_CATEGORIES[number];
type FileCounts = Record<string, number>;
type EvidenceCeilings = Record<RatchetCategory, FileCounts>;

const LABELS: Record<FindingCategory, string> = {
  declarations: "declaratie cu any ascuns",
  expressions: "valoare any folosita fara validare",
  directives: "directiva care opreste verificarea tipurilor",
  hiddenText: "valoare care poate lipsi sau fara forma cunoscuta, transformata direct in text sau numar",
  lostPromises: "operatie pornita fara ca eroarea ei sa fie prinsa",
  lostOptions: "camp optional care se pierde pe drum",
  unknownMatches: "id necunoscut comparat cu alt id necunoscut",
  shownCodes: "cod intern pus direct intr-un mesaj",
  assertions: "conversie `as X` nedovedita",
  predicates: "functie `x is T` nedovedita de compilator",
  indexLosses: "Record<string, unknown> dat drept tip cu campuri optionale",
  nonNull: "afirmatie `!`",
  writes: "scriere pe care compilatorul nu o poate verifica"
};

function countByFile(findings: readonly TypeFinding[]): FileCounts {
  const counts = new Map<string, number>();
  for (const finding of findings) counts.set(finding.file, (counts.get(finding.file) ?? 0) + 1);
  return Object.fromEntries([...counts].sort(([left], [right]) => left < right ? -1 : 1));
}

function perCategory(read: (category: RatchetCategory) => FileCounts): EvidenceCeilings {
  return {
    assertions: read("assertions"),
    predicates: read("predicates"),
    indexLosses: read("indexLosses"),
    nonNull: read("nonNull"),
    writes: read("writes")
  };
}

export function measureCeilings(evidence: TypeEvidence): EvidenceCeilings {
  return perCategory(category => countByFile(evidence[category]));
}

export function parseCeilings(text: string): EvidenceCeilings {
  const stored = jsonRecord(text);
  return perCategory(category => Object.fromEntries(
    Object.entries(recordOf(stored[category])).map(([file, count]) => {
      if (typeof count !== "number" || !Number.isInteger(count) || count < 1) throw new Error(`Plafon invalid pentru ${category} in ${file}`);
      return [file, count];
    })
  ));
}

function totalOf(counts: FileCounts): number {
  return Object.values(counts).reduce((sum, count) => sum + count, 0);
}

export function evaluateEvidence(evidence: TypeEvidence, ceilings: EvidenceCeilings): string[] {
  const problems = FORBIDDEN_CATEGORIES.flatMap(category =>
    evidence[category].map(finding => `${finding.file}:${finding.line}  [${LABELS[category]}]  ${finding.subject}  (${finding.detail})`));
  const current = measureCeilings(evidence);
  for (const category of RATCHET_CATEGORIES) {
    const files = new Set([...Object.keys(current[category]), ...Object.keys(ceilings[category])]);
    for (const file of files) {
      const count = current[category][file] ?? 0;
      const ceiling = ceilings[category][file] ?? 0;
      if (count > ceiling) {
        problems.push(`${file}  [${LABELS[category]}]  ${count}, plafon ${ceiling}:`);
        for (const finding of evidence[category].filter(entry => entry.file === file)) {
          problems.push(`    ${finding.file}:${finding.line}  ${finding.subject}  (${finding.detail})`);
        }
      } else if (count < ceiling) {
        problems.push(`${file}  [${LABELS[category]}]  ${count}, sub plafonul ${ceiling}: ruleaza npm run types:baseline ca plafonul sa coboare`);
      }
    }
  }
  return problems;
}

export function lowerCeilings(current: EvidenceCeilings, previous: EvidenceCeilings): EvidenceCeilings {
  for (const category of RATCHET_CATEGORIES) {
    const before = totalOf(previous[category]);
    const now = totalOf(current[category]);
    if (now > before) throw new Error(`Plafonul pentru ${LABELS[category]} poate doar sa scada: ${before} -> ${now}`);
  }
  return current;
}

async function run(update: boolean): Promise<void> {
  const root = process.cwd();
  const baselinePath = path.join(root, "scripts", "type-evidence-baseline.json");
  const ceilings = parseCeilings(fs.readFileSync(baselinePath, "utf8"));
  const evidence = await analyzeTypeEvidenceInParallel(root);
  if (update) {
    const lowered = lowerCeilings(measureCeilings(evidence), ceilings);
    fs.writeFileSync(baselinePath, `${JSON.stringify(lowered, null, 2)}\n`);
    console.log(`Plafoane scrise: ${RATCHET_CATEGORIES.map(category => `${category} ${totalOf(lowered[category])}`).join(", ")}`);
    return;
  }
  const problems = evaluateEvidence(evidence, ceilings);
  if (problems.length > 0) {
    console.error("Tipuri fara dovada (regula 2): valideaza valoarea cu shared/unknownValues.ts sau cu un decodor propriu, nu cu o conversie.");
    for (const problem of problems) console.error(problem.startsWith("    ") ? problem : `- ${problem}`);
    process.exit(1);
  }
  console.log(`Dovezi de tip OK: ${evidence.files} fisiere, 0 any ascuns; plafoane ${RATCHET_CATEGORIES.map(category => `${category} ${totalOf(ceilings[category])}`).join(", ")}`);
}

if (process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url) await run(process.argv.includes("--update"));
