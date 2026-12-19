const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const clipsMarkup = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
for (const id of [
  "clips-tab-blurb",
  "clips-tab-status",
  "clips-tab-status-title",
  "clips-tab-status-detail",
  "buffer-schedule-summary",
  "episode-picker-notice",
  "tab-button-prep",
  "tab-prep",
  "prep-episode-code",
  "prep-episode-subject",
  "prep-release-date",
  "prep-record-date",
  "prep-hosts",
  "prep-folder-status",
  "prep-notion-link",
  "create-drive-folder-button",
  "prep-folder-action-note",
]) {
  assert.match(clipsMarkup, new RegExp(`id="${id}"`), `${id} must exist in the UI`);
}

// app.js is a plain browser script, so load it into a stubbed DOM and reach in at the
// status-log helpers. Enough of the environment is faked for the top-level code to run.
function loadApp({
  initialTab = null,
  fetchImpl,
  formValues = {},
  storageEntries = {},
} = {}) {
  const source = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");
  const formInputs = new Map();

  function makeElement() {
    const element = {
      style: {},
      dataset: {},
      children: [],
      textContent: "",
      innerHTML: "",
      value: "",
      checked: false,
      disabled: false,
      type: "text",
      listeners: {},
      addEventListener(name, listener) {
        this.listeners[name] = listener;
      },
      removeEventListener() {},
      setAttribute(name, value) {
        this[name] = value;
      },
      querySelector() {
        return null;
      },
      appendChild(child) {
        this.children.push(child);
        return child;
      },
      remove() {},
      click() {
        return this.listeners.click?.();
      },
      elements: {
        namedItem(name) {
          if (!Object.hasOwn(formValues, name)) {
            return null;
          }
          if (!formInputs.has(name)) {
            const input = makeElement();
            input.name = name;
            input.value = formValues[name];
            formInputs.set(name, input);
          }
          return formInputs.get(name);
        },
      },
    };
    Object.defineProperty(element, "innerHTML", {
      get() {
        return this._innerHTML || "";
      },
      set(value) {
        this._innerHTML = value;
        if (value === "") {
          this.children = [];
        }
      },
    });
    return element;
  }

  const elements = new Map();
  const storage = new Map(Object.entries(storageEntries));
  const document = {
    getElementById(id) {
      if (!elements.has(id)) {
        elements.set(id, makeElement());
      }
      return elements.get(id);
    },
    createElement: makeElement,
    addEventListener() {},
  };

  const context = {
    document,
    window: {
      addEventListener() {},
      removeEventListener() {},
      location: { search: "" },
      confirm: () => false,
    },
    localStorage: {
      getItem: (key) =>
        key === "ths-postprocess-active-tab"
          ? initialTab
          : (storage.get(key) ?? null),
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
    },
    navigator: {},
    URL,
    // Any network call would be a bug in this test: nothing here should reach the server.
    fetch:
      fetchImpl ||
      (() => Promise.reject(new Error("fetch is not stubbed for this test"))),
    FormData: class {
      get(name) {
        return formValues[name] || "";
      }
    },
    TextDecoder,
    TextEncoder,
    URLSearchParams,
    FileReader: class {},
    setTimeout,
    clearTimeout,
    // The app starts a server-log poller on load; a real interval would keep this
    // process alive after the assertions finish.
    setInterval: () => 0,
    clearInterval() {},
    console,
  };
  context.globalThis = context;

  vm.createContext(context);
  vm.runInContext(source, context);

  return {
    context,
    resultBox: document.getElementById("result"),
    document,
    storage,
  };
}

const { context, resultBox, document } = loadApp();
const { addStatus, setStatusLine, resetStatus, findStatusLineId } = context;

resetStatus();

// A held line id keeps addressing the same line as other lines arrive around it.
const renderId = addStatus("MP4 generation 0%");
addStatus("some other message");
setStatusLine(renderId, "MP4 generation 50%");
assert.ok(
  resultBox.textContent.includes("MP4 generation 50%"),
  "update did not reach the held line",
);
assert.ok(
  !resultBox.textContent.includes("MP4 generation 0%"),
  "old text was left behind",
);
assert.ok(
  resultBox.textContent.includes("some other message"),
  "an unrelated line was overwritten",
);

// The bug: resetStatus() empties the log while a poller still holds a handle. Updates
// must still appear rather than being dropped or landing on another line.
resetStatus();
addStatus("Discovering episode data...");
setStatusLine(renderId, "MP4 generation 75%");
assert.ok(
  resultBox.textContent.includes("MP4 generation 75%"),
  "progress was lost after resetStatus()",
);
assert.ok(
  resultBox.textContent.includes("Discovering episode data..."),
  "resetStatus() line was clobbered by the re-added progress line",
);

// Continuing to update the same handle must not keep appending duplicates.
setStatusLine(renderId, "MP4 generation 90%");
setStatusLine(renderId, "✓ MP4 generation complete");
const completeCount = resultBox.textContent
  .split("\n")
  .filter((line) => line.includes("MP4 generation")).length;
assert.equal(completeCount, 1, "the progress line was duplicated");

// Ids must be unique even across a reset, so a stale handle can never collide with a
// freshly added line.
resetStatus();
const afterReset = addStatus("brand new line");
assert.notEqual(afterReset, renderId, "ids were reused after a reset");

// findStatusLineId locates a live line so reconnecting pollers reuse it.
resetStatus();
const clipId = addStatus("⏳ Clip generation queued on server...");
assert.equal(findStatusLineId("Clip generation"), clipId);
assert.equal(findStatusLineId("nothing matches this"), null);

// Falsy text is ignored, and a null handle is a no-op rather than a crash.
assert.equal(addStatus(""), null);
setStatusLine(null, "should not throw");

console.log("app status-log test passed");

// Clip suggestion cards render the full payload: transcript behind a toggle, opening
// speaker and chapter in the meta line, and the reason as a badge.
const { renderClipSuggestions, chapterTitleForTime } = context;

assert.equal(
  chapterTitleForTime(
    [
      { title: "Intro", startSeconds: 0 },
      { title: "Entomology Corner", startSeconds: 960 },
      { title: "Outro", startSeconds: 2000 },
    ],
    976,
  ),
  "Entomology Corner",
);
assert.equal(
  chapterTitleForTime([{ title: "Late", startSeconds: 100 }], 50),
  null,
  "a clip before the first chapter has no chapter",
);
assert.equal(chapterTitleForTime([], 50), null);
assert.equal(
  chapterTitleForTime([{ title: "No timing info" }], 50),
  null,
  "chapters without startSeconds must be skipped, not misattributed",
);

function collectText(element) {
  let text = element.textContent || "";
  for (const child of element.children || []) {
    text += "\n" + collectText(child);
  }
  return text;
}

renderClipSuggestions([
  {
    summary: "Do you want to tell the story of that",
    timestampLabel: "00:16:16-00:17:03",
    durationSeconds: 47.7,
    startSeconds: 976.24,
    endSeconds: 1023.94,
    speaker: "Codey",
    reason: "strong hook and clear payoff",
  },
]);

const cardsRoot = document.getElementById("clip-suggestions-list");
assert.equal(cardsRoot.children.length, 1, "expected one card");
const cardText = collectText(cardsRoot.children[0]);
assert.ok(cardText.includes("Opens with Codey"), "speaker missing from card");
assert.ok(
  cardText.includes("strong hook and clear payoff"),
  "reason badge missing",
);
// The trim and transcript editors render as collapsed toggles; their content loads
// from the server only when opened, so the card itself carries just the summaries.
assert.ok(cardText.includes("Trim"), "trim editor toggle missing");
assert.ok(cardText.includes("Transcript"), "transcript editor toggle missing");
assert.ok(cardText.includes("48s"), "duration should render rounded");

// A suggestion with no speaker, reason or text still renders a plain card.
renderClipSuggestions([
  { summary: "Bare", timestampLabel: "00:01:00-00:01:30", durationSeconds: 30 },
]);
assert.ok(
  collectText(cardsRoot.children[cardsRoot.children.length - 1]).includes(
    "Bare",
  ),
  "bare suggestion card missing",
);

// Clip generation progress hides suggestions and shows progress panel + percent.
const {
  setClipGenerationProgressUi,
  updateClipsTabSummary,
  formatPublishClipsState,
  maybeOfferTitleSuggestions,
} = context;
const clipSuggestionsSection = document.getElementById(
  "clip-suggestions-section",
);
const clipProgressPanel = document.getElementById("clip-generation-progress");
const clipProgressText = document.getElementById(
  "clip-generation-progress-text",
);
const clipProgressPercent = document.getElementById(
  "clip-generation-progress-percent",
);
const clipProgressFill = document.getElementById(
  "clip-generation-progress-fill",
);

setClipGenerationProgressUi(true, {
  status: "running",
  total: 6,
  current: 2,
  remaining: 4,
  percent: 33,
});
assert.equal(clipProgressPanel.style.display, "block");
assert.equal(clipSuggestionsSection.style.display, "none");
assert.equal(clipProgressPercent.textContent, "33%");
assert.equal(clipProgressFill.style.width, "33%");
assert.ok(clipProgressText.textContent.includes("2/6 done"));

setClipGenerationProgressUi(false);
assert.equal(clipProgressPanel.style.display, "none");

// Release checklist clips status covers suggested, generating, rendered, and scheduled.
assert.equal(formatPublishClipsState({}).text, "No clip suggestions yet.");
assert.ok(
  formatPublishClipsState({
    jobs: { aiAnalysis: { status: "running" } },
  }).text.includes("AI analysis running"),
);
assert.ok(
  formatPublishClipsState({
    clipSuggestions: [{ title: "A" }, { title: "B" }],
    clipApprovals: [true, null],
  }).text.includes("2 suggested (1 approved)"),
);
assert.ok(
  formatPublishClipsState({
    jobs: {
      clipGeneration: {
        status: "running",
        total: 6,
        current: 1,
        percent: 18,
      },
    },
  }).text.includes("Generating clips: 18% (1/6 done)"),
);
assert.ok(
  formatPublishClipsState({
    jobs: {
      clipGeneration: {
        status: "waiting",
        total: 4,
        current: 0,
      },
    },
  }).text.includes("waiting for MP4 render"),
);
assert.equal(
  formatPublishClipsState({
    jobs: {
      clipGeneration: { status: "completed", outputs: [{}, {}] },
    },
  }).text,
  "2 rendered, none scheduled on Buffer yet.",
);
assert.equal(
  formatPublishClipsState({
    jobs: {
      clipGeneration: { status: "completed", outputs: [{}] },
    },
    clipSchedule: [{ fileName: "a.mp4", dueAt: "2026-12-10T19:00:00.000Z" }],
  }).done,
  true,
);

// Non-placeholder title keeps suggestions hidden unless requested manually.
const titleSuggestionsSection = document.getElementById(
  "title-suggestions-section",
);
maybeOfferTitleSuggestions("Wholesome Snack");
assert.equal(titleSuggestionsSection.style.display, "none");

// Clips tab completion banner and Buffer summary reflect rendered/scheduled state.
const clipsTabStatus = document.getElementById("clips-tab-status");
const clipsTabStatusTitle = document.getElementById("clips-tab-status-title");
const clipsTabStatusDetail = document.getElementById("clips-tab-status-detail");
const clipsTabBlurb = document.getElementById("clips-tab-blurb");
const bufferScheduleSummary = document.getElementById(
  "buffer-schedule-summary",
);

updateClipsTabSummary({
  outputs: [
    { outputPath: "/clips/a.mp4" },
    { outputPath: "/clips/b.mp4" },
  ],
  schedule: [],
});
assert.equal(clipsTabStatus.style.display, "none");
assert.equal(
  bufferScheduleSummary.textContent,
  "Schedule Clips on Buffer (2 ready)",
);

updateClipsTabSummary({
  outputs: [
    { outputPath: "/clips/a.mp4" },
    { outputPath: "/clips/b.mp4" },
  ],
  schedule: [
    { fileName: "a.mp4", dueAt: "2026-12-10T19:00:00.000Z" },
    { fileName: "obsolete.mp4", dueAt: "2026-12-11T19:00:00.000Z" },
  ],
});
assert.equal(clipsTabStatus.style.display, "block");
assert.equal(clipsTabBlurb.style.display, "none");
assert.ok(
  clipsTabStatusTitle.textContent.includes("1 of 2 clips scheduled on Buffer"),
);
assert.ok(
  clipsTabStatusDetail.textContent.includes("1 clip still ready to schedule"),
);
assert.ok(bufferScheduleSummary.textContent.includes("✓ 1/2 scheduled"));

updateClipsTabSummary({
  outputs: [
    { outputPath: "/clips/a.mp4" },
    { outputPath: "/clips/b.mp4" },
  ],
  schedule: [
    { fileName: "a.mp4", dueAt: "2026-12-10T19:00:00.000Z" },
    { fileName: "b.mp4", dueAt: "2026-12-11T19:00:00.000Z" },
  ],
});
assert.ok(clipsTabStatusTitle.textContent.includes("All 2 clips scheduled"));
assert.ok(bufferScheduleSummary.textContent.includes("✓ 2/2 scheduled"));

console.log("clip card test passed");

async function testSocialTabRefreshOnStartup() {
  let draftsCached = false;
  let analysisComplete = false;
  const socialRequests = [];
  const discoveryEvent = {
    type: "result",
    success: true,
    discoveryData: {},
    discovered: {
      episodeDir: "/episode",
      episodeTitle: "Dazzling Decorations",
      phase: "generated",
      jobs: {
        aiAnalysis: { status: "interrupted" },
        mp4Render: { status: "completed" },
      },
      existingClipSuggestions: [],
      existingShownotesLinks: [],
      shownotesLinkSeeds: [],
    },
  };
  const discoveryBytes = new TextEncoder().encode(
    `${JSON.stringify(discoveryEvent)}\n`,
  );
  const { context, document: startupDocument, resultBox: startupStatus } =
    loadApp({
      initialTab: "social",
      formValues: {
        mp3Path: "/episode/audio.mp3",
        transcriptMdPath: "/episode/transcript.md",
        transcriptVttPath: "/episode/transcript.vtt",
      },
      fetchImpl: async (url, options = {}) => {
        if (url === "/api/discover") {
          let sent = false;
          return {
            ok: true,
            body: {
              getReader: () => ({
                read: async () => {
                  if (sent) {
                    return { done: true };
                  }
                  sent = true;
                  return { done: false, value: discoveryBytes };
                },
              }),
            },
          };
        }
        if (url === "/api/social-posts") {
          const body = JSON.parse(options.body);
          socialRequests.push(body);
          return {
            ok: true,
            json: async () =>
              body.probe
                ? { success: true, cached: draftsCached }
                : {
                    success: true,
                    bluesky: "Episode announcement",
                    tumblrParts: { title: "Episode", body: "Show notes" },
                  },
          };
        }
        if (url.startsWith("/api/episode-state")) {
          return {
            ok: true,
            json: async () => ({
              exists: analysisComplete,
              phase: "review",
              jobs: {
                aiAnalysis: {
                  status: "completed",
                  socialDrafted: true,
                  findings: 0,
                  fixesApplied: 0,
                  clipCount: 0,
                  clipSource: "heuristic",
                },
              },
              clipSuggestions: [],
              transcriptReview: { findings: [] },
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({ success: true, episodes: [] }),
        };
      },
    });

  context.setTimeout = (callback) => {
    queueMicrotask(callback);
    return 0;
  };
  for (let attempt = 0; attempt < 20 && socialRequests.length < 1; attempt += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(
    startupStatus.textContent.includes("Discovery complete"),
    "discovery should complete during startup",
  );
  assert.equal(
    socialRequests.length,
    1,
    "discovery should probe for drafts after the initial Social render",
  );
  assert.equal(
    startupDocument.getElementById("social-tab-note").textContent,
    "No drafts yet - they are made during generation, or generate them now.",
  );

  // The AI analysis poller must refresh drafts that appear after discovery.
  draftsCached = true;
  analysisComplete = true;
  await context.pollAiAnalysis("/episode");
  for (let attempt = 0; attempt < 20 && socialRequests.length < 3; attempt += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(
    socialRequests.length,
    3,
    "AI completion should probe and load the newly cached drafts",
  );
  assert.equal(
    startupDocument.getElementById("social-editor").style.display,
    "block",
  );
  assert.equal(
    startupDocument.getElementById("social-bluesky-text").value,
    "Episode announcement",
  );

  context.setActiveTab("generation");
  await context.pollAiAnalysis("/episode");
  assert.equal(
    socialRequests.length,
    3,
    "background completion must not load a hidden Social tab",
  );
}

testSocialTabRefreshOnStartup()
  .then(() => console.log("social tab refresh tests passed"))
  .catch((error) => {
    console.error("social tab refresh tests failed:", error);
    process.exitCode = 1;
  });

async function testNotionEpisodePickerShowsFallbackAndFetchErrors() {
  let listRequests = 0;
  const episode = {
    code: "13-03",
    name: "Upcoming without a folder",
    releaseDate: "2026-12-23",
    folderExists: false,
    mp3Path: null,
    transcriptMdPath: null,
    transcriptVttPath: null,
    status: { kind: "ready", label: "Not prepped" },
  };
  const { context, document } = loadApp({
    fetchImpl: async (url) => {
      if (url !== "/api/episode-list") {
        throw new Error("not used");
      }
      listRequests += 1;
      if (listRequests === 1) {
        return {
          ok: true,
          json: async () => ({ success: true, episodes: [] }),
        };
      }
      if (listRequests === 2) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            source: "drive",
            warning: "Notion is unavailable; showing local folders only.",
            episodes: [episode],
          }),
        };
      }
      return {
        ok: false,
        json: async () => ({
          success: false,
          error: "Notion integration is not authorized.",
        }),
      };
    },
  });

  await new Promise((resolve) => setImmediate(resolve));
  await context.refreshEpisodePicker();

  const notice = document.getElementById("episode-picker-notice");
  assert.equal(notice.textContent, "Notion is unavailable; showing local folders only.");
  assert.equal(notice.className, "episode-picker-notice warning");

  const pickerList = document.getElementById("episode-picker-list");
  assert.equal(pickerList.children.length, 1);
  const row = pickerList.children[0];
  assert.ok(collectText(row).includes("Upcoming without a folder"));
  assert.ok(collectText(row).includes("Not prepped"));
  assert.ok(!row.className.includes("loadable"));
  assert.equal(row.title, "No local Drive folder exists for this episode yet");

  await context.refreshEpisodePicker();
  assert.match(notice.textContent, /Notion integration is not authorized/);
  assert.equal(notice.className, "episode-picker-notice error");
  assert.equal(pickerList.children.length, 1, "failed refresh should retain visible data");
}

testNotionEpisodePickerShowsFallbackAndFetchErrors()
  .then(() => console.log("episode picker notice tests passed"))
  .catch((error) => {
    console.error("episode picker notice tests failed:", error);
    process.exitCode = 1;
  });

async function testEpisodePickerUsesCacheAndShowsCurrentDuringRefresh() {
  const cacheKey = "ths-postprocess-episode-list-v1";
  const cachedEpisode = {
    code: "13-03",
    name: "Cached episode",
    releaseDate: "2026-12-23",
    folderExists: true,
    mp3Path: "/drive/ths-13-03.mp3",
    transcriptMdPath: "/drive/transcript.md",
    transcriptVttPath: "/drive/transcript.vtt",
    status: { kind: "ready", label: "Not started" },
  };
  let resolveNotionResponse;
  const notionResponse = new Promise((resolve) => {
    resolveNotionResponse = resolve;
  });
  let episodeListRequests = 0;
  const { context, document, storage } = loadApp({
    storageEntries: {
      [cacheKey]: JSON.stringify([cachedEpisode]),
    },
    formValues: {
      mp3Path: cachedEpisode.mp3Path,
      transcriptMdPath: cachedEpisode.transcriptMdPath,
      transcriptVttPath: cachedEpisode.transcriptVttPath,
      episodeTitle: "Current selected episode",
    },
    fetchImpl: (url) => {
      if (url !== "/api/episode-list") {
        return Promise.reject(new Error("not used"));
      }
      episodeListRequests += 1;
      return episodeListRequests === 1
        ? notionResponse
        : Promise.resolve({
            ok: true,
            json: async () => ({
              success: true,
              source: "drive",
              warning: "Notion is unavailable.",
              episodes: [],
            }),
          });
    },
  });

  const pickerList = document.getElementById("episode-picker-list");
  assert.equal(pickerList.children.length, 1);
  assert.ok(collectText(pickerList.children[0]).includes("Cached episode"));
  assert.ok(pickerList.children[0].className.includes("current"));

  const refreshedEpisode = { ...cachedEpisode, name: "Fresh Notion episode" };
  resolveNotionResponse({
    ok: true,
    json: async () => ({
      success: true,
      source: "notion",
      episodes: [refreshedEpisode],
    }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(collectText(pickerList.children[0]).includes("Fresh Notion episode"));
  assert.equal(
    JSON.parse(storage.get(cacheKey))[0].name,
    "Fresh Notion episode",
  );

  await context.refreshEpisodePicker();
  assert.ok(
    collectText(pickerList.children[0]).includes("Fresh Notion episode"),
    "a Drive-only fallback should not replace a cached Notion list",
  );

  const noCacheApp = loadApp({
    formValues: {
      mp3Path: "/drive/ths-13-04.mp3",
      transcriptMdPath: "/drive/transcript.md",
      transcriptVttPath: "/drive/transcript.vtt",
      episodeTitle: "Default current episode",
    },
    fetchImpl: () => new Promise(() => {}),
  });
  const currentList = noCacheApp.document.getElementById("episode-picker-list");
  assert.equal(currentList.children.length, 1);
  assert.ok(collectText(currentList.children[0]).includes("Default current episode"));
  assert.ok(currentList.children[0].className.includes("current"));
}

testEpisodePickerUsesCacheAndShowsCurrentDuringRefresh()
  .then(() => console.log("episode picker cache tests passed"))
  .catch((error) => {
    console.error("episode picker cache tests failed:", error);
    process.exitCode = 1;
  });

async function testUnrecordedEpisodeUsesPrepAndGatesOtherTabs() {
  const episode = {
    code: "13-03",
    name: "Upcoming with no folder",
    subject: "A useful conversation",
    releaseDate: "2026-12-23",
    recordDate: "2026-12-17",
    hosts: ["Alex", "Sam"],
    notionUrl: "https://www.notion.so/theshow/episode-1303",
    notionBacked: true,
    folderExists: false,
    mp3Path: null,
    transcriptMdPath: null,
    transcriptVttPath: null,
    status: { kind: "ready", label: "Not prepped" },
  };
  const createdFolderPath = "/drive/13-03 - A useful conversation";
  let createRequest = null;
  let episodes = [episode];
  const { context, document } = loadApp({
    formValues: {
      mp3Path: "",
      transcriptMdPath: "",
      transcriptVttPath: "",
    },
    fetchImpl: async (url, options = {}) => {
      if (url === "/api/prep/create-drive-folder") {
        createRequest = JSON.parse(options.body);
        episodes = [
          {
            ...episode,
            folderExists: true,
            folderPath: createdFolderPath,
            status: { kind: "error", label: "No files yet" },
          },
        ];
        return {
          ok: true,
          status: 201,
          json: async () => ({
            success: true,
            folderPath: createdFolderPath,
          }),
        };
      }
      if (url !== "/api/episode-list") {
        throw new Error(`unexpected request: ${url}`);
      }
      return {
        ok: true,
        json: async () => ({
          success: true,
          source: "notion",
          episodes,
        }),
      };
    },
  });
  await context.refreshEpisodePicker();
  const row = document.getElementById("episode-picker-list").children[0];
  assert.ok(row.className.includes("selectable"));
  row.click();
  assert.equal(document.getElementById("tab-prep").style.display, "block");
  assert.equal(document.getElementById("tab-generation").style.display, "none");
  assert.equal(document.getElementById("tab-button-generation").disabled, true);
  assert.equal(document.getElementById("tab-button-clips").disabled, true);
  assert.equal(document.getElementById("tab-button-social").disabled, true);
  assert.equal(document.getElementById("tab-button-publish").disabled, true);
  assert.equal(document.getElementById("prep-episode-code").textContent, "13-03");
  assert.equal(
    document.getElementById("prep-episode-subject").textContent,
    "A useful conversation",
  );
  assert.equal(document.getElementById("prep-release-date").textContent, "23 December 2026");
  assert.equal(document.getElementById("prep-record-date").textContent, "17 December 2026");
  assert.equal(document.getElementById("prep-hosts").textContent, "Alex, Sam");
  assert.equal(
    document.getElementById("prep-folder-status").textContent,
    "No local Drive-synced folder yet",
  );
  assert.equal(
    document.getElementById("prep-notion-link").href,
    episode.notionUrl,
  );
  const createFolderButton = document.getElementById(
    "create-drive-folder-button",
  );
  assert.equal(createFolderButton.disabled, false);
  await createFolderButton.click();
  assert.deepEqual(createRequest, {
    code: episode.code,
    subject: episode.subject,
  });
  assert.ok(
    document.getElementById("prep-folder-status").textContent.includes(
      createdFolderPath,
    ),
  );
  assert.ok(
    collectText(document.getElementById("episode-picker-list").children[0]).includes(
      "No files yet",
    ),
    "the episode picker should refresh after folder creation",
  );
  assert.equal(createFolderButton.disabled, true);
  assert.ok(
    document
      .getElementById("prep-folder-action-note")
      .textContent.includes(createdFolderPath),
  );
  context.setActiveTab("generation");
  assert.equal(
    document.getElementById("tab-prep").style.display,
    "block",
    "programmatic tab changes must not bypass file readiness",
  );

  const readyEpisode = {
    ...episode,
    folderExists: true,
    folderPath: "/drive/13-03 - A useful conversation",
    mp3Path: "/drive/ths-13-03.mp3",
    transcriptMdPath: "/drive/ths-13-03.md",
    transcriptVttPath: "/drive/ths-13-03.vtt",
    status: { kind: "ready", label: "Not started" },
  };
  episodes = [readyEpisode];
  await context.refreshEpisodePicker();
  const refreshedRow = document.getElementById("episode-picker-list").children[0];
  assert.ok(refreshedRow.className.includes("selectable"));
  assert.ok(
    !refreshedRow.className.includes("current"),
    "newly ready files should let the selected Prep episode load",
  );
  refreshedRow.click();
  assert.equal(document.getElementById("tab-generation").style.display, "block");
  assert.equal(
    document.getElementById("tab-button-generation").disabled,
    false,
  );
}

async function testReadyEpisodeDefaultsToGeneration() {
  const { context, document } = loadApp({
    formValues: {
      mp3Path: "",
      transcriptMdPath: "",
      transcriptVttPath: "",
    },
    fetchImpl: async (url) => {
      if (url === "/api/discover") {
        return { ok: false, status: 500 };
      }
      if (url === "/api/episode-list") {
        return {
          ok: true,
          json: async () => ({ success: true, source: "notion", episodes: [] }),
        };
      }
      throw new Error("not used");
    },
  });
  const episode = {
    code: "13-04",
    name: "Ready episode",
    subject: "Ready episode",
    notionBacked: true,
    folderExists: true,
    mp3Path: "/drive/ths-13-04.mp3",
    transcriptMdPath: "/drive/ths-13-04.md",
    transcriptVttPath: "/drive/ths-13-04.vtt",
    status: { kind: "ready", label: "Not started" },
  };

  await context.loadEpisodeFromPicker(episode);
  assert.equal(
    document.getElementById("tab-generation").style.display,
    "block",
  );
  for (const id of [
    "tab-button-generation",
    "tab-button-clips",
    "tab-button-social",
    "tab-button-publish",
  ]) {
    assert.equal(document.getElementById(id).disabled, false);
  }
}

async function testStaleDiscoveryCannotReplacePrepSelection() {
  let resolveDiscovery;
  const discoveryResponse = new Promise((resolve) => {
    resolveDiscovery = resolve;
  });
  const { context, document } = loadApp({
    formValues: {
      mp3Path: "/old/ths-13-02.mp3",
      transcriptMdPath: "/old/ths-13-02.md",
      transcriptVttPath: "/old/ths-13-02.vtt",
      episodeTitle: "Old episode",
      mainTopic: "",
      description: "",
      publishDate: "",
    },
    fetchImpl: (url) => {
      if (url === "/api/discover") {
        return discoveryResponse;
      }
      if (url === "/api/episode-list") {
        return Promise.resolve({
          ok: true,
          json: async () => ({ success: true, source: "notion", episodes: [] }),
        });
      }
      return Promise.reject(new Error("not used"));
    },
  });
  const selectedEpisode = {
    code: "13-03",
    name: "Upcoming episode",
    subject: "New prep selection",
    notionBacked: true,
    folderExists: false,
    status: { kind: "ready", label: "Not prepped" },
  };

  context.loadEpisodeFromPicker(selectedEpisode);
  const eventBytes = new TextEncoder().encode(
    `${JSON.stringify({
      type: "result",
      success: true,
      discovered: { episodeTitle: "Stale old title" },
    })}\n`,
  );
  let sent = false;
  resolveDiscovery({
    ok: true,
    body: {
      getReader: () => ({
        read: async () => {
          if (sent) {
            return { done: true };
          }
          sent = true;
          return { done: false, value: eventBytes };
        },
      }),
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(
    document.getElementById("tab-prep").style.display,
    "block",
  );
  assert.equal(
    context.document.getElementById("run-form").elements.namedItem("episodeTitle").value,
    "New prep selection",
  );
}

Promise.all([
  testUnrecordedEpisodeUsesPrepAndGatesOtherTabs(),
  testReadyEpisodeDefaultsToGeneration(),
  testStaleDiscoveryCannotReplacePrepSelection(),
])
  .then(() => console.log("episode preparation tab tests passed"))
  .catch((error) => {
    console.error("episode preparation tab tests failed:", error);
    process.exitCode = 1;
  });
