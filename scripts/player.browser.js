// Exercise the built template in Chrome without contacting the analytics redirects.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("playwright-core");

async function playerContext(t, { realAudio = false } = {}) {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const context = await browser.newContext();
  context.setDefaultTimeout(3000);
  const episode = fs.globSync("public/episode/**/12-26-game*/index.html")[0];
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.host !== "site.test") return route.abort();
    const path = url.pathname === "/" ? episode : "public" + url.pathname;
    if (!realAudio && path === episode) {
      const body = fs.readFileSync(path, "utf8").replace(/<source [^>]+>/, "");
      return route.fulfill({ body, contentType: "text/html" });
    }
    return fs.existsSync(path) ? route.fulfill({ path }) : route.abort();
  });
  if (realAudio) return context;
  // Simulate the media clock. Any write before play would initiate a real seek.
  await context.addInitScript(() => {
    let seconds = 0;
    let paused = true;
    window.seeks = [];
    Object.defineProperties(HTMLAudioElement.prototype, {
      currentTime: {
        get: () => seconds,
        set(value) { window.seeks.push(value); seconds = value; },
      },
      paused: { get: () => paused },
      play: { value() { paused = false; this.dispatchEvent(new Event("play")); } },
      pause: { value() { paused = true; this.dispatchEvent(new Event("pause")); } },
    });
  });
  return context;
}

test("closing a paused tab does not undo another tab's progress", async (t) => {
  const context = await playerContext(t);
  const older = await context.newPage();
  const newer = await context.newPage();
  for (const [page, seconds] of [[older, 60], [newer, 600]]) {
    await page.goto("https://site.test/#t=" + seconds);
    await page.click(".deck .play");
    await page.click(".deck .play");
  }
  await older.goto("about:blank"); // Trigger pagehide before checking storage.
  const reopened = await context.newPage();
  await reopened.goto("https://site.test/");
  assert.equal(await reopened.textContent(".resume span"), "10:00");
});

test("chapter links, resume and controls share one native audio element", async (t) => {
  const context = await playerContext(t);
  const page = await context.newPage();
  await page.goto("https://site.test/#t=90");
  await page.evaluate(() => localStorage.setItem("ths:position:ths-12-26", "60"));
  await page.reload();
  assert.deepEqual(await page.evaluate(() => window.seeks), []);
  assert.equal(await page.textContent(".elapsed"), "1:30");
  await page.click(".deck .play");
  assert.equal(await page.evaluate(() => document.querySelector("audio").currentTime), 90);
  await page.click(".more");
  await page.click('[data-number="05"]');
  await page.click(".deck .forward");
  await page.click(".deck .play");
  await page.reload();
  assert.deepEqual(await page.evaluate(() => window.seeks), []);
  assert.equal(await page.textContent(".resume span"), "14:39");
  await page.click(".deck .play");
  assert.equal(await page.evaluate(() => document.querySelector("audio").currentTime), 879.239);
  await page.click(".mute");
  assert.equal(await page.evaluate(() => document.querySelector("audio").muted), true);
  await page.locator(".volume input").press("Home");
  await page.locator(".volume input").press("ArrowRight");
  assert.deepEqual(await page.locator("audio").evaluate(a => [a.volume, a.muted]), [0.01, false]);
  await page.click(".speed-toggle");
  await page.click('#speed-options [value="1.5"]');
  assert.equal(await page.locator("audio").evaluate(a => a.playbackRate), 1.5);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.click(".mini .play");
  assert.equal(await page.locator("audio").evaluate(a => a.paused), true);
});

test("a missing source offers retry and recovers without losing the timestamp", async (t) => {
  const context = await playerContext(t, { realAudio: true });
  const page = await context.newPage();
  let available = false;
  const wav = silence();
  await page.route("**/*.mp3", route => {
    if (!available) return route.fulfill({ status: 404 });
    // Chrome needs byte ranges to seek to the requested timestamp.
    const start = Number(route.request().headers().range?.match(/bytes=(\d+)/)?.[1] ?? 0);
    return route.fulfill({
      body: wav.subarray(start),
      status: 206,
      headers: {
        "Accept-Ranges": "bytes",
        "Content-Range": `bytes ${start}-${wav.length - 1}/${wav.length}`,
      },
      contentType: "audio/wav",
    });
  });
  await page.goto("https://site.test/#t=3");
  await page.waitForSelector('.deck [aria-label="Retry"]');
  assert.match(await page.textContent('[role="status"]'), /unable/i);
  await page.locator(".transcript-tools > button").getByText("Retry").waitFor();
  available = true;
  await page.click(".deck .play");
  await page.waitForFunction(() => document.querySelector("audio").currentTime > 3.1);
  assert.equal(await page.textContent('[role="status"]'), "");
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForSelector(".mini", { state: "visible" });
  await page.locator("audio").dispatchEvent("waiting");
  assert.match(await page.textContent(".mini"), /loading/i);
  await page.locator("audio").dispatchEvent("error");
  await page.waitForSelector('.mini [aria-label="Retry"]');
  assert.equal(await page.getAttribute(".deck .play", "aria-label"), "Retry");
  await page.click(".mini .play");
  await page.waitForFunction(() => document.querySelector("audio").currentTime > 3.5);
});

// Ten seconds of mono 8-bit PCM for the browser's native media pipeline.
function silence() {
  const data = Buffer.alloc(80000 + 44, 128);
  data.write("RIFF", 0);
  data.writeUInt32LE(data.length - 8, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(8000, 24);
  data.writeUInt32LE(8000, 28);
  data.writeUInt16LE(1, 32);
  data.writeUInt16LE(8, 34);
  data.write("data", 36);
  data.writeUInt32LE(data.length - 44, 40);
  return data;
}

test("transcript search, timestamp links and follow mode share the player clock", async (t) => {
  const context = await playerContext(t);
  const page = await context.newPage();
  await page.goto("https://site.test/");
  const transcript = page.locator(".transcript");
  const follow = transcript.getByRole("checkbox");
  assert.equal(await follow.isChecked(), false);
  await follow.check();
  await transcript.getByRole("searchbox").fill("farmers");
  assert.equal(await follow.isChecked(), false);
  const match = transcript.locator(".found");
  assert.match(await match.locator("mark").first().textContent(), /farmers/i);
  await transcript.getByRole("button", { name: "Next match" }).click();
  await transcript.getByRole("button", { name: "Previous match" }).click();
  const link = match.locator("a");
  const seconds = Number((await link.getAttribute("href")).slice(3));
  await link.click();
  assert.deepEqual(await page.evaluate(() => window.seeks), []);
  await transcript.getByRole("button", { name: "Play", exact: true }).click();
  assert.equal(await page.locator("audio").evaluate(a => a.currentTime), seconds);
  assert.equal(await match.getAttribute("aria-current"), "true");
});

test("opening a transcript preserves a pending timestamp and loads captions on demand", async (t) => {
  const context = await playerContext(t);
  const page = await context.newPage();
  let captions = 0;
  page.on("request", request => {
    if (request.url().endsWith(".vtt")) captions++;
  });
  await page.goto("https://site.test/#t=900");
  assert.equal(captions, 0);
  await page.click(".jump-transcript");
  await page.waitForFunction(() => document.querySelectorAll(".passage a")[1].hash === "#t=30.5");
  assert.equal(captions, 1);
  await page.reload();
  assert.equal(await page.textContent(".elapsed"), "15:00");
  assert.equal(await page.locator('.post > p a[href*="transcriptionist"]').count(), 1);
  assert.equal(await page.locator(".passage p:empty").count(), 0);
  const follow = page.locator(".transcript-tools input[type=checkbox]");
  await follow.check();
  await page.locator(".transcript-tools input[type=search]").fill("zzzznomatches");
  assert.equal(await follow.isChecked(), false);
  await follow.check();
  await page.mouse.wheel(0, 200);
  await page.waitForFunction(() => !document.querySelector(".transcript-tools input[type=checkbox]").checked);
});

test("all speakers with the same legacy timestamp are highlighted together", async (t) => {
  const context = await playerContext(t);
  const page = await context.newPage();
  const path = fs.globSync("public/episode/**/10-06-mid*/index.html")[0];
  await page.goto("https://site.test" + path.slice("public".length) + "#t=49");
  const current = page.locator(".passage[aria-current] strong");
  assert.deepEqual(await current.allTextContents(), ["Kev", "Al"]);
});
