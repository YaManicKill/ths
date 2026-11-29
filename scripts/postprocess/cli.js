#!/usr/bin/env node

const path = require("node:path");
const { spawn } = require("node:child_process");
const {
  discoverEpisodeInputs,
  discoverLatestEpisodeInputs,
} = require("./episode-discovery");
const { loadPostprocessConfig } = require("./config");
const {
  inferPublishDateForEpisode,
  inferNextSeasonEpisode,
} = require("./sequence-inference");

function resolveSeasonEpisode({ repoRoot, args }) {
  const forceNewSeason = Boolean(args["new-season"]);

  const config = loadPostprocessConfig(repoRoot);
  const contentEpisodeRoot = path.join(repoRoot, config.outputRoot);
  const inferred = inferNextSeasonEpisode({
    contentEpisodeRoot,
    releaseTimeLocal: config.releaseTimeLocal,
    timezone: config.timezone,
  });

  const episodeNumberArg = args["episode-number"];
  if (episodeNumberArg !== undefined) {
    const rawValue = String(episodeNumberArg).trim();
    const codeMatch = rawValue.match(/^(?:ths-)?(\d{1,2})-(\d{1,2})$/i);

    let seasonNumber;
    let episodeNumber;

    if (codeMatch) {
      seasonNumber = Number(codeMatch[1]);
      episodeNumber = Number(codeMatch[2]);
    } else {
      seasonNumber = Number(inferred.seasonNumber);
      episodeNumber = Number(rawValue);
    }

    if (
      !Number.isFinite(seasonNumber) ||
      !Number.isFinite(episodeNumber) ||
      seasonNumber < 1 ||
      episodeNumber < 1 ||
      episodeNumber > 26
    ) {
      throw new Error(
        `Invalid --episode-number value "${rawValue}". Use EE (e.g. 5) or SS-EE (e.g. 12-05).`,
      );
    }

    const publishDate = inferPublishDateForEpisode({
      contentEpisodeRoot,
      seasonNumber,
      episodeNumber,
      releaseTimeLocal: config.releaseTimeLocal,
      timezone: config.timezone,
    });

    return {
      season: String(seasonNumber).padStart(2, "0"),
      episode: String(episodeNumber).padStart(2, "0"),
      inferred: false,
      publishDate,
      metadata: {
        seasonCode: String(seasonNumber).padStart(2, "0"),
        episodeCode: String(episodeNumber).padStart(2, "0"),
        seasonNumber,
        episodeNumber,
        reason: "manual-episode-number",
      },
    };
  }

  if (forceNewSeason && inferred.basedOn) {
    const nextSeason = Number(inferred.basedOn.lastSeason) + 1;
    return {
      season: String(nextSeason).padStart(2, "0"),
      episode: "01",
      inferred: true,
      metadata: {
        ...inferred,
        seasonCode: String(nextSeason).padStart(2, "0"),
        episodeCode: "01",
        seasonNumber: nextSeason,
        episodeNumber: 1,
        reason: "manual-new-season",
      },
    };
  }

  return {
    season: inferred.seasonCode,
    episode: inferred.episodeCode,
    inferred: true,
    metadata: inferred,
  };
}

function openBrowser(url) {
  const opener = process.platform === "darwin" ? "open" : "xdg-open";
  const child = spawn(opener, [url], {
    detached: true,
    stdio: "ignore",
  });
  child.unref();
}

function buildUiLaunchUrl(port, defaults) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(defaults)) {
    if (value === undefined || value === null || value === "") {
      continue;
    }
    query.set(key, String(value));
  }

  const queryString = query.toString();
  return queryString
    ? `http://localhost:${port}/?${queryString}`
    : `http://localhost:${port}/`;
}

function printUsage() {
  console.log("THS post-processing");
  console.log("");
  console.log("Launch prefilled web UI for the next episode:");
  console.log(
    "  node scripts/postprocess/cli.js [--new-season] [--episode-number EE|SS-EE]",
  );
  console.log("  --new-season      Force next season, episode 01");
  console.log(
    "  --episode-number  Target episode number and infer publish date (EE or SS-EE)",
  );
}

function logInferenceContext(metadata) {
  if (!metadata || !metadata.basedOn) {
    return;
  }

  const { basedOn } = metadata;
  const lastDate = new Date(basedOn.lastDate).toISOString().slice(0, 10);
  const nextPublish = new Date(basedOn.nextPublish).toISOString().slice(0, 10);

  console.log(
    `Inference context: last ths-${String(basedOn.lastSeason).padStart(2, "0")}-${String(basedOn.lastEpisode).padStart(2, "0")} (${lastDate}) -> next publish ${nextPublish}`,
  );
}

function parseArgs(argv) {
  const args = {
    _: [],
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      args._.push(token);
      continue;
    }

    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      args[key] = true;
      continue;
    }

    args[key] = next;
    i += 1;
  }

  return args;
}

// Everything needed to open a prefilled UI: which episode is next, where its source
// assets live, and the query-string defaults. Shared by the CLI below and the Electron
// app, which has no argv.
function prepareLaunch({ repoRoot, args = { _: [] } }) {
  const resolved = resolveSeasonEpisode({ repoRoot, args });
  const episodesRoot = loadPostprocessConfig(repoRoot).episodesRoot;
  let discovered;
  try {
    discovered = discoverEpisodeInputs({
      episodesRoot,
      season: resolved.season,
      episode: resolved.episode,
    });
  } catch (error) {
    if (args["episode-number"] !== undefined) {
      throw error;
    }
    try {
      discovered = discoverLatestEpisodeInputs({ episodesRoot });
      console.warn(
        `Requested inferred episode ths-${String(resolved.season).padStart(2, "0")}-${String(resolved.episode).padStart(2, "0")} not found; using latest available on disk instead.`,
      );
    } catch {
      // No episode has its files yet (released folders cleaned out, the next
      // export still pending). Not an error: the UI opens empty and the episode
      // picker lists the folders that do exist.
      discovered = null;
    }
  }

  return {
    resolved,
    discovered,
    // Only the inputs discovery cannot derive itself are prefilled. A prefilled
    // title or (inferred) date would read as user-typed on the first discovery and
    // beat the saved review edits - the bug where a chosen title reverted on
    // restart. An explicit --episode-number date is genuinely user-supplied.
    defaults: discovered
      ? {
          mp3Path: discovered.mp3Path,
          transcriptMdPath: discovered.transcriptMdPath,
          transcriptVttPath: discovered.transcriptVttPath,
          ...(args["episode-number"] !== undefined
            ? { publishDate: resolved.publishDate }
            : {}),
        }
      : {},
  };
}

async function main() {
  const repoRoot = path.resolve(__dirname, "..", "..");
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0];

  if (args.help || args.h) {
    printUsage();
    process.exit(0);
  }

  if (command && command !== "episode") {
    console.error(`Unsupported argument: ${command}`);
    printUsage();
    process.exit(1);
  }

  const allowedFlags = new Set(["new-season", "episode-number", "help", "h"]);
  const providedFlags = Object.keys(args).filter((key) => key !== "_");
  const unknownFlags = providedFlags.filter((key) => !allowedFlags.has(key));
  if (unknownFlags.length > 0) {
    console.error(
      `Unsupported option(s): ${unknownFlags.map((v) => `--${v}`).join(", ")}`,
    );
    printUsage();
    process.exit(1);
  }

  const { resolved, discovered, defaults } = prepareLaunch({ repoRoot, args });
  const port = 4173;

  const serverPath = path.join(__dirname, "web", "server.js");
  const { startServer } = require(serverPath);
  const server = startServer({ port });

  // Opened only once the port is actually bound: on a failed bind (another instance
  // already running) the process should exit with its error, not first launch a
  // browser tab pointing at the other instance's state.
  const url = buildUiLaunchUrl(port, defaults);
  server.once("listening", () => {
    openBrowser(url);
  });

  if (discovered) {
    console.log(`Discovered episode folder: ${discovered.folderPath}`);
  } else {
    console.log(
      "No episode has its files yet - opening empty; pick an episode in the UI once its files are exported.",
    );
  }
  console.log(
    `Episode code: ths-${String(resolved.season).padStart(2, "0")}-${String(resolved.episode).padStart(2, "0")}`,
  );
  if (resolved.inferred && resolved.metadata) {
    console.log(`Inferred sequence using rule: ${resolved.metadata.reason}`);
    logInferenceContext(resolved.metadata);
  }
  console.log(`UI opened: ${url}`);
}

module.exports = {
  buildUiLaunchUrl,
  prepareLaunch,
};

if (require.main === module) {
  main().catch((error) => {
    console.error(`Post-processing failed: ${error.message}`);
    process.exit(1);
  });
}
