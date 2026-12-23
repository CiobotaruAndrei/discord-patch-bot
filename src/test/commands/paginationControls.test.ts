import test from "node:test";
import assert from "node:assert/strict";
import { createPaginationControls } from "../../features/command-presentation/paginationControls.js";
import { createInteractionReplyHelpers } from "../../features/command-presentation/interactionReplyHelpers.js";
import type { ComponentCollector, InteractionMessage, PaginationButtonInteraction } from "../../features/command-presentation/paginationTypes.js";
import { valueAt } from "../recordedValuePath.js";

class FakeButton {
  customId = "";
  setCustomId(value: string): this { this.customId = value; return this; }
  setLabel(): this { return this; }
  setStyle(): this { return this; }
  setDisabled(): this { return this; }
}

class FakeRow {
  components: unknown[] = [];
  addComponents(...components: unknown[]): this { this.components.push(...components); return this; }
}

class FakeCollector implements ComponentCollector {
  collect: (button: PaginationButtonInteraction) => unknown = () => undefined;
  end: () => unknown = () => undefined;
  on(event: "collect" | "end", listener: (button: PaginationButtonInteraction) => unknown): this {
    if (event === "collect") this.collect = listener;
    else this.end = () => listener({ user: { id: "" }, customId: "", reply: async () => undefined, deferUpdate: async () => undefined });
    return this;
  }
  stop(): void { this.end(); }
}

const options: unknown[] = [];

function makeRun(collectorTimeoutMs = 60_000) {
  const edits: unknown[] = [];
  const collector = new FakeCollector();
  const controls = createPaginationControls({
    crypto: { randomBytes: () => ({ toString: () => "sesiune" }) },
    ActionRowBuilder: FakeRow,
    ButtonBuilder: FakeButton,
    ButtonStyle: { Primary: 1, Secondary: 2 },
    ComponentType: { Button: 2 },
    MessageFlags: { Ephemeral: 64 },
    COLLECTOR_TIMEOUT_MS: collectorTimeoutMs,
    logger: () => undefined
  });
  const message: InteractionMessage = {
    edit: async payload => { edits.push(payload); return payload; },
    createMessageComponentCollector: value => { options.push(value); return collector; }
  };
  const press = (direction: "prev" | "next"): unknown => collector.collect({
    user: { id: "autor" }, customId: `lista_${direction}_sesiune`, reply: async () => undefined, deferUpdate: async () => undefined
  });
  return { controls, message, edits, collector, press };
}

test("raspunsul privat se pagineaza prin interactiune, fiindca mesajul nu poate fi editat prin canal", async () => {
  const { controls, message, press } = makeRun();
  const interactionEdits: unknown[] = [];
  const helpers = createInteractionReplyHelpers({ logger: () => undefined, checkUserCooldown: () => ({ allowed: true }), MessageFlags: { Ephemeral: 64 } });
  const privateMessage: InteractionMessage = {
    edit: async () => { throw new Error("Unknown Message"); },
    createMessageComponentCollector: value => message.createMessageComponentCollector(value)
  };
  const reply = await helpers.safeEdit({
    deferred: true,
    editReply: async payload => { interactionEdits.push(payload); return privateMessage; }
  }, { content: "pagina 0" });
  assert.ok(reply);
  await controls.handlePagination(reply, "autor", "lista", ["a", "b"], 1, page => [`pagina ${page}`]);
  await press("next");
  assert.deepEqual(interactionEdits.map(edit => valueAt(edit, "embeds")), [undefined, ["pagina 0"], ["pagina 1"]]);
});

test("la apasari rapide ramane ultima pagina ceruta, chiar daca cea dinainte se incarca mai greu", async () => {
  const { controls, message, edits, press } = makeRun();
  const waiting = new Map<number, () => void>();
  await controls.handlePagination(message, "autor", "lista", ["a", "b", "c"], 1, page =>
    page === 0 ? ["pagina 0"] : new Promise<string[]>(resolve => { waiting.set(page, () => resolve([`pagina ${page}`])); }));
  const first = press("next");
  await new Promise(resolve => setImmediate(resolve));
  const second = press("next");
  await new Promise(resolve => setImmediate(resolve));
  waiting.get(2)?.();
  await second;
  waiting.get(1)?.();
  await first;
  assert.deepEqual(edits.map(edit => valueAt(edit, "embeds")), [["pagina 0"], ["pagina 2"]]);
});

test("dupa expirare butoanele dispar si o pagina intarziata nu le mai aduce inapoi", async () => {
  const { controls, message, edits, collector, press } = makeRun(60 * 60_000);
  let release: () => void = () => undefined;
  await controls.handlePagination(message, "autor", "lista", ["a", "b"], 1, page =>
    page === 0 ? ["pagina 0"] : new Promise<string[]>(resolve => { release = () => resolve(["pagina 1"]); }));
  const pending = press("next");
  await new Promise(resolve => setImmediate(resolve));
  collector.stop();
  release();
  await pending;
  assert.deepEqual(edits.at(-1), { components: [] });
  assert.equal(edits.length, 2);
  assert.equal(valueAt(options.at(-1), "time"), 14 * 60_000, "editarile prin interactiune sunt permise de Discord numai 15 minute");
});
