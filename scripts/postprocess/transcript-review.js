const crypto = require("node:crypto");
const path = require("node:path");
const { completeJson } = require("./llm");
const { fileExists, readJson, writeJson } = require("./utils");

// Bump when the prompt, schema, or chunking changes so cached verdicts from the old
// request shape are not reused.
const PROMPT_VERSION = 6;
const MAX_CHUNK_CHARS = 24_000;
// Chapter chunks are merged up to this size before sending: Gemini handles large inputs
// well, and the free tier allows only a handful of requests per minute/day, so a full
// episode should cost ~3 requests rather than one per chapter.
const MERGE_BUDGET_CHARS = 80_000;
// Chunks go one at a time: the review runs as a background job so nobody is waiting
// on it, and a second in-flight request doubles the pressure on the free tier's
// per-minute quota exactly when the API is struggling.
const CONCURRENCY = 1;

const REVIEW_SCHEMA = {
  type: "object",
  properties: {
    findings: {
      type: "array",
      items: {
        type: "object",
        properties: {
          quote: {
            type: "string",
            description:
              "The wrong text, copied verbatim from the transcript including punctuation. Keep it under 15 words.",
          },
          correction: {
            type: "string",
            description:
              "Exact replacement text: substituting it for the quote in place must yield the corrected sentence.",
          },
          reason: {
            type: "string",
            description: "Why the context shows this is a mistranscription.",
          },
          confidence: { type: "string", enum: ["high", "medium"] },
        },
        required: ["quote", "correction", "reason", "confidence"],
      },
    },
  },
  required: ["findings"],
};

function buildSystemPrompt(hostNames = []) {
  const lines = [
    "You review podcast transcripts produced by automatic speech recognition and flag likely",
    "mistranscriptions: words or short phrases that the surrounding context shows are wrong,",
    "such as a homophone or near-homophone of what was actually said.",
    "",
    "Rules:",
    "- Only flag text that is CLEARLY wrong given the context. When in doubt, do not flag.",
    "- Copy the quote verbatim from the transcript, including punctuation and casing.",
    "- The correction must be exact drop-in replacement text for the quote: replacing the",
    "  quote with it, in place, must produce the corrected sentence with matching casing",
    "  and punctuation. Never offer alternatives or commentary in the correction field.",
    '- Confidence "high" means the fix is applied to the transcript automatically without',
    '  human review, so use it only when certain of the exact replacement. Use "medium"',
    "  when the text is clearly wrong but the replacement is a best guess.",
    "- Do not flag grammar, filler words, informal speech, or stylistic issues - this is a",
    "  conversational podcast and the transcript should stay faithful to what was said.",
    "- Do not flag markdown or timestamp formatting.",
    '- NEVER flag speaker labels or speaker attribution. The "**Name:**" labels (and any',
    "  bare \"Name:\") say who is speaking; they are the recording's ground truth, and",
    "  reassigning a line to a different speaker is never a mistranscription fix. Any",
    "  finding whose quote or correction contains a speaker label is discarded.",
    "- Game titles, character names, and farming terms come up often; a title that reads as",
    "  nonsense words may be a real game name - only flag it when context contradicts it.",
    "- An empty findings list is the expected result for most sections.",
  ];

  if (hostNames.length > 0) {
    lines.push(
      "",
      `The recurring hosts are: ${hostNames.join(", ")}. These are the only correct`,
      "spellings of their names. Any other spelling of a host's name (for example",
      '"Cody" for "Codey", or "Jonny" for "Jonnie") is a mistranscription: flag it',
      "with high confidence and correct it to the exact spelling listed here.",
      "Never correct one host's name into a different host's name - that reassigns",
      "words to the wrong person. Only fix misspellings of the same name.",
    );
  }

  return lines.join("\n");
}

// Timestamps only carry the units they need, sometimes space-separated: "(30s)",
// "(23m44s)", "(39m 1s)", "(1h 2m 3s)". They sit at the start of a header line or
// right after the speaker label; a parenthesized duration inside dialogue ("(3h)")
// must not start a new chunk.
function parseMdTimestampSeconds(line) {
  const match = /^\s*(?:\*\*[^*\n]+:\*\*\s*)?\(([0-9hms ]+)\)/.exec(line);
  if (!match || !/\d/.test(match[1])) {
    return null;
  }

  const tokenPattern = /(\d+)([hms])/g;
  let total = 0;
  let found = false;
  let token;
  while ((token = tokenPattern.exec(match[1])) !== null) {
    found = true;
    const amount = Number(token[1]);
    total +=
      token[2] === "h"
        ? amount * 3600
        : token[2] === "m"
          ? amount * 60
          : amount;
  }
  return found ? total : null;
}

// One chunk per chapter (split when oversized), so each request carries the chapter
// title as topic context - which is what catches game-name mistranscriptions. The
// transcript's own "## Chapter" headings are the primary signal; timestamp-to-chapter
// mapping is the fallback for transcripts without headings.
function chunkTranscript({ transcriptMdText, chapters = [] }) {
  const lines = String(transcriptMdText || "").split("\n");
  const timedChapters = (chapters || []).filter(
    (chapter) => typeof chapter.startSeconds === "number",
  );

  const chunks = [];
  let current = null;
  // The first chunk already carries chapter 0's title, so the index starts there —
  // otherwise the first timestamp inside chapter 0 would split off an empty-headed chunk.
  let chapterIndex = timedChapters.length > 0 ? 0 : -1;
  let sawHeading = false;

  const startChunk = (chapterTitle, startLine) => {
    current = { chapterTitle, startLine, lines: [] };
    chunks.push(current);
  };

  // A chunk holding no speech yet (only blanks or headings, like the content-free
  // "## Theme Tune" section) is renamed in place instead of being split off empty.
  const renameOrStartChunk = (chapterTitle, startLine) => {
    const hasSpeech = current.lines.some(
      (line) => line.trim() !== "" && !/^##\s/.test(line),
    );
    if (hasSpeech) {
      startChunk(chapterTitle, startLine);
    } else {
      current.chapterTitle = chapterTitle;
    }
  };

  startChunk(timedChapters[0]?.title || null, 1);

  for (let index = 0; index < lines.length; index += 1) {
    const heading = /^##\s+(.+)$/.exec(lines[index]);
    const seconds = heading ? null : parseMdTimestampSeconds(lines[index]);

    if (heading) {
      sawHeading = true;
      renameOrStartChunk(heading[1].trim(), index + 1);
    } else if (seconds !== null && !sawHeading) {
      let nextChapterIndex = chapterIndex;
      while (
        nextChapterIndex + 1 < timedChapters.length &&
        timedChapters[nextChapterIndex + 1].startSeconds <= seconds
      ) {
        nextChapterIndex += 1;
      }
      if (nextChapterIndex !== chapterIndex) {
        chapterIndex = nextChapterIndex;
        renameOrStartChunk(timedChapters[chapterIndex].title, index + 1);
      }
    }

    const chunkChars = current.lines.join("\n").length;
    if (chunkChars >= MAX_CHUNK_CHARS && (seconds !== null || heading)) {
      startChunk(current.chapterTitle, index + 1);
    }

    current.lines.push(lines[index]);
  }

  return chunks
    .map((chunk) => ({
      chapterTitle: chunk.chapterTitle,
      startLine: chunk.startLine,
      text: chunk.lines.join("\n"),
    }))
    .filter((chunk) => chunk.text.trim().length > 0);
}

// Adjacent chapter chunks are coalesced up to the budget; a merged chunk lists every
// chapter it spans so the prompt still carries the topic context.
function mergeChunks(chunks, mergeBudgetChars) {
  const merged = [];

  for (const chunk of chunks) {
    const last = merged[merged.length - 1];
    if (last && last.text.length + chunk.text.length + 1 <= mergeBudgetChars) {
      last.text += `\n${chunk.text}`;
      if (chunk.chapterTitle && !last.titles.includes(chunk.chapterTitle)) {
        last.titles.push(chunk.chapterTitle);
      }
    } else {
      merged.push({
        text: chunk.text,
        startLine: chunk.startLine,
        titles: chunk.chapterTitle ? [chunk.chapterTitle] : [],
      });
    }
  }

  return merged.map((chunk) => ({
    chapterTitle: chunk.titles.join(" / ") || null,
    startLine: chunk.startLine,
    text: chunk.text,
  }));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// A fix that touches a speaker label is refused outright, whatever the model's
// confidence: fixes are global replacements applied in sequence, so an innocent-
// looking "Al:" -> "Dalan:" plus "Dalan:" -> "Al:" pair once reassigned every line
// of an episode to one host. Who is speaking is the recording's ground truth, not
// the model's to edit - refused here AND at apply time, so a bad fix remembered in
// an older episode state is disarmed on the next re-run too.
const SPEAKER_LABEL_PATTERNS = [
  /\*\*[^*\n]*:\*\*/, // markdown "**Name:**" label
  /<\/?v[\s.>]/i, // VTT voice tag
  /^[A-Za-z][A-Za-z .'-]{0,30}:$/, // bare "Name:" - a label minus its markup
];

function touchesSpeakerLabel(fix) {
  return [fix?.quote, fix?.correction].some((text) => {
    const value = String(text || "").trim();
    return SPEAKER_LABEL_PATTERNS.some((pattern) => pattern.test(value));
  });
}

// "Dalan" -> "Al" with no label markup is the same reassignment in disguise; a real
// spelling fix never has a *different* host's name as its correction.
function swapsHostName(quote, correction, hostNames) {
  const names = (hostNames || []).map((name) => String(name).toLowerCase());
  const from = String(quote || "").trim().toLowerCase();
  const to = String(correction || "").trim().toLowerCase();
  return from !== to && names.includes(from) && names.includes(to);
}

// All quote matching is word-bounded: a quote that starts or ends mid-letter must not
// match inside a longer word, or a high-confidence "Cody" -> "Codey" finding would
// silently rewrite every correct "Codey" into "Codeyey" across both transcripts.
function quotePattern(quote) {
  const leading = /^[a-z0-9]/i.test(quote) ? "(?<![A-Za-z0-9])" : "";
  const trailing = /[a-z0-9]$/i.test(quote) ? "(?![A-Za-z0-9])" : "";
  return new RegExp(`${leading}${escapeRegExp(quote)}${trailing}`, "g");
}

function quoteOccursIn(text, quote) {
  return quotePattern(quote).test(text);
}

function lineNumberOf(haystack, needle) {
  const match = quotePattern(needle).exec(haystack);
  if (!match) {
    return null;
  }
  return haystack.slice(0, match.index).split("\n").length;
}

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;

  async function run() {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) {
        return;
      }
      results[index] = await worker(items[index], index);
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

// Requests are the scarce resource (the free tier allows 20 per model per day), so
// each chunk's verdict is cached on its own: when a multi-chunk review dies partway
// through an outage, the retry only pays for the chunks that actually failed.
function chunkCachePath(cacheDir, hostNames, chunk) {
  const key = crypto
    .createHash("sha1")
    .update(
      `${PROMPT_VERSION}:${(hostNames || []).join(",")}:${chunk.chapterTitle}:${chunk.text}`,
    )
    .digest("hex");
  return path.join(cacheDir, `review-chunk-${key}.json`);
}

async function reviewTranscript({
  transcriptMdText,
  transcriptVttText,
  chapters,
  llm,
  hostNames = [],
  complete = completeJson,
  mergeBudgetChars = MERGE_BUDGET_CHARS,
  cacheDir = null,
}) {
  const systemPrompt = buildSystemPrompt(hostNames);
  const chunks = mergeChunks(
    chunkTranscript({ transcriptMdText, chapters }),
    mergeBudgetChars,
  );

  const chunkFindings = await mapWithConcurrency(
    chunks,
    CONCURRENCY,
    async (chunk) => {
      const cachePath = cacheDir
        ? chunkCachePath(cacheDir, hostNames, chunk)
        : null;
      if (cachePath && fileExists(cachePath)) {
        const cached = readJson(cachePath, false);
        if (cached) {
          return { chunk, findings: cached.findings || [] };
        }
      }

      const prompt = [
        "Podcast: The Harvest Season, a conversational podcast about farming and",
        "life-sim video games.",
        chunk.chapterTitle ? `Chapters covered: ${chunk.chapterTitle}` : null,
        "",
        "Transcript section:",
        "---",
        chunk.text,
        "---",
      ]
        .filter((line) => line !== null)
        .join("\n");

      const result = await complete({
        label: "Transcript check",
        llm,
        system: systemPrompt,
        prompt,
        schema: REVIEW_SCHEMA,
        // Review chunks are the largest payloads sent anywhere: an abandoned request
        // still counts against the daily quota (the model keeps working on it), so
        // waiting out a slow answer is far cheaper than resending.
        timeoutMs: 300_000,
      });
      const findings = result?.findings || [];
      if (cachePath) {
        writeJson(cachePath, { findings });
      }
      return { chunk, findings };
    },
  );

  const findings = [];
  const seenQuotes = new Set();

  for (const { chunk, findings: rawFindings } of chunkFindings) {
    for (const raw of rawFindings) {
      const quote = String(raw.quote || "").trim();
      if (!quote || seenQuotes.has(quote)) {
        continue;
      }
      // The model must quote verbatim; anything not present in the transcript is a
      // hallucination and gets dropped rather than shown as a bogus warning.
      if (!quoteOccursIn(transcriptMdText, quote)) {
        continue;
      }
      const correction = String(raw.correction || "").trim();
      if (
        touchesSpeakerLabel({ quote, correction }) ||
        swapsHostName(quote, correction, hostNames)
      ) {
        continue;
      }
      seenQuotes.add(quote);

      findings.push({
        quote,
        correction,
        reason: String(raw.reason || "").trim(),
        confidence: raw.confidence === "high" ? "high" : "medium",
        chapterTitle: chunk.chapterTitle,
        mdLine: lineNumberOf(transcriptMdText, quote),
        vttLine: transcriptVttText
          ? lineNumberOf(transcriptVttText, quote)
          : null,
      });
    }
  }

  findings.sort((a, b) => (a.mdLine || 0) - (b.mdLine || 0));
  return { findings, chunksChecked: chunks.length };
}

// High-confidence findings apply on their own; an explicit list (the UI's selection of
// high plus user-ticked medium findings) takes precedence when provided.
function selectTranscriptFixes(review, explicitFixes) {
  if (Array.isArray(explicitFixes)) {
    return explicitFixes;
  }
  return (review?.findings || []).filter(
    (finding) => finding.confidence === "high",
  );
}

// Fixes are plain string replacements of the verbatim quote. A quote that no longer
// appears (edited by hand since discovery, or split across VTT cue boundaries) is
// reported as missed rather than fuzzily matched.
function applyTranscriptFixes(text, fixes) {
  let result = String(text || "");
  const applied = [];
  const missed = [];
  const refused = [];

  for (const fix of fixes || []) {
    const quote = String(fix.quote || "");
    const correction = String(fix.correction || "");
    if (!quote || !correction || quote === correction) {
      continue;
    }
    if (touchesSpeakerLabel({ quote, correction })) {
      refused.push(fix);
      continue;
    }
    if (!quoteOccursIn(result, quote)) {
      missed.push(fix);
      continue;
    }
    // Function replacement so "$" sequences in a correction are inserted literally.
    result = result.replace(quotePattern(quote), () => correction);
    applied.push(fix);
  }

  return { text: result, applied, missed, refused };
}

// Discovery re-runs on every input change and again before each run, so verdicts are
// cached by everything that shapes the request or the reported line numbers: both
// transcripts (vtt drives vttLine), the chapters (they set chunk boundaries and the
// "Chapters covered" prompt context), the host names, and the model.
async function reviewTranscriptCached({ cacheDir, ...options }) {
  const chapterKey = JSON.stringify(
    (options.chapters || []).map((chapter) => [
      chapter.title,
      chapter.startSeconds,
    ]),
  );
  const md = String(options.transcriptMdText || "");
  const vtt = String(options.transcriptVttText || "");
  const cacheKey = crypto
    .createHash("sha1")
    .update(
      `${PROMPT_VERSION}:${options.llm.provider}:${options.llm.model}:${(options.hostNames || []).join(",")}:${chapterKey}:${md.length}:${md}:${vtt.length}:${vtt}`,
    )
    .digest("hex");
  const cachePath = cacheDir ? path.join(cacheDir, `${cacheKey}.json`) : null;

  if (cachePath && fileExists(cachePath)) {
    const cached = readJson(cachePath, false);
    if (cached) {
      return { ...cached, fromCache: true };
    }
  }

  const result = await reviewTranscript({ ...options, cacheDir });
  if (cachePath) {
    writeJson(cachePath, result);
  }
  return { ...result, fromCache: false };
}

module.exports = {
  applyTranscriptFixes,
  chunkTranscript,
  mergeChunks,
  quoteOccursIn,
  reviewTranscript,
  reviewTranscriptCached,
  selectTranscriptFixes,
};
