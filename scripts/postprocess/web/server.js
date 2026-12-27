const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const crypto = require("node:crypto");
const util = require("node:util");
const { spawnSync } = require("node:child_process");

// Everything the process prints (LLM retry waits, model failovers, background job
// errors) is kept in a ring buffer the UI tails - in the packaged app the real
// stdout goes to a log file nobody watches.
const SERVER_LOG_LIMIT = 300;
const serverLog = [];
let serverLogSeq = 0;
for (const level of ["log", "warn", "error"]) {
  const original = console[level].bind(console);
  console[level] = (...parts) => {
    serverLogSeq += 1;
    serverLog.push({
      seq: serverLogSeq,
      level,
      line: util.format(...parts),
    });
    if (serverLog.length > SERVER_LOG_LIMIT) {
      serverLog.shift();
    }
    original(...parts);
  };
}
const {
  runPipeline,
  discoverEpisodeData,
  resolveSeasonInfo,
  computeMp4RenderInputsHash,
} = require("../pipeline");
const { parseEpisodeFromMp3Path } = require("../parsers");
const {
  applyTranscriptFixes,
  quoteOccursIn,
  reviewTranscriptCached,
  selectTranscriptFixes,
} = require("../transcript-review");
const { resolveLlm } = require("../llm");
const {
  expandClipLlmCached,
  findClipLlmCached,
  suggestClipsLlmCached,
} = require("../clip-suggestions-llm");
const { suggestTitlesLlmCached } = require("../title-suggestions-llm");
const { stripSpeakerPrefix } = require("../clip-subtitles");
const {
  buildYoutubeDescription,
  readShowLinksFromConfig,
} = require("../youtube-description");
const {
  buildSocialEpisode,
  buildTumblrTags,
  composeTumblrPost,
  generateSocialPostsCached,
  hasCachedSocialPosts,
} = require("../social-posts");
const {
  resolveSpaces,
  setObjectAcl,
  sha256FileHex,
  uploadFileToSpaces,
} = require("../spaces");
const {
  createBufferVideoPost,
  getBufferEarlyScheduleBlock,
  listBufferChannels,
  resolveBuffer,
  ukEveningToUtcIso,
} = require("../buffer");
const {
  MANAGE_SCOPE,
  buildAuthUrl,
  ensureVideoInPlaylist,
  exchangeCodeForToken,
  getTokenChannel,
  refreshAccessToken,
  renderTitleTemplate,
  resolveYoutube,
  uploadVideoToYoutube,
} = require("../youtube");
const { parseVttCues } = require("../vtt");
const { generateClipVideos, generateVideoFromChapters } = require("../video");
const { loadPostprocessConfig } = require("../config");
const {
  TodoistApiError,
  TodoistTransportError,
  createTodoistClient,
  resolveTodoist,
} = require("../todoist");
const {
  createEpisodeTodoistProject,
  deleteEpisodeTodoistProject,
  getTodoistProject,
  readTodoistProjectStore,
  resetEpisodeTodoistDates,
} = require("../todoist-planner");
const {
  expandHome,
  listEpisodeSourceFolders,
} = require("../episode-discovery");
const {
  isNotionUnavailableError,
  listNotionEpisodes,
  resolveNotion,
} = require("../notion");
const { inferPublishDateForEpisode } = require("../sequence-inference");
const episodeState = require("../episode-state");
const {
  chapterImageOverridesPath,
  computeWaveformPeaks,
  normalizeTitle,
  parseByteRange,
  readJson,
  runCommand,
  writeJson,
} = require("../utils");

function slugify(input) {
  return String(input || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, 100);
}

function sanitizeEpisodeFolderSubject(subject) {
  return subject
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+|[. ]+$/g, "")
    .trim();
}

function parseDataUrl(dataUrl) {
  const match =
    /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(
      String(dataUrl || ""),
    );
  if (!match) {
    throw new Error("Invalid image data");
  }

  const mimeType = match[1].toLowerCase();
  const base64Data = match[2].replace(/\s+/g, "");
  const buffer = Buffer.from(base64Data, "base64");
  if (buffer.length === 0) {
    throw new Error("Uploaded image is empty");
  }

  let extension = ".jpg";
  if (mimeType.includes("png")) {
    extension = ".png";
  } else if (mimeType.includes("webp")) {
    extension = ".webp";
  }

  return { buffer, extension };
}

function extensionFromMimeType(mimeType, fallback = ".jpg") {
  const normalized = String(mimeType || "").toLowerCase();
  if (normalized.includes("png")) {
    return ".png";
  }
  if (normalized.includes("webp")) {
    return ".webp";
  }
  if (normalized.includes("gif")) {
    return ".gif";
  }
  if (normalized.includes("jpeg") || normalized.includes("jpg")) {
    return ".jpg";
  }
  return fallback;
}

function extensionFromUrl(imageUrl) {
  try {
    const parsed = new URL(imageUrl);
    const ext = path.extname(parsed.pathname).toLowerCase();
    if ([".jpg", ".jpeg", ".png", ".webp", ".gif"].includes(ext)) {
      return ext === ".jpeg" ? ".jpg" : ext;
    }
  } catch {
    return ".jpg";
  }
  return ".jpg";
}

function letterboxImageBufferToSquare(buffer, extension = ".png") {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ths-postprocess-"));
  const inputPath = path.join(tempDir, `input${extension || ".png"}`);
  const outputPath = path.join(tempDir, "output.png");

  try {
    fs.writeFileSync(inputPath, buffer);

    const result = runCommand("ffmpeg", [
      "-y",
      "-i",
      inputPath,
      "-vf",
      "pad=max(iw\\,ih):max(iw\\,ih):(ow-iw)/2:(oh-ih)/2:color=black",
      "-frames:v",
      "1",
      outputPath,
    ]);

    if (result.status !== 0) {
      throw new Error(
        result.stderr || result.stdout || "Failed to letterbox image",
      );
    }

    return {
      buffer: fs.readFileSync(outputPath),
      extension: ".png",
    };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

function resolveUrlMaybeRelative(baseUrl, value) {
  const raw = String(value || "").trim();
  if (!raw) {
    return null;
  }
  try {
    return new URL(raw, baseUrl).toString();
  } catch {
    return null;
  }
}

function extractImageUrlFromHtml(html, baseUrl) {
  const text = String(html || "");
  const patterns = [
    /<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]+content=["']([^"']+)["'][^>]*>/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image(?::secure_url)?["'][^>]*>/i,
    /<meta[^>]+name=["']twitter:image(?::src)?["'][^>]+content=["']([^"']+)["'][^>]*>/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image(?::src)?["'][^>]*>/i,
    /<link[^>]+rel=["']image_src["'][^>]+href=["']([^"']+)["'][^>]*>/i,
    /<img[^>]+src=["']([^"']+)["'][^>]*>/i,
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match && match[1]) {
      const resolved = resolveUrlMaybeRelative(baseUrl, match[1]);
      if (resolved && /^https?:\/\//i.test(resolved)) {
        return resolved;
      }
    }
  }

  return null;
}

function decodeHtmlEntities(text) {
  return String(text || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ");
}

async function fetchPageTitle(pageUrl) {
  let parsed;
  try {
    parsed = new URL(pageUrl);
  } catch {
    throw new Error("Invalid URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http(s) URLs are supported");
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(parsed.toString(), {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        "user-agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        accept: "text/html,application/xhtml+xml,*/*;q=0.8",
        "accept-language": "en-GB,en;q=0.9",
      },
    });
    if (!response.ok) {
      throw new Error(`Page fetch failed (${response.status})`);
    }
    const html = await response.text();
    const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    const title = match
      ? decodeHtmlEntities(match[1]).replace(/\s+/g, " ").trim()
      : "";
    if (!title) {
      throw new Error("Page has no title");
    }
    return title;
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error("Page fetch timed out");
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function downloadImageFromUrl(imageUrl) {
  let parsed;
  try {
    parsed = new URL(String(imageUrl || "").trim());
  } catch {
    throw new Error("Invalid image URL");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http(s) image URLs are supported");
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 20_000);

  try {
    const browserHeaders = {
      "user-agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      "accept-language": "en-GB,en;q=0.9,en-US;q=0.8",
      referer: `${parsed.origin}/`,
    };

    let response = await fetch(parsed.toString(), {
      signal: controller.signal,
      redirect: "follow",
      headers: browserHeaders,
    });

    if (response.status === 403) {
      // Retry once without referer since some CDNs block unexpected referers.
      response = await fetch(parsed.toString(), {
        signal: controller.signal,
        redirect: "follow",
        headers: {
          "user-agent": browserHeaders["user-agent"],
          accept: browserHeaders.accept,
          "accept-language": browserHeaders["accept-language"],
        },
      });
    }

    if (!response.ok) {
      throw new Error(
        `Failed to fetch image URL (${response.status}) - host blocked remote download`,
      );
    }

    let mimeType = String(response.headers.get("content-type") || "");
    if (!mimeType.toLowerCase().startsWith("image/")) {
      const isHtml = mimeType.toLowerCase().includes("text/html");
      if (!isHtml) {
        throw new Error("Dropped URL did not return an image");
      }

      const html = await response.text();
      const extractedImageUrl = extractImageUrlFromHtml(
        html,
        parsed.toString(),
      );
      if (!extractedImageUrl) {
        throw new Error("Dropped page URL did not contain an image we can use");
      }

      response = await fetch(extractedImageUrl, {
        signal: controller.signal,
        redirect: "follow",
        headers: browserHeaders,
      });

      if (!response.ok) {
        throw new Error(
          `Found page image URL but failed to fetch it (${response.status})`,
        );
      }

      mimeType = String(response.headers.get("content-type") || "");
      if (!mimeType.toLowerCase().startsWith("image/")) {
        throw new Error("Found page image URL but it did not return an image");
      }
    }

    const contentLength = Number(response.headers.get("content-length") || "0");
    if (Number.isFinite(contentLength) && contentLength > 15 * 1024 * 1024) {
      throw new Error("Image too large (max 15MB)");
    }

    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    if (buffer.length === 0) {
      throw new Error("Downloaded image is empty");
    }
    if (buffer.length > 15 * 1024 * 1024) {
      throw new Error("Image too large (max 15MB)");
    }

    const extension = extensionFromMimeType(
      mimeType,
      extensionFromUrl(parsed.toString()),
    );
    return { buffer, extension };
  } catch (error) {
    if (error && error.name === "AbortError") {
      throw new Error("Timed out downloading image URL");
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  // Status endpoints are polled on the same URL; never let a response be reused.
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload, null, 2));
}

function readRequestBody(req, { maxBytes = 2_000_000 } = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalLength = 0;
    req.on("data", (chunk) => {
      totalLength += chunk.length;
      if (totalLength > maxBytes) {
        reject(new Error("Request body too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function serveStaticFile(res, filePath, contentType) {
  try {
    const content = fs.readFileSync(filePath);
    res.statusCode = 200;
    res.setHeader("Content-Type", contentType);
    res.end(content);
  } catch {
    res.statusCode = 404;
    res.end("Not Found");
  }
}

const SERVABLE_IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp", ".gif"];

function isServableImagePath(filePath) {
  return SERVABLE_IMAGE_EXTENSIONS.includes(
    path.extname(filePath).toLowerCase(),
  );
}

function contentTypeForImage(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") {
    return "image/png";
  }
  if (ext === ".webp") {
    return "image/webp";
  }
  return "image/jpeg";
}

function toRepoRelativePath(repoRoot, filePath) {
  const relative = path.relative(repoRoot, filePath);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    return filePath;
  }
  return relative.split(path.sep).join("/");
}

function resolvePreferredClipImagePath({ resolvedMp3Path, resolvedImagePath }) {
  const episodeDir = path.dirname(resolvedMp3Path);
  const episodesRoot = path.dirname(episodeDir);
  const projectRoot = path.dirname(episodesRoot);
  const assetsDir = path.join(projectRoot, "Assets");

  const candidates = [
    "HarvestSeason-FullLogo-FullColor-01.png",
    "HarvestSeason-Final-PodcastArt-01.png",
    "logo.png",
    "thumbnail.png",
  ].map((name) => path.join(assetsDir, name));

  for (const candidatePath of candidates) {
    if (fs.existsSync(candidatePath)) {
      return candidatePath;
    }
  }

  return resolvedImagePath;
}

// Newline-delimited JSON over a chunked response: {type:"progress"} events while the
// work runs, then exactly one {type:"result"} or {type:"error"} to finish. The stream
// stays open for minutes, so a client that reloads or disconnects mid-run is normal -
// writes after that are dropped, and the response's error event must have a listener
// or the EPIPE would crash the whole server process.
function startNdjsonStream(res) {
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/x-ndjson");
  res.setHeader("Cache-Control", "no-store");
  res.flushHeaders?.();
  res.on("error", () => {});
  const write = (line) => {
    if (!res.writableEnded && !res.destroyed) {
      res.write(`${line}\n`);
    }
  };
  const end = (line) => {
    if (!res.writableEnded && !res.destroyed) {
      res.end(`${line}\n`);
    }
  };
  return {
    progress: (message) => {
      write(JSON.stringify({ type: "progress", message }));
    },
    result: (payload) => {
      end(JSON.stringify({ type: "result", ...payload }));
    },
    error: (message) => {
      end(JSON.stringify({ type: "error", error: message }));
    },
  };
}

// Client aborts are routine for served files - the audio preview cancels range
// requests on every seek - and neither pipe() nor the http layer attaches error
// handlers for us. Without them one aborted download kills the process.
function pipeFileToResponse(filePath, res, options) {
  const fileStream = fs.createReadStream(filePath, options);
  res.on("error", () => {});
  res.on("close", () => {
    fileStream.destroy();
  });
  fileStream.on("error", () => {
    res.destroy();
  });
  fileStream.pipe(res);
}

// The YouTube description text is needed both by its copy-paste endpoint and by the
// upload itself; everything comes from the episode's current index.md and the site's
// own config.toml.
function buildEpisodeYoutubeDescription({ repoRoot, episodeDir }) {
  const showLinks = readShowLinksFromConfig(
    fs.readFileSync(path.join(repoRoot, "config.toml"), "utf8"),
  );
  const baseUrl = (showLinks.baseUrl || "https://harvestseason.club/").replace(
    /\/+$/,
    "",
  );
  const episodeUrl = `${baseUrl}/${path
    .relative(path.join(repoRoot, "content"), episodeDir)
    .split(path.sep)
    .join("/")}/`;
  const description = buildYoutubeDescription({
    indexMdText: fs.readFileSync(path.join(episodeDir, "index.md"), "utf8"),
    episodeUrl,
    showLinks,
  });
  return { description, episodeUrl };
}

function deriveEpisodeOutputPaths({ repoRoot, discovered, mp3Path }) {
  const outputRoot = loadPostprocessConfig(repoRoot).outputRoot;

  const codePrefix = `${String(discovered.episodeMeta.seasonCode)}-${String(discovered.episodeMeta.episodeCode)}-`;
  const episodeFolderName = `${codePrefix}${slugify(discovered.episodeTitle)}`;
  let episodeDir = path.join(
    repoRoot,
    outputRoot,
    `year${String(discovered.seasonInfo.year)}`,
    String(discovered.seasonInfo.folder || ""),
    episodeFolderName,
  );
  // The slug follows the editable title; the code is the episode's identity. When
  // this title's directory holds no state but a sibling with the same code does, the
  // sibling is the episode - state, transcripts and all - until an Approve under the
  // new title migrates it.
  if (!fs.existsSync(path.join(episodeDir, episodeState.STATE_FILE_NAME))) {
    episodeDir =
      episodeState.findStateDirByCode(path.dirname(episodeDir), codePrefix) ||
      episodeDir;
  }
  const videoPath = path.join(
    path.dirname(mp3Path),
    `ths-${String(discovered.episodeMeta.seasonCode)}-${String(discovered.episodeMeta.episodeCode)}.mp4`,
  );

  return {
    episodeDir,
    videoPath,
  };
}

// Loading an episode should also mean being on its branch: an in-flight episode's
// generated files and state live only there. The switch only happens when it is
// safe - a clean tree (uncommitted work must never bleed across branches, and a
// dirty tree also means jobs may be mid-write) and a branch that actually carries
// unmerged work (a merged branch's stale tip would resurrect pre-merge files).
// Dirt that must not ride onto an episode branch. The episode's own folder is
// exactly what Approve is about to (re)write, and postprocess-state.json churn on
// other episodes (release-day bookkeeping after their PRs merged) rides into the
// next episode's PR by design - so neither blocks. Anything else - tool changes,
// hand edits to another episode's transcripts, a different episode's uncommitted
// generation - does.
function gitBlockingDirt(repoRoot, episodeCodePrefix) {
  return runCommand("git", ["status", "--porcelain"], { cwd: repoRoot })
    .stdout.split("\n")
    // The XY status columns are stripped by pattern, not position - runCommand
    // trims stdout, which eats the first line's leading status space.
    .map((line) => line.replace(/^[ MADRCU?!]{1,2}\s+/, "").replace(/"/g, ""))
    .filter(Boolean)
    .filter((entryPath) => {
      if (entryPath.endsWith("postprocess-state.json")) {
        return false;
      }
      if (episodeCodePrefix && entryPath.includes(`/${episodeCodePrefix}`)) {
        return false;
      }
      return true;
    });
}

function gitEpisodeBranchStatus({
  repoRoot,
  branchName,
  episodeCodePrefix,
  onProgress,
}) {
  const current = runCommand("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: repoRoot,
  }).stdout.trim();
  const clean = gitBlockingDirt(repoRoot, episodeCodePrefix).length === 0;
  const exists =
    runCommand("git", ["rev-parse", "--verify", "--quiet", branchName], {
      cwd: repoRoot,
    }).status === 0;

  let switched = false;
  if (
    exists &&
    clean &&
    current !== branchName &&
    !episodeState.hasActiveJobs()
  ) {
    const merged =
      runCommand("git", ["merge-base", "--is-ancestor", branchName, "HEAD"], {
        cwd: repoRoot,
      }).status === 0;
    // Switching may only move content/ - if the branch's tool files differ from
    // HEAD's (a tooling branch is checked out), the switch would revert the
    // running tool's own files on disk, so it is skipped.
    const toolSafe =
      merged ||
      runCommand(
        "git",
        ["diff", "--quiet", branchName, "HEAD", "--", ".", ":(exclude)content"],
        { cwd: repoRoot },
      ).status === 0;
    if (!merged && toolSafe) {
      const checkout = runCommand("git", ["checkout", branchName], {
        cwd: repoRoot,
      });
      if (checkout.status === 0) {
        switched = true;
        onProgress?.(`Switched to branch ${branchName}`);
      }
    }
  }

  return {
    branch: switched ? branchName : current,
    clean,
    branchExists: exists,
    switched,
    episodeBranch: branchName,
  };
}

// The picker needs an episode's output folder without knowing its title slug:
// output folders are named "SS-EE-slug" somewhere under outputRoot's year/season
// tree, so the code prefix alone identifies one.
function findEpisodeOutputDirByCode(repoRoot, codePrefix) {
  const outputRoot = path.join(
    repoRoot,
    loadPostprocessConfig(repoRoot).outputRoot,
  );
  const queue = [{ dir: outputRoot, depth: 0 }];
  // A retitled run leaves the old folder behind, so one code can match several
  // folders; the one holding the state file is the live one, in whatever order the
  // filesystem lists them.
  let firstMatch = null;
  while (queue.length > 0) {
    const { dir, depth } = queue.shift();
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }
      if (entry.name.startsWith(codePrefix)) {
        const candidate = path.join(dir, entry.name);
        if (fs.existsSync(episodeState.statePath(candidate))) {
          return candidate;
        }
        firstMatch = firstMatch || candidate;
        continue;
      }
      if (depth + 1 < 3) {
        queue.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
      }
    }
  }
  return firstMatch;
}

function getCalendarDateInTimezone(value, timezone) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid date: ${value}`);
  }
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type) => parts.find((item) => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function getNotionReleaseDay(value, timezone) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const text = String(value);
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (dateOnly) {
    const [, year, month, day] = dateOnly;
    const check = new Date(
      Date.UTC(Number(year), Number(month) - 1, Number(day)),
    );
    if (
      check.getUTCFullYear() !== Number(year) ||
      check.getUTCMonth() !== Number(month) - 1 ||
      check.getUTCDate() !== Number(day)
    ) {
      throw new Error(`Invalid Notion release date: ${text}`);
    }
    return text;
  }
  return getCalendarDateInTimezone(text, timezone);
}

function selectNotionEpisodesForPicker(
  episodes,
  { today, timezone, sourceCodes },
) {
  if (!Array.isArray(episodes)) {
    throw new Error("Notion episode list must be an array");
  }
  const candidates = episodes
    .filter(
      (episode) =>
        episode?.greenhouse === false &&
        episode.status === "Planned" &&
        /^\d{2}-\d{2}$/.test(String(episode.code || "")),
    )
    .map((episode) => ({
      episode,
      releaseDay: getNotionReleaseDay(episode.releaseDate, timezone),
    }));

  const latestPastDay = candidates.reduce(
    (latest, candidate) =>
      candidate.releaseDay &&
      candidate.releaseDay < today &&
      sourceCodes.has(candidate.episode.code) &&
      (!latest || candidate.releaseDay > latest)
        ? candidate.releaseDay
        : latest,
    null,
  );
  const selected = candidates
    .filter(
      ({ episode, releaseDay }) =>
        releaseDay === null ||
        releaseDay >= today ||
        (releaseDay === latestPastDay &&
          sourceCodes.has(episode.code)),
    )
    .sort((a, b) => {
      if (a.releaseDay === null) {
        return b.releaseDay === null
          ? a.episode.code.localeCompare(b.episode.code)
          : 1;
      }
      if (b.releaseDay === null) {
        return -1;
      }
      return (
        a.releaseDay.localeCompare(b.releaseDay) ||
        a.episode.code.localeCompare(b.episode.code)
      );
    });
  const nextUpcomingCode = selected.find(
    ({ releaseDay }) => releaseDay && releaseDay >= today,
  )?.episode.code;
  return selected.map(({ episode }) => ({
    ...episode,
    nextUpcoming: episode.code === nextUpcomingCode,
  }));
}

function listEpisodeSourceFoldersIfPresent(episodesRoot) {
  const root = expandHome(episodesRoot);
  try {
    if (!fs.statSync(root).isDirectory()) {
      throw new Error(`Episodes root is not a directory: ${root}`);
    }
  } catch (error) {
    if (error.code === "ENOENT") {
      return [];
    }
    throw error;
  }
  return listEpisodeSourceFolders({ episodesRoot });
}

function daysBetweenCalendarDates(start, end) {
  return (
    (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) /
    86_400_000
  );
}

function pidIsAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

// Turns the single-instance assumption into an enforced invariant: only one server may
// write episode state at a time, which is what makes runId-based interruption
// detection safe. A lock whose pid is dead is stale (a crash, a SIGKILL) and is
// reclaimed; a live pid means another instance really is running.
function acquireServerLock(lockPath) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.writeFileSync(
        lockPath,
        `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }, null, 2)}\n`,
        { flag: "wx" },
      );
      return true;
    } catch (error) {
      if (error.code !== "EEXIST") {
        throw error;
      }
      const existing = readJson(lockPath, {});
      if (existing.pid && pidIsAlive(existing.pid)) {
        return false;
      }
      fs.rmSync(lockPath, { force: true });
    }
  }
  return false;
}

function startServer({
  port = 4173,
  onPortConflict,
  lockPath,
  repoRoot: configuredRepoRoot,
  listNotionEpisodesImpl = listNotionEpisodes,
  createTodoistClientImpl = createTodoistClient,
} = {}) {
  const publicDir = path.join(__dirname, "public");
  const repoRoot = path.resolve(
    configuredRepoRoot || path.resolve(__dirname, "..", "..", ".."),
  );
  const manualImageDir = path.join(
    repoRoot,
    ".cache",
    "postprocess",
    "manual-images",
  );
  const chapterOverridesPath = chapterImageOverridesPath(repoRoot);
  // Gitignored but persistent (unlike the prunable cache): the YouTube refresh token
  // from the one-time browser authorization.
  const youtubeTokenPath = path.join(repoRoot, "data", "youtube-oauth.json");

  const serverLockPath =
    lockPath || path.join(repoRoot, ".cache", "postprocess", "server.lock");
  if (!acquireServerLock(serverLockPath)) {
    // The Electron app treats this like the port conflict it would have hit a moment
    // later: a dialog saying another instance is running, then quit.
    if (typeof onPortConflict === "function") {
      const server = http.createServer();
      setImmediate(() =>
        onPortConflict(new Error("Another postprocess server is running")),
      );
      return server;
    }
    console.error(
      `Another postprocess server is already running (${serverLockPath}).\n` +
        `Stop it first, or delete the lock file if it is stale.`,
    );
    process.exit(1);
  }
  const releaseServerLock = () => {
    try {
      if (readJson(serverLockPath, {}).pid === process.pid) {
        fs.rmSync(serverLockPath, { force: true });
      }
    } catch {
      // Releasing best-effort: a leftover lock self-heals via the pid check.
    }
  };
  process.on("exit", releaseServerLock);

  function saveChapterOverride(chapterTitle, filePath) {
    const key = normalizeTitle(chapterTitle);
    if (!key) {
      return;
    }
    const overrides = readJson(chapterOverridesPath, {});
    overrides[key] = toRepoRelativePath(repoRoot, filePath);
    writeJson(chapterOverridesPath, overrides);
  }

  function clearChapterOverride(chapterTitle) {
    const key = normalizeTitle(chapterTitle);
    if (!key) {
      return false;
    }
    const overrides = readJson(chapterOverridesPath, {});
    if (!(key in overrides)) {
      return false;
    }
    delete overrides[key];
    writeJson(chapterOverridesPath, overrides);
    return true;
  }

  async function waitForVideoCompletion(episodeDir, signal) {
    for (;;) {
      if (signal?.aborted) {
        const error = new Error("Clip generation cancelled");
        error.name = "AbortError";
        throw error;
      }
      const mp4 = (await episodeState.readState(episodeDir))?.jobs?.mp4Render;
      if (["failed", "interrupted"].includes(mp4?.status)) {
        throw new Error(mp4.error || "MP4 generation failed");
      }
      if (mp4?.status !== "running") {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }

  function buildClipGenerationState({
    status,
    total,
    current = 0,
    percent,
    outputs = [],
    error,
    waitingForVideo = false,
  }) {
    const safeTotal = Math.max(0, Number(total || 0));
    const safeCurrent = Math.max(0, Number(current || 0));
    // Time-weighted percent from the renderer when available; clip count otherwise.
    const safePercent = Number.isFinite(Number(percent))
      ? Math.max(0, Math.min(100, Math.round(Number(percent))))
      : safeTotal > 0
        ? Math.round((safeCurrent / safeTotal) * 100)
        : 0;
    return {
      status,
      total: safeTotal,
      current: safeCurrent,
      remaining: Math.max(0, safeTotal - safeCurrent),
      percent: safePercent,
      outputs,
      waitingForVideo,
      ...(error ? { error } : {}),
    };
  }

  async function startQueuedClipGeneration({
    episodeDir,
    clipSuggestions,
    preferredClipImagePath,
    resolvedMp3Path,
    episodeTitle,
    episodeDateString,
    transcriptVttText,
  }) {
    const abortController = new AbortController();
    const total = clipSuggestions.length;
    const initialState = await episodeState.readState(episodeDir);
    const shouldWaitForVideo =
      initialState?.jobs?.mp4Render?.status === "running";

    await episodeState.startJob(
      episodeDir,
      "clipGeneration",
      buildClipGenerationState({
        status: shouldWaitForVideo ? "waiting" : "running",
        total,
        current: 0,
        outputs: [],
        waitingForVideo: shouldWaitForVideo,
      }),
      abortController,
    );

    setImmediate(async () => {
      const clipBaseDirectory = path.dirname(resolvedMp3Path);
      const clipOutputDir = path.join(clipBaseDirectory, "clip-videos");
      // The renderer reports through onProgress, including mid-render; remembered here
      // so a failure can still say how far the run got.
      let lastProgress = { current: 0, percent: 0 };

      try {
        if (shouldWaitForVideo) {
          await waitForVideoCompletion(episodeDir, abortController.signal);
          await episodeState.patchJob(
            episodeDir,
            "clipGeneration",
            buildClipGenerationState({
              status: "running",
              total,
              current: 0,
              outputs: [],
              waitingForVideo: false,
            }),
          );
        }

        const outputs = await generateClipVideos({
          clipSuggestions,
          imagePath: preferredClipImagePath,
          mp3Path: resolvedMp3Path,
          outputDir: clipOutputDir,
          workDir: path.join(clipOutputDir, ".work"),
          episodeTitle,
          episodeDateString,
          transcriptVttText,
          signal: abortController.signal,
          onProgress: (progress) => {
            lastProgress = progress;
            episodeState
              .patchJob(
                episodeDir,
                "clipGeneration",
                buildClipGenerationState({
                  status: "running",
                  total: progress.total,
                  current: progress.current,
                  percent: progress.percent,
                  outputs: [],
                  waitingForVideo: false,
                }),
              )
              .catch(() => {});
          },
        });

        await episodeState.finishJob(
          episodeDir,
          "clipGeneration",
          buildClipGenerationState({
            status: "completed",
            total,
            current: total,
            outputs,
            waitingForVideo: false,
          }),
        );
      } catch (error) {
        const outcome = abortController.signal.aborted
          ? { status: "cancelled" }
          : { status: "failed", error: error.message };
        await episodeState
          .finishJob(
            episodeDir,
            "clipGeneration",
            buildClipGenerationState({
              ...outcome,
              total,
              current: lastProgress.current,
              percent: lastProgress.percent,
              outputs: [],
              waitingForVideo: false,
            }),
          )
          .catch(() => {});
      }
    });
  }

  const server = http.createServer(async (req, res) => {
    if (!req.url) {
      res.statusCode = 400;
      res.end("Bad Request");
      return;
    }

    const parsedUrl = new URL(req.url, `http://localhost:${port}`);
    const pathname = parsedUrl.pathname;

    if (req.method === "GET" && pathname === "/") {
      serveStaticFile(
        res,
        path.join(publicDir, "index.html"),
        "text/html; charset=utf-8",
      );
      return;
    }

    if (req.method === "GET" && pathname === "/app.js") {
      serveStaticFile(
        res,
        path.join(publicDir, "app.js"),
        "application/javascript; charset=utf-8",
      );
      return;
    }

    if (req.method === "GET" && pathname === "/styles.css") {
      serveStaticFile(
        res,
        path.join(publicDir, "styles.css"),
        "text/css; charset=utf-8",
      );
      return;
    }

    if (req.method === "GET" && pathname === "/api/image") {
      const imagePath = parsedUrl.searchParams.get("path");
      if (
        !imagePath ||
        !path.isAbsolute(imagePath) ||
        !isServableImagePath(imagePath)
      ) {
        res.statusCode = 400;
        res.end("Bad image path");
        return;
      }

      try {
        const stat = fs.statSync(imagePath);
        if (!stat.isFile()) {
          res.statusCode = 404;
          res.end("Not Found");
          return;
        }

        res.statusCode = 200;
        res.setHeader("Content-Type", contentTypeForImage(imagePath));
        res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
        pipeFileToResponse(imagePath, res);
      } catch {
        res.statusCode = 404;
        res.end("Not Found");
      }
      return;
    }

    // Streams the episode MP3 with Range support so the browser can seek straight to a
    // clip's start time for in-card preview, without any pre-generated audio files.
    if (req.method === "GET" && pathname === "/api/audio") {
      const audioPath = parsedUrl.searchParams.get("path");
      if (
        !audioPath ||
        !path.isAbsolute(audioPath) ||
        path.extname(audioPath).toLowerCase() !== ".mp3"
      ) {
        res.statusCode = 400;
        res.end("Bad audio path");
        return;
      }

      try {
        const stat = fs.statSync(audioPath);
        if (!stat.isFile()) {
          res.statusCode = 404;
          res.end("Not Found");
          return;
        }

        const range = parseByteRange(req.headers.range, stat.size);
        res.setHeader("Accept-Ranges", "bytes");
        res.setHeader("Content-Type", "audio/mpeg");
        res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");

        if (range === "unsatisfiable") {
          res.statusCode = 416;
          res.setHeader("Content-Range", `bytes */${stat.size}`);
          res.end();
          return;
        }

        if (range) {
          res.statusCode = 206;
          res.setHeader(
            "Content-Range",
            `bytes ${range.start}-${range.end}/${stat.size}`,
          );
          res.setHeader("Content-Length", range.end - range.start + 1);
          pipeFileToResponse(audioPath, res, {
            start: range.start,
            end: range.end,
          });
          return;
        }

        res.statusCode = 200;
        res.setHeader("Content-Length", stat.size);
        pipeFileToResponse(audioPath, res);
      } catch {
        res.statusCode = 404;
        res.end("Not Found");
      }
      return;
    }

    if (req.method === "POST" && pathname === "/api/discover") {
      const body = await readRequestBody(req);
      // Streamed NDJSON: progress events go out the moment each pipeline step starts,
      // instead of arriving as a lump when the whole request finishes.
      const stream = startNdjsonStream(res);
      try {
        const payload = JSON.parse(body || "{}");

        // Being on the episode's branch comes first, so the overrides and state
        // read below describe the branch's version of the episode.
        let gitStatus = null;
        try {
          const meta = parseEpisodeFromMp3Path(payload.mp3Path);
          gitStatus = gitEpisodeBranchStatus({
            repoRoot,
            branchName: `ep-${meta.seasonCode}-${meta.episodeCode}`,
            episodeCodePrefix: `${meta.seasonCode}-${meta.episodeCode}-`,
            onProgress: stream.progress,
          });
        } catch {
          // No parseable episode code - nothing to switch to.
        }

        // Review-phase edits saved before any generation (title, topic, description,
        // links) come back into the derived values, so a restart or crash never
        // loses them. The empty form fields on a fresh page defer to the overrides;
        // typed values win. Found via the episode code, which needs no discovery.
        let reviewOverrides = null;
        try {
          const meta = parseEpisodeFromMp3Path(payload.mp3Path);
          const season = resolveSeasonInfo(meta);
          const stateDir = episodeState.findStateDirByCode(
            path.join(
              repoRoot,
              loadPostprocessConfig(repoRoot).outputRoot,
              `year${season.year}`,
              season.folder,
            ),
            `${meta.seasonCode}-${meta.episodeCode}-`,
          );
          reviewOverrides = stateDir
            ? (await episodeState.readState(stateDir))?.reviewOverrides || null
            : null;
        } catch {
          // No parseable episode code yet; discovery derives everything itself.
        }

        const discovered = await discoverEpisodeData({
          mp3Path: payload.mp3Path,
          transcriptMdPath: payload.transcriptMdPath,
          transcriptVttPath: payload.transcriptVttPath,
          episodeTitle:
            payload.episodeTitle || reviewOverrides?.episodeTitle || undefined,
          // An empty field normally defers to the saved override (a fresh page must
          // restore edits), but a topic edit clears the description on purpose so a
          // new one is derived - the client says so explicitly.
          description:
            payload.description ||
            (payload.rederiveDescription
              ? undefined
              : reviewOverrides?.description) ||
            undefined,
          mainTopic:
            payload.mainTopic || reviewOverrides?.mainTopic || undefined,
          publishDate:
            payload.publishDate || reviewOverrides?.publishDate || undefined,
          onProgress: stream.progress,
        });

        const { episodeDir } = deriveEpisodeOutputPaths({
          repoRoot,
          discovered,
          mp3Path: payload.mp3Path,
        });
        // The single per-episode state file: phase, jobs, and everything a previous
        // run persisted. Reading it also settles any job orphaned by a dead process.
        const state = await episodeState.readState(episodeDir);

        // Medium-confidence review findings come back too, minus any whose quote no
        // longer appears in the episode transcript - those were applied (or hand-
        // fixed) and would only offer a fix that cannot land.
        const episodeMdPath = path.join(episodeDir, "transcript.md");
        const episodeMdText =
          state && fs.existsSync(episodeMdPath)
            ? fs.readFileSync(episodeMdPath, "utf8")
            : null;
        const dismissedTranscriptFixes = Array.isArray(
          state?.dismissedTranscriptFixes,
        )
          ? state.dismissedTranscriptFixes
          : [];
        const existingTranscriptFindings =
          episodeMdText && Array.isArray(state?.transcriptReview?.findings)
            ? state.transcriptReview.findings.filter(
                (finding) =>
                  finding.confidence !== "high" &&
                  !dismissedTranscriptFixes.includes(finding.quote) &&
                  quoteOccursIn(episodeMdText, finding.quote),
              )
            : [];

        stream.result({
          success: true,
          discovered: {
            episodeTitle: discovered.episodeTitle,
            episodeMeta: discovered.episodeMeta,
            seasonInfo: discovered.seasonInfo,
            description: discovered.description,
            mainTopic: discovered.mainTopic,
            dateString: discovered.dateString,
            clipSuggestions: discovered.clipSuggestions,
            chapters: discovered.chapters.map((ch) => ({
              timeLabel: ch.timeLabel,
              title: ch.title,
              durationSeconds: ch.durationSeconds,
              imageSource: ch.imageSource,
              imagePath: ch.imagePath,
              defaultImagePath: ch.defaultImagePath,
            })),
            hiddenLinkTitles: discovered.hiddenLinkTitles,
            transcriptChecks: {
              totalMatches:
                discovered.profanityMatches.transcriptMd.length +
                discovered.profanityMatches.transcriptVtt.length,
              transcriptMd: discovered.profanityMatches.transcriptMd,
              transcriptVtt: discovered.profanityMatches.transcriptVtt,
            },
            audioQc: discovered.audioQc,
            episodeDir,
            git: gitStatus,
            phase: state?.phase || null,
            jobs: state?.jobs || {},
            mp3Upload: state?.mp3Upload || null,
            youtubeUpload: state?.youtubeUpload || null,
            existingClipSuggestions: Array.isArray(state?.clipSuggestions)
              ? state.clipSuggestions
              : [],
            existingClipApprovals: Array.isArray(state?.clipApprovals)
              ? state.clipApprovals
              : null,
            existingTranscriptFindings,
            dismissedTranscriptFixes,
            shownotesLinkSeeds:
              discovered.shownotesLinkSeeds || discovered.hiddenLinks,
            existingShownotesLinks: Array.isArray(state?.shownotesLinks)
              ? state.shownotesLinks
              : Array.isArray(state?.reviewOverrides?.shownotesLinks)
                ? state.reviewOverrides.shownotesLinks
                : null,
          },
          discoveryData: JSON.stringify(discovered),
        });
      } catch (error) {
        stream.error(error.message);
      }
      return;
    }

    // Title lookup for a pasted shownotes URL, so the user edits a sensible default
    // instead of typing every title from scratch.
    if (req.method === "POST" && pathname === "/api/fetch-link-title") {
      try {
        const body = await readRequestBody(req);
        const payload = JSON.parse(body || "{}");
        const title = await fetchPageTitle(String(payload.url || "").trim());
        sendJson(res, 200, { success: true, title });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    if (req.method === "POST" && pathname === "/api/upload-chapter-image") {
      try {
        const body = await readRequestBody(req, { maxBytes: 30 * 1024 * 1024 });
        const payload = JSON.parse(body || "{}");

        const chapterTitle = String(payload.chapterTitle || "").trim();
        if (!chapterTitle) {
          sendJson(res, 400, { success: false, error: "Missing chapterTitle" });
          return;
        }

        let imageData;
        if (payload.imageUrl) {
          imageData = await downloadImageFromUrl(payload.imageUrl);
        } else {
          imageData = parseDataUrl(payload.dataUrl);
        }

        imageData = letterboxImageBufferToSquare(
          imageData.buffer,
          imageData.extension,
        );

        const { buffer, extension } = imageData;
        if (buffer.length > 15 * 1024 * 1024) {
          sendJson(res, 400, {
            success: false,
            error: "Image too large (max 15MB)",
          });
          return;
        }

        fs.mkdirSync(manualImageDir, { recursive: true });
        const uniqueSuffix = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
        const fileName = `${slugify(chapterTitle) || "chapter"}-${uniqueSuffix}${extension}`;
        const filePath = path.join(manualImageDir, fileName);
        fs.writeFileSync(filePath, buffer);
        saveChapterOverride(chapterTitle, filePath);

        sendJson(res, 200, {
          success: true,
          imagePath: filePath,
        });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    if (req.method === "POST" && pathname === "/api/clear-chapter-image") {
      try {
        const body = await readRequestBody(req);
        const payload = JSON.parse(body || "{}");
        const chapterTitle = String(payload.chapterTitle || "").trim();
        if (!chapterTitle) {
          sendJson(res, 400, { success: false, error: "Missing chapterTitle" });
          return;
        }

        const cleared = clearChapterOverride(chapterTitle);
        sendJson(res, 200, { success: true, cleared });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    // The UI tails the server's console output from here: without ?after it hands
    // back only the current cursor (no history replay on page load), with it every
    // line printed since.
    if (req.method === "GET" && pathname === "/api/server-log") {
      const afterParam = parsedUrl.searchParams.get("after");
      const after = afterParam === null ? NaN : Number(afterParam);
      sendJson(res, 200, {
        last: serverLogSeq,
        entries: Number.isFinite(after)
          ? serverLog.filter((entry) => entry.seq > after)
          : [],
      });
      return;
    }

    if (req.method === "GET" && pathname === "/api/episode-state") {
      const episodeDir = parsedUrl.searchParams.get("dir");
      if (!episodeDir || !path.isAbsolute(episodeDir)) {
        sendJson(res, 400, {
          error: "Missing or invalid dir parameter",
        });
        return;
      }
      try {
        // exists:false is reported honestly: a run that is about to start writes the
        // file within moments, so the poller can tell that apart from state that was
        // deleted (or an episode folder renamed) and stop tracking it, instead of
        // showing "in progress" - and locking the UI - forever.
        const state = await episodeState.readState(episodeDir);
        sendJson(
          res,
          200,
          state ? { exists: true, ...state } : { exists: false },
        );
      } catch {
        sendJson(res, 200, { exists: false });
      }
      return;
    }

    // Peak amplitudes for the trim strip: the clip's window plus margin either side,
    // decoded to mono 8 kHz PCM and bucketed. The reported window end reflects what
    // was actually decoded, so a clip near the episode's end gets a truthful axis.
    if (req.method === "POST" && pathname === "/api/clip-waveform") {
      try {
        const body = await readRequestBody(req);
        const payload = JSON.parse(body || "{}");
        const mp3Path = String(payload.mp3Path || "").trim();
        const startSeconds = Number(payload.startSeconds);
        const endSeconds = Number(payload.endSeconds);
        if (!mp3Path || !path.isAbsolute(mp3Path) || !fs.existsSync(mp3Path)) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid mp3Path",
          });
          return;
        }
        if (
          !Number.isFinite(startSeconds) ||
          !Number.isFinite(endSeconds) ||
          endSeconds <= startSeconds
        ) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid clip time range",
          });
          return;
        }

        const margin = 15;
        const windowStart = Math.max(0, startSeconds - margin);
        const windowDuration = endSeconds + margin - windowStart;

        const decoded = spawnSync(
          "ffmpeg",
          [
            "-v",
            "error",
            "-ss",
            String(windowStart),
            "-t",
            String(windowDuration),
            "-i",
            mp3Path,
            "-ac",
            "1",
            "-ar",
            "8000",
            "-f",
            "s16le",
            "pipe:1",
          ],
          { maxBuffer: 64 * 1024 * 1024 },
        );
        if (decoded.status !== 0 || !decoded.stdout) {
          throw new Error(
            `ffmpeg decode failed: ${String(decoded.stderr || "").slice(0, 200)}`,
          );
        }

        const decodedSeconds = Math.floor(decoded.stdout.length / 2) / 8000;
        sendJson(res, 200, {
          success: true,
          windowStart,
          windowEnd: windowStart + decodedSeconds,
          peaks: computeWaveformPeaks(decoded.stdout, 600),
        });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    // The subtitle cues overlapping one clip's window, for the per-card transcript
    // editor. Reads the episode's written (fixed) transcript.vtt when it exists;
    // before a run there is only discovery-time text, which is served read-only since
    // edits are applied to the episode files.
    if (req.method === "POST" && pathname === "/api/clip-cues") {
      try {
        const body = await readRequestBody(req);
        const payload = JSON.parse(body || "{}");

        const discovered = payload.discoveryData
          ? JSON.parse(payload.discoveryData)
          : null;
        if (!discovered || !discovered.episodeMeta) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid discoveryData",
          });
          return;
        }
        const startSeconds = Number(payload.startSeconds);
        const endSeconds = Number(payload.endSeconds);
        if (
          !Number.isFinite(startSeconds) ||
          !Number.isFinite(endSeconds) ||
          endSeconds <= startSeconds
        ) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid clip time range",
          });
          return;
        }

        const { episodeDir } = deriveEpisodeOutputPaths({
          repoRoot,
          discovered,
          mp3Path: String(payload.mp3Path || ""),
        });
        const vttPath = path.join(episodeDir, "transcript.vtt");
        const editable =
          fs.existsSync(vttPath) &&
          fs.existsSync(path.join(episodeDir, "transcript.md"));
        const vttText = editable
          ? fs.readFileSync(vttPath, "utf8")
          : discovered.transcriptVttText;

        const cues = parseVttCues(vttText || "")
          .filter(
            (cue) =>
              cue.endSeconds > startSeconds && cue.startSeconds < endSeconds,
          )
          .map((cue) => ({
            startSeconds: cue.startSeconds,
            endSeconds: cue.endSeconds,
            speaker: (/^([^:\n]{1,30}):/.exec(cue.text) || [])[1] || null,
            speech: stripSpeakerPrefix(cue.text),
          }));

        sendJson(res, 200, { success: true, editable, cues });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    // Bluesky and Tumblr announcement posts, drafted by the LLM from the episode's
    // current description plus the AI clip hooks (template fallback without a key).
    // The UI opens both platforms' compose pages prefilled from the response - the
    // posting itself stays manual. Runs after the shownotes are final.
    if (req.method === "POST" && pathname === "/api/social-posts") {
      try {
        const body = await readRequestBody(req);
        const payload = JSON.parse(body || "{}");

        const discovered = payload.discoveryData
          ? JSON.parse(payload.discoveryData)
          : null;
        if (!discovered || !discovered.episodeMeta) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid discoveryData",
          });
          return;
        }
        const mp3Path = String(payload.mp3Path || "").trim();
        if (!mp3Path || !path.isAbsolute(mp3Path)) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid mp3Path",
          });
          return;
        }

        const { episodeDir } = deriveEpisodeOutputPaths({
          repoRoot,
          discovered,
          mp3Path,
        });
        const indexPath = path.join(episodeDir, "index.md");
        if (!fs.existsSync(indexPath)) {
          sendJson(res, 400, {
            success: false,
            error:
              "index.md not found - approve and generate the episode first",
          });
          return;
        }

        const state = await episodeState.readState(episodeDir);
        const episode = buildSocialEpisode({
          repoRoot,
          episodeDir,
          episodeTitle: discovered.episodeTitle,
          fallbackDescription: discovered.description,
          chapters: discovered.chapters,
          clipSuggestions: state?.clipSuggestions,
          mainTopic: discovered.mainTopic,
        });
        const cacheDir = path.join(
          repoRoot,
          ".cache",
          "postprocess",
          "social-posts",
        );
        const llm = resolveLlm(loadPostprocessConfig(repoRoot));

        // Hand edits (from the Social tab) are the final word: they are served
        // without touching the LLM or the cache, and they survive material changes
        // that would otherwise invalidate the generated drafts.
        const socialEdits = state?.socialEdits || null;

        // Only the compose-tab click sends posted - drafting alone doesn't count
        // as having announced the episode, which the picker's Done check needs.
        // An instant step: nothing runs, so it records straight into jobs in the
        // terminal shape finishJob would leave.
        if (payload.posted) {
          await episodeState.updateState(episodeDir, (current) =>
            current
              ? {
                  ...current,
                  jobs: {
                    ...current.jobs,
                    socialPosts: {
                      status: "completed",
                      finishedAt: new Date().toISOString(),
                    },
                  },
                }
              : null,
          );
        }

        // The checklist asks whether a click would be free before claiming the
        // drafts are ready; probing never touches the LLM.
        if (payload.probe) {
          sendJson(res, 200, {
            success: true,
            cached:
              Boolean(socialEdits) ||
              hasCachedSocialPosts({ cacheDir, llm, episode }),
            edited: Boolean(socialEdits),
          });
          return;
        }

        if (socialEdits) {
          const bluesky = String(socialEdits.bluesky || "");
          sendJson(res, 200, {
            success: true,
            edited: true,
            bluesky,
            tumblr: composeTumblrPost({
              title: socialEdits.tumblrTitle,
              body: socialEdits.tumblrBody,
              episodeUrl: episode.episodeUrl,
              mainTopic: episode.mainTopic,
            }),
            tumblrParts: {
              title: String(socialEdits.tumblrTitle || "").trim(),
              body: String(socialEdits.tumblrBody || "").trim(),
              url: episode.episodeUrl,
              tags: buildTumblrTags(episode.mainTopic),
            },
            blueskyLength: bluesky.trim().length,
            blueskyOverLimit: bluesky.trim().length > 300,
          });
          return;
        }

        const result = await generateSocialPostsCached({
          cacheDir,
          episode,
          llm,
        });

        sendJson(res, 200, {
          success: true,
          edited: false,
          bluesky: result.bluesky,
          tumblr: result.tumblr,
          tumblrParts: result.tumblrParts || null,
          blueskyLength: result.blueskyLength,
          blueskyOverLimit: result.blueskyOverLimit,
        });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    // Hand edits to the social drafts from the Social tab. Saved on the episode so
    // they survive refreshes and win over the generated drafts everywhere; null
    // edits means "back to the AI draft".
    if (req.method === "POST" && pathname === "/api/social-edits") {
      try {
        const body = await readRequestBody(req);
        const payload = JSON.parse(body || "{}");
        const discovered = payload.discoveryData
          ? JSON.parse(payload.discoveryData)
          : null;
        if (!discovered || !discovered.episodeMeta) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid discoveryData",
          });
          return;
        }
        const mp3Path = String(payload.mp3Path || "").trim();
        if (!mp3Path || !path.isAbsolute(mp3Path)) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid mp3Path",
          });
          return;
        }
        const { episodeDir } = deriveEpisodeOutputPaths({
          repoRoot,
          discovered,
          mp3Path,
        });

        const edits = payload.edits
          ? {
              bluesky: String(payload.edits.bluesky || ""),
              tumblrTitle: String(payload.edits.tumblrTitle || ""),
              tumblrBody: String(payload.edits.tumblrBody || ""),
              editedAt: new Date().toISOString(),
            }
          : null;
        await episodeState.updateState(episodeDir, (current) => {
          if (!current) {
            return current;
          }
          if (!edits) {
            const { socialEdits, ...rest } = current;
            return rest;
          }
          return { ...current, socialEdits: edits };
        });
        sendJson(res, 200, { success: true, edited: Boolean(edits) });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    // Review-phase edits (title, topic, description, publish date, links) saved as
    // they change, debounced by the client - so closing the app or a crash before
    // Approve never loses them. Creates the state file when it is the first thing to
    // persist; discovery reads the overrides back.
    if (req.method === "POST" && pathname === "/api/save-review-overrides") {
      try {
        const body = await readRequestBody(req);
        const payload = JSON.parse(body || "{}");

        const discovered = payload.discoveryData
          ? JSON.parse(payload.discoveryData)
          : null;
        if (!discovered || !discovered.episodeMeta) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid discoveryData",
          });
          return;
        }

        const { episodeDir } = deriveEpisodeOutputPaths({
          repoRoot,
          discovered,
          mp3Path: String(payload.mp3Path || ""),
        });
        const raw = payload.overrides || {};
        const reviewOverrides = {
          episodeTitle: String(raw.episodeTitle || "").trim() || null,
          description: String(raw.description || "").trim() || null,
          mainTopic: String(raw.mainTopic || "").trim() || null,
          publishDate: String(raw.publishDate || "").trim() || null,
          shownotesLinks: Array.isArray(raw.shownotesLinks)
            ? raw.shownotesLinks
                .map((link) => ({
                  title: String(link?.title || "").trim(),
                  url: String(link?.url || "").trim() || null,
                }))
                .filter((link) => link.title || link.url)
            : null,
        };

        await episodeState.updateState(episodeDir, (state) => ({
          ...(state || { phase: "discovered", jobs: {} }),
          reviewOverrides,
        }));
        sendJson(res, 200, { success: true });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    // Clip curation - trims, per-clip cue exclusions, approve/deny decisions - is
    // saved into the episode report as it changes, so an app restart or crash never
    // loses review work. The suggestions are stored whole; the approvals ride
    // alongside as a parallel array.
    if (req.method === "POST" && pathname === "/api/save-clip-curation") {
      try {
        const body = await readRequestBody(req);
        const payload = JSON.parse(body || "{}");

        const discovered = payload.discoveryData
          ? JSON.parse(payload.discoveryData)
          : null;
        if (!discovered || !discovered.episodeMeta) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid discoveryData",
          });
          return;
        }
        if (!Array.isArray(payload.clipSuggestions)) {
          sendJson(res, 400, {
            success: false,
            error: "Missing clipSuggestions",
          });
          return;
        }

        const { episodeDir } = deriveEpisodeOutputPaths({
          repoRoot,
          discovered,
          mp3Path: String(payload.mp3Path || ""),
        });
        const saved = await episodeState.updateState(episodeDir, (state) => {
          if (!state) {
            return null;
          }
          state.clipSuggestions = payload.clipSuggestions;
          state.clipApprovals = Array.isArray(payload.clipApprovals)
            ? payload.clipApprovals
            : null;
          return state;
        });
        sendJson(res, 200, { success: true, saved: Boolean(saved) });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    // Clear & Restart's server half: the state file is what discovery uses to restore
    // completed-run state, suggestions, links and fix memory - without deleting it a
    // "restart" resurrects everything it just cleared. Generated media and episode
    // content files are left alone; a re-approve rewrites those.
    if (req.method === "POST" && pathname === "/api/clear-episode-state") {
      try {
        const body = await readRequestBody(req);
        const payload = JSON.parse(body || "{}");

        const discovered = payload.discoveryData
          ? JSON.parse(payload.discoveryData)
          : null;
        if (!discovered || !discovered.episodeMeta) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid discoveryData",
          });
          return;
        }

        const { episodeDir } = deriveEpisodeOutputPaths({
          repoRoot,
          discovered,
          mp3Path: String(payload.mp3Path || ""),
        });

        // Refused while a job runs, and the delete is serialized behind any of that
        // job's queued writes; a straggler after the delete no-ops on the runId check.
        await episodeState.resetEpisodeState(episodeDir);
        sendJson(res, 200, { success: true });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    // A dismissed medium-confidence suggestion stays dismissed: the quote is
    // remembered in the state file and filtered out of every later discovery, so
    // saying "no" once is enough even though the review verdict itself is cached.
    if (
      req.method === "POST" &&
      pathname === "/api/dismiss-transcript-finding"
    ) {
      try {
        const body = await readRequestBody(req);
        const payload = JSON.parse(body || "{}");
        const episodeDir = String(payload.episodeDir || "").trim();
        const quote = String(payload.quote || "").trim();
        if (!episodeDir || !quote) {
          sendJson(res, 400, {
            success: false,
            error: "Missing episodeDir or quote",
          });
          return;
        }

        await episodeState.updateState(episodeDir, (state) => {
          if (!state) {
            return null;
          }
          const dismissed = Array.isArray(state.dismissedTranscriptFixes)
            ? state.dismissedTranscriptFixes
            : [];
          if (!dismissed.includes(quote)) {
            dismissed.push(quote);
          }
          state.dismissedTranscriptFixes = dismissed;
          return state;
        });
        sendJson(res, 200, { success: true });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    // Aborts an in-flight clip generation: the signal kills the current ffmpeg child,
    // the truncated output file is removed, and the job records "cancelled".
    if (req.method === "POST" && pathname === "/api/cancel-clip-generation") {
      try {
        const body = await readRequestBody(req);
        const payload = JSON.parse(body || "{}");
        const episodeDir = String(payload.episodeDir || "").trim();
        const controller = episodeDir
          ? episodeState.getJobAbortController(episodeDir, "clipGeneration")
          : null;
        if (!controller) {
          sendJson(res, 400, {
            success: false,
            error: "No clip generation in progress for that episode",
          });
          return;
        }
        controller.abort();
        sendJson(res, 200, { success: true });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    if (req.method === "POST" && pathname === "/api/generate-clip-videos") {
      try {
        const body = await readRequestBody(req);
        const payload = JSON.parse(body || "{}");

        const imagePath = String(payload.imagePath || "").trim();
        const mp3Path = String(payload.mp3Path || "").trim();
        const clipSuggestions = Array.isArray(payload.clipSuggestions)
          ? payload.clipSuggestions
          : [];
        const resolvedImagePath =
          imagePath && path.isAbsolute(imagePath) ? imagePath : null;
        const resolvedMp3Path =
          mp3Path && path.isAbsolute(mp3Path) ? mp3Path : null;

        if (!resolvedMp3Path || !fs.existsSync(resolvedMp3Path)) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid mp3Path",
          });
          return;
        }

        const discovered = payload.discoveryData
          ? JSON.parse(payload.discoveryData)
          : null;
        if (!discovered || !Array.isArray(discovered.chapters)) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid discoveryData",
          });
          return;
        }

        // After a page refresh the client no longer holds the run's cover path; the
        // discovery snapshot still carries the cover art extracted at discovery, so
        // clip generation works even without the Assets logo fallback.
        const fallbackCoverPath =
          discovered.fallbackCoverPath &&
          fs.existsSync(discovered.fallbackCoverPath)
            ? discovered.fallbackCoverPath
            : null;

        const clipBaseDirectory = path.dirname(resolvedMp3Path);
        const preferredClipImagePath = resolvePreferredClipImagePath({
          resolvedMp3Path,
          resolvedImagePath: resolvedImagePath || fallbackCoverPath,
        });

        if (!preferredClipImagePath || !fs.existsSync(preferredClipImagePath)) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid imagePath",
          });
          return;
        }

        const clipOutputDir = path.join(clipBaseDirectory, "clip-videos");
        const { episodeDir } = deriveEpisodeOutputPaths({
          repoRoot,
          discovered,
          mp3Path: resolvedMp3Path,
        });

        // A second run for the same episode would race the first over identical
        // output and work-dir file names.
        if (episodeState.isJobActive(episodeDir, "clipGeneration")) {
          sendJson(res, 409, {
            success: false,
            error:
              "Clip generation is already in progress for this episode - cancel it or wait for it to finish",
          });
          return;
        }

        // Clip subtitles read the episode's written transcript.vtt, which carries any
        // applied AI fixes, falling back to discovery-time text if the run has not
        // written it yet.
        const episodeVttPath = path.join(episodeDir, "transcript.vtt");
        const clipVttText = fs.existsSync(episodeVttPath)
          ? fs.readFileSync(episodeVttPath, "utf8")
          : discovered.transcriptVttText;

        await startQueuedClipGeneration({
          episodeDir,
          clipSuggestions,
          preferredClipImagePath,
          resolvedMp3Path,
          episodeTitle: discovered.episodeTitle,
          episodeDateString: discovered.dateString,
          transcriptVttText: clipVttText,
        });

        sendJson(res, 200, {
          success: true,
          outputDirectory: clipBaseDirectory,
          imagePathUsed: preferredClipImagePath,
          episodeDir,
        });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    // "Suggest more clips": the existing picks are declared to the model as
    // off-limits, and the new ones are appended - approvals on the existing set
    // survive untouched. Reads the episode's written (fixed) transcripts when they
    // exist, falling back to discovery-time text before a run.
    // "Find this moment": the user describes a moment and the model locates it. Found
    // clips join the list as ordinary undecided cards; overlap with existing clips is
    // fine here, the user asked for this moment specifically.
    if (req.method === "POST" && pathname === "/api/find-clip") {
      try {
        const body = await readRequestBody(req);
        const payload = JSON.parse(body || "{}");

        const discovered = payload.discoveryData
          ? JSON.parse(payload.discoveryData)
          : null;
        if (!discovered || !discovered.episodeMeta) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid discoveryData",
          });
          return;
        }
        const description = String(payload.description || "").trim();
        if (!description) {
          sendJson(res, 400, {
            success: false,
            error: "Describe the moment you want to find",
          });
          return;
        }

        const { episodeDir } = deriveEpisodeOutputPaths({
          repoRoot,
          discovered,
          mp3Path: String(payload.mp3Path || ""),
        });
        const mdPath = path.join(episodeDir, "transcript.md");
        const vttPath = path.join(episodeDir, "transcript.vtt");
        const mdText = fs.existsSync(mdPath)
          ? fs.readFileSync(mdPath, "utf8")
          : discovered.transcriptMdText;
        const vttText = fs.existsSync(vttPath)
          ? fs.readFileSync(vttPath, "utf8")
          : discovered.transcriptVttText;

        const llm = resolveLlm(loadPostprocessConfig(repoRoot));
        if (!llm) {
          sendJson(res, 400, {
            success: false,
            error: "Finding a moment needs an LLM API key",
          });
          return;
        }
        const existing = Array.isArray(payload.existingClipSuggestions)
          ? payload.existingClipSuggestions
          : [];
        const found = await findClipLlmCached({
          cacheDir: path.join(
            repoRoot,
            ".cache",
            "postprocess",
            "clip-suggestions",
          ),
          transcriptMdText: mdText,
          transcriptVttText: vttText,
          description,
          llm,
        });
        const combined = [...existing, ...found.suggestions];
        if (found.suggestions.length > 0) {
          await episodeState.updateState(episodeDir, (state) => {
            if (!state) {
              return null;
            }
            state.clipSuggestions = combined;
            return state;
          });
        }
        sendJson(res, 200, {
          success: true,
          clipSuggestions: combined,
          added: found.suggestions.length,
        });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    if (req.method === "POST" && pathname === "/api/clip-suggestions") {
      try {
        const body = await readRequestBody(req);
        const payload = JSON.parse(body || "{}");

        const discovered = payload.discoveryData
          ? JSON.parse(payload.discoveryData)
          : null;
        if (!discovered || !discovered.episodeMeta) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid discoveryData",
          });
          return;
        }

        const { episodeDir } = deriveEpisodeOutputPaths({
          repoRoot,
          discovered,
          mp3Path: String(payload.mp3Path || ""),
        });
        const mdPath = path.join(episodeDir, "transcript.md");
        const vttPath = path.join(episodeDir, "transcript.vtt");
        const mdText = fs.existsSync(mdPath)
          ? fs.readFileSync(mdPath, "utf8")
          : discovered.transcriptMdText;
        const vttText = fs.existsSync(vttPath)
          ? fs.readFileSync(vttPath, "utf8")
          : discovered.transcriptVttText;

        const llm = resolveLlm(loadPostprocessConfig(repoRoot));
        if (!llm) {
          sendJson(res, 400, {
            success: false,
            error: "More suggestions need an LLM API key",
          });
          return;
        }
        const existing = Array.isArray(payload.existingClipSuggestions)
          ? payload.existingClipSuggestions
          : [];
        // A set with no AI picks at all is the quota-outage fallback, not curation
        // worth preserving: the AI's full pick replaces it (nothing declared
        // off-limits) instead of squeezing new clips around heuristic guesses.
        const replacingHeuristics =
          existing.length > 0 &&
          existing.every((suggestion) => suggestion?.source !== "llm");
        const llmClips = await suggestClipsLlmCached({
          cacheDir: path.join(
            repoRoot,
            ".cache",
            "postprocess",
            "clip-suggestions",
          ),
          transcriptMdText: mdText,
          transcriptVttText: vttText,
          llm,
          avoidClips: replacingHeuristics ? [] : existing,
          maxSuggestions: replacingHeuristics ? undefined : 5,
        });
        const combined = replacingHeuristics
          ? llmClips.suggestions.length > 0
            ? llmClips.suggestions
            : existing
          : [...existing, ...llmClips.suggestions];
        if (llmClips.suggestions.length > 0) {
          await episodeState.updateState(episodeDir, (state) => {
            if (!state) {
              return null;
            }
            state.clipSuggestions = combined;
            state.clipSource = "llm";
            if (replacingHeuristics) {
              state.clipApprovals = null;
            }
            return state;
          });
        }
        sendJson(res, 200, {
          success: true,
          clipSuggestions: combined,
          added: llmClips.suggestions.length,
          replaced: replacingHeuristics && llmClips.suggestions.length > 0,
          source: "llm",
        });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    // The paste-ready caption blocks from clip-videos/captions.txt, keyed by clip
    // file name: the Buffer schedule panel prefills from the same text the user
    // pastes everywhere else (caption body, identity line, hashtags).
    if (req.method === "GET" && pathname === "/api/clip-captions") {
      const mp3Path = String(
        parsedUrl.searchParams.get("mp3Path") || "",
      ).trim();
      if (!mp3Path || !path.isAbsolute(mp3Path)) {
        sendJson(res, 400, {
          success: false,
          error: "Missing or invalid mp3Path",
        });
        return;
      }
      const captionsPath = path.join(
        path.dirname(mp3Path),
        "clip-videos",
        "captions.txt",
      );
      const captions = {};
      if (fs.existsSync(captionsPath)) {
        for (const raw of fs
          .readFileSync(captionsPath, "utf8")
          .split(/\n{2,}/)) {
          const [fileName, ...rest] = raw.trim().split("\n");
          if (fileName && rest.length > 0) {
            // The file packs each block tight (blank lines separate blocks); the
            // posted caption wants its parts - text, identity line, hashtags -
            // visually separated.
            captions[fileName.trim()] = rest.join("\n\n").trim();
          }
        }
      }
      sendJson(res, 200, { success: true, captions });
      return;
    }

    // The Studio deep link for the create-season-playlist button: the channel id
    // is public, it just is not derivable client-side.
    if (req.method === "GET" && pathname === "/api/youtube-channel") {
      const youtubeConfig = loadPostprocessConfig(repoRoot).youtube || {};
      sendJson(res, 200, { channelId: youtubeConfig.channelId || null });
      return;
    }

    if (req.method === "POST" && pathname === "/api/prep/create-drive-folder") {
      let payload;
      try {
        const body = await readRequestBody(req);
        payload = JSON.parse(body || "{}");
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
        return;
      }

      const code = typeof payload.code === "string" ? payload.code.trim() : "";
      const subject =
        typeof payload.subject === "string" ? payload.subject.trim() : "";
      if (!/^\d{2}-\d{2}$/.test(code)) {
        sendJson(res, 400, {
          success: false,
          error: "Episode code must use the SS-EE format",
        });
        return;
      }
      if (!subject) {
        sendJson(res, 400, {
          success: false,
          error: "Episode subject is required",
        });
        return;
      }

      const safeSubject = sanitizeEpisodeFolderSubject(subject);
      if (
        !safeSubject ||
        safeSubject === "." ||
        safeSubject === ".." ||
        path.basename(safeSubject) !== safeSubject
      ) {
        sendJson(res, 400, {
          success: false,
          error: "Episode subject does not contain a safe folder name",
        });
        return;
      }

      try {
        const config = loadPostprocessConfig(repoRoot);
        const episodesRoot = path.resolve(expandHome(config.episodesRoot));
        let entries = [];
        try {
          const rootStat = fs.statSync(episodesRoot);
          if (!rootStat.isDirectory()) {
            throw new Error(`Episodes root is not a directory: ${episodesRoot}`);
          }
          entries = fs.readdirSync(episodesRoot, { withFileTypes: true });
        } catch (error) {
          if (error.code !== "ENOENT") {
            throw error;
          }
        }

        const codePrefix = new RegExp(`^${code}(?:\\s*[-–—]\\s*|\\s*$)`);
        const existingFolder = entries.find(
          (entry) => entry.isDirectory() && codePrefix.test(entry.name),
        );
        if (existingFolder) {
          const folderPath = path.join(episodesRoot, existingFolder.name);
          sendJson(res, 409, {
            success: false,
            error: `An episode folder already exists for ${code}`,
            folderPath,
          });
          return;
        }

        const folderName = `${code} - ${safeSubject}`;
        const folderPath = path.resolve(episodesRoot, folderName);
        if (path.dirname(folderPath) !== episodesRoot) {
          sendJson(res, 400, {
            success: false,
            error: "Episode subject does not produce a safe folder path",
          });
          return;
        }

        fs.mkdirSync(episodesRoot, { recursive: true });
        try {
          fs.mkdirSync(folderPath);
        } catch (error) {
          if (error.code === "EEXIST") {
            sendJson(res, 409, {
              success: false,
              error: `An episode folder already exists for ${code}`,
              folderPath,
            });
            return;
          }
          throw error;
        }

        try {
          fs.mkdirSync(path.join(folderPath, "Recordings"));
        } catch (error) {
          try {
            fs.rmdirSync(folderPath);
          } catch (cleanupError) {
            error.message += `; the incomplete folder could not be removed at ${folderPath}: ${cleanupError.message}`;
          }
          throw error;
        }

        sendJson(res, 201, {
          success: true,
          code,
          folderPath,
          recordingsPath: path.join(folderPath, "Recordings"),
        });
      } catch (error) {
        sendJson(res, 500, { success: false, error: error.message });
      }
      return;
    }

    if (req.method === "GET" && pathname === "/api/prep/todoist") {
      try {
        const code = String(parsedUrl.searchParams.get("code") || "").trim();
        if (!/^\d{2}-\d{2}$/.test(code)) {
          sendJson(res, 400, {
            success: false,
            error: "Episode code must use the SS-EE format",
          });
          return;
        }
        const config = loadPostprocessConfig(repoRoot);
        const project = getTodoistProject(repoRoot, code);
        sendJson(res, 200, {
          success: true,
          configured: Boolean(resolveTodoist(config)),
          project: project
            ? {
                name: project.projectName,
                url: project.projectUrl,
                status: project.status,
              }
            : null,
        });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    if (
      req.method === "POST" &&
      [
        "/api/prep/todoist/create",
        "/api/prep/todoist/reset-dates",
        "/api/prep/todoist/delete",
      ].includes(pathname)
    ) {
      let payload;
      try {
        const body = await readRequestBody(req);
        payload = JSON.parse(body || "{}");
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
        return;
      }

      const code = typeof payload.code === "string" ? payload.code.trim() : "";
      if (!/^\d{2}-\d{2}$/.test(code)) {
        sendJson(res, 400, {
          success: false,
          error: "Episode code must use the SS-EE format",
        });
        return;
      }
      if (
        pathname === "/api/prep/todoist/delete" &&
        payload.confirm !== true
      ) {
        sendJson(res, 400, {
          success: false,
          error: "Explicit confirmation is required to remove a Todoist project",
        });
        return;
      }

      try {
        const config = loadPostprocessConfig(repoRoot);
        const todoist = resolveTodoist(config);
        if (!todoist) {
          sendJson(res, 400, {
            success: false,
            error:
              "Todoist is not configured - add todoist.apiKey to postprocess.config.local.json or set TODOIST_API_TOKEN",
          });
          return;
        }
        const client = createTodoistClientImpl(todoist);
        if (pathname === "/api/prep/todoist/delete") {
          const result = await deleteEpisodeTodoistProject({
            repoRoot,
            code,
            client,
          });
          sendJson(res, 200, { success: true, ...result });
          return;
        }

        const notion = resolveNotion(config);
        if (!notion) {
          sendJson(res, 400, {
            success: false,
            error:
              "Notion is not configured - a current Notion episode and Release Date are required",
          });
          return;
        }
        const notionEpisodes = await listNotionEpisodesImpl(notion);
        const episode = notionEpisodes.find((item) => item.code === code);
        if (!episode) {
          sendJson(res, 400, {
            success: false,
            error: `No current Notion episode found for ${code}`,
          });
          return;
        }

        if (pathname === "/api/prep/todoist/create") {
          const project = await createEpisodeTodoistProject({
            repoRoot,
            episode,
            timezone: config.timezone,
            parentProjectId: config.todoist.parentProjectId,
            client,
          });
          sendJson(res, 201, {
            success: true,
            project: {
              name: project.projectName,
              url: project.projectUrl,
              status: project.status,
            },
          });
          return;
        }

        const result = await resetEpisodeTodoistDates({
          repoRoot,
          episode,
          timezone: config.timezone,
          client,
        });
        sendJson(res, 200, { success: true, ...result });
      } catch (error) {
        const status =
          error instanceof TodoistApiError ||
          error instanceof TodoistTransportError
            ? 502
            : 400;
        sendJson(res, status, { success: false, error: error.message });
      }
      return;
    }

    // Notion is authoritative for planned episodes; local Drive/repository state
    // enriches each row. When Notion is unavailable, preserve the folder-only list
    // and explain that unrecorded episodes cannot be shown.
    if (req.method === "GET" && pathname === "/api/episode-list") {
      try {
        const config = loadPostprocessConfig(repoRoot);
        const notion = resolveNotion(config);
        let notionEpisodes = null;
        let warning = null;
        if (notion) {
          try {
            notionEpisodes = await listNotionEpisodesImpl(notion);
          } catch (error) {
            if (!isNotionUnavailableError(error)) {
              throw error;
            }
            warning = `Notion is temporarily unavailable: ${error.message}. Showing only episodes with local Drive folders.`;
          }
        } else {
          warning =
            "Notion is not configured. Showing only episodes with local Drive folders.";
        }

        const usingNotion = Array.isArray(notionEpisodes);
        const sources = usingNotion
          ? listEpisodeSourceFoldersIfPresent(config.episodesRoot)
          : listEpisodeSourceFolders({
              episodesRoot: config.episodesRoot,
            });
        const sourceByCode = new Map(
          sources.map((source) => [source.code, source]),
        );
        const todoistProjects = readTodoistProjectStore(repoRoot).episodes;
        const now = Date.now();
        const today = getCalendarDateInTimezone(new Date(now), config.timezone);
        const candidates = usingNotion
          ? selectNotionEpisodesForPicker(notionEpisodes, {
              today,
              timezone: config.timezone,
              sourceCodes: new Set(sources.map((source) => source.code)),
            }).map((notionEpisode) => ({
              notionEpisode,
              source: sourceByCode.get(notionEpisode.code) || null,
            }))
          : sources.map((source) => ({ source }));
        const episodes = [];
        for (const { notionEpisode, source } of candidates) {
          const code = notionEpisode?.code || source.code;
          const seasonNumber =
            notionEpisode?.seasonNumber ?? source.seasonNumber;
          const episodeNumber =
            notionEpisode?.episodeNumber ?? source.episodeNumber;
          const outputDir = findEpisodeOutputDirByCode(
            repoRoot,
            `${code}-`,
          );
          const state = outputDir
            ? await episodeState.readState(outputDir)
            : null;

          let indexDateString = null;
          if (outputDir) {
            try {
              const indexText = fs.readFileSync(
                path.join(outputDir, "index.md"),
                "utf8",
              );
              const match = /^date:\s*(\S+)/m.exec(indexText);
              if (match && !Number.isNaN(new Date(match[1]).getTime())) {
                indexDateString = match[1];
              }
            } catch {
              // Started but not generated yet - no index.md to read.
            }
          }

          let inferredDateString = null;
          if (!indexDateString && !state?.reviewOverrides?.publishDate) {
            try {
              inferredDateString = inferPublishDateForEpisode({
                contentEpisodeRoot: path.join(repoRoot, config.outputRoot),
                seasonNumber,
                episodeNumber,
                releaseTimeLocal: config.releaseTimeLocal,
                timezone: config.timezone,
              });
            } catch {
              inferredDateString = null;
            }
          }

          const localReleaseDate =
            indexDateString ||
            state?.reviewOverrides?.publishDate ||
            inferredDateString;
          const releaseDate = notionEpisode
            ? notionEpisode.releaseDate || null
            : localReleaseDate || null;
          const statusReleaseDate =
            notionEpisode?.releaseDate || indexDateString;

          const missing = [];
          if (!source?.mp3Path) {
            missing.push("MP3");
          }
          if (!source?.transcriptMdPath) {
            missing.push("transcript MD");
          }
          if (!source?.transcriptVttPath) {
            missing.push("transcript VTT");
          }
          const prepped = Boolean(
            source && todoistProjects[code]?.status === "ready",
          );
          const recorded = Boolean(source?.hasRecordingAudio && missing.length);

          let status;
          let released = false;
          let releasedAgoDays = null;
          if (statusReleaseDate) {
            if (notionEpisode?.releaseDate) {
              const statusDate = getNotionReleaseDay(
                notionEpisode.releaseDate,
                config.timezone,
              );
              released = statusDate < today;
              if (released) {
                releasedAgoDays = daysBetweenCalendarDates(statusDate, today);
              }
            } else {
              const statusTime = new Date(statusReleaseDate).getTime();
              released = !Number.isNaN(statusTime) && statusTime <= now;
              if (released) {
                releasedAgoDays = (now - statusTime) / 86_400_000;
              }
            }
          }
          if (released) {
            // Released by the calendar, but Done means every release step actually
            // happened. Steps are flagged only within a week of release: older
            // states predate some of the tracking fields (socialPosted, Buffer
            // schedules), and a week on, the moment for fixing has passed anyway.
            const missedSteps = [];
            if (state && releasedAgoDays <= 7) {
              if (state.mp3Upload?.acl !== "public-read") {
                missedSteps.push("MP3 public");
              }
              const youtube = state.youtubeUpload;
              if (
                !youtube?.videoId ||
                (youtube.publishAt &&
                  new Date(youtube.publishAt).getTime() > now)
              ) {
                missedSteps.push("YouTube");
              }
              if (state.jobs?.socialPosts?.status !== "completed") {
                missedSteps.push("socials");
              }
              if (
                (state.jobs?.clipGeneration?.outputs || []).length === 0 ||
                (state.clipSchedule || []).length === 0
              ) {
                missedSteps.push("clips");
              }
            }
            status =
              missedSteps.length === 0
                ? { kind: "done", label: "Done" }
                : {
                    kind: "error",
                    label: `Live - missing: ${missedSteps.join(", ")}`,
                  };
          } else if (missing.length === 3) {
            status = source
              ? { kind: "error", label: "No files yet" }
              : { kind: "ready", label: "Not prepped" };
          } else if (missing.length > 0) {
            status = { kind: "error", label: `Missing: ${missing.join(", ")}` };
          } else if (state?.phase === "generated") {
            status = { kind: "progress", label: "Generated" };
          } else if (state) {
            status = { kind: "progress", label: "In progress" };
          } else {
            status = { kind: "ready", label: "Not started" };
          }

          if (!released && missing.length > 0) {
            if (!prepped) {
              status = { kind: "ready", label: "Not Prepped" };
            } else if (recorded) {
              status = { kind: "recorded", label: "Recorded" };
            } else {
              status = { kind: "prepped", label: "Prepped" };
            }
          }

          episodes.push({
            code,
            name:
              notionEpisode?.subject || source?.name || "Untitled episode",
            subject: notionEpisode?.subject || null,
            recordDate: notionEpisode?.recordDate || null,
            hosts: notionEpisode?.hosts || [],
            notionUrl: notionEpisode?.notionUrl || null,
            googleDriveUrl: notionEpisode?.googleDriveUrl || null,
            outputDir,
            notionBacked: Boolean(notionEpisode),
            folderExists: Boolean(source),
            folderPath: source?.folderPath || null,
            mp3Path: source?.mp3Path || null,
            transcriptMdPath: source?.transcriptMdPath || null,
            transcriptVttPath: source?.transcriptVttPath || null,
            releaseDate,
            nextUpcoming: notionEpisode?.nextUpcoming === true,
            status,
          });
        }
        sendJson(res, 200, {
          success: true,
          source: usingNotion ? "notion" : "drive",
          warning,
          episodes,
        });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    // Buffer channels for the clip schedule panel: queried live, so a network
    // connected or removed in Buffer shows up without a config change.
    if (req.method === "GET" && pathname === "/api/buffer-channels") {
      try {
        const buffer = resolveBuffer(loadPostprocessConfig(repoRoot));
        if (!buffer) {
          sendJson(res, 400, {
            success: false,
            error:
              "Buffer is not configured - add buffer.apiKey to postprocess.config.local.json",
          });
          return;
        }
        const channels = await listBufferChannels(buffer);
        sendJson(res, 200, { success: true, channels });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    // Schedules rendered clips as dated video posts on Buffer: each clip's MP4 goes
    // up to Spaces public (Buffer has no upload endpoint - it fetches the URL when
    // the post goes out, days from now), then one post per selected channel is
    // created with dueAt set. Buffer does the publishing, so nothing needs to be
    // running here at post time. Streamed NDJSON: the uploads are the slow part and
    // their progress should reach the UI live.
    if (req.method === "POST" && pathname === "/api/schedule-clips") {
      const body = await readRequestBody(req);
      const stream = startNdjsonStream(res);
      try {
        const payload = JSON.parse(body || "{}");
        const discovered = payload.discoveryData
          ? JSON.parse(payload.discoveryData)
          : null;
        if (!discovered || !discovered.episodeMeta) {
          stream.error("Missing or invalid discoveryData");
          return;
        }
        const mp3Path = String(payload.mp3Path || "").trim();
        if (!mp3Path || !path.isAbsolute(mp3Path)) {
          stream.error("Missing or invalid mp3Path");
          return;
        }
        const channelIds = Array.isArray(payload.channelIds)
          ? payload.channelIds.map((id) => String(id)).filter(Boolean)
          : [];
        if (channelIds.length === 0) {
          stream.error("Pick at least one Buffer channel");
          return;
        }
        const clips = Array.isArray(payload.clips) ? payload.clips : [];
        if (clips.length === 0) {
          stream.error("Pick at least one clip to schedule");
          return;
        }

        const config = loadPostprocessConfig(repoRoot);
        const earlyBlock = getBufferEarlyScheduleBlock(discovered.dateString);
        if (earlyBlock) {
          stream.error(earlyBlock.message);
          return;
        }
        const buffer = resolveBuffer(config);
        if (!buffer) {
          stream.error(
            "Buffer is not configured - add buffer.apiKey to postprocess.config.local.json",
          );
          return;
        }
        const spaces = resolveSpaces(config);
        if (!spaces) {
          stream.error(
            "Spaces credentials are not configured - add spaces.accessKeyId and spaces.secretAccessKey to postprocess.config.local.json",
          );
          return;
        }

        const { episodeDir } = deriveEpisodeOutputPaths({
          repoRoot,
          discovered,
          mp3Path,
        });
        const clipDir = path.join(path.dirname(mp3Path), "clip-videos");

        // The channel's service picks the per-network metadata (YouTube requires a
        // video title and category), and the clip job's outputs carry each clip's
        // title.
        const channelsById = new Map(
          (await listBufferChannels(buffer)).map((channel) => [
            channel.id,
            channel,
          ]),
        );
        for (const channelId of channelIds) {
          if (!channelsById.has(channelId)) {
            stream.error(`Unknown Buffer channel: ${channelId}`);
            return;
          }
        }
        const existingState = await episodeState.readState(episodeDir);
        const outputsByFile = new Map(
          (existingState?.jobs?.clipGeneration?.outputs || []).map((output) => [
            path.basename(String(output.outputPath || "")),
            output,
          ]),
        );

        // All validation happens before the first upload, so a bad row can't leave
        // the batch half-scheduled.
        const plans = clips.map((clip) => {
          const fileName = path.basename(String(clip.fileName || "").trim());
          const filePath = path.join(clipDir, fileName);
          if (!fileName || !fs.existsSync(filePath)) {
            throw new Error(`Clip file not found: ${fileName || "(empty)"}`);
          }
          const caption = String(clip.caption || "").trim();
          if (!caption) {
            throw new Error(`Clip ${fileName} has an empty caption`);
          }
          return {
            fileName,
            filePath,
            caption,
            title:
              outputsByFile.get(fileName)?.title ||
              fileName.replace(/\.mp4$/i, ""),
            dueAt: ukEveningToUtcIso(String(clip.date || "").trim()),
          };
        });

        const scheduled = [];
        for (const plan of plans) {
          const sizeMb = (
            fs.statSync(plan.filePath).size /
            (1024 * 1024)
          ).toFixed(1);
          const key = `clips/${path.basename(episodeDir)}/${plan.fileName}`;
          stream.progress(
            `Uploading ${plan.fileName} (${sizeMb} MB) to ${spaces.bucket}/${key}...`,
          );
          const uploaded = await uploadFileToSpaces({
            filePath: plan.filePath,
            key,
            ...spaces,
            contentType: "video/mp4",
            acl: "public-read",
          });

          const posts = [];
          for (const channelId of channelIds) {
            const channel = channelsById.get(channelId);
            const post = await createBufferVideoPost({
              ...buffer,
              channelId,
              service: channel.service,
              title: plan.title,
              text: plan.caption,
              dueAt: plan.dueAt,
              videoUrl: uploaded.url,
            });
            posts.push({
              channelId,
              service: channel.service,
              postId: post.id,
            });
          }

          const entry = {
            fileName: plan.fileName,
            caption: plan.caption,
            videoUrl: uploaded.url,
            dueAt: plan.dueAt,
            posts,
            scheduledAt: new Date().toISOString(),
          };
          scheduled.push(entry);
          // Recorded clip by clip, so a failure partway still leaves an accurate
          // record of every post now sitting on Buffer and every video URL on
          // Spaces (the user wants those for cleaning up later).
          await episodeState.updateState(episodeDir, (current) =>
            current
              ? {
                  ...current,
                  clipSchedule: [
                    ...(current.clipSchedule || []).filter(
                      (existing) => existing.fileName !== entry.fileName,
                    ),
                    entry,
                  ],
                }
              : null,
          );
          stream.progress(
            `✓ ${plan.fileName} scheduled on ${posts.length} channel(s)`,
          );
        }

        stream.result({ success: true, scheduled });
      } catch (error) {
        stream.error(error.message);
      }
      return;
    }

    // Pushes the finished MP3 to DigitalOcean Spaces at the feed's enclosure key.
    // Only a generated episode qualifies: the file uploaded must be the one with the
    // chapter images embedded, and the embed happens during the run. Streamed NDJSON
    // so upload progress reaches the UI live; a repeat click with an unchanged file is
    // a no-op answered from the state file's upload record.
    if (req.method === "POST" && pathname === "/api/upload-mp3") {
      const body = await readRequestBody(req);
      const stream = startNdjsonStream(res);
      try {
        const payload = JSON.parse(body || "{}");

        const discovered = payload.discoveryData
          ? JSON.parse(payload.discoveryData)
          : null;
        if (!discovered || !discovered.episodeMeta) {
          stream.error("Missing or invalid discoveryData");
          return;
        }
        const mp3Path = String(payload.mp3Path || "").trim();
        if (!mp3Path || !path.isAbsolute(mp3Path) || !fs.existsSync(mp3Path)) {
          stream.error("Missing or invalid mp3Path");
          return;
        }

        const { episodeDir } = deriveEpisodeOutputPaths({
          repoRoot,
          discovered,
          mp3Path,
        });
        const state = await episodeState.readState(episodeDir);
        if (
          state?.phase !== "generated" ||
          !state.mp3ChapterImages?.completed
        ) {
          stream.error(
            "Approve and generate the episode first - the uploaded MP3 must carry the embedded chapter images",
          );
          return;
        }
        const key = String(state.episode?.podcastPath || "").trim();
        if (!key) {
          stream.error("The episode state has no podcastPath to upload to");
          return;
        }
        const spaces = resolveSpaces(loadPostprocessConfig(repoRoot));
        if (!spaces) {
          stream.error(
            "Spaces credentials are not configured - add spaces.accessKeyId and spaces.secretAccessKey to postprocess.config.local.json",
          );
          return;
        }

        const fileSha256 = await sha256FileHex(mp3Path);
        if (state.mp3Upload?.sha256 === fileSha256) {
          stream.result({
            success: true,
            alreadyUploaded: true,
            url: state.mp3Upload.url,
            size: state.mp3Upload.size,
            acl: state.mp3Upload.acl,
          });
          return;
        }

        const sizeMb = (fs.statSync(mp3Path).size / (1024 * 1024)).toFixed(1);
        stream.progress(`Uploading ${sizeMb} MB to ${spaces.bucket}/${key}...`);
        await episodeState.startJob(episodeDir, "mp3Upload", { percent: 0 });
        try {
          let lastReportedPercent = 0;
          const uploaded = await uploadFileToSpaces({
            filePath: mp3Path,
            key,
            ...spaces,
            contentType: "audio/mpeg",
            payloadSha256: fileSha256,
            onProgress: (progress) => {
              if (progress.percent >= lastReportedPercent + 10) {
                lastReportedPercent = progress.percent;
                stream.progress(`Uploading... ${progress.percent}%`);
                episodeState
                  .patchJob(episodeDir, "mp3Upload", {
                    status: "running",
                    percent: progress.percent,
                  })
                  .catch(() => {});
              }
            },
          });
          await episodeState.finishJob(episodeDir, "mp3Upload", {
            status: "completed",
            percent: 100,
          });
          await episodeState.updateState(episodeDir, (current) =>
            current
              ? {
                  ...current,
                  mp3Upload: {
                    sha256: fileSha256,
                    url: uploaded.url,
                    size: uploaded.size,
                    acl: "private",
                    uploadedAt: new Date().toISOString(),
                  },
                }
              : null,
          );
          stream.result({
            success: true,
            url: uploaded.url,
            size: uploaded.size,
            acl: "private",
          });
        } catch (error) {
          await episodeState
            .finishJob(episodeDir, "mp3Upload", {
              status: "failed",
              error: error.message,
            })
            .catch(() => {});
          throw error;
        }
      } catch (error) {
        stream.error(error.message);
      }
      return;
    }

    // Lands here from Google after the one-time browser authorization: the code in
    // the query becomes a refresh token, stored in the gitignored data/ directory
    // (persistent, unlike the prunable cache).
    if (req.method === "GET" && pathname === "/api/youtube-oauth-callback") {
      try {
        const code = parsedUrl.searchParams.get("code");
        if (!code) {
          throw new Error(
            parsedUrl.searchParams.get("error") || "No authorization code",
          );
        }
        const youtube = resolveYoutube(loadPostprocessConfig(repoRoot));
        if (!youtube) {
          throw new Error("YouTube OAuth client is not configured");
        }
        const token = await exchangeCodeForToken({
          clientId: youtube.clientId,
          clientSecret: youtube.clientSecret,
          code,
          redirectUri: `http://127.0.0.1:${port}/api/youtube-oauth-callback`,
        });
        if (!token.refresh_token) {
          throw new Error("Google returned no refresh token - try again");
        }
        writeJson(youtubeTokenPath, {
          refreshToken: token.refresh_token,
          obtainedAt: new Date().toISOString(),
        });
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(
          "<h2>YouTube authorized ✓</h2><p>You can close this tab and press <strong>Upload to YouTube</strong> again.</p>",
        );
      } catch (error) {
        res.statusCode = 400;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(`<h2>YouTube authorization failed</h2><p>${error.message}</p>`);
      }
      return;
    }

    // Uploads the chapter MP4 as one click: description from the same generator as
    // the copy-paste button, scheduled for the episode's publish time (private until
    // then). YouTube cannot replace a video's file, so a recorded upload is final for
    // the episode unless its state is cleared.
    if (req.method === "POST" && pathname === "/api/upload-youtube") {
      const body = await readRequestBody(req);
      const stream = startNdjsonStream(res);
      try {
        const payload = JSON.parse(body || "{}");

        const discovered = payload.discoveryData
          ? JSON.parse(payload.discoveryData)
          : null;
        if (!discovered || !discovered.episodeMeta) {
          stream.error("Missing or invalid discoveryData");
          return;
        }
        const mp3Path = String(payload.mp3Path || "").trim();
        if (!mp3Path || !path.isAbsolute(mp3Path)) {
          stream.error("Missing or invalid mp3Path");
          return;
        }

        const { episodeDir, videoPath } = deriveEpisodeOutputPaths({
          repoRoot,
          discovered,
          mp3Path,
        });
        const state = await episodeState.readState(episodeDir);
        if (state?.phase !== "generated") {
          stream.error("Approve and generate the episode first");
          return;
        }
        if (episodeState.isJobActive(episodeDir, "mp4Render")) {
          stream.error("An MP4 render is in progress - wait for it to finish");
          return;
        }
        if (!fs.existsSync(videoPath)) {
          stream.error(`No MP4 found at ${videoPath} - render it first`);
          return;
        }

        const redirectUri = `http://127.0.0.1:${port}/api/youtube-oauth-callback`;
        // Each show season has a podcast playlist on the channel ("Year 3,
        // Winter"); membership is ensured after an upload AND on a repeat click,
        // so older uploads are repaired by pressing Upload to YouTube again.
        const seasonPlaylistTitle =
          discovered?.seasonInfo?.seasonName && discovered?.seasonInfo?.year
            ? `Year ${discovered.seasonInfo.year}, ${discovered.seasonInfo.seasonName}`
            : null;
        const playlistStep = async ({
          youtube,
          videoId,
          accessToken = null,
          grantedScope = null,
        }) => {
          if (!seasonPlaylistTitle) {
            return {
              playlistWarning:
                "Could not derive the season playlist name from the discovery data",
            };
          }
          let token = accessToken;
          let scope = grantedScope;
          if (!token) {
            const stored = fs.existsSync(youtubeTokenPath)
              ? readJson(youtubeTokenPath, {})
              : null;
            if (!stored?.refreshToken) {
              return {
                playlistWarning: `Not added to "${seasonPlaylistTitle}" - YouTube is not authorized yet`,
              };
            }
            try {
              const refreshed = await refreshAccessToken({
                clientId: youtube.clientId,
                clientSecret: youtube.clientSecret,
                refreshToken: stored.refreshToken,
              });
              token = refreshed.access_token;
              scope = refreshed.scope || null;
            } catch (error) {
              return {
                playlistWarning: `Not added to "${seasonPlaylistTitle}" - YouTube token refresh failed: ${error.message}`,
              };
            }
          }
          // A token granted before playlist management was requested can upload
          // but not edit playlists; only a fresh consent fixes that.
          if (scope && !String(scope).split(/\s+/).includes(MANAGE_SCOPE)) {
            return {
              playlistWarning: `Not added to "${seasonPlaylistTitle}" - the saved YouTube authorization predates playlist management. Authorize again in the tab that opens, then press Add to Season Playlist.`,
              authUrl: buildAuthUrl({
                clientId: youtube.clientId,
                redirectUri,
              }),
            };
          }
          // Consent can silently bind the grant to the personal channel instead of
          // the show's brand channel; that token sees the wrong playlists (and
          // would upload to the wrong channel), so it is useless - drop it.
          if (youtube.channelId) {
            try {
              const tokenChannel = await getTokenChannel({
                accessToken: token,
              });
              if (tokenChannel && tokenChannel.id !== youtube.channelId) {
                fs.rmSync(youtubeTokenPath, { force: true });
                return {
                  playlistWarning: `The saved authorization is for the "${tokenChannel.title}" channel, not the show's - sign in again in the tab that opens and pick The Harvest Season at the channel step.`,
                  authUrl: buildAuthUrl({
                    clientId: youtube.clientId,
                    redirectUri,
                  }),
                };
              }
            } catch {
              // Verification is best effort; the playlist lookup fails on its own
              // terms if the token really is wrong.
            }
          }
          stream.progress(`Checking the "${seasonPlaylistTitle}" playlist...`);
          try {
            const membership = await ensureVideoInPlaylist({
              accessToken: token,
              playlistTitle: seasonPlaylistTitle,
              videoId,
            });
            if (membership.status === "missing-playlist") {
              return {
                playlistWarning: `No playlist called "${seasonPlaylistTitle}" on the channel - create the season's podcast in Studio, then press Upload to YouTube again.`,
              };
            }
            return {
              playlist: {
                title: seasonPlaylistTitle,
                status: membership.status,
              },
            };
          } catch (error) {
            return {
              playlistWarning: `Adding to "${seasonPlaylistTitle}" failed: ${error.message}`,
            };
          }
        };

        // The playlist outcome is remembered on the episode, so the UI can tell a
        // repaired episode from one still missing from its season playlist without
        // asking YouTube on every render.
        const recordPlaylistOutcome = (outcome) =>
          episodeState.updateState(episodeDir, (current) =>
            current?.youtubeUpload
              ? {
                  ...current,
                  youtubeUpload: {
                    ...current.youtubeUpload,
                    playlist: outcome.playlist || null,
                    playlistWarning: outcome.playlistWarning || null,
                  },
                }
              : current,
          );

        if (state.youtubeUpload?.videoId) {
          const currentSha = await sha256FileHex(videoPath);
          const configuredYoutube = resolveYoutube(
            loadPostprocessConfig(repoRoot),
          );
          const playlistOutcome = configuredYoutube
            ? await playlistStep({
                youtube: configuredYoutube,
                videoId: state.youtubeUpload.videoId,
              })
            : {
                playlistWarning:
                  "YouTube is not configured, so the season playlist was not checked",
              };
          await recordPlaylistOutcome(playlistOutcome);
          stream.result({
            success: true,
            alreadyUploaded: true,
            url: state.youtubeUpload.url,
            ...(currentSha !== state.youtubeUpload.sha256
              ? {
                  warning:
                    "The local MP4 differs from the uploaded video. YouTube cannot replace a video's file - delete it on YouTube and Clear & Restart to upload again.",
                }
              : {}),
            ...playlistOutcome,
          });
          return;
        }

        const youtube = resolveYoutube(loadPostprocessConfig(repoRoot));
        if (!youtube) {
          stream.error(
            "YouTube is not configured - add youtube.clientId and youtube.clientSecret to postprocess.config.local.json (see the README)",
          );
          return;
        }

        // readJson treats a null fallback as "throw"; no token yet is the normal
        // first-run case here, not an error.
        const storedToken = fs.existsSync(youtubeTokenPath)
          ? readJson(youtubeTokenPath, {})
          : null;
        if (!storedToken?.refreshToken) {
          stream.result({
            success: true,
            needsAuth: true,
            authUrl: buildAuthUrl({ clientId: youtube.clientId, redirectUri }),
          });
          return;
        }

        stream.progress("Refreshing YouTube access token...");
        let accessToken;
        let grantedScope = null;
        try {
          const refreshed = await refreshAccessToken({
            clientId: youtube.clientId,
            clientSecret: youtube.clientSecret,
            refreshToken: storedToken.refreshToken,
          });
          accessToken = refreshed.access_token;
          grantedScope = refreshed.scope || null;
        } catch (error) {
          // A revoked or expired grant means re-authorizing, not failing.
          if (/invalid_grant/.test(error.message)) {
            fs.rmSync(youtubeTokenPath, { force: true });
            stream.result({
              success: true,
              needsAuth: true,
              authUrl: buildAuthUrl({
                clientId: youtube.clientId,
                redirectUri,
              }),
            });
            return;
          }
          throw error;
        }

        // A wrong-channel token would not fail the upload - it would succeed onto
        // the personal channel - so the check must happen before anything is sent.
        if (youtube.channelId) {
          try {
            const tokenChannel = await getTokenChannel({ accessToken });
            if (tokenChannel && tokenChannel.id !== youtube.channelId) {
              fs.rmSync(youtubeTokenPath, { force: true });
              stream.result({
                success: true,
                needsAuth: true,
                warning: `The saved authorization is for the "${tokenChannel.title}" channel, not the show's - sign in again and pick The Harvest Season at the channel step.`,
                authUrl: buildAuthUrl({
                  clientId: youtube.clientId,
                  redirectUri,
                }),
              });
              return;
            }
          } catch {
            // Verification is best effort; a transient lookup failure must not
            // block an upload with a healthy token.
          }
        }

        const { description } = buildEpisodeYoutubeDescription({
          repoRoot,
          episodeDir,
        });
        const mainTopic = state.episode?.mainTopic || "";
        const title = renderTitleTemplate(youtube.titleTemplate, {
          mainTopic,
          title: state.episode?.title || "",
          code: `${state.episode?.seasonCode}-${state.episode?.episodeCode}`,
        });

        // Scheduled when the publish date is still ahead; an upload after release
        // just goes straight to public.
        const publishDate = new Date(String(discovered.dateString || ""));
        const scheduled =
          Number.isFinite(publishDate.getTime()) && publishDate > new Date();
        const status = scheduled
          ? {
              privacyStatus: "private",
              publishAt: publishDate.toISOString(),
              selfDeclaredMadeForKids: false,
            }
          : { privacyStatus: "public", selfDeclaredMadeForKids: false };

        const videoSha256 = await sha256FileHex(videoPath);
        const sizeMb = (fs.statSync(videoPath).size / (1024 * 1024)).toFixed(1);
        stream.progress(`Uploading ${sizeMb} MB to YouTube as "${title}"...`);
        await episodeState.startJob(episodeDir, "youtubeUpload", {
          percent: 0,
        });
        try {
          let lastReportedPercent = 0;
          const uploaded = await uploadVideoToYoutube({
            filePath: videoPath,
            accessToken,
            snippet: {
              title,
              description,
              categoryId: youtube.categoryId,
              tags: [
                "The Harvest Season",
                "podcast",
                "cottagecore",
                "farming games",
                ...(mainTopic ? [mainTopic] : []),
              ],
            },
            status,
            onProgress: (progress) => {
              if (progress.percent >= lastReportedPercent + 10) {
                lastReportedPercent = progress.percent;
                stream.progress(`Uploading... ${progress.percent}%`);
                episodeState
                  .patchJob(episodeDir, "youtubeUpload", {
                    status: "running",
                    percent: progress.percent,
                  })
                  .catch(() => {});
              }
            },
          });
          await episodeState.finishJob(episodeDir, "youtubeUpload", {
            status: "completed",
            percent: 100,
          });
          await episodeState.updateState(episodeDir, (current) =>
            current
              ? {
                  ...current,
                  youtubeUpload: {
                    videoId: uploaded.videoId,
                    url: uploaded.url,
                    sha256: videoSha256,
                    title,
                    publishAt: scheduled ? publishDate.toISOString() : null,
                    uploadedAt: new Date().toISOString(),
                  },
                }
              : null,
          );
          const playlistOutcome = await playlistStep({
            youtube,
            videoId: uploaded.videoId,
            accessToken,
            grantedScope,
          });
          await recordPlaylistOutcome(playlistOutcome);
          stream.result({
            success: true,
            url: uploaded.url,
            title,
            scheduled,
            publishAt: scheduled ? publishDate.toISOString() : null,
            ...playlistOutcome,
          });
        } catch (error) {
          await episodeState
            .finishJob(episodeDir, "youtubeUpload", {
              status: "failed",
              error: error.message,
            })
            .catch(() => {});
          throw error;
        }
      } catch (error) {
        stream.error(error.message);
      }
      return;
    }

    // Flips the staged (private) MP3 public at release time - an ACL rewrite, no
    // re-upload. Refused when the local file no longer matches what was uploaded, so a
    // stale copy can never be what goes live.
    if (req.method === "POST" && pathname === "/api/publish-mp3") {
      try {
        const body = await readRequestBody(req);
        const payload = JSON.parse(body || "{}");

        const discovered = payload.discoveryData
          ? JSON.parse(payload.discoveryData)
          : null;
        if (!discovered || !discovered.episodeMeta) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid discoveryData",
          });
          return;
        }
        const mp3Path = String(payload.mp3Path || "").trim();
        if (!mp3Path || !path.isAbsolute(mp3Path) || !fs.existsSync(mp3Path)) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid mp3Path",
          });
          return;
        }

        const { episodeDir } = deriveEpisodeOutputPaths({
          repoRoot,
          discovered,
          mp3Path,
        });
        const state = await episodeState.readState(episodeDir);
        if (!state?.mp3Upload?.sha256) {
          sendJson(res, 400, {
            success: false,
            error: "No uploaded MP3 to publish - upload it first",
          });
          return;
        }
        if (state.mp3Upload.acl === "public-read") {
          sendJson(res, 200, {
            success: true,
            alreadyPublic: true,
            url: state.mp3Upload.url,
          });
          return;
        }
        const fileSha256 = await sha256FileHex(mp3Path);
        if (fileSha256 !== state.mp3Upload.sha256) {
          sendJson(res, 400, {
            success: false,
            error:
              "The local MP3 has changed since it was uploaded - upload it again before making it public",
          });
          return;
        }
        const spaces = resolveSpaces(loadPostprocessConfig(repoRoot));
        if (!spaces) {
          sendJson(res, 400, {
            success: false,
            error:
              "Spaces credentials are not configured - add spaces.accessKeyId and spaces.secretAccessKey to postprocess.config.local.json",
          });
          return;
        }

        await setObjectAcl({
          key: state.episode.podcastPath,
          ...spaces,
          acl: "public-read",
        });
        await episodeState.updateState(episodeDir, (current) =>
          current
            ? {
                ...current,
                mp3Upload: {
                  ...current.mp3Upload,
                  acl: "public-read",
                  publishedAt: new Date().toISOString(),
                },
              }
            : null,
        );
        sendJson(res, 200, { success: true, url: state.mp3Upload.url });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    // Title candidates for the weeks the recording tool left a "THS XX-YY"
    // placeholder: the model mines the transcript for the show's kind of title (an
    // in-joke or odd quote), and the user picks in the UI - nothing is applied here.
    if (req.method === "POST" && pathname === "/api/title-suggestions") {
      try {
        const body = await readRequestBody(req);
        const payload = JSON.parse(body || "{}");

        const discovered = payload.discoveryData
          ? JSON.parse(payload.discoveryData)
          : null;
        if (!discovered || !discovered.episodeMeta) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid discoveryData",
          });
          return;
        }
        const llm = resolveLlm(loadPostprocessConfig(repoRoot));
        if (!llm) {
          sendJson(res, 400, {
            success: false,
            error: "Title suggestions need an LLM API key",
          });
          return;
        }

        const { episodeDir } = deriveEpisodeOutputPaths({
          repoRoot,
          discovered,
          mp3Path: String(payload.mp3Path || ""),
        });
        const mdPath = path.join(episodeDir, "transcript.md");
        const mdText = fs.existsSync(mdPath)
          ? fs.readFileSync(mdPath, "utf8")
          : discovered.transcriptMdText;

        const result = await suggestTitlesLlmCached({
          cacheDir: path.join(
            repoRoot,
            ".cache",
            "postprocess",
            "title-suggestions",
          ),
          transcriptMdText: mdText,
          llm,
          refresh: Boolean(payload.refresh),
          excludeTitles: Array.isArray(payload.excludeTitles)
            ? payload.excludeTitles
            : [],
        });
        sendJson(res, 200, { success: true, titles: result.titles });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    // Re-bounds one clip to cover the whole conversation it sits in: the LLM reads
    // the transcript around the clip and returns wider quotes, located back onto cue
    // timings. The card's trim strip handles seconds; this handles minutes.
    if (req.method === "POST" && pathname === "/api/expand-clip") {
      try {
        const body = await readRequestBody(req);
        const payload = JSON.parse(body || "{}");

        const discovered = payload.discoveryData
          ? JSON.parse(payload.discoveryData)
          : null;
        if (!discovered || !discovered.episodeMeta) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid discoveryData",
          });
          return;
        }
        const clip = payload.clip || {};
        const startSeconds = Number(clip.startSeconds);
        const endSeconds = Number(clip.endSeconds);
        if (
          !Number.isFinite(startSeconds) ||
          !Number.isFinite(endSeconds) ||
          endSeconds <= startSeconds
        ) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid clip time range",
          });
          return;
        }
        const llm = resolveLlm(loadPostprocessConfig(repoRoot));
        if (!llm) {
          sendJson(res, 400, {
            success: false,
            error: "Expanding a clip needs an LLM API key",
          });
          return;
        }

        const { episodeDir } = deriveEpisodeOutputPaths({
          repoRoot,
          discovered,
          mp3Path: String(payload.mp3Path || ""),
        });
        const vttPath = path.join(episodeDir, "transcript.vtt");
        const vttText = fs.existsSync(vttPath)
          ? fs.readFileSync(vttPath, "utf8")
          : discovered.transcriptVttText;

        const expanded = await expandClipLlmCached({
          cacheDir: path.join(
            repoRoot,
            ".cache",
            "postprocess",
            "clip-suggestions",
          ),
          transcriptVttText: vttText,
          clip: {
            startSeconds,
            endSeconds,
            title: String(clip.title || "").trim(),
          },
          llm,
        });

        sendJson(res, 200, { success: true, ...expanded });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    // Operates on the episode's written transcripts, after a run has created them.
    // With recheck it reviews the current file contents (cached by content) and applies
    // any high-confidence findings; payload.transcriptFixes (the UI's ticked
    // medium-confidence fixes) are applied either way.
    if (req.method === "POST" && pathname === "/api/transcript-review") {
      try {
        const body = await readRequestBody(req);
        const payload = JSON.parse(body || "{}");

        const discovered = payload.discoveryData
          ? JSON.parse(payload.discoveryData)
          : null;
        if (!discovered || !discovered.episodeMeta) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid discoveryData",
          });
          return;
        }

        const { episodeDir } = deriveEpisodeOutputPaths({
          repoRoot,
          discovered,
          mp3Path: String(payload.mp3Path || ""),
        });
        const mdPath = path.join(episodeDir, "transcript.md");
        const vttPath = path.join(episodeDir, "transcript.vtt");
        if (!fs.existsSync(mdPath) || !fs.existsSync(vttPath)) {
          sendJson(res, 400, {
            success: false,
            error:
              "Episode transcripts not found - approve and generate files first",
          });
          return;
        }
        // The background analysis is rewriting these same files; two writers would
        // race over the transcripts.
        if (episodeState.isJobActive(episodeDir, "aiAnalysis")) {
          sendJson(res, 400, {
            success: false,
            error:
              "The run's AI analysis is still working on the transcripts - wait for it to finish",
          });
          return;
        }

        const mdText = fs.readFileSync(mdPath, "utf8");
        const vttText = fs.readFileSync(vttPath, "utf8");

        let review = null;
        let fixes = Array.isArray(payload.transcriptFixes)
          ? payload.transcriptFixes
          : [];

        if (payload.recheck) {
          const config = loadPostprocessConfig(repoRoot);
          const llm = resolveLlm(config);
          if (!llm) {
            sendJson(res, 400, {
              success: false,
              error: "No LLM API key configured",
            });
            return;
          }
          review = await reviewTranscriptCached({
            cacheDir: path.join(
              repoRoot,
              ".cache",
              "postprocess",
              "transcript-review",
            ),
            transcriptMdText: mdText,
            transcriptVttText: vttText,
            chapters: discovered.chapters,
            llm,
            hostNames: config.hostNames,
          });
          fixes = [...selectTranscriptFixes(review, undefined), ...fixes];
        }

        const mdResult = applyTranscriptFixes(mdText, fixes);
        const vttResult = applyTranscriptFixes(vttText, fixes);
        if (mdResult.applied.length > 0) {
          fs.writeFileSync(mdPath, mdResult.text, "utf8");
        }
        if (vttResult.applied.length > 0) {
          fs.writeFileSync(vttPath, vttResult.text, "utf8");
        }

        // Applied fixes are remembered in the state file so a later re-run - which
        // regenerates the transcripts from source - re-applies them instead of
        // silently dropping corrections the user explicitly approved.
        if (mdResult.applied.length > 0) {
          await episodeState.updateState(episodeDir, (state) => {
            if (!state) {
              return null;
            }
            const remembered = Array.isArray(state.appliedTranscriptFixes)
              ? state.appliedTranscriptFixes
              : [];
            const seen = new Set(remembered.map((fix) => fix.quote));
            for (const fix of mdResult.applied) {
              if (!seen.has(fix.quote)) {
                remembered.push({
                  quote: fix.quote,
                  correction: fix.correction,
                });
                seen.add(fix.quote);
              }
            }
            state.appliedTranscriptFixes = remembered;
            return state;
          });
        }

        sendJson(res, 200, {
          success: true,
          review,
          fixes: {
            attempted: fixes.length,
            mdApplied: mdResult.applied.length,
            vttApplied: vttResult.applied.length,
            mdMissed: mdResult.missed.map((fix) => fix.quote),
            vttMissed: vttResult.missed.map((fix) => fix.quote),
            appliedQuotes: mdResult.applied.map((fix) => fix.quote),
          },
        });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    if (req.method === "POST" && pathname === "/api/run") {
      const body = await readRequestBody(req);
      const stream = startNdjsonStream(res);
      try {
        const payload = JSON.parse(body || "{}");

        // An episode run must start from the episode's own branch or a clean tree:
        // uncommitted work from another branch would be carried onto the episode
        // branch and end up in its PR.
        try {
          const meta = parseEpisodeFromMp3Path(payload.mp3Path);
          const branchName = `ep-${meta.seasonCode}-${meta.episodeCode}`;
          const current = runCommand(
            "git",
            ["rev-parse", "--abbrev-ref", "HEAD"],
            { cwd: repoRoot },
          ).stdout.trim();
          const dirt = gitBlockingDirt(
            repoRoot,
            `${meta.seasonCode}-${meta.episodeCode}-`,
          );
          if (current !== branchName && dirt.length > 0) {
            stream.error(
              `Uncommitted changes on "${current}" (${dirt
                .slice(0, 3)
                .join(", ")}${dirt.length > 3 ? ", ..." : ""}) - commit (or stash) them before approving, so ${branchName} starts clean.`,
            );
            return;
          }
        } catch {
          // No parseable episode code; the pipeline reports that properly itself.
        }

        let runOptions = {
          mp3Path: payload.mp3Path,
          transcriptMdPath: payload.transcriptMdPath,
          transcriptVttPath: payload.transcriptVttPath,
          episodeTitle: payload.episodeTitle,
          description: payload.description,
          mainTopic: payload.mainTopic,
          publishDate: payload.publishDate,
          skipVideo: Boolean(payload.skipVideo),
          episodeFolderPath: payload.episodeFolderPath,
          shownotesLinks: Array.isArray(payload.shownotesLinks)
            ? payload.shownotesLinks
            : undefined,
          onProgress: stream.progress,
        };

        if (payload.discoveryData) {
          try {
            runOptions.discoveredData = JSON.parse(payload.discoveryData);
          } catch (e) {
            console.error("Failed to parse discoveryData:", e);
          }
        }

        // A re-approve while the last run's analysis is still rewriting the
        // transcripts would race it over the same files.
        if (runOptions.discoveredData) {
          const { episodeDir } = deriveEpisodeOutputPaths({
            repoRoot,
            discovered: runOptions.discoveredData,
            mp3Path: payload.mp3Path,
          });
          if (episodeState.isJobActive(episodeDir, "aiAnalysis")) {
            stream.error(
              "The previous run's AI analysis is still working - wait for it to finish",
            );
            return;
          }
        }

        const { report } = await runPipeline(runOptions);
        stream.result(report);
      } catch (error) {
        stream.error(error.message);
      }
      return;
    }

    if (req.method === "POST" && pathname === "/api/rerender-mp4") {
      try {
        const body = await readRequestBody(req);
        const payload = JSON.parse(body || "{}");

        const mp3Path = String(payload.mp3Path || "").trim();
        if (!mp3Path || !path.isAbsolute(mp3Path) || !fs.existsSync(mp3Path)) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid mp3Path",
          });
          return;
        }

        const discovered = payload.discoveryData
          ? JSON.parse(payload.discoveryData)
          : null;

        if (!discovered || !Array.isArray(discovered.chapters)) {
          sendJson(res, 400, {
            success: false,
            error: "Missing or invalid discoveryData",
          });
          return;
        }

        const { episodeDir, videoPath } = deriveEpisodeOutputPaths({
          repoRoot,
          discovered,
          mp3Path,
        });

        await episodeState.startJob(episodeDir, "mp4Render", { percent: 0 });

        setImmediate(async () => {
          try {
            await generateVideoFromChapters({
              chapters: discovered.chapters,
              mp3Path,
              outputPath: videoPath,
              workDir: path.join(
                repoRoot,
                ".cache",
                "postprocess",
                `rerender-${Date.now()}`,
              ),
              onProgress: (progress) => {
                episodeState
                  .patchJob(episodeDir, "mp4Render", {
                    status: "running",
                    ...progress,
                  })
                  .catch(() => {});
              },
            });

            // Recorded so a later Approve with unchanged inputs keeps this render.
            const inputsHash = computeMp4RenderInputsHash({
              mp3Sha256: await sha256FileHex(mp3Path),
              chapters: discovered.chapters,
            });
            await episodeState.finishJob(episodeDir, "mp4Render", {
              status: "completed",
              videoPath,
              percent: 100,
              inputsHash,
            });
          } catch (error) {
            await episodeState
              .finishJob(episodeDir, "mp4Render", {
                status: "failed",
                error: error.message,
              })
              .catch(() => {});
          }
        });

        sendJson(res, 200, {
          success: true,
          episodeDir,
        });
      } catch (error) {
        sendJson(res, 400, { success: false, error: error.message });
      }
      return;
    }

    res.statusCode = 404;
    res.end("Not Found");
  });

  server.on("error", (error) => {
    if (error.code === "EADDRINUSE") {
      // The Electron app shows a dialog instead of dying to a console nobody sees.
      if (typeof onPortConflict === "function") {
        onPortConflict(error);
        return;
      }
      console.error(
        `Port ${port} is already in use - another postprocess UI is probably running.\n` +
          `Open http://localhost:${port} in your browser, or stop the other instance first.`,
      );
      process.exit(1);
    }
    throw error;
  });

  server.on("close", releaseServerLock);

  // The Electron app asks before quitting mid-render.
  server.hasActiveJobs = () => episodeState.hasActiveJobs();

  // Loopback only. This server reads local files and runs the pipeline with no auth,
  // so it must not be reachable from the network.
  server.listen(port, "127.0.0.1", () => {
    console.log(`THS post-process UI running at http://localhost:${port}`);
  });

  return server;
}

module.exports = {
  getCalendarDateInTimezone,
  selectNotionEpisodesForPicker,
  startServer,
};
