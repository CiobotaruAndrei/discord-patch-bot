import { textFrom } from "../../shared/plainValues.js";

const EMBEDDED_MEDIA = /\[(img|previewyoutube|video)\b[^\]]*\][\s\S]*?\[\/\1\]/gi;
const LITERAL_BRACKET = "\u0001";
const MARKUP_TAG = /\[\/?(?:\*|[a-z][a-z0-9]*)(?:[ =][^\]]*)?\]/g;

export function steamNewsText(contents: unknown): string {
  return textFrom(contents)
    .replace(EMBEDDED_MEDIA, " ")
    .replace(/\\\[/g, LITERAL_BRACKET)
    .replace(/\[\*\]/g, "\n• ")
    .replace(/\[\/(?:p|h[1-6]|list|olist|table|tr)\]|\[(?:br|hr)\]/g, "\n")
    .replace(MARKUP_TAG, "")
    .replaceAll(LITERAL_BRACKET, "[")
    .replace(/https?:\/\/\S+|\{STEAM_CLAN_IMAGE\}\S*/gi, "")
    .split("\n")
    .map(line => line.replace(/\s+/g, " ").trim())
    .filter(line => line !== "" && line !== "•")
    .join("\n");
}
