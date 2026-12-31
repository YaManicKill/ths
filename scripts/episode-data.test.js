const test = require("node:test");
const assert = require("node:assert/strict");
const { getEpisodeData } = require("./lib/episode-data");

test("statistics include both minute and hour duration formats", () => {
  const episodes = getEpisodeData();
  for (const [duration, seconds] of [["58:02", 3482], ["01:42:18", 6138]]) {
    const episode = episodes.find((entry) => entry.durationText === duration);
    assert.equal(episode?.seconds, seconds, duration);
  }
});
