interface TextTemplate {
  parts: readonly string[];
  literalLength: number;
  english: string;
}

export interface ComposedTextOptions {
  acceptsEmptyValues?: boolean;
  maxDepth?: number;
}

function capturedValues(text: string, parts: readonly string[], acceptsEmptyValues: boolean): string[] | null {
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
  return acceptsEmptyValues || values.every(value => value.length > 0) ? values : null;
}

export function createComposedTextTranslator(texts: Readonly<Record<string, string>>, options: ComposedTextOptions = {}): (text: string) => string {
  const { acceptsEmptyValues = false, maxDepth = Infinity } = options;
  const exactTexts = new Map<string, string>();
  const templates: TextTemplate[] = [];
  for (const [romanian, english] of Object.entries(texts)) {
    const parts = romanian.split(/\{\d+\}/);
    if (parts.length === 1) exactTexts.set(romanian, english);
    else templates.push({ parts, literalLength: parts.join("").length, english });
  }
  templates.sort((left, right) => right.literalLength - left.literalLength);

  function inEnglish(text: string, depth: number): string {
    const exact = exactTexts.get(text);
    if (exact !== undefined) return exact;
    if (depth >= maxDepth) return text;
    for (const template of templates) {
      const values = capturedValues(text, template.parts, acceptsEmptyValues);
      if (!values) continue;
      return template.english.replace(/\{(\d+)\}/g, (_match, index: string) => inEnglish(values[Number(index)] ?? "", depth + 1));
    }
    return text;
  }

  return text => inEnglish(text, 0);
}
