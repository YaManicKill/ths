const { readFileSync } = require("node:fs");
const { SaxesParser } = require("saxes");

const trackingPrefix = "https://r.zencastr.com/r/dts.podtrac.com/redirect.mp3/";
const storageHost = "ymk.nyc3.digitaloceanspaces.com";

function readFeed(xml) {
  const parser = new SaxesParser({ xmlns: true });
  const items = [];
  const path = [];
  let item;
  parser.on("opentag", ({ name, attributes }) => {
    path.push(name);
    if (path.join("/") === "rss/channel/item") item = {};
    if (!item || path.length !== 4) return;
    if (name === "enclosure") {
      if (item.enclosure) throw Error("Multiple enclosures in one item");
      item.enclosure = Object.fromEntries(
        Object.entries(attributes).map(([key, attr]) => [key, attr.value]),
      );
    } else {
      item[name] = "";
    }
  });
  function append(text) {
    if (item && path.length === 4 && path[3] !== "enclosure") {
      item[path[3]] += text;
    }
  }
  parser.on("text", append);
  parser.on("cdata", append);
  parser.on("closetag", () => {
    if (item && path.length === 3) {
      items.push(item);
      item = undefined;
    }
    path.pop();
  });
  parser.write(xml).close();
  if (!items.length) throw Error("No episodes in RSS channel");

  const guids = new Set();
  const errors = [];
  for (const [index, entry] of items.entries()) {
    const { title, guid, pubDate, enclosure = {} } = entry;
    const error = (message) => errors.push(`${guid || title || index + 1}: ${message}`);
    if (!title?.trim()) error("missing title");
    if (!guid?.trim()) error("missing guid");
    else if (guids.has(guid.trim())) error("duplicate guid");
    else guids.add(guid.trim());
    if (!Number.isFinite(Date.parse(pubDate))) error("invalid pubDate");
    if (entry["itunes:episodeType"] !== "trailer" &&
        !/^0*[1-9]\d*$/.test(entry["itunes:episode"])) error("invalid episode number");
    const duration = entry["itunes:duration"];
    if (!/^(?:\d+:)?[0-5]\d:[0-5]\d$/.test(duration) || !/[1-9]/.test(duration)) {
      error("invalid podcast_duration");
    }
    const { url, length, type } = enclosure;
    if (!url?.startsWith(trackingPrefix + storageHost + "/ths/") ||
        !URL.canParse(url) || /[\s?#]/.test(url) || !url.endsWith(".mp3")) {
      error("invalid MP3 enclosure URL");
    }
    if (type !== "audio/mpeg") error("invalid enclosure type");
    if (!/^0*[1-9]\d*$/.test(length) || !Number.isSafeInteger(Number(length))) {
      error("invalid podcast_bytes");
    }
  }
  if (errors.length) throw Error(errors.join("\n"));
  return items;
}

async function checkAudio({ guid, enclosure }, request = fetch) {
  // Avoid registering a download with the analytics redirects.
  const url = "https://" + enclosure.url.slice(trackingPrefix.length);
  const response = await request(url, {
    method: "HEAD",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  const fail = (reason) => { throw Error(`${guid} (${url}): ${reason}`); };
  if (response.status !== 200) fail(`HTTP ${response.status}`);
  const type = response.headers.get("content-type");
  if (type?.split(";")[0] !== "audio/mpeg") fail(`expected audio/mpeg, got ${type}`);
  const bytes = response.headers.get("content-length");
  if (bytes !== enclosure.length) fail(`expected ${enclosure.length} bytes, got ${bytes}`);
  console.log(`${guid}: verified ${bytes} bytes at ${url}`);
}

async function main() {
  const items = readFeed(readFileSync("public/index.xml", "utf8"));
  if (process.argv[2] !== "--audio") {
    console.log(`Validated ${items.length} RSS episodes`);
    return;
  }
  const guid = process.argv[3];
  const episode = guid ? items.find((item) => item.guid === guid) : items[0];
  if (!episode) throw Error(`GUID missing from built feed: ${guid}`);
  await checkAudio(episode);
}

if (require.main === module) main().catch((error) => {
  console.error(error.message, error.cause?.message || "");
  process.exitCode = 1;
});

module.exports = { readFeed, checkAudio };
