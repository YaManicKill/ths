const test = require("node:test");
const assert = require("node:assert/strict");
const { parseTimings } = require("../static/js/chapters");

test("reads legacy timestamps and preserves punctuation in titles", () => {
  assert.deepEqual(parseTimings("[00:30] Intro\n[01:02:03] News: games\n01:03:00: Outro"), [
    { startTime: 30, title: "Intro" },
    { startTime: 3723, title: "News: games" },
    { startTime: 3780, title: "Outro" },
  ]);
});

test("a backwards timestamp cannot override later chapters", () => {
  assert.deepEqual(parseTimings("[50:55] Review\n[28:25] Outro"), [
    { startTime: 3055, title: "Review" },
  ]);
});
