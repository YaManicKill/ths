const path = require("node:path");
const { DEFAULT_TIMEZONE, fileExists, readJson } = require("./utils");

const CONFIG_FILE_NAME = "postprocess.config.json";
const LOCAL_CONFIG_FILE_NAME = "postprocess.config.local.json";

const DEFAULT_CONFIG = {
  defaultAuthor: "Al McKinlay",
  releaseTimeLocal: "19:00:00",
  timezone: DEFAULT_TIMEZONE,
  outputRoot: "content/episode",
  episodesRoot: "~/Google Drive/My Drive/Projects/ths/Episodes",
  llm: {
    provider: "gemini",
    model: "gemini-4-hydrogen",
    // Free-tier quotas are per model; a rate-limited request moves down this list
    // instead of failing. An empty list disables the failover. (The older single
    // "fallbackModel" string is still accepted.) Every entry must appear on the
    // project's AI Studio rate-limits page - a deprecated ID gets silently routed
    // to its successor and then shares the successor's quota bucket, which defeats
    // the failover.
    fallbackModels: [
      "gemini-3.8-flash",
      "gemini-3.6-flash",
      "gemini-3.5-flash-lite",
    ],
    apiKey: null,
  },
  // Where the finished MP3 uploads to. Bucket and region are public knowledge (they
  // are in the feed's enclosure URLs); the credentials belong in the local config.
  spaces: {
    bucket: "ymk",
    region: "nyc3",
    accessKeyId: null,
    secretAccessKey: null,
  },
  // YouTube uploads need an OAuth client (Desktop type) from Google Cloud Console
  // with the YouTube Data API enabled; both halves belong in the local config. The
  // video title is templated from {mainTopic}, {title} and {code}.
  youtube: {
    clientId: null,
    clientSecret: null,
    titleTemplate: "{mainTopic} Review",
    categoryId: "20",
    // The channel's public UC… id, only used to deep-link into YouTube Studio
    // (there is no Studio URL without it).
    channelId: null,
  },
  notion: {
    episodesDatabaseId: null,
    apiKey: null,
  },
  todoist: {
    apiKey: null,
    parentProjectId: "6CrfwXmjv5WhFGrw",
  },
  // Correct spellings of the recurring hosts. The AI transcript check treats any other
  // spelling of these names as a mistranscription.
  hostNames: ["Al", "Codey", "Jonnie", "Kevin", "Chelsea"],
  profanityWords: [
    "fuck*",
    "shit*",
    "bitch*",
    "cunt*",
    "asshole*",
    "motherfucker*",
    "damn*",
    "crap*",
  ],
};

function assertValidTimezone(value) {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: value });
  } catch {
    throw new Error(
      `Invalid "timezone" in ${CONFIG_FILE_NAME}: "${value}". Use an IANA zone name such as "Europe/London".`,
    );
  }
}

function assertValidReleaseTime(value) {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(value));
  const withinRange =
    match &&
    Number(match[1]) <= 23 &&
    Number(match[2]) <= 59 &&
    (match[3] === undefined || Number(match[3]) <= 59);

  if (!withinRange) {
    throw new Error(
      `Invalid "releaseTimeLocal" in ${CONFIG_FILE_NAME}: "${value}". Use 24-hour HH:MM or HH:MM:SS.`,
    );
  }
}

function assertNonEmptyString(key, value) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(
      `Invalid "${key}" in ${CONFIG_FILE_NAME}: expected a non-empty string.`,
    );
  }
}

const SUPPORTED_LLM_PROVIDERS = ["gemini"];

function assertValidLlm(llm) {
  if (!SUPPORTED_LLM_PROVIDERS.includes(llm.provider)) {
    throw new Error(
      `Invalid "llm.provider" in ${CONFIG_FILE_NAME}: "${llm.provider}". Supported: ${SUPPORTED_LLM_PROVIDERS.join(", ")}.`,
    );
  }
  assertNonEmptyString("llm.model", llm.model);
  if (
    llm.fallbackModel !== undefined &&
    llm.fallbackModel !== null &&
    typeof llm.fallbackModel !== "string"
  ) {
    throw new Error(
      `Invalid "llm.fallbackModel" in ${CONFIG_FILE_NAME}: expected a string or null.`,
    );
  }
  if (
    !Array.isArray(llm.fallbackModels) ||
    llm.fallbackModels.some(
      (model) => typeof model !== "string" || model.trim() === "",
    )
  ) {
    throw new Error(
      `Invalid "llm.fallbackModels" in ${CONFIG_FILE_NAME}: expected an array of model names.`,
    );
  }
  if (llm.apiKey !== null && typeof llm.apiKey !== "string") {
    throw new Error(
      `Invalid "llm.apiKey" in ${CONFIG_FILE_NAME}: expected a string or null.`,
    );
  }
}

function loadPostprocessConfig(repoRoot, configPath) {
  const fullPath = configPath || path.join(repoRoot, CONFIG_FILE_NAME);
  const fileConfig = fileExists(fullPath) ? readJson(fullPath) : {};

  // The main config is committed to a public repo, so secrets like the LLM API key live
  // in a gitignored local file that overlays it.
  const localPath = path.join(path.dirname(fullPath), LOCAL_CONFIG_FILE_NAME);
  const localConfig = fileExists(localPath) ? readJson(localPath) : {};

  // A configured list REPLACES the defaults - the defaults only apply when the key is
  // absent - so removing a word from the config actually removes it. The local overlay
  // still adds on top of whichever base: it is where words too crude for the public
  // repo's committed config would go.
  const baseProfanityWords = Array.isArray(fileConfig.profanityWords)
    ? fileConfig.profanityWords
    : DEFAULT_CONFIG.profanityWords;
  const configuredProfanityWords = [
    ...baseProfanityWords,
    ...(Array.isArray(localConfig.profanityWords)
      ? localConfig.profanityWords
      : []),
  ];

  const config = {
    ...DEFAULT_CONFIG,
    ...fileConfig,
    ...localConfig,
    llm: {
      ...DEFAULT_CONFIG.llm,
      ...(fileConfig.llm || {}),
      ...(localConfig.llm || {}),
    },
    spaces: {
      ...DEFAULT_CONFIG.spaces,
      ...(fileConfig.spaces || {}),
      ...(localConfig.spaces || {}),
    },
    youtube: {
      ...DEFAULT_CONFIG.youtube,
      ...(fileConfig.youtube || {}),
      ...(localConfig.youtube || {}),
    },
    notion: {
      ...DEFAULT_CONFIG.notion,
      ...(fileConfig.notion || {}),
      ...(localConfig.notion || {}),
    },
    todoist: {
      ...DEFAULT_CONFIG.todoist,
      ...(fileConfig.todoist || {}),
      ...(localConfig.todoist || {}),
    },
    profanityWords: [...new Set(configuredProfanityWords)],
  };

  if (config.llm.apiKey === "") {
    config.llm.apiKey = null;
  }
  if (config.notion.apiKey === "") {
    config.notion.apiKey = null;
  }
  if (config.todoist.apiKey === "") {
    config.todoist.apiKey = null;
  }
  if (
    typeof config.todoist.parentProjectId === "string" &&
    config.todoist.parentProjectId.trim() === ""
  ) {
    config.todoist.parentProjectId = null;
  }
  if (
    config.notion.episodesDatabaseId !== null &&
    (typeof config.notion.episodesDatabaseId !== "string" ||
      config.notion.episodesDatabaseId.trim() === "")
  ) {
    throw new Error(
      `Invalid "notion.episodesDatabaseId" in ${CONFIG_FILE_NAME}: expected a non-empty string or null.`,
    );
  }
  if (
    config.notion.apiKey !== null &&
    typeof config.notion.apiKey !== "string"
  ) {
    throw new Error(
      `Invalid "notion.apiKey" in ${CONFIG_FILE_NAME}: expected a string or null.`,
    );
  }
  if (
    config.todoist.apiKey !== null &&
    typeof config.todoist.apiKey !== "string"
  ) {
    throw new Error(
      `Invalid "todoist.apiKey" in ${CONFIG_FILE_NAME}: expected a string or null.`,
    );
  }
  if (
    config.todoist.parentProjectId !== null &&
    typeof config.todoist.parentProjectId !== "string"
  ) {
    throw new Error(
      `Invalid "todoist.parentProjectId" in ${CONFIG_FILE_NAME}: expected a string or null.`,
    );
  }

  assertValidTimezone(config.timezone);
  assertValidReleaseTime(config.releaseTimeLocal);
  assertValidLlm(config.llm);
  if (
    !Array.isArray(config.hostNames) ||
    config.hostNames.some(
      (name) => typeof name !== "string" || name.trim() === "",
    )
  ) {
    throw new Error(
      `Invalid "hostNames" in ${CONFIG_FILE_NAME}: expected an array of non-empty strings.`,
    );
  }
  for (const key of ["defaultAuthor", "outputRoot", "episodesRoot"]) {
    assertNonEmptyString(key, config[key]);
  }

  return config;
}

module.exports = {
  CONFIG_FILE_NAME,
  DEFAULT_CONFIG,
  LOCAL_CONFIG_FILE_NAME,
  loadPostprocessConfig,
};
