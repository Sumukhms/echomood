// Timed lyrics (LRC) parsing
import test from "node:test";
import assert from "node:assert/strict";
import { parseLRC } from "../src/utils/lrcParser.js";

test("lines are timed, sorted, and repeated choruses appear at each time", () => {
  const out = parseLRC("[ar:Someone]\n[00:05.20] Intro line\n[00:30.00][01:45.50] Chorus\n[02:10] Last\n\n[00:12.5] Mid\n[01:00.00]\n");
  assert.deepEqual(out.map((l) => [l.time, l.text]),
    [[5.2, "Intro line"], [12.5, "Mid"], [30, "Chorus"], [105.5, "Chorus"], [130, "Last"]]);
});

test("empty input gives no lines", () => {
  assert.deepEqual(parseLRC(""), []);
  assert.deepEqual(parseLRC(null), []);
});
