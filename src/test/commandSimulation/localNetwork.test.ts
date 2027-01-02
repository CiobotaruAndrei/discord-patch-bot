import test, { mock } from "node:test";
import assert from "node:assert/strict";

import { refuseInternet, startSimulatedAttachment } from "./localNetwork.js";

test("simularea isi serveste singura atasamentul si refuza internetul", async () => {
  const attachment = await startSimulatedAttachment();
  const problems: string[] = [];
  refuseInternet([], problem => { problems.push(problem); });
  try {
    const response = await fetch(attachment.url);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.ok((await response.arrayBuffer()).byteLength > 0);
    assert.deepEqual(problems, []);
    await assert.rejects(fetch("https://cdn.discordapp.com/x.png"));
    assert.deepEqual([...new Set(problems)], ["ERROR NETWORK: simularea a cerut cdn.discordapp.com de pe internet"]);
  } finally {
    attachment.close();
    mock.restoreAll();
  }
});
