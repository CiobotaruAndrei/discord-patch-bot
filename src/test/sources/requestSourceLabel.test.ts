import test from "node:test";
import assert from "node:assert/strict";
import { OTHER_SOURCE_LABEL, requestSourceLabel } from "../../infra/http/requestSourceLabel.js";

test("requestSourceLabel: sursele botului au nume fix, iar linkurile membrilor ajung toate la altele", () => {
  assert.equal(requestSourceLabel("https://store.steampowered.com/api/appdetails?appids=1"), "steam");
  assert.equal(requestSourceLabel("https://www.youtube.com/feeds/videos.xml"), "youtube");
  for (const url of ["https://site-privat.example/x", "https://notsteampowered.com/", "https://steampowered.com.evil.example/", "nu e adresa"]) {
    assert.equal(requestSourceLabel(url), OTHER_SOURCE_LABEL, url);
  }
});
