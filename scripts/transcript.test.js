const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseTranscript, groupTranscript, passageAt } = require("../static/js/transcript");

test("speaker turns retain headings, hour times and unlabeled continuations", () => {
  const heading = { title: "News" };
  const passages = groupTranscript(parseTranscript([
    "(1m) Al:", "Hello", "(1m 5s)", "farmers!", heading,
    "(1m 10s) Al:", "News", "(1h 2s) Kev:", "Goodbye",
  ]));
  assert.deepEqual(passages.map(p => [p.start, p.speaker, p.text]), [
    [60, "Al", "Hello farmers!"], [70, "Al", "News"], [3602, "Kev", "Goodbye"],
  ]);
  assert.deepEqual(passages[1].headings, [heading]);
});

test("legacy caption ranges and inline speaker labels support seeking in either direction", () => {
  const cues = parseTranscript(["[00:30.320 –> 00:35.100] Hello", "(0:01:12) Al: Hi"]);
  assert.equal(cues[0].start, 30.32);
  assert.equal(cues[1].speaker, "Al");
  assert.equal(passageAt(cues, 72), 1);
  assert.equal(passageAt(cues, 31), 0);
  assert.equal(passageAt(cues, 0), -1);
});

test("consecutive headings survive blank cues and keep VTT indices aligned", () => {
  const news = { title: "New Games" };
  const game = { title: "Outcity" };
  const passages = groupTranscript(parseTranscript([news, game, "(1s) Al:", "(2s) Kev:", "Hi"]));
  assert.equal(passages.length, 1);
  assert.equal(passages[0].cueIndex, 1);
  assert.deepEqual(passages[0].headings, [news, game]);
});

test("a shared timestamp starts a new passage even for a continuing speaker", () => {
  const passages = groupTranscript(parseTranscript(["(1s) Al: Hi", "(3s) Al: OK", "(3s) Kev: Yes"]));
  assert.deepEqual(passages.map(p => p.start), [1, 3, 3]);
});

test("recurring speaker aliases keep the same colour", () => {
  const { speakerColor } = require("../static/js/transcript");
  assert.equal(speakerColor("Kev"), speakerColor("Kevin"));
  assert.notEqual(speakerColor("Al"), speakerColor("Kevin"));
});
