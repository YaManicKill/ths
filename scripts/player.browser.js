// Exercise the built template in Chrome without contacting the analytics redirects.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("playwright-core");

async function playerContext(t) {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const context = await browser.newContext();
  context.setDefaultTimeout(3000);
  const episode = fs.globSync("public/episode/**/12-26-game*/index.html")[0];
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.host !== "site.test") return route.abort();
    const path = url.pathname === "/" ? episode : "public" + url.pathname;
    return fs.existsSync(path) ? route.fulfill({ path }) : route.abort();
  });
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
