import { currentLanguage } from "./botLanguage.js";
import scannerTexts from "./english/scanner.json" with { type: "json" };

interface ScannerTemplate {
  parts: readonly string[];
  literalLength: number;
  english: string;
}

const EXACT_TEXTS = new Map<string, string>();
const TEMPLATES: ScannerTemplate[] = [];

for (const [romanian, english] of Object.entries(scannerTexts)) {
  const parts = romanian.split(/\{\d+\}/);
  if (parts.length === 1) EXACT_TEXTS.set(romanian, english);
  else TEMPLATES.push({ parts, literalLength: parts.join("").length, english });
}
TEMPLATES.sort((left, right) => right.literalLength - left.literalLength);

function capturedValues(text: string, parts: readonly string[]): string[] | null {
  const first = parts[0] ?? "";
  const last = parts.at(-1) ?? "";
  if (!text.startsWith(first)) return null;
  const values: string[] = [];
  let position = first.length;
  for (const part of parts.slice(1, -1)) {
    const next = text.indexOf(part, position);
    if (next < 0) return null;
    values.push(text.slice(position, next));
    position = next + part.length;
  }
  const end = text.length - last.length;
  if (end < position || !text.endsWith(last)) return null;
  values.push(text.slice(position, end));
  return values.every(value => value.length > 0) ? values : null;
}

function englishScannerText(text: string): string {
  const exact = EXACT_TEXTS.get(text);
  if (exact !== undefined) return exact;
  for (const template of TEMPLATES) {
    const values = capturedValues(text, template.parts);
    if (!values) continue;
    return template.english.replace(/\{(\d+)\}/g, (_match, index: string) => englishScannerText(values[Number(index)] ?? ""));
  }
  return text;
}

export function scannerText(text: string): string {
  return currentLanguage() === "en" ? englishScannerText(text) : text;
}
