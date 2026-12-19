const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { NotionApiError, NotionTransportError } = require("../notion");
const {
  getCalendarDateInTimezone,
  startServer,
} = require("./server");

function shiftDate(date, days) {
  const shifted = new Date(`${date}T12:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

function notionEpisode({
  code,
  subject,
  releaseDate = null,
  greenhouse = false,
  status = "Planned",
}) {
  const [seasonNumber, episodeNumber] = code.split("-").map(Number);
  return {
    code,
    seasonNumber,
    episodeNumber,
    subject,
    status,
    greenhouse,
    releaseDate,
    recordDate: null,
    hosts: [],
    notionUrl: `https://notion.example/${code}`,
    googleDriveUrl: null,
  };
}

function makeEpisodeFolder(root, code, name, files = []) {
  const folder = path.join(root, `${code} - ${name}`);
  fs.mkdirSync(folder, { recursive: true });
  for (const file of files) {
    fs.writeFileSync(path.join(folder, file), "");
  }
}

async function requestEpisodeList({ repoRoot, listNotionEpisodesImpl }) {
  const lockPath = path.join(repoRoot, "test-server.lock");
  const server = startServer({
    port: 0,
    lockPath,
    repoRoot,
    listNotionEpisodesImpl,
  });
  try {
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/episode-list`,
    );
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function createTestRepo() {
  const repoRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "ths-episode-list-"),
  );
  const episodesRoot = path.join(repoRoot, "drive", "Episodes");
  fs.mkdirSync(episodesRoot, { recursive: true });
  fs.writeFileSync(
    path.join(repoRoot, "postprocess.config.json"),
    JSON.stringify({
      episodesRoot,
      outputRoot: "content/episode",
      timezone: "Europe/London",
      notion: { episodesDatabaseId: "episodes-db" },
    }),
  );
  fs.writeFileSync(
    path.join(repoRoot, "postprocess.config.local.json"),
    JSON.stringify({ notion: { apiKey: "test-key" } }),
  );
  fs.mkdirSync(path.join(repoRoot, "data"), { recursive: true });
  fs.writeFileSync(
    path.join(repoRoot, "data", "todoist-projects.json"),
    JSON.stringify({
      version: 1,
      episodes: {
        "13-02": { status: "ready" },
        "13-03": { status: "ready" },
        "13-04": { status: "ready" },
      },
    }),
  );
  return { repoRoot, episodesRoot };
}

async function main() {
  const today = getCalendarDateInTimezone(new Date(), "Europe/London");
  const { repoRoot, episodesRoot } = createTestRepo();
  makeEpisodeFolder(episodesRoot, "13-01", "Latest released", [
    "ths-13-01.mp3",
    "Transcript.md",
    "Transcript.vtt",
  ]);
  makeEpisodeFolder(episodesRoot, "13-02", "Today, no files");
  makeEpisodeFolder(episodesRoot, "13-08", "Folder without Todoist");
  makeEpisodeFolder(episodesRoot, "13-04", "Date not set");
  fs.mkdirSync(
    path.join(
      episodesRoot,
      "13-02 - Today, no files",
      "Recordings",
      "Zoom recording",
    ),
    { recursive: true },
  );
  fs.writeFileSync(
    path.join(
      episodesRoot,
      "13-02 - Today, no files",
      "Recordings",
      "Zoom recording",
      "raw-recording.wav",
    ),
    "",
  );
  const generatedEpisodeDir = path.join(
    repoRoot,
    "content",
    "episode",
    "2026",
    "13-01-latest-released",
  );
  fs.mkdirSync(generatedEpisodeDir, { recursive: true });

  const response = await requestEpisodeList({
    repoRoot,
    listNotionEpisodesImpl: async () => [
      notionEpisode({
        code: "12-24",
        subject: "Older released archive",
        releaseDate: shiftDate(today, -2),
      }),
      notionEpisode({
        code: "13-01",
        subject: "Latest released",
        releaseDate: shiftDate(today, -1),
      }),
      notionEpisode({
        code: "13-07",
        subject: "Tied latest release",
        releaseDate: shiftDate(today, -1),
      }),
      notionEpisode({
        code: "13-02",
        subject: "Today, no files",
        releaseDate: today,
      }),
      notionEpisode({
        code: "13-03",
        subject: "Upcoming without folder",
        releaseDate: shiftDate(today, 1),
      }),
      notionEpisode({
        code: "13-08",
        subject: "Folder without Todoist",
        releaseDate: shiftDate(today, 2),
      }),
      notionEpisode({ code: "13-04", subject: "Date not set" }),
      notionEpisode({
        code: "13-05",
        subject: "Greenhouse bonus",
        releaseDate: shiftDate(today, 3),
        greenhouse: true,
      }),
      notionEpisode({
        code: "13-06",
        subject: "Not planned",
        releaseDate: shiftDate(today, 3),
        status: "Unplanned",
      }),
    ],
  });

  assert.equal(response.status, 200);
  assert.equal(response.body.source, "notion");
  assert.equal(response.body.warning, null);
  assert.deepEqual(
    response.body.episodes.map((episode) => episode.code),
    ["13-01", "13-02", "13-03", "13-08", "13-04"],
  );
  assert.ok(
    !response.body.episodes.some((episode) => episode.code === "13-07"),
    "past Notion episodes without a local Drive folder should be omitted",
  );
  assert.equal(response.body.episodes[0].status.label, "Done");
  assert.equal(response.body.episodes[0].folderExists, true);
  assert.equal(response.body.episodes[0].outputDir, generatedEpisodeDir);
  assert.equal(response.body.episodes[1].status.label, "Recorded");
  assert.equal(response.body.episodes[1].nextUpcoming, true);
  assert.equal(response.body.episodes[2].nextUpcoming, false);
  assert.equal(response.body.episodes[2].status.label, "Not Prepped");
  assert.equal(response.body.episodes[2].folderExists, false);
  assert.equal(response.body.episodes[2].notionBacked, true);
  assert.equal(
    response.body.episodes[2].notionUrl,
    "https://notion.example/13-03",
  );
  assert.equal(response.body.episodes[3].status.label, "Not Prepped");
  assert.equal(response.body.episodes[3].folderExists, true);
  assert.equal(response.body.episodes[4].releaseDate, null);
  assert.equal(response.body.episodes[4].status.label, "Prepped");

  const offlineRepo = createTestRepo();
  makeEpisodeFolder(offlineRepo.episodesRoot, "13-01", "Local fallback");
  const fallback = await requestEpisodeList({
    repoRoot: offlineRepo.repoRoot,
    listNotionEpisodesImpl: async () => {
      throw new NotionTransportError("Notion API timed out");
    },
  });
  assert.equal(fallback.status, 200);
  assert.equal(fallback.body.source, "drive");
  assert.match(fallback.body.warning, /temporarily unavailable/);
  assert.deepEqual(
    fallback.body.episodes.map((episode) => episode.code),
    ["13-01"],
  );
  assert.equal(fallback.body.episodes[0].notionBacked, false);

  const authError = await requestEpisodeList({
    repoRoot: offlineRepo.repoRoot,
    listNotionEpisodesImpl: async () => {
      throw new NotionApiError(401, "unauthorized", "Unauthorized");
    },
  });
  assert.equal(authError.status, 400);
  assert.match(authError.body.error, /401.*unauthorized/);

  fs.rmSync(repoRoot, { recursive: true, force: true });
  fs.rmSync(offlineRepo.repoRoot, { recursive: true, force: true });
  console.log("episode list tests passed");
}

main().catch((error) => {
  console.error("episode list tests failed:", error.message);
  process.exitCode = 1;
});
