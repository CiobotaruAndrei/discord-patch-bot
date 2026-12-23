import test from "node:test";
import assert from "node:assert/strict";

import { dlcPageHasAgeGate, dlcPageLooksLikeStorePage, parseDlcRows } from "../../features/command-handlers/dlcSteamPage.js";

import * as cheerio from "cheerio";
const load = (html: string) => cheerio.load(html);

test("dlcPageHasAgeGate: detecteaza #agegate_box sau .agegate_text_container", () => {
  assert.equal(dlcPageHasAgeGate(load('<div id="agegate_box"></div>')), true);
  assert.equal(dlcPageHasAgeGate(load('<div class="agegate_text_container"></div>')), true);
  assert.equal(dlcPageHasAgeGate(load('<div class="game_area_purchase_game"></div>')), false);
});

test("parseDlcRows: extrage nume + pret din randurile DLC", () => {
  const html = `
    <div class="game_area_dlc_row" data-ds-appid="1">
      <div class="game_area_dlc_name">DLC Alpha</div>
      <div class="game_area_dlc_price">$9.99</div>
    </div>
    <div class="game_area_dlc_row" data-ds-appid="2">
      <div class="game_area_dlc_name">DLC Beta</div>
      <div class="game_area_dlc_price">  12,99  lei </div>
    </div>`;
  const rows = parseDlcRows(load(html));
  assert.deepEqual(rows, [
    { id: "1", name: "DLC Alpha", price: "$9.99" },
    { id: "2", name: "DLC Beta", price: "12,99 lei" }
  ]);
});

test("parseDlcRows: pret lipsa -> 'Pret indisponibil'", () => {
  const html = `
    <div class="game_area_dlc_row" data-ds-appid="7">
      <div class="game_area_dlc_name">DLC Gratis</div>
      <div class="game_area_dlc_price"></div>
    </div>`;
  const rows = parseDlcRows(load(html));
  assert.deepEqual(rows, [{ id: "7", name: "DLC Gratis", price: "Pret indisponibil" }]);
});

test("parseDlcRows: deduplica dupa data-ds-appid si ignora randurile fara nume", () => {
  const html = `
    <div class="game_area_dlc_row" data-ds-appid="5">
      <div class="game_area_dlc_name">DLC Unic</div>
      <div class="game_area_dlc_price">$1</div>
    </div>
    <div class="game_area_dlc_row" data-ds-appid="5">
      <div class="game_area_dlc_name">DLC Unic (duplicat)</div>
      <div class="game_area_dlc_price">$1</div>
    </div>
    <div class="game_area_dlc_row" data-ds-appid="6">
      <div class="game_area_dlc_name"></div>
      <div class="game_area_dlc_price">$2</div>
    </div>`;
  const rows = parseDlcRows(load(html));
  assert.deepEqual(rows, [{ id: "5", name: "DLC Unic", price: "$1" }]);
});

test("parseDlcRows: pagina fara randuri DLC -> lista goala", () => {
  assert.deepEqual(parseDlcRows(load("<div class=\"game_area_purchase_game\"></div>")), []);
});

test("dlcPageLooksLikeStorePage: detecteaza .game_area_purchase_game", () => {
  assert.equal(dlcPageLooksLikeStorePage(load('<div class="game_area_purchase_game"></div>')), true);
  assert.equal(dlcPageLooksLikeStorePage(load("<div>fara nimic</div>")), false);
});

test("parseDlcRows: pagina reala cu eticheta, reducere si pret special da nume si preturi curate", () => {
  const row = (id: string, name: string, price: string) => `<a class="game_area_dlc_row" data-ds-appid="${id}">
    <div class="game_area_dlc_name">${name}</div><div class="game_area_dlc_price">${price}</div></a>`;
  const discount = `<div class="discount_block"><div class="discount_pct">-35%</div><div class="discount_prices"><div class="discount_original_price">9,75€</div><div class="discount_final_price">6,33€</div></div><span class="discount_aria_label">35% off. 9,75€ normally, discounted to 6,33€</span></div>`;
  const special = `<div class="discount_block"><div class="discount_prices generic_discount"><div class="discount_final_price">15,99€</div></div><span class="discount_aria_label">Special price of 15,99€</span></div>`;
  const rows = parseDlcRows(load([
    row("1", `<div class="dlc_highlight_reason_container"><div class="dlc_highlight_reason">New</div></div>
      ELDEN RING   Tarnished Pack `, " 4,99€ "),
    row("2", "Baldur's Gate 3 - Digital Deluxe Edition DLC", discount),
    row("3", "Winds of Change", special)
  ].join("")));
  assert.deepEqual(rows, [
    { id: "1", name: "ELDEN RING Tarnished Pack", price: "4,99€" },
    { id: "2", name: "Baldur's Gate 3 - Digital Deluxe Edition DLC", price: "6,33€ (-35%, pret intreg 9,75€)" },
    { id: "3", name: "Winds of Change", price: "15,99€" }
  ]);
});
