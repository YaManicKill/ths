const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { loadPostprocessConfig } = require("./config");

function rootWith(config) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ths-config-"));
  if (config !== null) {
    fs.writeFileSync(
      path.join(root, "postprocess.config.json"),
      JSON.stringify(config),
    );
  }
  return root;
}

// An absent config file must still yield a fully populated, valid config.
const defaults = loadPostprocessConfig(rootWith(null));
assert.equal(defaults.timezone, "Europe/London");
assert.equal(defaults.releaseTimeLocal, "19:00:00");
assert.equal(defaults.outputRoot, "content/episode");
assert.ok(defaults.episodesRoot.length > 0, "episodesRoot needs a default");
assert.ok(defaults.profanityWords.length > 0);

// File values win over defaults.
const overridden = loadPostprocessConfig(
  rootWith({ outputRoot: "somewhere/else", releaseTimeLocal: "07:30" }),
);
assert.equal(overridden.outputRoot, "somewhere/else");
assert.equal(overridden.releaseTimeLocal, "07:30");

// A configured list replaces the defaults - removing a word actually removes it. The
// defaults only apply when the key is absent.
const words = loadPostprocessConfig(
  rootWith({ profanityWords: ["bananas*"] }),
).profanityWords;
assert.deepEqual(words, ["bananas*"], "configured list must replace defaults");
assert.ok(
  loadPostprocessConfig(rootWith({})).profanityWords.includes("fuck*"),
  "defaults must apply when the key is absent",
);

// Words in the gitignored local overlay add on top of the configured base.
const localWordsRoot = rootWith({ profanityWords: ["mainword*"] });
fs.writeFileSync(
  path.join(localWordsRoot, "postprocess.config.local.json"),
  JSON.stringify({ profanityWords: ["localword*"] }),
);
assert.deepEqual(loadPostprocessConfig(localWordsRoot).profanityWords, [
  "mainword*",
  "localword*",
]);

// Bad values must fail at load with a message naming the key, not silently or deep in Intl.
const rejected = [
  ["timezone", { timezone: "Europe/Lundon" }],
  ["releaseTimeLocal", { releaseTimeLocal: "7pm" }],
  ["releaseTimeLocal", { releaseTimeLocal: "" }],
  ["releaseTimeLocal", { releaseTimeLocal: "25:00:00" }],
  ["outputRoot", { outputRoot: "" }],
  ["episodesRoot", { episodesRoot: "   " }],
  ["defaultAuthor", { defaultAuthor: "" }],
];

for (const [key, config] of rejected) {
  assert.throws(
    () => loadPostprocessConfig(rootWith(config)),
    (error) => error.message.includes(`"${key}"`),
    `expected ${JSON.stringify(config)} to be rejected naming "${key}"`,
  );
}

console.log("config test passed", { rejectedCases: rejected.length });

// The LLM section: defaults present, secrets overlay from the gitignored local config,
// and validation catches a bad provider before any feature runs.
const llmDefaults = loadPostprocessConfig(rootWith(null)).llm;
assert.equal(llmDefaults.provider, "gemini");
assert.ok(llmDefaults.model.length > 0);
assert.equal(llmDefaults.apiKey, null);

const llmRoot = rootWith({ llm: { model: "gemini-2.5-flash" } });
fs.writeFileSync(
  path.join(llmRoot, "postprocess.config.local.json"),
  JSON.stringify({ llm: { apiKey: "secret-key" } }),
);
const merged = loadPostprocessConfig(llmRoot);
assert.equal(merged.llm.model, "gemini-2.5-flash", "main config llm lost");
assert.equal(merged.llm.apiKey, "secret-key", "local config key not merged");
assert.equal(merged.llm.provider, "gemini", "default provider lost in merge");

assert.equal(
  loadPostprocessConfig(rootWith({ llm: { apiKey: "" } })).llm.apiKey,
  null,
  "empty api key should read as unset",
);

assert.throws(
  () => loadPostprocessConfig(rootWith({ llm: { provider: "chatgpt" } })),
  (error) => error.message.includes('"llm.provider"'),
);
assert.throws(
  () => loadPostprocessConfig(rootWith({ llm: { model: "" } })),
  (error) => error.message.includes('"llm.model"'),
);

// Host names ship as defaults, can be replaced wholesale, and must be a clean list.
assert.deepEqual(loadPostprocessConfig(rootWith(null)).hostNames, [
  "Al",
  "Codey",
  "Jonnie",
  "Kevin",
  "Chelsea",
]);
assert.deepEqual(
  loadPostprocessConfig(rootWith({ hostNames: ["Someone"] })).hostNames,
  ["Someone"],
);
assert.throws(
  () => loadPostprocessConfig(rootWith({ hostNames: "Al" })),
  (error) => error.message.includes('"hostNames"'),
);
assert.throws(
  () => loadPostprocessConfig(rootWith({ hostNames: ["Al", ""] })),
  (error) => error.message.includes('"hostNames"'),
);

const notionRoot = rootWith({
  notion: { episodesDatabaseId: "episodes-db" },
});
fs.writeFileSync(
  path.join(notionRoot, "postprocess.config.local.json"),
  JSON.stringify({ notion: { apiKey: "notion-test-key" } }),
);
const notionConfig = loadPostprocessConfig(notionRoot).notion;
assert.equal(notionConfig.episodesDatabaseId, "episodes-db");
assert.equal(notionConfig.apiKey, "notion-test-key");
assert.throws(
  () => loadPostprocessConfig(rootWith({ notion: { episodesDatabaseId: "" } })),
  (error) => error.message.includes('"notion.episodesDatabaseId"'),
);
assert.throws(
  () => loadPostprocessConfig(rootWith({ notion: { apiKey: 123 } })),
  (error) => error.message.includes('"notion.apiKey"'),
);

const todoistRoot = rootWith({});
fs.writeFileSync(
  path.join(todoistRoot, "postprocess.config.local.json"),
  JSON.stringify({ todoist: { apiKey: "todoist-test-key" } }),
);
const todoistConfig = loadPostprocessConfig(todoistRoot).todoist;
assert.equal(todoistConfig.apiKey, "todoist-test-key");
assert.equal(todoistConfig.parentProjectId, "6CrfwXmjv5WhFGrw");
const todoistParentOverrideRoot = rootWith({});
fs.writeFileSync(
  path.join(todoistParentOverrideRoot, "postprocess.config.local.json"),
  JSON.stringify({ todoist: { parentProjectId: "custom-parent" } }),
);
assert.equal(
  loadPostprocessConfig(todoistParentOverrideRoot).todoist.parentProjectId,
  "custom-parent",
);
assert.equal(
  loadPostprocessConfig(rootWith({ todoist: { parentProjectId: null } })).todoist
    .parentProjectId,
  null,
);
assert.equal(
  loadPostprocessConfig(rootWith({ todoist: { apiKey: "" } })).todoist.apiKey,
  null,
);
assert.throws(
  () => loadPostprocessConfig(rootWith({ todoist: { apiKey: 123 } })),
  (error) => error.message.includes('"todoist.apiKey"'),
);
assert.throws(
  () => loadPostprocessConfig(rootWith({ todoist: { parentProjectId: 123 } })),
  (error) => error.message.includes('"todoist.parentProjectId"'),
);
