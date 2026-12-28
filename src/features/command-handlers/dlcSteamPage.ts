"use strict";

import type { CheerioAPI } from "cheerio";
import { tr } from "../../shared/language/botLanguage.js";

type DlcRowNode = ReturnType<CheerioAPI>;

export type DlcRow = { id: string; name: string; price: string };

function collapsedText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function readDlcName(row: DlcRowNode): string {
  const name = row.find(".game_area_dlc_name").first().clone();
  name.find(".dlc_highlight_reason_container").remove();
  return collapsedText(name.text());
}

function readDlcPrice(row: DlcRowNode): string {
  const price = row.find(".game_area_dlc_price").first();
  const final = collapsedText(price.find(".discount_final_price").first().text());
  if (!final) return collapsedText(price.text());
  const original = collapsedText(price.find(".discount_original_price").first().text());
  const percent = collapsedText(price.find(".discount_pct").first().text());
  const details = [percent, original ? `pret intreg ${original}` : ""].filter(Boolean).join(", ");
  return details ? `${final} (${details})` : final;
}

export function dlcPageHasAgeGate($: CheerioAPI): boolean {
  return $("#agegate_box").length > 0 || $(".agegate_text_container").length > 0;
}

export function parseDlcRows($: CheerioAPI): DlcRow[] {
  const dlcList: DlcRow[] = [];
  const seenDlcIds = new Set<string>();
  $(".game_area_dlc_row").each((_i, node) => {
    const dlcName = readDlcName($(node));
    const dlcPrice = readDlcPrice($(node)) || tr`Pret indisponibil`;
    const dlcAppId = String($(node).attr("data-ds-appid") || dlcName);
    if (dlcName && !seenDlcIds.has(dlcAppId)) {
      seenDlcIds.add(dlcAppId);
      dlcList.push({ id: dlcAppId, name: dlcName, price: dlcPrice });
    }
  });
  return dlcList;
}

export function dlcPageLooksLikeStorePage($: CheerioAPI): boolean {
  return $(".game_area_purchase_game").length > 0 || $(".apphub_AppName").length > 0;
}
