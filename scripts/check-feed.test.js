const test = require("node:test");
const assert = require("node:assert/strict");
const { readFeed, checkAudio } = require("./check-feed");

const origin = "ymk.nyc3.digitaloceanspaces.com/ths/test.mp3";
const item = `<item>
  <title>A &amp; B</title><guid>ths-test</guid>
  <pubDate>Wed, 30 Dec 2026 00:00:00 +0000</pubDate>
  <itunes:episode>01</itunes:episode>
  <itunes:duration>59:59</itunes:duration>
  <enclosure url="https://r.zencastr.com/r/dts.podtrac.com/redirect.mp3/${origin}" length="123" type="audio/mpeg"/>
</item>`;
const feed = (body) => `<rss xmlns:itunes="urn:itunes"><channel>${body}</channel></rss>`;

test("supports padded numbers, short durations and unnumbered trailers", () => {
  assert.equal(readFeed(feed(item))[0].title, "A & B");
  readFeed(feed(item.replace("<itunes:episode>01</itunes:episode>",
    "<itunes:episodeType>trailer</itunes:episodeType>")));
});

test("rejects broken or empty feeds and repeated GUIDs", () => {
  assert.throws(() => readFeed(feed(item).slice(0, -1)));
  assert.throws(() => readFeed(feed("")), /No episodes/);
  assert.throws(() => readFeed(feed(item + item)), /duplicate guid/);
});

for (const [from, to, reason] of [
  ["59:59", "01:60:10", /duration/],
  ["59:59", "00:00", /duration/],
  ["ths-test", "", /missing guid/],
  ["test.mp3", "test.html", /URL/],
  ['length="123"', 'length="0"', /bytes/],
  [">01<", ">0<", /episode number/],
]) {
  test(`rejects ${reason}`, () => {
    assert.throws(() => readFeed(feed(item.replace(from, to))), reason);
  });
}

test("checks storage directly and rejects missing, wrong or truncated audio", async () => {
  const [episode] = readFeed(feed(item));
  const request = (status, type, length) => (url, options) => {
    assert.equal(url, "https://" + origin);
    assert.equal(options.method, "HEAD");
    return new Response(null, {
      status, headers: { "content-type": type, "content-length": length },
    });
  };
  await checkAudio(episode, request(200, "audio/mpeg", 123));
  await assert.rejects(checkAudio(episode, request(404)), /404/);
  await assert.rejects(checkAudio(episode, request(200, "text/html", 123)), /audio\/mpeg/);
  await assert.rejects(checkAudio(episode, request(200, "audio/mpeg", 12)), /123 bytes/);
});
