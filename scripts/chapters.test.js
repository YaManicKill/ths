const test = require("node:test");
const assert = require("node:assert/strict");
const { parseTimings, clock, firstVisible } = require("../static/js/chapters");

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

test("player timestamps keep minutes and seconds across the hour", () => {
  assert.deepEqual([0, 30.224, 849, 3600, 6138].map(clock),
    ["0:00", "0:30", "14:09", "1:00:00", "1:42:18"]);
});

test("collapsed chapter window stays centred until either end", () => {
  assert.deepEqual([-1, 0, 4, 7].map(i => firstVisible(i, 8)), [0, 0, 3, 5]);
  assert.equal(firstVisible(1, 2), 0);
});

test("resume accepts only positions inside the episode", () => {
  const { savedPosition } = require("../static/js/chapters");
  assert.equal(savedPosition("90.25", 120), 90.25);
  for (const value of [null, "-1", "0", "120", "150", "NaN"]) {
    assert.equal(savedPosition(value, 120), 0);
  }
});

test("legacy chapters sharing a timestamp retain both titles", () => {
  assert.deepEqual(parseTimings("[15:14] WoMen In Science\n[15:14] Deiland"), [
    { startTime: 914, title: "WoMen In Science / Deiland" },
  ]);
});

test("unusable timings remain available as plain show notes", () => {
  const unmatched = [];
  parseTimings("[50:55] Review\n[28:25] Outro\nExtra notes", unmatched);
  assert.deepEqual(unmatched, ["[28:25] Outro", "Extra notes"]);
});
