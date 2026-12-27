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
  "refresh-episode-files-button",
  "prep-folder-action-note",
  "prep-todoist-status",
  "prep-todoist-link",
  "create-todoist-project-button",
  "reset-todoist-dates-button",
  "delete-todoist-project-button",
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
  confirmImpl = () => false,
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
      confirm: confirmImpl,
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

const { setVideoRenderProgressUi, setAiAnalysisProgressUi } = context;
const videoProgressPanel = document.getElementById("video-render-progress");
const videoProgressText = document.getElementById("video-render-progress-text");
const videoProgressPercent = document.getElementById(
  "video-render-progress-percent",
);
const videoProgressFill = document.getElementById("video-render-progress-fill");

setVideoRenderProgressUi(true, {
  phase: "segments",
  current: 3,
  total: 10,
  percent: 42,
  etaSeconds: 125,
});
assert.equal(videoProgressPanel.style.display, "block");
assert.equal(videoProgressPercent.textContent, "42%");
assert.equal(videoProgressFill.style.width, "42%");
assert.ok(videoProgressText.textContent.includes("segment 3/10"));
assert.ok(videoProgressText.textContent.includes("ETA 2m 5s"));

setVideoRenderProgressUi(true, { phase: "mux", percent: 97 });
assert.ok(videoProgressText.textContent.includes("muxing audio/video"));
assert.equal(videoProgressFill.style.width, "97%");

setVideoRenderProgressUi(false);
assert.equal(videoProgressPanel.style.display, "none");

const aiProgressPanel = document.getElementById("ai-analysis-progress");
const aiProgressText = document.getElementById("ai-analysis-progress-text");
const aiProgressPercent = document.getElementById(
  "ai-analysis-progress-percent",
);
const aiProgressFill = document.getElementById("ai-analysis-progress-fill");

setAiAnalysisProgressUi(true, { stage: "transcript-check" });
assert.equal(aiProgressPanel.style.display, "block");
assert.equal(aiProgressPercent.textContent, "1/3");
assert.equal(aiProgressFill.style.width, "15%");
assert.ok(aiProgressText.textContent.includes("checking the transcript"));

setAiAnalysisProgressUi(true, { stage: "clip-selection" });
assert.equal(aiProgressPercent.textContent, "2/3");
assert.equal(aiProgressFill.style.width, "50%");
assert.ok(aiProgressText.textContent.includes("picking clips"));

setAiAnalysisProgressUi(true, {
  stage: "social-posts",
  note: "waiting for API quota, resuming 20:30:00",
});
assert.equal(aiProgressPercent.textContent, "3/3");
assert.equal(aiProgressFill.style.width, "85%");
assert.ok(aiProgressText.textContent.includes("paused"));
assert.ok(aiProgressText.textContent.includes("waiting for API quota"));

setAiAnalysisProgressUi(false);
assert.equal(aiProgressPanel.style.display, "none");

// Buffer early-schedule gate and open-day slot assignment.
const {
  getBufferEarlyScheduleBlock,
  getAvailableBufferDayOptions,
} = context;

const earlyBlock = getBufferEarlyScheduleBlock(
  "2026-12-30T19:00:00+00:00",
  new Date("2026-12-26T15:00:00Z"),
);
assert.ok(earlyBlock, "scheduling 4 days early should be blocked");
assert.equal(earlyBlock.daysUntil, 4);
assert.equal(
  getBufferEarlyScheduleBlock(
    "2026-12-30T19:00:00+00:00",
    new Date("2026-12-27T10:00:00Z"),
  ),
  null,
  "scheduling 3 calendar days early should be allowed",
);

const weekOptions = [
  { value: "2026-12-24", label: "Thu 24 Dec" },
  { value: "2026-12-25", label: "Fri 25 Dec" },
  { value: "2026-12-26", label: "Sat 26 Dec" },
  { value: "2026-12-27", label: "Sun 27 Dec" },
  { value: "2026-12-28", label: "Mon 28 Dec" },
  { value: "2026-12-29", label: "Tue 29 Dec" },
];
const openOptions = getAvailableBufferDayOptions(
  weekOptions,
  new Set(["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"]),
);
assert.deepEqual(
  openOptions.map((option) => option.value),
  ["2026-12-28", "2026-12-29"],
  "remaining clips should use Monday and Tuesday when Thu-Sun are booked",
);
assert.deepEqual(
  getAvailableBufferDayOptions(
    weekOptions,
    new Set(weekOptions.map((option) => option.value)),
  ).length,
  weekOptions.length,
  "falls back to full list when every day is already booked",
);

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
    status: { kind: "ready", label: "Not Prepped" },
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
  assert.ok(collectText(row).includes("Not Prepped"));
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

async function testEpisodePickerShowsSingleLifecycleStatus() {
  const { context, document } = loadApp({
    fetchImpl: async (url) => {
      if (url !== "/api/episode-list") {
        throw new Error(`unexpected request: ${url}`);
      }
      return {
        ok: true,
        json: async () => ({
          success: true,
          source: "notion",
          episodes: [
            {
              code: "13-03",
              name: "Recorded episode",
              notionBacked: true,
              status: { kind: "recorded", label: "Recorded" },
            },
            {
              code: "13-04",
              name: "Not prepped episode",
              notionBacked: true,
              status: { kind: "ready", label: "Not Prepped" },
            },
          ],
        }),
      };
    },
  });
  await context.refreshEpisodePicker();

  const [recordedRow, unpreppedRow] =
    document.getElementById("episode-picker-list").children;
  for (const row of [recordedRow, unpreppedRow]) {
    assert.equal(
      row.children.filter((child) =>
        child.className.startsWith("episode-pick-status"),
      ).length,
      1,
      "show a single lifecycle badge per episode",
    );
  }
  assert.ok(collectText(recordedRow).includes("Recorded"));
  assert.ok(collectText(unpreppedRow).includes("Not Prepped"));
}

testEpisodePickerShowsSingleLifecycleStatus()
  .then(() => console.log("episode picker single status tests passed"))
  .catch((error) => {
    console.error("episode picker single status tests failed:", error);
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
    status: { kind: "ready", label: "Not Prepped" },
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
  const refreshEpisodeFilesButton = document.getElementById(
    "refresh-episode-files-button",
  );
  assert.equal(createFolderButton.hidden, false);
  assert.equal(refreshEpisodeFilesButton.hidden, false);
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
  assert.equal(
    createFolderButton.hidden,
    true,
    "hide the Create Folder button after the folder exists",
  );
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

async function testPrepRefreshLoadsGenerationWhenFilesAreReady() {
  const episode = {
    code: "13-03",
    name: "Upcoming episode",
    subject: "A useful conversation",
    notionBacked: true,
    folderExists: false,
    mp3Path: null,
    transcriptMdPath: null,
    transcriptVttPath: null,
    status: { kind: "ready", label: "Not Prepped" },
  };
  let episodes = [episode];
  const { context, document } = loadApp({
    formValues: {
      mp3Path: "",
      transcriptMdPath: "",
      transcriptVttPath: "",
    },
    fetchImpl: async (url) => {
      if (url === "/api/episode-list") {
        return {
          ok: true,
          json: async () => ({
            success: true,
            source: "notion",
            episodes,
          }),
        };
      }
      if (url === "/api/discover") {
        return { ok: false, status: 500 };
      }
      throw new Error(`unexpected request: ${url}`);
    },
  });

  await context.refreshEpisodePicker();
  document.getElementById("episode-picker-list").children[0].click();
  assert.equal(document.getElementById("tab-prep").style.display, "block");
  await document.getElementById("refresh-episode-files-button").click();
  assert.equal(document.getElementById("tab-prep").style.display, "block");
  assert.ok(
    document.getElementById("prep-folder-action-note").textContent.includes(
      "MP3, Markdown transcript, VTT transcript",
    ),
    "show which files are still missing",
  );

  episodes = [
    {
      ...episode,
      folderExists: true,
      folderPath: "/drive/13-03 - A useful conversation",
      mp3Path: "/drive/ths-13-03.mp3",
      transcriptMdPath: "/drive/ths-13-03.md",
      transcriptVttPath: "/drive/ths-13-03.vtt",
      status: { kind: "ready", label: "Not started" },
    },
  ];
  await document.getElementById("refresh-episode-files-button").click();

  assert.equal(document.getElementById("tab-generation").style.display, "block");
  assert.equal(
    context.document.getElementById("run-form").elements.namedItem("mp3Path").value,
    "/drive/ths-13-03.mp3",
  );
  assert.ok(
    context.document.getElementById("result").textContent.includes(
      "required source files found",
    ),
  );
}

async function testSelectingEpisodeClosesPickerOnFirstUse() {
  const { context, document } = loadApp({
    formValues: {
      mp3Path: "/drive/ths-13-02.mp3",
      transcriptMdPath: "/drive/ths-13-02.md",
      transcriptVttPath: "/drive/ths-13-02.vtt",
    },
    fetchImpl: async (url) => {
      if (url === "/api/discover") {
        return { ok: false, status: 500 };
      }
      if (url === "/api/episode-list") {
        return {
          ok: true,
          json: async () => ({
            success: true,
            source: "notion",
            episodes: [
              {
                code: "13-02",
                name: "Current episode",
                mp3Path: "/drive/ths-13-02.mp3",
                transcriptMdPath: "/drive/ths-13-02.md",
                transcriptVttPath: "/drive/ths-13-02.vtt",
                status: { kind: "ready", label: "Not started" },
              },
              {
                code: "13-03",
                name: "Planned episode",
                subject: "Planned episode",
                notionBacked: true,
                status: { kind: "ready", label: "Not Prepped" },
              },
            ],
          }),
        };
      }
      throw new Error(`unexpected request: ${url}`);
    },
  });

  await context.refreshEpisodePicker();
  const picker = document.getElementById("episode-picker");
  picker.open = true;
  await document.getElementById("episode-picker-list").children[1].click();
  assert.equal(picker.open, false);
}

async function testReadyEpisodeDefaultsToGeneration() {
  const { context, document } = loadApp({
    formValues: {
      mp3Path: "",
      transcriptMdPath: "",
      transcriptVttPath: "",
      episodeTitle: "",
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
  assert.equal(
    document
      .getElementById("run-form")
      .elements.namedItem("episodeTitle").value,
    "",
    "the Notion subject must not override the title derived from the source files",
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

function testApproveExplainsDirtyWrongBranch() {
  const { context, document, resultBox } = loadApp();
  context.applyGitStatus({
    clean: false,
    branch: "fix/postprocess",
    episodeBranch: "episodes/13-04-village-in-the-shade",
    switched: false,
  });

  const approveButton = document.getElementById("approve-button");
  assert.equal(approveButton.disabled, true);
  assert.match(approveButton.title, /currently on "fix\/postprocess"/);
  assert.match(
    approveButton.title,
    /requires "episodes\/13-04-village-in-the-shade"/,
  );
  assert.match(approveButton.title, /commit or stash/i);
  assert.ok(resultBox.textContent.includes(approveButton.title));
}

async function testGeneratedAndDoneEpisodesDefaultToPublish() {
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
      if (url.startsWith("/api/episode-state?dir=")) {
        return {
          ok: true,
          json: async () => ({ exists: true, phase: "generated", jobs: {} }),
        };
      }
      throw new Error(`unexpected request: ${url}`);
    },
  });
  const sourceFiles = {
    mp3Path: "/drive/ths-13-04.mp3",
    transcriptMdPath: "/drive/ths-13-04.md",
    transcriptVttPath: "/drive/ths-13-04.vtt",
  };
  for (const status of [
    { kind: "progress", label: "Generated" },
    { kind: "done", label: "Done" },
    { kind: "error", label: "Live - missing: MP3 public" },
  ]) {
    await context.loadEpisodeFromPicker({
      code: "13-04",
      name: "Finished episode",
      subject: "Finished episode",
      ...sourceFiles,
      status,
    });
    assert.equal(
      document.getElementById("tab-publish").style.display,
      "block",
      `${status.label} episodes should open Publish`,
    );
  }

  await context.loadEpisodeFromPicker({
    code: "13-05",
    name: "Archived episode",
    subject: "Archived episode",
    outputDir: "/episodes/13-05-archived",
    status: { kind: "done", label: "Done" },
  });
  assert.equal(document.getElementById("tab-publish").style.display, "block");
  assert.equal(document.getElementById("tab-button-publish").disabled, false);
}

async function testStartupDefaultsDoneEpisodeToPublish() {
  const { document } = loadApp({
    initialTab: "prep",
    formValues: {
      mp3Path: "/drive/ths-13-04.mp3",
      transcriptMdPath: "/drive/ths-13-04.md",
      transcriptVttPath: "/drive/ths-13-04.vtt",
    },
    fetchImpl: async (url) => {
      if (url === "/api/discover") {
        return { ok: false, status: 500 };
      }
      if (url === "/api/episode-list") {
        return {
          ok: true,
          json: async () => ({
            success: true,
            source: "notion",
            episodes: [
              {
                code: "13-04",
                name: "Finished episode",
                subject: "Finished episode",
                status: { kind: "done", label: "Done" },
              },
              {
                code: "13-05",
                name: "Upcoming episode",
                subject: "Upcoming episode",
                nextUpcoming: true,
                notionBacked: true,
                status: { kind: "ready", label: "Not Prepped" },
              },
            ],
          }),
        };
      }
      throw new Error(`unexpected request: ${url}`);
    },
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(
    document.getElementById("tab-publish").style.display,
    "block",
    "a Done episode should override a previously remembered Prep tab at startup",
  );
}

async function testStartupSelectsUpcomingEpisodeWhenEmpty() {
  const { document } = loadApp({
    fetchImpl: async (url) => {
      if (url === "/api/episode-list") {
        return {
          ok: true,
          json: async () => ({
            success: true,
            source: "notion",
            episodes: [
              {
                code: "13-05",
                name: "Upcoming episode",
                subject: "Upcoming episode",
                releaseDate: "2026-12-25",
                nextUpcoming: true,
                notionBacked: true,
                status: { kind: "ready", label: "Not Prepped" },
              },
            ],
          }),
        };
      }
      throw new Error(`unexpected request: ${url}`);
    },
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(
    document.getElementById("prep-episode-code").textContent,
    "13-05",
    "the earliest upcoming episode should be selected when startup has no episode",
  );
  assert.equal(document.getElementById("tab-prep").style.display, "block");
}

async function testStartupSelectsCachedUpcomingBeforeRefresh() {
  const cacheKey = "ths-postprocess-episode-list-v1";
  const releaseDateAfterDays = (days) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0"),
    ].join("-");
  };
  let resolveEpisodeList;
  const pendingEpisodeList = new Promise((resolve) => {
    resolveEpisodeList = resolve;
  });
  const { document } = loadApp({
    storageEntries: {
      [cacheKey]: JSON.stringify([
        {
          code: "13-04",
          name: "Cached upcoming episode",
          subject: "Cached upcoming episode",
          releaseDate: releaseDateAfterDays(2),
          notionBacked: true,
          status: { kind: "ready", label: "Not Prepped" },
        },
      ]),
    },
    fetchImpl: async (url) => {
      if (url !== "/api/episode-list") {
        throw new Error(`unexpected request: ${url}`);
      }
      return pendingEpisodeList;
    },
  });

  assert.equal(
    document.getElementById("prep-episode-code").textContent,
    "13-04",
    "cached upcoming episode should be selected before the live list responds",
  );

  resolveEpisodeList({
    ok: true,
    json: async () => ({
      success: true,
      source: "notion",
      episodes: [
        {
          code: "13-05",
          name: "Updated upcoming episode",
          subject: "Updated upcoming episode",
          releaseDate: releaseDateAfterDays(3),
          nextUpcoming: true,
          notionBacked: true,
          status: { kind: "ready", label: "Not Prepped" },
        },
      ],
    }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(
    document.getElementById("prep-episode-code").textContent,
    "13-05",
    "live Notion results should correct a stale cached selection",
  );
}

async function testStartupDoesNotOverrideManualTabSelection() {
  let resolveEpisodeList;
  const pendingEpisodeList = new Promise((resolve) => {
    resolveEpisodeList = resolve;
  });
  const { document } = loadApp({
    initialTab: "generation",
    formValues: {
      mp3Path: "/drive/ths-13-04.mp3",
      transcriptMdPath: "/drive/ths-13-04.md",
      transcriptVttPath: "/drive/ths-13-04.vtt",
    },
    fetchImpl: async (url) => {
      if (url === "/api/discover") {
        return { ok: false, status: 500 };
      }
      if (url === "/api/episode-list") {
        return pendingEpisodeList;
      }
      throw new Error(`unexpected request: ${url}`);
    },
  });

  document.getElementById("tab-button-prep").click();
  resolveEpisodeList({
    ok: true,
    json: async () => ({
      success: true,
      source: "notion",
      episodes: [
        {
          code: "13-04",
          name: "Finished episode",
          subject: "Finished episode",
          status: { kind: "done", label: "Done" },
        },
      ],
    }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(document.getElementById("tab-prep").style.display, "block");
}

async function testTodoistPrepActions() {
  let project = null;
  let failCreate = true;
  let holdCreateRequest = false;
  let resolveCreateRequest;
  let confirmationAccepted = false;
  const actionCalls = [];
  const { context, document } = loadApp({
    confirmImpl: () => confirmationAccepted,
    fetchImpl: async (url, options = {}) => {
      if (url.startsWith("/api/prep/todoist?code=")) {
        return {
          ok: true,
          json: async () => ({ success: true, configured: true, project }),
        };
      }
      if (url.startsWith("/api/prep/todoist/")) {
        const action = url.slice("/api/prep/todoist/".length);
        actionCalls.push({ action, payload: JSON.parse(options.body) });
        if (action === "create") {
          if (failCreate) {
            return {
              ok: false,
              status: 400,
              json: async () => ({
                success: false,
                error: "Todoist rejected an invalid due date format",
              }),
            };
          }
          if (holdCreateRequest) {
            return new Promise((resolve) => {
              resolveCreateRequest = resolve;
            });
          }
          project = {
            name: "THS 13-03 - A useful conversation",
            url: "https://todoist.com/app/project/project-1",
            status: "ready",
          };
          return {
            ok: true,
            status: 201,
            json: async () => ({ success: true, project }),
          };
        }
        if (action === "reset-dates") {
          return {
            ok: true,
            json: async () => ({
              success: true,
              updated: 20,
              skipped: 2,
            }),
          };
        }
        if (action === "delete") {
          project = null;
          return {
            ok: true,
            json: async () => ({
              success: true,
              projectName: "THS 13-03 - A useful conversation",
            }),
          };
        }
      }
      if (url === "/api/server-log") {
        return { ok: true, json: async () => ({ entries: [], last: 0 }) };
      }
      if (url === "/api/episode-list") {
        return {
          ok: true,
          json: async () => ({ success: true, source: "notion", episodes: [] }),
        };
      }
      if (url === "/api/discover") {
        return { ok: false, status: 400, json: async () => ({ success: false }) };
      }
      throw new Error(`unexpected request: ${url}`);
    },
  });

  const episode = {
    code: "13-03",
    name: "A useful conversation",
    subject: "A useful conversation",
    releaseDate: null,
    recordDate: null,
    notionBacked: true,
    status: { kind: "ready", label: "Not Prepped" },
  };
  await context.loadEpisodeFromPicker(episode);
  await context.refreshTodoistStatus(episode, { force: true });
  const createButton = document.getElementById("create-todoist-project-button");
  assert.equal(createButton.disabled, true);
  assert.equal(createButton.hidden, false);
  assert.match(
    document.getElementById("prep-todoist-status").textContent,
    /Release Date/,
  );

  const datedEpisode = { ...episode, releaseDate: "2026-12-18" };
  await context.loadEpisodeFromPicker(datedEpisode);
  await context.refreshTodoistStatus(datedEpisode, { force: true });
  assert.equal(createButton.disabled, false);
  await createButton.click();
  assert.equal(actionCalls[0].action, "create");
  assert.match(
    document.getElementById("prep-todoist-status").textContent,
    /invalid due date format/,
  );
  await context.refreshTodoistStatus(datedEpisode, { force: true });
  assert.match(
    document.getElementById("prep-todoist-status").textContent,
    /invalid due date format/,
    "refreshing Todoist status should not hide the action error",
  );

  failCreate = false;
  holdCreateRequest = true;
  project = {
    name: "THS 13-03 - A useful conversation",
    url: "https://todoist.com/app/project/project-1",
    status: "ready",
  };
  const pendingCreate = context.runTodoistAction("create");
  assert.equal(typeof resolveCreateRequest, "function");
  context.renderPrepTab();
  assert.equal(
    document.getElementById("prep-todoist-status").textContent,
    "Creating Todoist project and tasks...",
  );
  resolveCreateRequest({
    ok: true,
    status: 201,
    json: async () => ({ success: true, project }),
  });
  await pendingCreate;
  holdCreateRequest = false;
  assert.equal(actionCalls[1].action, "create");
  assert.deepEqual(actionCalls[1].payload, { code: "13-03" });
  assert.equal(
    document.getElementById("prep-todoist-status").textContent,
    "Created Todoist project: THS 13-03 - A useful conversation",
  );
  assert.equal(createButton.hidden, true);
  assert.equal(document.getElementById("prep-todoist-link").hidden, false);

  await document.getElementById("reset-todoist-dates-button").click();
  assert.equal(actionCalls[2].action, "reset-dates");
  assert.match(
    document.getElementById("prep-todoist-status").textContent,
    /Reset dates for 20 tasks; skipped 2/,
  );

  confirmationAccepted = true;
  await document.getElementById("delete-todoist-project-button").click();
  assert.equal(actionCalls[3].action, "delete");
  assert.equal(project, null);
  assert.equal(document.getElementById("delete-todoist-project-button").hidden, true);
  assert.equal(createButton.hidden, false);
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
    status: { kind: "ready", label: "Not Prepped" },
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
    context.document.getElementById("prep-episode-subject").textContent,
    "New prep selection",
    "the Notion subject remains visible in Prep",
  );
  assert.equal(
    context.document.getElementById("run-form").elements.namedItem("episodeTitle").value,
    "",
    "the Notion subject is not used as the episode title",
  );
}

Promise.all([
  testUnrecordedEpisodeUsesPrepAndGatesOtherTabs(),
  testPrepRefreshLoadsGenerationWhenFilesAreReady(),
  testSelectingEpisodeClosesPickerOnFirstUse(),
  testReadyEpisodeDefaultsToGeneration(),
  testApproveExplainsDirtyWrongBranch(),
  testGeneratedAndDoneEpisodesDefaultToPublish(),
  testStartupDefaultsDoneEpisodeToPublish(),
  testStartupSelectsUpcomingEpisodeWhenEmpty(),
  testStartupSelectsCachedUpcomingBeforeRefresh(),
  testStartupDoesNotOverrideManualTabSelection(),
  testTodoistPrepActions(),
  testStaleDiscoveryCannotReplacePrepSelection(),
])
  .then(() => console.log("episode preparation tab tests passed"))
  .catch((error) => {
    console.error("episode preparation tab tests failed:", error);
    process.exitCode = 1;
  });
