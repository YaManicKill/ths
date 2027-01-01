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
  assert.equal(passages[1].heading, heading);
});

test("legacy caption ranges and inline speaker labels support seeking in either direction", () => {
  const cues = parseTranscript(["[00:30.320 –> 00:35.100] Hello", "(0:01:12) Al: Hi"]);
  assert.equal(cues[0].start, 30.32);
  assert.equal(cues[1].speaker, "Al");
  assert.equal(passageAt(cues, 72), 1);
  assert.equal(passageAt(cues, 31), 0);
  assert.equal(passageAt(cues, 0), -1);
});
