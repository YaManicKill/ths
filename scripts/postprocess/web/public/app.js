const form = document.getElementById("run-form");
const resultBox = document.getElementById("result");
const processActionsSection = document.getElementById(
  "process-actions-section",
);
const restartProcessButton = document.getElementById("restart-process-button");
const rerenderMp4Button = document.getElementById("rerender-mp4-button");
const previewSection = document.getElementById("image-preview-section");
const chaptersGrid = document.getElementById("chapters-grid");
const approveButton = document.getElementById("approve-button");
const skipVideoCheckbox = document.getElementById("skip-video");
const discoverySummarySection = document.getElementById("discovery-summary");
const discoverySummaryContent = document.getElementById(
  "discovery-summary-content",
);
const clipSuggestionsSection = document.getElementById(
  "clip-suggestions-section",
);
const clipSuggestionsList = document.getElementById("clip-suggestions-list");
const clipQueueNote = document.getElementById("clip-queue-note");
const clipSuggestionsSummary = document.getElementById(
  "clip-suggestions-summary",
);
const transcriptReviewSection = document.getElementById(
  "transcript-review-section",
);
const transcriptReviewList = document.getElementById("transcript-review-list");
const applyTranscriptFixesButton = document.getElementById(
  "apply-transcript-fixes-button",
);
const shownotesLinksSection = document.getElementById(
  "shownotes-links-section",
);
const shownotesLinksList = document.getElementById("shownotes-links-list");
const addShownotesLinkButton = document.getElementById(
  "add-shownotes-link-button",
);
const recheckTranscriptButton = document.getElementById(
  "recheck-transcript-button",
);
const cancelClipsButton = document.getElementById("cancel-clips-button");
const clipGenerationProgress = document.getElementById(
  "clip-generation-progress",
);
const clipGenerationProgressText = document.getElementById(
  "clip-generation-progress-text",
);
const clipGenerationProgressPercent = document.getElementById(
  "clip-generation-progress-percent",
);
const clipGenerationProgressFill = document.getElementById(
  "clip-generation-progress-fill",
);
const videoRenderProgress = document.getElementById("video-render-progress");
const videoRenderProgressText = document.getElementById(
  "video-render-progress-text",
);
const videoRenderProgressPercent = document.getElementById(
  "video-render-progress-percent",
);
const videoRenderProgressFill = document.getElementById(
  "video-render-progress-fill",
);
const aiAnalysisProgress = document.getElementById("ai-analysis-progress");
const aiAnalysisProgressText = document.getElementById(
  "ai-analysis-progress-text",
);
const aiAnalysisProgressPercent = document.getElementById(
  "ai-analysis-progress-percent",
);
const aiAnalysisProgressFill = document.getElementById(
  "ai-analysis-progress-fill",
);
const socialPostsButton = document.getElementById("social-posts-button");
const uploadMp3Button = document.getElementById("upload-mp3-button");
const publishMp3Button = document.getElementById("publish-mp3-button");
const uploadYoutubeButton = document.getElementById("upload-youtube-button");
const generateClipVideosButton = document.getElementById(
  "generate-clip-videos-button",
);
const moreClipSuggestionsButton = document.getElementById(
  "more-clip-suggestions-button",
);
const findClipInput = document.getElementById("find-clip-input");
const findClipButton = document.getElementById("find-clip-button");
const suggestTitlesButton = document.getElementById("suggest-titles-button");
const titleSuggestionsSection = document.getElementById(
  "title-suggestions-section",
);
const titleSuggestionsNote = document.getElementById("title-suggestions-note");
const titleSuggestionsList = document.getElementById("title-suggestions-list");
const moreTitleSuggestionsButton = document.getElementById(
  "more-title-suggestions-button",
);

let currentDiscoveryData = null;
let currentEpisodeDir = "";
const clipsTabBlurb = document.getElementById("clips-tab-blurb");
const clipsTabStatus = document.getElementById("clips-tab-status");
const clipsTabStatusTitle = document.getElementById("clips-tab-status-title");
const clipsTabStatusDetail = document.getElementById("clips-tab-status-detail");
const bufferScheduleSection = document.getElementById(
  "buffer-schedule-section",
);
const bufferScheduleSummary = document.getElementById(
  "buffer-schedule-summary",
);
const bufferScheduleNote = document.getElementById("buffer-schedule-note");
const bufferChannelList = document.getElementById("buffer-channel-list");
const bufferScheduleList = document.getElementById("buffer-schedule-list");
const bufferScheduleButton = document.getElementById("buffer-schedule-button");
// One fetch per session: re-discoveries (every input tweak) must not re-ask the LLM,
// and the endpoint's content cache covers restarts.
let titleSuggestionsPromise = null;
let lastSuggestedTitles = [];
let titleSuggestionsManualOpen = false;
let currentRunResult = null;
let currentClipSuggestions = [];
let clipApprovalState = [];
let activeVideoEpisodeDir = null;
let activeVideoStatusPoll = null;
let activeClipEpisodeDir = null;
let activeClipStatusPoll = null;
let episodeSelectionVersion = 0;
let isGeneratingClips = false;
let isVideoRenderInProgress = false;
// True only while the /api/run request itself is outstanding: the run rewrites the MP3
// (chapter-image embed) that clip generation reads, so queueing must wait for the
// response even though the clip section stays visible.
let isRunRequestInFlight = false;
let isVideoRenderCompleted = false;
// Mirrors the stored phase: true once the episode's files exist on disk. Gates the
// publish buttons and the transcript-fixes section, which act on those files.
let isEpisodeGenerated = false;
// The episode state's upload record (or null): Make MP3 Public needs a staged upload
// to act on.
let currentMp3Upload = null;
let chapterImageOverrides = {}; // Track uploaded replacement images by chapter index
let currentTranscriptFindings = [];
let shownotesLinks = [];
let draggedLinkIndex = null;
// Each open cue editor registers a dirty-check so Generate can refuse while unsaved
// transcript edits exist; cleared whenever the cards are rebuilt.
const clipEditorDirtyChecks = new Set();
// Keyed by quote rather than index so ticks survive the fresh discovery the approve
// flow runs (cached findings come back identical, but order is not guaranteed).
let mediumFixAccepted = {};
// Quotes the user said "no" to. Seeded from the state file on discovery, so a
// dismissal outlives reloads even though the review verdicts are cached.
let dismissedTranscriptQuotes = new Set();
const statusLines = [];
let statusLineSeq = 0;
const VIDEO_STATUS_STORAGE_KEY = "ths-postprocess-video-episode-dir";
const CLIP_STATUS_STORAGE_KEY = "ths-postprocess-clip-episode-dir";

// Both trackers poll the episode's single state file; each job lives under its own
// key in the response's jobs object.
async function fetchEpisodeState(episodeDir) {
  const res = await fetch(
    `/api/episode-state?dir=${encodeURIComponent(episodeDir)}`,
  );
  return res.json();
}

function setVideoRenderUiState(inProgress) {
  isVideoRenderInProgress = Boolean(inProgress);

  if (isVideoRenderInProgress) {
    isVideoRenderCompleted = false;
  }
  setProcessActionsVisibility();

  if (isVideoRenderInProgress) {
    previewSection.style.display = "none";
    shownotesLinksSection.style.display = "none";
    approveButton.disabled = true;
    rerenderMp4Button.disabled = true;
    restartProcessButton.disabled = true;
  } else {
    setVideoRenderProgressUi(false);
    approveButton.disabled = Boolean(approveBlockedByGit);
    rerenderMp4Button.disabled = false;
    restartProcessButton.disabled = false;
  }

  // The clip section stays usable either way; re-render so the queue note and the
  // generate button reflect the new state.
  renderClipSuggestions(currentClipSuggestions);
}

function setVideoRenderCompletedUiState(completed) {
  isVideoRenderCompleted = Boolean(completed);
  setProcessActionsVisibility();
  if (!isVideoRenderCompleted) {
    return;
  }

  isVideoRenderInProgress = false;
  previewSection.style.display = "none";
  shownotesLinksSection.style.display = "none";
  clipSuggestionsSection.style.display = "none";
  approveButton.disabled = true;
  generateClipVideosButton.style.display = "none";
  rerenderMp4Button.disabled = false;
  restartProcessButton.disabled = false;
}

function setProcessActionsVisibility() {
  processActionsSection.style.display = currentDiscoveryData ? "block" : "none";
  suggestTitlesButton.style.display = currentDiscoveryData
    ? "inline-block"
    : "none";
  // Re-checking reads the written episode transcripts, which exist once generated.
  recheckTranscriptButton.style.display = isEpisodeGenerated
    ? "inline-block"
    : "none";
  // The publish buttons' visibility lives in renderPublishChecklist, which knows
  // what is already done; only the can't-act-right-now disabling belongs here.
  // An in-flight Approve rewrites the MP3 (the chapter-image embed), so uploading
  // mid-run would ship a half-written file; and there is nothing to make public until
  // an upload has been recorded. YouTube needs the finished MP4.
  uploadMp3Button.disabled = isRunRequestInFlight;
  publishMp3Button.disabled = !currentMp3Upload;
  uploadYoutubeButton.disabled =
    isVideoRenderInProgress || isRunRequestInFlight || !isVideoRenderCompleted;
}

function getDiscoverySnapshot() {
  if (!currentDiscoveryData?.discoveryData) {
    return null;
  }

  try {
    return JSON.parse(currentDiscoveryData.discoveryData);
  } catch {
    return null;
  }
}

function persistActiveVideoEpisodeDir(episodeDir) {
  try {
    if (!episodeDir) {
      localStorage.removeItem(VIDEO_STATUS_STORAGE_KEY);
      return;
    }
    localStorage.setItem(VIDEO_STATUS_STORAGE_KEY, String(episodeDir));
  } catch {
    // localStorage may be unavailable; ignore persistence failures.
  }
}

function persistActiveClipEpisodeDir(episodeDir) {
  try {
    if (!episodeDir) {
      localStorage.removeItem(CLIP_STATUS_STORAGE_KEY);
      return;
    }
    localStorage.setItem(CLIP_STATUS_STORAGE_KEY, String(episodeDir));
  } catch {
    // Ignore persistence failures.
  }
}

function readPersistedVideoEpisodeDir() {
  try {
    return String(localStorage.getItem(VIDEO_STATUS_STORAGE_KEY) || "").trim();
  } catch {
    return "";
  }
}

function readPersistedClipEpisodeDir() {
  try {
    return String(localStorage.getItem(CLIP_STATUS_STORAGE_KEY) || "").trim();
  } catch {
    return "";
  }
}

function imageApiUrl(imagePath) {
  return `/api/image?path=${encodeURIComponent(imagePath)}&v=${Date.now()}`;
}

function setInputValue(name, value) {
  const element = form.elements.namedItem(name);
  if (!element) {
    return;
  }

  if (element.type === "checkbox") {
    element.checked = value === "1" || value === "true";
    return;
  }

  element.value = value;
  fieldRowSync.get(name)?.();
}

// ---------- Inline-editable episode fields ----------
// Each field reads as text with a pencil; the pencil swaps in the real input, and
// leaving the input swaps the text back. The inputs stay in the form throughout,
// so FormData, auto-discovery and override saving are untouched.
const fieldRowSync = new Map();

function setupFieldRows() {
  if (typeof form.querySelectorAll !== "function") {
    return;
  }
  for (const row of form.querySelectorAll(".field-row")) {
    const input = row.querySelector("input");
    const value = row.querySelector(".field-value");
    const editButton = row.querySelector(".field-edit");
    if (!input || !value || !editButton) {
      continue;
    }
    const showText = () => {
      // A discovery result landing while this field is being edited must not
      // snatch the editor away mid-keystroke; the swap happens on its blur.
      if (document.activeElement === input) {
        return;
      }
      value.textContent = input.value || "—";
      value.style.color = input.value ? "" : "var(--muted)";
      value.style.display = "";
      editButton.style.display = "";
      input.style.display = "none";
    };
    editButton.addEventListener("click", () => {
      value.style.display = "none";
      editButton.style.display = "none";
      input.style.display = "block";
      input.focus();
    });
    input.addEventListener("blur", showText);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        input.blur();
      }
    });
    fieldRowSync.set(input.name, showText);
    showText();
  }
}
setupFieldRows();

function prefillFromQuery() {
  const params = new URLSearchParams(window.location.search);
  const keys = [
    "mp3Path",
    "transcriptMdPath",
    "transcriptVttPath",
    "episodeTitle",
    "description",
    "publishDate",
  ];

  keys.forEach((key) => {
    const value = params.get(key);
    if (value !== null) {
      setInputValue(key, value);
    }
  });
}

function resolvePossibleImageUrl(rawValue) {
  const trimmed = String(rawValue || "").trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    return null;
  }

  try {
    const url = new URL(trimmed);
    const fromParam =
      url.searchParams.get("imgurl") ||
      url.searchParams.get("mediaurl") ||
      url.searchParams.get("url");

    if (fromParam && /^https?:\/\//i.test(fromParam)) {
      return fromParam;
    }

    return url.toString();
  } catch {
    return null;
  }
}

function getDropDebugInfo(dataTransfer) {
  if (!dataTransfer) {
    return "types: none";
  }

  const types = Array.from(dataTransfer.types || []);
  const plain = String(dataTransfer.getData("text/plain") || "").slice(0, 120);
  const uri = String(dataTransfer.getData("text/uri-list") || "").slice(0, 120);

  return `types=${types.join(",") || "none"}; plain=${plain || "<empty>"}; uri=${uri || "<empty>"}`;
}

function extractDroppedImageData(dataTransfer) {
  if (!dataTransfer) {
    return {
      imageUrl: null,
      dataUrl: null,
      debug: getDropDebugInfo(dataTransfer),
    };
  }

  const tryValues = [
    dataTransfer.getData("text/uri-list"),
    dataTransfer.getData("text/plain"),
  ];

  for (const value of tryValues) {
    const resolved = resolvePossibleImageUrl(value);
    if (resolved) {
      return {
        imageUrl: resolved,
        dataUrl: null,
        debug: getDropDebugInfo(dataTransfer),
      };
    }
  }

  const html = String(dataTransfer.getData("text/html") || "");
  const srcMatch = /src=["']([^"']+)["']/i.exec(html);
  if (srcMatch && srcMatch[1]) {
    const src = srcMatch[1];
    if (src.startsWith("data:image/")) {
      return {
        imageUrl: null,
        dataUrl: src,
        debug: getDropDebugInfo(dataTransfer),
      };
    }

    const resolved = resolvePossibleImageUrl(src);
    if (resolved) {
      return {
        imageUrl: resolved,
        dataUrl: null,
        debug: getDropDebugInfo(dataTransfer),
      };
    }
  }

  return {
    imageUrl: null,
    dataUrl: null,
    debug: getDropDebugInfo(dataTransfer),
  };
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read clipboard image"));
    reader.readAsDataURL(blob);
  });
}

async function uploadFromSystemClipboard(uploadHandler) {
  if (!navigator.clipboard || !navigator.clipboard.read) {
    throw new Error(
      "Automatic clipboard image pasting is not supported in this browser",
    );
  }

  const items = await navigator.clipboard.read();
  for (const item of items) {
    for (const type of item.types || []) {
      if (!type.startsWith("image/")) {
        continue;
      }
      const blob = await item.getType(type);
      const dataUrl = await blobToDataUrl(blob);
      if (dataUrl) {
        await uploadHandler({ dataUrl });
        return true;
      }
    }
  }

  return false;
}

function extractPastedImageFile(clipboardData) {
  if (!clipboardData) {
    return null;
  }

  const items = Array.from(clipboardData.items || []);
  for (const item of items) {
    if (item.kind === "file" && item.type && item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) {
        return file;
      }
    }
  }

  const files = Array.from(clipboardData.files || []);
  for (const file of files) {
    if (file && file.type && file.type.startsWith("image/")) {
      return file;
    }
  }

  return null;
}

function waitForNextPastedImageDataUrl({ timeoutMs = 15000 } = {}) {
  return new Promise((resolve) => {
    let settled = false;

    const cleanup = () => {
      window.removeEventListener("paste", onPaste, true);
      clearTimeout(timer);
    };

    const finish = (value) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(value);
    };

    const onPaste = (event) => {
      const file = extractPastedImageFile(event.clipboardData);
      if (!file) {
        return;
      }

      event.preventDefault();

      const reader = new FileReader();
      reader.onload = () => finish(String(reader.result || ""));
      reader.onerror = () => finish(null);
      reader.readAsDataURL(file);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);
    window.addEventListener("paste", onPaste, true);
  });
}

function renderChapterPreviews(discovered) {
  chaptersGrid.innerHTML = "";
  chapterImageOverrides = {};

  discovered.chapters.forEach((chapter, idx) => {
    const chapterDiv = document.createElement("div");
    chapterDiv.className = "chapter-preview";
    chapterDiv.style.cssText = `
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 15px;
      margin-bottom: 15px;
      background: linear-gradient(180deg, var(--panel), var(--panel-alt));
      box-shadow: 0 1px 0 rgba(255, 255, 255, 0.03) inset;
    `;

    const titleEl = document.createElement("h3");
    titleEl.textContent = `${chapter.timeLabel} - ${chapter.title}`;
    titleEl.style.marginTop = 0;
    chapterDiv.appendChild(titleEl);

    const imageContainer = document.createElement("div");
    imageContainer.style.cssText = `
      display: flex;
      gap: 10px;
      margin-bottom: 10px;
      align-items: flex-start;
    `;

    const imgWrapper = document.createElement("div");
    imgWrapper.style.cssText =
      "position: relative; width: 150px; height: 150px;";

    const currentImg = document.createElement("img");
    currentImg.src = imageApiUrl(chapter.imagePath);
    currentImg.style.cssText = `
      width: 150px;
      height: 150px;
      border-radius: 4px;
      border: 2px solid var(--accent-strong);
      object-fit: cover;
      cursor: pointer;
    `;
    currentImg.id = `image-${idx}-current`;

    const uploadOverlay = document.createElement("div");
    uploadOverlay.style.cssText = `
      display: none;
      position: absolute;
      inset: 0;
      background: rgba(0,0,0,0.45);
      border-radius: 4px;
      align-items: center;
      justify-content: center;
      color: #fff;
      font-size: 0.9em;
      font-weight: bold;
      pointer-events: none;
    `;
    uploadOverlay.textContent = "Uploading\u2026";

    imgWrapper.appendChild(currentImg);
    imgWrapper.appendChild(uploadOverlay);

    const currentLabel = document.createElement("div");
    currentLabel.style.cssText = `
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 5px;
    `;

    currentLabel.appendChild(imgWrapper);

    imageContainer.appendChild(currentLabel);

    const controls = document.createElement("div");
    controls.style.cssText = "display:flex; flex-direction:column; gap:8px;";

    const dropHint = document.createElement("div");
    dropHint.style.cssText = "font-size: 0.9em; color: var(--muted);";
    dropHint.textContent =
      "Drop image on the preview, or click the image to choose";

    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = "image/*";
    fileInput.style.display = "none";

    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.textContent = "Clear replacement";
    clearBtn.style.cssText = `
      padding: 8px 10px;
      cursor: pointer;
      background: var(--panel-alt);
      border: 1px solid var(--line);
      border-radius: 4px;
    `;
    clearBtn.disabled = !chapter.imageSource.startsWith("override:");

    const pasteBtn = document.createElement("button");
    pasteBtn.type = "button";
    pasteBtn.textContent = "Paste image";
    pasteBtn.style.cssText = `
      padding: 8px 10px;
      cursor: pointer;
      background: #17233a;
      border: 1px solid var(--accent);
      border-radius: 4px;
    `;

    const clearTargetImagePath = chapter.defaultImagePath || chapter.imagePath;

    async function doUpload(uploadPayload) {
      const response = await fetch("/api/upload-chapter-image", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chapterTitle: chapter.title, ...uploadPayload }),
      });

      const body = await response.json();
      if (!response.ok || !body.success) {
        throw new Error(body.error || "Upload failed");
      }

      chapterImageOverrides[idx] = {
        imagePath: body.imagePath,
        imageSource: "manual-upload",
      };
      currentImg.src = imageApiUrl(body.imagePath);
      clearBtn.disabled = false;
      addStatus(`✓ Uploaded replacement for chapter: ${chapter.title}`);
    }

    async function uploadFile(file) {
      if (!file || !file.type.startsWith("image/")) {
        addStatus("❌ Please choose an image file (png/jpg/webp).");
        return;
      }
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Failed to read image file"));
        reader.readAsDataURL(file);
      });
      await doUpload({ originalFileName: file.name, dataUrl });
    }

    currentImg.addEventListener("click", () => {
      fileInput.click();
    });

    fileInput.addEventListener("change", async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) {
        return;
      }
      try {
        await uploadFile(file);
      } catch (error) {
        addStatus(`❌ Upload failed: ${error.message}`);
      } finally {
        fileInput.value = "";
      }
    });

    currentImg.addEventListener("dragover", (event) => {
      event.preventDefault();
      currentImg.style.borderColor = "var(--accent)";
      currentImg.style.boxShadow = "0 0 0 4px rgba(56, 189, 248, 0.15)";
    });

    currentImg.addEventListener("dragleave", () => {
      currentImg.style.borderColor = "var(--accent-strong)";
      currentImg.style.boxShadow = "none";
    });

    currentImg.addEventListener("drop", async (event) => {
      event.preventDefault();
      currentImg.style.borderColor = "var(--accent-strong)";
      currentImg.style.boxShadow = "none";

      const file =
        event.dataTransfer &&
        event.dataTransfer.files &&
        event.dataTransfer.files[0];
      const dropped = extractDroppedImageData(event.dataTransfer);

      try {
        if (file) {
          await uploadFile(file);
          return;
        }
        if (dropped.dataUrl) {
          await doUpload({ dataUrl: dropped.dataUrl });
          return;
        }
        if (dropped.imageUrl) {
          await doUpload({ imageUrl: dropped.imageUrl });
          return;
        }
        addStatus(
          `❌ Drop payload did not include an image file or usable image URL. Debug: ${dropped.debug}`,
        );
      } catch (error) {
        addStatus(
          `❌ Upload failed: ${error.message}. Debug: ${dropped.debug}`,
        );
      }
    });

    clearBtn.addEventListener("click", async () => {
      const previousOverride = chapterImageOverrides[idx];
      delete chapterImageOverrides[idx];
      currentImg.src = imageApiUrl(clearTargetImagePath);
      currentImg.style.boxShadow = "none";
      clearBtn.disabled = true;

      try {
        const response = await fetch("/api/clear-chapter-image", {
          method: "POST",
          headers: {
            "content-type": "application/json",
          },
          body: JSON.stringify({
            chapterTitle: chapter.title,
          }),
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok || body.success === false) {
          throw new Error(body.error || "Failed to clear chapter override");
        }
      } catch (error) {
        if (previousOverride) {
          chapterImageOverrides[idx] = previousOverride;
          currentImg.src = imageApiUrl(previousOverride.imagePath);
          clearBtn.disabled = false;
        }
        addStatus(`❌ Failed to clear cached override: ${error.message}`);
        return;
      }

      addStatus(`✓ Cleared replacement for chapter: ${chapter.title}`);
    });

    pasteBtn.addEventListener("click", () => {
      (async () => {
        try {
          const handled = await uploadFromSystemClipboard(doUpload).catch(
            () => false,
          );
          if (handled) {
            addStatus(`✓ Pasted clipboard image for: ${chapter.title}`);
            return;
          }

          addStatus(`Paste now (Cmd+V) for chapter: ${chapter.title}`);
          const dataUrl = await waitForNextPastedImageDataUrl();
          if (!dataUrl) {
            addStatus(`❌ No pasted image received for: ${chapter.title}`);
            return;
          }
          await doUpload({ dataUrl });
          addStatus(`✓ Pasted clipboard image for: ${chapter.title}`);
        } catch (error) {
          addStatus(`❌ Clipboard paste failed: ${error.message}`);
        }
      })();
    });

    controls.appendChild(dropHint);
    controls.appendChild(fileInput);
    controls.appendChild(pasteBtn);
    controls.appendChild(clearBtn);
    imageContainer.appendChild(controls);
    chapterDiv.appendChild(imageContainer);
    chaptersGrid.appendChild(chapterDiv);
  });
}

function renderStatus() {
  // The dock shows the tail of the log; stay pinned to the newest line unless the
  // user has deliberately scrolled up to read something.
  const pinned =
    resultBox.scrollTop + resultBox.clientHeight >= resultBox.scrollHeight - 24;
  resultBox.textContent = statusLines.map((line) => line.text).join("\n");
  // Per-line elements only so secondary lines can be styled; the plain text above is
  // what the box reads as (and what the UI tests read).
  if (typeof resultBox.replaceChildren === "function") {
    resultBox.replaceChildren(
      ...statusLines.map((line) => {
        const element = document.createElement("span");
        element.textContent = `${line.text}\n`;
        if (line.secondary) {
          element.className = "status-secondary";
        }
        return element;
      }),
    );
  }
  if (pinned) {
    resultBox.scrollTop = resultBox.scrollHeight;
  }
}

function resetStatus() {
  statusLines.length = 0;
  setStatusAlertState(false);
  renderStatus();
}

// Secondary lines are background detail (the server's own log) and render dimmer, so
// they are not mistaken for the outcome of whatever the user just clicked.
function addStatus(text, { secondary = false } = {}) {
  if (!text) {
    return null;
  }
  statusLineSeq += 1;
  const id = statusLineSeq;
  statusLines.push({ id, text: String(text), secondary });
  renderStatus();
  return id;
}

// Lines are addressed by id, not position: a long-running poller holds its handle across
// a resetStatus() (which auto-discovery triggers on any input change) and its line is
// re-added rather than lost or written over somebody else's.
function setStatusLine(id, text) {
  if (id === null || id === undefined) {
    return;
  }

  const existing = statusLines.find((line) => line.id === id);
  if (existing) {
    existing.text = String(text);
  } else {
    statusLines.push({ id, text: String(text) });
  }
  renderStatus();
}

function findStatusLineId(substring) {
  for (let index = statusLines.length - 1; index >= 0; index -= 1) {
    if (statusLines[index].text.includes(substring)) {
      return statusLines[index].id;
    }
  }
  return null;
}

function startStatusSpinner(prefix, suffix = "") {
  const frames = ["|", "/", "-", "\\"];
  let frame = 0;
  const lineId = addStatus(`${prefix} ${frames[0]}${suffix}`);
  const timer = setInterval(() => {
    frame = (frame + 1) % frames.length;
    setStatusLine(lineId, `${prefix} ${frames[frame]}${suffix}`);
  }, 200);

  return (finalText) => {
    clearInterval(timer);
    if (finalText) {
      setStatusLine(lineId, finalText);
      // Server log lines and other actions land underneath while this runs, and the
      // last line is what gets read as the result. The outcome moves to the bottom.
      const index = statusLines.findIndex((line) => line.id === lineId);
      if (index !== -1 && index !== statusLines.length - 1) {
        statusLines.push(...statusLines.splice(index, 1));
        renderStatus();
      }
    }
    return lineId;
  };
}

function setStatusAlertState(enabled) {
  if (enabled) {
    resultBox.style.borderColor = "#b91c1c";
    resultBox.style.boxShadow =
      "0 0 0 1px rgba(185, 28, 28, 0.35), 0 0 20px rgba(185, 28, 28, 0.18)";
    return;
  }

  resultBox.style.borderColor = "";
  resultBox.style.boxShadow = "";
}

// The AI check runs during generation: the run applies high-confidence fixes to the
// written episode transcripts itself, so only medium-confidence suggestions are kept
// here, for the user to tick and apply. Sources are never modified.
function renderTranscriptReview(review) {
  if (!review || !review.enabled) {
    return;
  }

  if (review.error) {
    addStatus(
      `⚠ AI transcript check failed: ${review.error} — use "Re-run Transcript Check" to try again`,
    );
    return;
  }

  const findings = Array.isArray(review.findings) ? review.findings : [];
  currentTranscriptFindings = findings.filter(
    (finding) =>
      finding.confidence !== "high" &&
      !dismissedTranscriptQuotes.has(finding.quote),
  );

  if (findings.length === 0) {
    addStatus("✓ AI transcript check: no likely mistranscriptions found");
  } else if (currentTranscriptFindings.length > 0) {
    addStatus(
      `⚠ AI transcript check: ${currentTranscriptFindings.length} medium-confidence suggestion(s) need review below`,
    );
  }
  renderTranscriptFixSection();
}

function renderTranscriptFixSection() {
  transcriptReviewList.innerHTML = "";

  // The re-check button lives in Process Actions, so with nothing pending there is
  // nothing to show here.
  transcriptReviewSection.style.display =
    currentTranscriptFindings.length > 0 ? "block" : "none";
  applyTranscriptFixesButton.style.display =
    currentTranscriptFindings.length > 0 ? "inline-block" : "none";
  if (currentTranscriptFindings.length === 0) {
    return;
  }

  currentTranscriptFindings.forEach((finding) => {
    const row = document.createElement("div");
    row.style.cssText = `
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 10px 12px;
      margin-bottom: 8px;
      background: var(--panel-alt);
    `;

    const change = document.createElement("div");
    change.style.marginBottom = "4px";
    const before = document.createElement("del");
    before.textContent = `"${finding.quote}"`;
    before.style.color = "var(--muted)";
    const after = document.createElement("strong");
    after.textContent = `"${finding.correction}"`;
    change.appendChild(before);
    change.appendChild(document.createTextNode(" → "));
    change.appendChild(after);
    row.appendChild(change);

    const meta = document.createElement("div");
    meta.style.cssText = "font-size: 0.85em; color: var(--muted);";
    meta.textContent = finding.reason || "";
    row.appendChild(meta);

    const actions = document.createElement("div");
    actions.style.cssText =
      "display: flex; gap: 6px; align-items: center; margin-top: 6px;";
    const label = document.createElement("label");
    label.style.cssText =
      "display: flex; gap: 6px; align-items: center; font-size: 0.9em; cursor: pointer;";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = Boolean(mediumFixAccepted[finding.quote]);
    checkbox.addEventListener("change", () => {
      mediumFixAccepted[finding.quote] = checkbox.checked;
    });
    label.appendChild(checkbox);
    label.appendChild(
      document.createTextNode("Apply this fix (medium confidence)"),
    );
    actions.appendChild(label);

    // A button inside the label would also toggle the checkbox, so it sits beside it.
    const dismissButton = document.createElement("button");
    dismissButton.type = "button";
    dismissButton.className = "secondary";
    dismissButton.textContent = "Dismiss";
    dismissButton.style.cssText =
      "margin-left: auto; padding: 0.15rem 0.7rem; font-size: 0.85em;";
    dismissButton.addEventListener("click", async () => {
      dismissedTranscriptQuotes.add(finding.quote);
      delete mediumFixAccepted[finding.quote];
      currentTranscriptFindings = currentTranscriptFindings.filter(
        (other) => other.quote !== finding.quote,
      );
      renderTranscriptFixSection();
      try {
        const response = await fetch("/api/dismiss-transcript-finding", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            episodeDir: currentEpisodeDir,
            quote: finding.quote,
          }),
        });
        if (!response.ok) {
          throw new Error(`Request failed (${response.status})`);
        }
      } catch (error) {
        addStatus(
          `⚠ Could not save the dismissal (it may return on reload): ${error.message}`,
        );
      }
    });
    actions.appendChild(dismissButton);
    row.appendChild(actions);

    transcriptReviewList.appendChild(row);
  });
}

function getTickedTranscriptFixes() {
  return currentTranscriptFindings
    .filter((finding) => mediumFixAccepted[finding.quote])
    .map((finding) => ({
      quote: finding.quote,
      correction: finding.correction,
    }));
}

function renderTranscriptFixResult(fixes) {
  if (!fixes || !fixes.attempted) {
    return;
  }
  addStatus(
    `✓ Transcript fixes applied: ${fixes.mdApplied} in transcript.md, ${fixes.vttApplied} in transcript.vtt`,
  );
  for (const quote of fixes.mdMissed || []) {
    addStatus(`  ⚠ Not found in transcript.md (fix by hand): "${quote}"`);
  }
  for (const quote of fixes.vttMissed || []) {
    addStatus(`  ⚠ Not found in transcript.vtt (fix by hand): "${quote}"`);
  }
}

// Editable rows for the generated index.md's Links section: seeded from the
// auto-resolved Steam links (or the last run's edited list), with rows freely added,
// edited and removed. State lives in shownotesLinks; text edits mutate it directly so
// typing never triggers a re-render (which would steal focus).
function renderShownotesLinks() {
  shownotesLinksList.innerHTML = "";

  shownotesLinks.forEach((link, index) => {
    const row = document.createElement("div");
    row.style.cssText =
      "display: flex; gap: 8px; margin-bottom: 8px; align-items: center;";

    // Dragging is armed only from the handle: a draggable row would hijack text
    // selection inside the inputs.
    const handle = document.createElement("span");
    handle.textContent = "⠿";
    handle.title = "Drag to reorder";
    handle.style.cssText =
      "cursor: grab; color: var(--muted); user-select: none; padding: 0 2px;";
    handle.addEventListener("mousedown", () => {
      row.draggable = true;
    });
    handle.addEventListener("mouseup", () => {
      row.draggable = false;
    });

    row.addEventListener("dragstart", (event) => {
      draggedLinkIndex = index;
      event.dataTransfer.effectAllowed = "move";
      row.style.opacity = "0.4";
    });
    // The indicator and the drop must share one decision, or the line lies about
    // where the row will land: above the target when the pointer is in its top half,
    // below it otherwise. Drawn with a box-shadow so rows don't shift while dragging.
    const dropsBelow = (event) => {
      const rect = row.getBoundingClientRect();
      return event.clientY >= rect.top + rect.height / 2;
    };

    row.addEventListener("dragend", () => {
      row.draggable = false;
      row.style.opacity = "";
      draggedLinkIndex = null;
      for (const sibling of shownotesLinksList.children) {
        sibling.style.boxShadow = "";
      }
    });
    row.addEventListener("dragover", (event) => {
      if (draggedLinkIndex === null || draggedLinkIndex === index) {
        return;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      for (const sibling of shownotesLinksList.children) {
        sibling.style.boxShadow = "";
      }
      row.style.boxShadow = dropsBelow(event)
        ? "0 2px 0 var(--accent)"
        : "0 -2px 0 var(--accent)";
    });
    row.addEventListener("dragleave", () => {
      row.style.boxShadow = "";
    });
    row.addEventListener("drop", (event) => {
      event.preventDefault();
      if (draggedLinkIndex === null || draggedLinkIndex === index) {
        return;
      }
      let target = index + (dropsBelow(event) ? 1 : 0);
      if (draggedLinkIndex < target) {
        target -= 1;
      }
      const [moved] = shownotesLinks.splice(draggedLinkIndex, 1);
      shownotesLinks.splice(target, 0, moved);
      scheduleReviewOverridesSave();
      draggedLinkIndex = null;
      renderShownotesLinks();
    });

    const titleInput = document.createElement("input");
    titleInput.type = "text";
    titleInput.placeholder = "Title";
    titleInput.value = link.title || "";
    titleInput.style.flex = "1";
    titleInput.addEventListener("input", () => {
      link.title = titleInput.value;
      scheduleReviewOverridesSave();
    });

    const urlInput = document.createElement("input");
    urlInput.type = "text";
    urlInput.placeholder = "https://...";
    urlInput.value = link.url || "";
    urlInput.style.flex = "2";
    urlInput.addEventListener("input", () => {
      link.url = urlInput.value;
      scheduleReviewOverridesSave();
    });
    // A pasted URL gets its page title fetched as an editable default, but never
    // overwrites a title the user has typed in the meantime.
    urlInput.addEventListener("blur", async () => {
      const url = urlInput.value.trim();
      if (!url || titleInput.value.trim()) {
        return;
      }
      titleInput.placeholder = "Fetching title...";
      try {
        const response = await fetch("/api/fetch-link-title", {
          method: "POST",
          headers: {
            "content-type": "application/json",
          },
          body: JSON.stringify({ url }),
        });
        const body = await response.json();
        if (
          response.ok &&
          body.success &&
          body.title &&
          !titleInput.value.trim()
        ) {
          titleInput.value = body.title;
          link.title = body.title;
          scheduleReviewOverridesSave();
        }
      } catch {
        // No title is fine; the user types one.
      } finally {
        titleInput.placeholder = "Title";
      }
    });

    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.textContent = "✕";
    removeButton.addEventListener("click", () => {
      shownotesLinks.splice(index, 1);
      renderShownotesLinks();
      scheduleReviewOverridesSave();
    });

    row.appendChild(handle);
    row.appendChild(titleInput);
    row.appendChild(urlInput);
    row.appendChild(removeButton);
    shownotesLinksList.appendChild(row);
  });
}

addShownotesLinkButton.addEventListener("click", () => {
  shownotesLinks.push({ title: "", url: "" });
  renderShownotesLinks();
  scheduleReviewOverridesSave();
  shownotesLinksList.lastElementChild?.querySelector("input")?.focus();
});

function renderAudioQc(audioQc) {
  if (!audioQc || !audioQc.enabled) {
    return;
  }
  if (audioQc.error) {
    addStatus(`⚠ Audio QC failed: ${audioQc.error}`);
    return;
  }

  const summary = `${audioQc.integratedLufs} LUFS, true peak ${audioQc.truePeakDb} dBFS`;
  const warnings = audioQc.warnings || [];
  if (warnings.length === 0) {
    addStatus(`✓ Audio QC: ${summary}, no long silences`);
    return;
  }

  addStatus(`⚠ Audio QC (${summary}):`);
  for (const warning of warnings) {
    addStatus(`  • ${warning}`);
  }
}

function renderProfanityStatus(
  transcriptChecks,
  phaseLabel = "Check",
  transcriptPath = "",
) {
  const mdMatches = Array.isArray(transcriptChecks?.transcriptMd)
    ? transcriptChecks.transcriptMd
    : [];
  const totalMatches = mdMatches.length;
  const pathLabel = transcriptPath ? ` (${transcriptPath})` : "";

  if (totalMatches <= 0) {
    addStatus(`[${phaseLabel}] No profanity matches found${pathLabel}.`);
    setStatusAlertState(false);
    return;
  }

  setStatusAlertState(true);
  addStatus(
    `!!! PROFANITY DETECTED (${totalMatches} match(es))${pathLabel} !!!`,
  );
  addStatus(`[${phaseLabel}] transcript.md: ${mdMatches.length}`);

  const countsByWord = mdMatches.reduce((acc, match) => {
    const key = String(match.word || "unknown");
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
  const summary = Object.entries(countsByWord)
    .sort((a, b) => b[1] - a[1])
    .map(([word, count]) => `${word} (${count})`)
    .join(", ");
  if (summary) {
    addStatus(`[${phaseLabel}] detected words: ${summary}`);
  }

  const examples = mdMatches
    .slice(0, 8)
    .map((match) => ({ source: "transcript.md", ...match }));

  for (const match of examples) {
    addStatus(
      `  - ${match.word} at ${match.source}:${match.line} -> ${String(match.text || "").slice(0, 110)}`,
    );
  }
}

// Only the facts that have no editable row of their own; title, topic, description
// and date all live in the field rows above.
function renderDiscoverySummary(discovered) {
  discoverySummaryContent.textContent = [
    `ths-${String(discovered.episodeMeta.seasonCode)}-${String(discovered.episodeMeta.episodeCode)}`,
    `${discovered.seasonInfo.seasonName} (Year ${discovered.seasonInfo.year})`,
    `${discovered.chapters.length} chapters`,
    `${discovered.hiddenLinkTitles.length} link placeholder(s)`,
  ].join(" · ");
}

// One shared player: starting a preview stops any other, and playback pauses itself
// once it passes the clip's end time. The source MP3 is range-served, so seeking to a
// clip deep into the episode is immediate.
let clipPreviewAudio = null;
let clipPreviewSrcPath = null;
let clipPreviewStopAt = Infinity;
let clipPreviewButton = null;
let clipPreviewIdleLabel = "▶ Preview";
// Which suggestion is playing, so its trim strip (and only its) draws the playhead.
let clipPreviewSuggestion = null;

function stopClipPreview() {
  if (clipPreviewAudio) {
    clipPreviewAudio.pause();
  }
  if (clipPreviewButton) {
    clipPreviewButton.textContent = clipPreviewIdleLabel;
    clipPreviewButton = null;
  }
  clipPreviewSuggestion = null;
}

// lastSeconds plays just the tail of the clip - the quickest way to hear how a trim
// lands without sitting through the whole thing.
function playClipPreview(suggestion, button, { lastSeconds } = {}) {
  if (clipPreviewButton === button) {
    stopClipPreview();
    return;
  }

  const mp3Path = buildDiscoverPayload().mp3Path;
  if (!mp3Path) {
    addStatus("❌ No MP3 path set; cannot preview audio.");
    return;
  }

  stopClipPreview();

  if (!clipPreviewAudio) {
    clipPreviewAudio = new Audio();
    clipPreviewAudio.addEventListener("timeupdate", () => {
      if (clipPreviewAudio.currentTime >= clipPreviewStopAt) {
        stopClipPreview();
      }
    });
    clipPreviewAudio.addEventListener("ended", stopClipPreview);
  }

  const clipStart = Math.max(0, Number(suggestion.startSeconds) || 0);
  clipPreviewStopAt = Number(suggestion.endSeconds)
    ? Number(suggestion.endSeconds)
    : clipStart + (Number(suggestion.durationSeconds) || 60);
  const startSeconds = lastSeconds
    ? Math.max(clipStart, clipPreviewStopAt - lastSeconds)
    : clipStart;

  const src = `/api/audio?path=${encodeURIComponent(mp3Path)}`;
  const seekAndPlay = () => {
    clipPreviewAudio.currentTime = startSeconds;
    clipPreviewAudio
      .play()
      .catch((error) => addStatus(`❌ Audio preview failed: ${error.message}`));
  };

  if (clipPreviewSrcPath === mp3Path && clipPreviewAudio.readyState >= 1) {
    seekAndPlay();
  } else {
    clipPreviewSrcPath = mp3Path;
    clipPreviewAudio.src = src;
    clipPreviewAudio.addEventListener("loadedmetadata", seekAndPlay, {
      once: true,
    });
  }

  clipPreviewIdleLabel = button.textContent;
  button.textContent = "■ Stop";
  clipPreviewButton = button;
  clipPreviewSuggestion = suggestion;
}

function formatCueTime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (value) => String(value).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function formatHms(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const pad = (value) => String(value).padStart(2, "0");
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}

// The per-card waveform trim: drag either handle to move the clip's start/end,
// snapping to cue boundaries so trims land on sentence edges. Times are written
// straight onto the suggestion object, which is what preview and generation read.
function buildClipTrimEditor(suggestion, refreshMeta) {
  const details = document.createElement("details");
  details.style.marginBottom = "10px";
  const toggle = document.createElement("summary");
  toggle.textContent = "Trim";
  toggle.style.cssText =
    "cursor: pointer; font-size: 0.9em; color: var(--muted);";
  const body = document.createElement("div");
  body.style.cssText = "margin-top: 6px;";
  details.appendChild(toggle);
  details.appendChild(body);

  let loaded = false;
  details.addEventListener("toggle", async () => {
    if (!details.open || loaded) {
      return;
    }
    loaded = true;
    body.textContent = "Loading waveform...";
    try {
      const mp3Path = buildDiscoverPayload().mp3Path;
      const jsonPost = async (url, payload) => {
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
          },
          body: JSON.stringify(payload),
        });
        const data = await response.json();
        if (!response.ok || !data.success) {
          throw new Error(data.error || `${url} failed`);
        }
        return data;
      };

      const [waveform, cueData] = await Promise.all([
        jsonPost("/api/clip-waveform", {
          mp3Path,
          startSeconds: suggestion.startSeconds,
          endSeconds: suggestion.endSeconds,
        }),
        jsonPost("/api/clip-cues", {
          mp3Path,
          discoveryData: currentDiscoveryData?.discoveryData,
          startSeconds: Math.max(0, suggestion.startSeconds - 15),
          endSeconds: suggestion.endSeconds + 15,
        }),
      ]);
      renderClipTrimStrip(
        body,
        suggestion,
        waveform,
        cueData.cues,
        refreshMeta,
      );
    } catch (error) {
      loaded = false;
      body.textContent = `Could not load waveform: ${error.message}`;
    }
  });

  return details;
}

function renderClipTrimStrip(
  container,
  suggestion,
  waveform,
  cues,
  refreshMeta,
) {
  container.textContent = "";
  const { windowStart, windowEnd, peaks } = waveform;
  const span = windowEnd - windowStart;
  if (!(span > 0) || !peaks.length) {
    container.textContent = "No audio in this clip's window.";
    return;
  }

  const canvas = document.createElement("canvas");
  canvas.width = 800;
  canvas.height = 70;
  canvas.style.cssText =
    "width: 100%; height: 70px; display: block; touch-action: none; cursor: ew-resize;";
  const rangeLabel = document.createElement("div");
  rangeLabel.style.cssText =
    "font-size: 0.85em; color: var(--muted); margin-top: 4px;";
  container.appendChild(canvas);
  container.appendChild(rangeLabel);

  // Cue boundaries are magnetic, not mandatory: cues can run 8-10s in monologue
  // stretches, and hard-snapping made those the only reachable positions. Within the
  // threshold a handle grabs the sentence edge; elsewhere it drags freely.
  const SNAP_THRESHOLD_SECONDS = 0.75;
  const inWindow = (t) => t >= windowStart && t <= windowEnd;
  const cueStarts = cues.map((c) => c.startSeconds).filter(inWindow);
  const cueEnds = cues.map((c) => c.endSeconds).filter(inWindow);
  const nearest = (values, t) =>
    values.reduce(
      (best, value) =>
        Math.abs(value - t) < Math.abs(best - t) ? value : best,
      values[0],
    );
  const snap = (values, t) => {
    const candidate = values.length ? nearest(values, t) : t;
    return Math.abs(candidate - t) <= SNAP_THRESHOLD_SECONDS
      ? candidate
      : Math.round(t * 10) / 10;
  };

  const ctx = canvas.getContext("2d");
  const xFor = (t) => ((t - windowStart) / span) * canvas.width;

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const barWidth = canvas.width / peaks.length;
    const startX = xFor(suggestion.startSeconds);
    const endX = xFor(suggestion.endSeconds);

    peaks.forEach((peak, i) => {
      const x = i * barWidth;
      const height = Math.max(1, peak * (canvas.height - 10));
      ctx.fillStyle = x >= startX && x <= endX ? "#38bdf8" : "#475569";
      ctx.fillRect(
        x,
        (canvas.height - height) / 2,
        Math.max(1, barWidth - 1),
        height,
      );
    });

    ctx.fillStyle = "#eb8807";
    for (const x of [startX, endX]) {
      ctx.fillRect(x - 1.5, 0, 3, canvas.height);
    }

    // The playhead, while this clip's preview is playing: seeing where the audio is
    // against the handles is most of what trimming needs.
    if (
      clipPreviewSuggestion === suggestion &&
      clipPreviewAudio &&
      !clipPreviewAudio.paused
    ) {
      const t = clipPreviewAudio.currentTime;
      if (t >= windowStart && t <= windowEnd) {
        ctx.fillStyle = "#4ade80";
        ctx.fillRect(xFor(t) - 1, 0, 2, canvas.height);
      }
    }
  }

  // Redraw while a preview plays so the playhead moves - plus one frame after it
  // stops, to clear the line. The loop dies with the canvas (a card rebuild or an
  // Expand replaces the strip).
  let playheadWasVisible = false;
  (function animatePlayhead() {
    if (!canvas.isConnected) {
      return;
    }
    const playing =
      clipPreviewSuggestion === suggestion &&
      clipPreviewAudio &&
      !clipPreviewAudio.paused;
    if (playing || playheadWasVisible) {
      draw();
    }
    playheadWasVisible = playing;
    requestAnimationFrame(animatePlayhead);
  })();

  function setRange(start, end) {
    const round3 = (value) => Math.round(value * 1000) / 1000;
    suggestion.startSeconds = round3(start);
    suggestion.endSeconds = round3(end);
    suggestion.durationSeconds = round3(end - start);
    suggestion.timestampLabel = `${formatHms(start)}-${formatHms(end)}`;
    rangeLabel.textContent = `${formatHms(start)} – ${formatHms(end)} (${Math.round(
      suggestion.durationSeconds,
    )}s) — drag the orange handles; sentence boundaries are magnetic, hold Shift to drag freely`;
    draw();
    refreshMeta();
    scheduleClipCurationSave();
  }

  let dragging = null;
  const timeAt = (event) => {
    const rect = canvas.getBoundingClientRect();
    const x = Math.min(Math.max(0, event.clientX - rect.left), rect.width);
    return windowStart + (x / rect.width) * span;
  };

  canvas.addEventListener("pointerdown", (event) => {
    const t = timeAt(event);
    dragging =
      Math.abs(t - suggestion.startSeconds) <=
      Math.abs(t - suggestion.endSeconds)
        ? "start"
        : "end";
    canvas.setPointerCapture(event.pointerId);
    onDrag(event);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (dragging) {
      onDrag(event);
    }
  });
  canvas.addEventListener("pointerup", () => {
    dragging = null;
  });

  function onDrag(event) {
    const t = timeAt(event);
    // Shift suspends the magnetism for the times a sentence edge sits exactly where
    // the trim should NOT land; 0.05s steps are finer than the strip's own pixels.
    const free = event.shiftKey;
    if (dragging === "start") {
      const snapped = free ? Math.round(t * 20) / 20 : snap(cueStarts, t);
      if (snapped < suggestion.endSeconds - 2) {
        setRange(snapped, suggestion.endSeconds);
      }
    } else {
      const snapped = free ? Math.round(t * 20) / 20 : snap(cueEnds, t);
      if (snapped > suggestion.startSeconds + 2) {
        setRange(suggestion.startSeconds, snapped);
      }
    }
  }

  setRange(suggestion.startSeconds, suggestion.endSeconds);
}

// The per-card transcript editor: the clip's cues load on first open, edit in place,
// and save as quote->correction fixes through the same endpoint as the AI transcript
// fixes - so edits land in both episode transcripts, are remembered across re-runs,
// and reach the burned-in subtitles on the next clip render.
function buildClipTranscriptEditor(suggestion) {
  const details = document.createElement("details");
  details.style.marginBottom = "10px";
  const toggle = document.createElement("summary");
  toggle.textContent = "Transcript";
  toggle.style.cssText =
    "cursor: pointer; font-size: 0.9em; color: var(--muted);";
  const body = document.createElement("div");
  body.style.cssText = "margin-top: 6px;";
  details.appendChild(toggle);
  details.appendChild(body);

  let loaded = false;
  details.addEventListener("toggle", async () => {
    if (!details.open || loaded) {
      return;
    }
    loaded = true;
    body.textContent = "Loading transcript cues...";
    try {
      const response = await fetch("/api/clip-cues", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          mp3Path: buildDiscoverPayload().mp3Path,
          discoveryData: currentDiscoveryData?.discoveryData,
          startSeconds: suggestion.startSeconds,
          endSeconds: suggestion.endSeconds,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.error || "Cue request failed");
      }
      renderClipCueEditor(body, suggestion, data);
    } catch (error) {
      loaded = false;
      body.textContent = `Could not load transcript cues: ${error.message}`;
    }
  });

  return details;
}

function renderClipCueEditor(container, suggestion, { cues, editable }) {
  container.textContent = "";

  if (!cues.length) {
    container.textContent = "No subtitle cues in this clip's window.";
    return;
  }

  // Per-clip exclusions: ✕ cuts a line from this clip's burned subtitles only (for
  // cues that overlap the window but are not audible in the clip). The episode
  // transcripts are never touched by exclusions; they ride on the suggestion into the
  // generation payload.
  if (!Array.isArray(suggestion.excludedCueStarts)) {
    suggestion.excludedCueStarts = [];
  }
  const isExcluded = (cue) =>
    suggestion.excludedCueStarts.some(
      (start) => Math.abs(start - cue.startSeconds) < 0.01,
    );

  const originals = cues.map((cue) => cue.speech);
  const inputs = [];
  // Excluded rows are skipped: they are clip-local cuts, not transcript edits.
  const dirtyCheck = () =>
    inputs.filter(
      (input, index) =>
        !input.disabled &&
        !isExcluded(cues[index]) &&
        input.value.trim() !== "" &&
        input.value.trim() !== originals[index].trim(),
    ).length;
  clipEditorDirtyChecks.add(dirtyCheck);
  // The card's Approve button and the Expand replacement need handles on the editor:
  // container is the details' body div, so the details element hosts them.
  const detailsHost = container.parentElement;
  if (detailsHost) {
    detailsHost.clipEditorDirtyCheck = dirtyCheck;
  }

  cues.forEach((cue) => {
    const row = document.createElement("div");
    row.style.cssText =
      "display: flex; gap: 8px; margin-bottom: 6px; align-items: baseline;";

    const label = document.createElement("span");
    label.textContent = `${formatCueTime(cue.startSeconds)}${cue.speaker ? ` ${cue.speaker}` : ""}`;
    label.style.cssText =
      "font-size: 0.8em; color: var(--muted); white-space: nowrap; min-width: 100px;";

    const input = document.createElement("textarea");
    input.value = cue.speech;
    input.rows = 1;
    input.style.cssText =
      "flex: 1; resize: vertical; font-size: 0.9em; line-height: 1.4;";
    inputs.push(input);

    const excludeButton = document.createElement("button");
    excludeButton.type = "button";
    excludeButton.style.cssText = "padding: 2px 8px; cursor: pointer;";

    const refreshRow = () => {
      const excluded = isExcluded(cue);
      input.disabled = !editable || excluded;
      input.style.opacity = excluded ? "0.4" : "";
      input.style.textDecoration = excluded ? "line-through" : "";
      excludeButton.textContent = excluded ? "↩" : "✕";
      excludeButton.title = excluded
        ? "Restore this line in the clip"
        : "Cut this line from the clip's subtitles (episode transcripts unchanged)";
    };
    refreshRow();

    excludeButton.addEventListener("click", () => {
      if (isExcluded(cue)) {
        suggestion.excludedCueStarts = suggestion.excludedCueStarts.filter(
          (start) => Math.abs(start - cue.startSeconds) >= 0.01,
        );
      } else {
        suggestion.excludedCueStarts.push(cue.startSeconds);
      }
      refreshRow();
      scheduleClipCurationSave();
    });

    row.appendChild(label);
    row.appendChild(input);
    row.appendChild(excludeButton);
    container.appendChild(row);
  });

  if (!editable) {
    const note = document.createElement("div");
    note.textContent =
      "Editing needs the episode transcripts - press Approve first.";
    note.style.cssText = "font-size: 0.85em; color: var(--muted);";
    container.appendChild(note);
    return;
  }

  const saveButton = document.createElement("button");
  saveButton.type = "button";
  saveButton.textContent = "Save Transcript Edits";
  saveButton.style.marginTop = "6px";
  // Also invoked (quietly) by the card's Approve button, so approving a clip never
  // leaves edits unsaved.
  const saveEdits = async ({ quiet = false } = {}) => {
    const fixes = [];
    let emptiedRows = 0;
    inputs.forEach((input, index) => {
      if (isExcluded(cues[index])) {
        return;
      }
      const edited = input.value.trim();
      if (edited === "" && originals[index].trim() !== "") {
        // Deleting transcript text is not supported; put the original back rather
        // than leaving a blank row. Cutting a line from the clip is the ✕ button.
        emptiedRows += 1;
        input.value = originals[index];
        return;
      }
      if (edited && edited !== originals[index].trim()) {
        fixes.push({ quote: originals[index], correction: edited });
      }
    });
    if (emptiedRows > 0) {
      addStatus(
        `ℹ ${emptiedRows} emptied cue row(s) restored - to cut a line from the clip, use its ✕ button.`,
      );
    }
    if (!fixes.length) {
      if (!emptiedRows && !quiet) {
        addStatus("No transcript edits to save.");
      }
      return;
    }

    saveButton.disabled = true;
    try {
      const response = await fetch("/api/transcript-review", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          mp3Path: buildDiscoverPayload().mp3Path,
          discoveryData: currentDiscoveryData?.discoveryData,
          recheck: false,
          transcriptFixes: fixes,
        }),
      });
      const bodyJson = await response.json();
      if (!response.ok || !bodyJson.success) {
        throw new Error(bodyJson.error || "Save failed");
      }

      renderTranscriptFixResult(bodyJson.fixes);
      addStatus(
        "✓ Transcript edits saved - regenerate clip videos to re-render with them",
      );
      // Applied rows become the new baseline; missed ones keep their original so a
      // retry still diffs against the real file content.
      const appliedQuotes = bodyJson.fixes?.appliedQuotes || [];
      inputs.forEach((input, index) => {
        if (appliedQuotes.includes(originals[index])) {
          originals[index] = input.value.trim();
        }
      });
    } catch (error) {
      addStatus(`❌ Saving transcript edits failed: ${error.message}`);
    } finally {
      saveButton.disabled = false;
    }
  };
  saveButton.addEventListener("click", () => saveEdits());
  if (detailsHost) {
    detailsHost.clipEditorSaveEdits = saveEdits;
  }
  container.appendChild(saveButton);
}

function isClipGenerationActiveForCurrentEpisode() {
  return (
    isGeneratingClips ||
    Boolean(
      activeClipEpisodeDir &&
      (!currentEpisodeDir || activeClipEpisodeDir === currentEpisodeDir),
    )
  );
}

function setClipGenerationProgressUi(active, clip = null) {
  if (!active) {
    clipGenerationProgress.style.display = "none";
    cancelClipsButton.style.display = "none";
    return;
  }

  clipGenerationProgress.style.display = "block";
  cancelClipsButton.style.display = "inline-block";
  clipsTabStatus.style.display = "none";
  clipsTabBlurb.style.display = "";
  clipSuggestionsSection.style.display = "none";
  bufferScheduleSection.style.display = "none";

  const total = Number(clip?.total || 0);
  const current = Number(clip?.current || 0);
  const remaining = Number(clip?.remaining ?? Math.max(0, total - current));
  const percent = Math.max(
    0,
    Math.min(100, Math.round(Number(clip?.percent || 0))),
  );

  if (clip?.status === "waiting") {
    clipGenerationProgressText.textContent =
      total > 0
        ? `⏳ Clip generation waiting for MP4 render (${current}/${total} done, ${remaining} remaining)`
        : "⏳ Clip generation waiting for MP4 render...";
    clipGenerationProgressPercent.textContent = "0%";
    clipGenerationProgressFill.style.width = "0%";
  } else {
    clipGenerationProgressText.textContent =
      total > 0
        ? `⏳ Generating clip videos... ${current}/${total} done (${remaining} remaining)`
        : "⏳ Clip generation queued on server...";
    clipGenerationProgressPercent.textContent = `${percent}%`;
    clipGenerationProgressFill.style.width = `${percent}%`;
  }
}

function renderClipSuggestions(suggestions) {
  // Re-rendering replaces the card nodes, which would orphan a playing preview's
  // Stop button.
  stopClipPreview();
  currentClipSuggestions = Array.isArray(suggestions) ? suggestions : [];
  const nextApprovalState = [];

  // Tri-state: true approved, false denied, null undecided. Nothing is approved by
  // default - every clip needs an explicit decision before generation.
  currentClipSuggestions.forEach((_, index) => {
    nextApprovalState[index] = clipApprovalState[index] ?? null;
  });

  clipApprovalState = nextApprovalState;
  clipSuggestionsList.innerHTML = "";
  clipEditorDirtyChecks.clear();

  // While clip videos are rendering, the progress panel owns the Clips tab; keep
  // suggestions and curation buttons hidden without discarding the in-memory list.
  if (isClipGenerationActiveForCurrentEpisode()) {
    clipSuggestionsSection.style.display = "none";
    return;
  }

  // The cards stay on screen during an MP4 render - the server queues generation
  // behind the render ("waiting" state), so clips can be reviewed and queued instead
  // of waiting for the render to finish. Only while the Approve request itself is in
  // flight is generation held back: the run rewrites the MP3 clips read from.
  clipQueueNote.style.display = isVideoRenderInProgress ? "block" : "none";
  generateClipVideosButton.style.display = "inline-block";
  generateClipVideosButton.disabled = isRunRequestInFlight;

  if (currentClipSuggestions.length === 0) {
    // No suggestions is still a workable state - the AI job may have failed - so
    // once an episode is loaded the section stays up with the suggest/find
    // controls as the way back in.
    if (!currentDiscoveryData) {
      clipSuggestionsSection.style.display = "none";
      return;
    }
    clipSuggestionsSection.style.display = "block";
    updateClipSuggestionsSummary();
    moreClipSuggestionsButton.textContent = "Suggest Clips";
    generateClipVideosButton.style.display = "none";
    return;
  }

  clipSuggestionsSection.style.display = "block";
  moreClipSuggestionsButton.textContent = "Suggest More Clips";
  updateClipSuggestionsSummary();

  const chapters = getDiscoverySnapshot()?.chapters || [];

  currentClipSuggestions.forEach((suggestion, index) => {
    const card = document.createElement("div");
    card.style.cssText = `
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 12px;
      margin-bottom: 10px;
      background: var(--panel-alt);
    `;

    const title = document.createElement("strong");
    title.textContent =
      suggestion.summary || suggestion.title || `Clip ${index + 1}`;
    title.style.display = "block";
    title.style.marginBottom = "6px";
    card.appendChild(title);

    const meta = document.createElement("div");
    meta.style.cssText =
      "font-size: 0.9em; color: var(--muted); margin-bottom: 8px;";
    const chapterTitle = chapterTitleForTime(chapters, suggestion.startSeconds);
    // Re-called by the trim editor, whose drags change the times shown here.
    const updateMeta = () => {
      const metaParts = [
        suggestion.timestampLabel || "",
        `${Math.round(suggestion.durationSeconds || 0)}s`,
      ];
      if (chapterTitle) {
        metaParts.push(chapterTitle);
      }
      if (suggestion.speaker) {
        metaParts.push(`Opens with ${suggestion.speaker}`);
      }
      meta.textContent = metaParts.filter(Boolean).join(" • ");
    };
    updateMeta();
    card.appendChild(meta);

    if (suggestion.reason) {
      const reasonBadge = document.createElement("span");
      reasonBadge.textContent = suggestion.reason;
      reasonBadge.style.cssText = `
        display: inline-block;
        font-size: 0.8em;
        color: var(--muted);
        border: 1px solid var(--line);
        border-radius: 999px;
        padding: 2px 10px;
        margin-bottom: 8px;
      `;
      card.appendChild(reasonBadge);
    }

    if (suggestion.llmReason) {
      const why = document.createElement("div");
      why.textContent = suggestion.llmReason;
      why.style.cssText =
        "font-size: 0.85em; color: var(--muted); margin-bottom: 8px;";
      card.appendChild(why);
    }

    let trimEditor = null;
    let transcriptEditor = null;
    if (
      typeof suggestion.startSeconds === "number" &&
      typeof suggestion.endSeconds === "number"
    ) {
      trimEditor = buildClipTrimEditor(suggestion, updateMeta);
      transcriptEditor = buildClipTranscriptEditor(suggestion);
      card.appendChild(trimEditor);
      card.appendChild(transcriptEditor);
    }

    const controls = document.createElement("div");
    controls.style.cssText = "display:flex; gap:8px; flex-wrap:wrap;";

    const previewButton = document.createElement("button");
    previewButton.type = "button";
    previewButton.textContent = "▶ Preview";
    previewButton.style.cssText = `
      padding: 8px 10px;
      cursor: pointer;
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: 4px;
    `;
    previewButton.addEventListener("click", () => {
      playClipPreview(suggestion, previewButton);
    });
    controls.appendChild(previewButton);

    const endingButton = document.createElement("button");
    endingButton.type = "button";
    endingButton.textContent = "▶ Ending";
    endingButton.title = "Play the last five seconds of the clip";
    endingButton.style.cssText = previewButton.style.cssText;
    endingButton.addEventListener("click", () => {
      playClipPreview(suggestion, endingButton, { lastSeconds: 5 });
    });
    controls.appendChild(endingButton);

    // The trim strip covers seconds; this covers minutes - the AI re-bounds the clip
    // to the whole conversation it sits in, then both editors reload for the new
    // window (their old cues and waveform belong to the old bounds).
    if (trimEditor) {
      const expandButton = document.createElement("button");
      expandButton.type = "button";
      expandButton.textContent = "⤢ Expand";
      expandButton.title =
        "Ask the AI to widen this clip to cover the whole conversation";
      expandButton.style.cssText = previewButton.style.cssText;
      expandButton.addEventListener("click", async () => {
        expandButton.disabled = true;
        expandButton.textContent = "Expanding...";
        // A visible heartbeat: the LLM call can sit in quota retries for minutes,
        // and a lone disabled button reads as a hang.
        const clipName = suggestion.title || suggestion.summary || "clip";
        const stopSpinner = startStatusSpinner(
          `⤢ Expanding "${clipName}"`,
          " (quota retries can take a few minutes)",
        );
        try {
          const response = await fetch("/api/expand-clip", {
            method: "POST",
            headers: {
              "content-type": "application/json",
            },
            body: JSON.stringify({
              mp3Path: buildDiscoverPayload().mp3Path,
              discoveryData: currentDiscoveryData?.discoveryData,
              clip: {
                startSeconds: suggestion.startSeconds,
                endSeconds: suggestion.endSeconds,
                title: suggestion.title || suggestion.summary || "",
              },
            }),
          });
          const body = await response.json();
          if (!response.ok || !body.success) {
            throw new Error(body.error || "Expand request failed");
          }
          if (body.durationSeconds === suggestion.durationSeconds) {
            stopSpinner(
              "ℹ The AI thinks this clip already covers the whole conversation.",
            );
            return;
          }

          suggestion.startSeconds = body.startSeconds;
          suggestion.endSeconds = body.endSeconds;
          suggestion.durationSeconds = body.durationSeconds;
          suggestion.timestampLabel = body.timestampLabel;
          updateMeta();

          const nextTrim = buildClipTrimEditor(suggestion, updateMeta);
          card.replaceChild(nextTrim, trimEditor);
          trimEditor = nextTrim;
          if (transcriptEditor) {
            clipEditorDirtyChecks.delete(transcriptEditor.clipEditorDirtyCheck);
            const nextTranscript = buildClipTranscriptEditor(suggestion);
            card.replaceChild(nextTranscript, transcriptEditor);
            transcriptEditor = nextTranscript;
          }
          scheduleClipCurationSave();
          stopSpinner(
            `✓ Clip expanded to ${Math.round(body.durationSeconds)}s (${body.timestampLabel})`,
          );
        } catch (error) {
          stopSpinner(`❌ Expand failed: ${error.message}`);
        } finally {
          expandButton.disabled = false;
          expandButton.textContent = "⤢ Expand";
        }
      });
      controls.appendChild(expandButton);
    }

    const approveButton = document.createElement("button");
    approveButton.type = "button";
    const denyButton = document.createElement("button");
    denyButton.type = "button";

    // Decisions update the two buttons in place: a full card rebuild here would
    // silently destroy open trim/transcript editors, unsaved edits included.
    const refreshDecision = () => {
      const state = clipApprovalState[index];
      approveButton.textContent = state === true ? "✓ Approved" : "Approve";
      approveButton.style.cssText = `
        padding: 8px 10px;
        cursor: pointer;
        background: ${state === true ? "#1f4d2b" : "var(--panel)"};
        color: ${state === true ? "#fff" : "inherit"};
        border: 1px solid var(--line);
        border-radius: 4px;
      `;
      denyButton.textContent = state === false ? "✕ Denied" : "Deny";
      denyButton.style.cssText = `
        padding: 8px 10px;
        cursor: pointer;
        background: ${state === false ? "#4f1c1c" : "var(--panel)"};
        color: ${state === false ? "#fff" : "inherit"};
        border: 1px solid var(--line);
        border-radius: 4px;
      `;
    };
    refreshDecision();

    // Deciding a clip either way means "done reviewing it": unsaved transcript edits
    // are saved (they land in the episode transcripts, which matter even for a denied
    // clip), and the open trim/transcript panels fold away.
    const settleCard = async (decision) => {
      if (transcriptEditor?.clipEditorSaveEdits) {
        await transcriptEditor.clipEditorSaveEdits({ quiet: true });
      }
      if (trimEditor) {
        trimEditor.open = false;
      }
      if (transcriptEditor) {
        transcriptEditor.open = false;
      }
      clipApprovalState[index] = decision;
      refreshDecision();
      updateClipSuggestionsSummary();
      scheduleClipCurationSave();
    };
    approveButton.addEventListener("click", () => settleCard(true));
    denyButton.addEventListener("click", () => settleCard(false));

    controls.appendChild(approveButton);
    controls.appendChild(denyButton);
    card.appendChild(controls);
    clipSuggestionsList.appendChild(card);
  });
}

// Chapters are sorted by start time; a clip belongs to the last chapter that starts at
// or before it. Chapters without startSeconds (the trimmed discovery-response shape)
// are skipped rather than misattributed.
function chapterTitleForTime(chapters, seconds) {
  if (typeof seconds !== "number") {
    return null;
  }

  let title = null;
  for (const chapter of chapters || []) {
    if (typeof chapter.startSeconds !== "number") {
      continue;
    }
    if (chapter.startSeconds > seconds) {
      break;
    }
    title = chapter.title || null;
  }
  return title;
}

function clearClipSuggestionReviewPanel() {
  currentClipSuggestions = [];
  clipApprovalState = [];
  renderClipSuggestions([]);
}

function getApprovedClipSuggestions() {
  return currentClipSuggestions.filter(
    (_, index) => clipApprovalState[index] === true,
  );
}

// Curation - trims, exclusions, decisions - is saved to the episode report shortly
// after every change, so a restart or crash never loses review work. Fire-and-forget:
// a failed save is retried by whatever change comes next.
let clipCurationSaveTimer = null;
function scheduleClipCurationSave() {
  if (!currentDiscoveryData?.discoveryData) {
    return;
  }
  clearTimeout(clipCurationSaveTimer);
  clipCurationSaveTimer = setTimeout(async () => {
    try {
      await fetch("/api/save-clip-curation", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          mp3Path: buildDiscoverPayload().mp3Path,
          discoveryData: currentDiscoveryData?.discoveryData,
          clipSuggestions: currentClipSuggestions,
          clipApprovals: clipApprovalState,
        }),
      });
      renderPublishChecklist();
    } catch {
      // Next change retries.
    }
  }, 600);
}

function countUndecidedClipSuggestions() {
  return currentClipSuggestions.filter(
    (_, index) =>
      clipApprovalState[index] !== true && clipApprovalState[index] !== false,
  ).length;
}

// The count keeps the collapsed section informative; open/closed state is the
// browser's and survives re-renders because only the list contents are replaced.
function updateClipSuggestionsSummary() {
  const undecided = countUndecidedClipSuggestions();
  clipSuggestionsSummary.textContent = `Clip Suggestions (${currentClipSuggestions.length}${
    undecided > 0 ? `, ${undecided} undecided` : ""
  })`;
}

// Review-phase edits - title, topic, description, publish date, links - used to live
// only in the form until Approve; a close or crash lost them. Debounced into the
// episode state, where discovery restores them. Fire-and-forget: a failed save is
// retried by whatever edit comes next.
let reviewOverridesSaveTimer = null;
function scheduleReviewOverridesSave() {
  if (!currentDiscoveryData?.discoveryData) {
    return;
  }
  clearTimeout(reviewOverridesSaveTimer);
  reviewOverridesSaveTimer = setTimeout(async () => {
    try {
      const payload = buildDiscoverPayload();
      await fetch("/api/save-review-overrides", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          mp3Path: payload.mp3Path,
          discoveryData: currentDiscoveryData.discoveryData,
          overrides: {
            episodeTitle: payload.episodeTitle,
            description: payload.description,
            mainTopic: payload.mainTopic,
            publishDate: payload.publishDate,
            shownotesLinks,
          },
        }),
      });
    } catch {
      // Retried by the next edit.
    }
  }, 1500);
}

// The recording tool names sessions "THS XX-YY" - sometimes only partially ("THS",
// "THS 12", via the MP3's ID3 tag); any of those surviving as the episode title
// means nobody picked a real one yet. Mirrors the pipeline's isPlaceholderTitle.
function isPlaceholderEpisodeTitle(title) {
  return /^ths([\s_-]*\d{1,3}(\s*-\s*\d{1,3})?)?$/i.test(
    String(title || "").trim(),
  );
}

// Auto-offered when the title is still a placeholder, and also callable on demand via
// the Suggest Titles / Suggest Different Titles buttons when a title already exists.
function requestTitleSuggestions({
  refresh = false,
  excludeTitles = [],
} = {}) {
  if (!currentDiscoveryData?.discoveryData) {
    return null;
  }

  const currentTitle =
    form.elements.namedItem("episodeTitle")?.value || "";
  titleSuggestionsNote.textContent = isPlaceholderEpisodeTitle(currentTitle)
    ? "The episode title still looks like a placeholder — pick an AI suggestion below, or edit Title above."
    : "Pick a replacement title below, or ask for a fresh batch.";
  titleSuggestionsSection.style.display = "block";
  if (titleSuggestionsPromise) {
    return titleSuggestionsPromise;
  }

  moreTitleSuggestionsButton.style.display = "none";
  suggestTitlesButton.disabled = true;
  moreTitleSuggestionsButton.disabled = true;

  // The request can legitimately run for minutes (full transcript, plus quota
  // retries); a ticking clock is what separates "working" from "hung".
  const startedAt = Date.now();
  titleSuggestionsList.textContent = "Asking the AI for title suggestions...";
  const ticker = setInterval(() => {
    const elapsed = Math.round((Date.now() - startedAt) / 1000);
    titleSuggestionsList.textContent = `Asking the AI for title suggestions... (${elapsed}s - quota retries can take a few minutes)`;
  }, 5000);
  titleSuggestionsPromise = (async () => {
    try {
      const response = await fetch("/api/title-suggestions", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          mp3Path: buildDiscoverPayload().mp3Path,
          discoveryData: currentDiscoveryData?.discoveryData,
          refresh,
          excludeTitles,
        }),
      });
      const body = await response.json();
      if (!response.ok || !body.success) {
        throw new Error(body.error || "Title suggestions request failed");
      }
      const titles = body.titles || [];
      if (refresh) {
        const seen = new Set(
          lastSuggestedTitles.map((item) => item.title.toLowerCase()),
        );
        for (const item of titles) {
          if (!seen.has(item.title.toLowerCase())) {
            lastSuggestedTitles.push(item);
            seen.add(item.title.toLowerCase());
          }
        }
      } else {
        lastSuggestedTitles = [...titles];
      }
      renderTitleSuggestions(titles);
    } catch (error) {
      // A failed fetch (quota, network) must be retryable on the spot, not only
      // when some future discovery pass happens to re-trigger the offer.
      titleSuggestionsPromise = null;
      renderTitleSuggestionsRetry(
        `Could not fetch title suggestions: ${error.message}`,
        { refresh, excludeTitles },
      );
    } finally {
      clearInterval(ticker);
      suggestTitlesButton.disabled = false;
      moreTitleSuggestionsButton.disabled = false;
    }
  })();
  return titleSuggestionsPromise;
}

function maybeOfferTitleSuggestions(episodeTitle) {
  if (!isPlaceholderEpisodeTitle(episodeTitle)) {
    if (!titleSuggestionsManualOpen) {
      titleSuggestionsSection.style.display = "none";
    }
    return;
  }

  requestTitleSuggestions();
}

function renderTitleSuggestionsRetry(
  message,
  retryOptions = { refresh: false, excludeTitles: [] },
) {
  titleSuggestionsList.textContent = "";
  moreTitleSuggestionsButton.style.display = "none";
  const note = document.createElement("span");
  note.textContent = message;
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "Try Again";
  retry.style.marginLeft = "10px";
  retry.addEventListener("click", () => {
    requestTitleSuggestions(retryOptions);
  });
  titleSuggestionsList.appendChild(note);
  titleSuggestionsList.appendChild(retry);
}

function renderTitleSuggestions(titles) {
  titleSuggestionsList.textContent = "";
  if (!titles.length) {
    titleSuggestionsPromise = null;
    renderTitleSuggestionsRetry("The AI returned no usable title suggestions.");
    return;
  }

  titles.forEach((candidate) => {
    const row = document.createElement("div");
    row.style.cssText =
      "display: flex; gap: 10px; align-items: baseline; margin-bottom: 8px;";

    const pick = document.createElement("button");
    pick.type = "button";
    pick.textContent = candidate.title;
    pick.style.cssText = `
      padding: 8px 12px;
      cursor: pointer;
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: 4px;
      white-space: nowrap;
    `;
    pick.addEventListener("click", () => {
      titleSuggestionsManualOpen = false;
      setInputValue("episodeTitle", candidate.title);
      addStatus(`✓ Episode title set to "${candidate.title}"`);
      scheduleReviewOverridesSave();
      scheduleDiscovery();
    });
    row.appendChild(pick);

    if (candidate.reason) {
      const reason = document.createElement("span");
      reason.textContent = candidate.reason;
      reason.style.cssText = "font-size: 0.85em; color: var(--muted);";
      row.appendChild(reason);
    }

    titleSuggestionsList.appendChild(row);
  });
  moreTitleSuggestionsButton.style.display = "inline-block";
}

suggestTitlesButton.addEventListener("click", () => {
  if (!currentDiscoveryData?.discoveryData) {
    addStatus("Run discovery first.");
    return;
  }
  titleSuggestionsManualOpen = true;
  if (lastSuggestedTitles.length > 0 && !titleSuggestionsPromise) {
    titleSuggestionsNote.textContent =
      "Pick a replacement title below, or ask for a fresh batch.";
    titleSuggestionsSection.style.display = "block";
    renderTitleSuggestions(lastSuggestedTitles);
    return;
  }
  requestTitleSuggestions();
});

moreTitleSuggestionsButton.addEventListener("click", () => {
  if (!currentDiscoveryData?.discoveryData) {
    addStatus("Run discovery first.");
    return;
  }
  titleSuggestionsManualOpen = true;
  titleSuggestionsPromise = null;
  const currentTitle = String(
    form.elements.namedItem("episodeTitle")?.value || "",
  ).trim();
  const excludeTitles = [
    ...new Set([
      ...(currentTitle && !isPlaceholderEpisodeTitle(currentTitle)
        ? [currentTitle]
        : []),
      ...lastSuggestedTitles.map((item) => item.title),
    ]),
  ];
  requestTitleSuggestions({ refresh: true, excludeTitles });
});

// Set by a main-topic edit: the description it cleared must be re-derived rather
// than restored from the saved overrides on the next discovery.
let descriptionRederivePending = false;

// When the tree has uncommitted changes from some other branch, approving would
// carry them onto the episode branch and into its PR. The server enforces this;
// the flag keeps the button's refusal instant and explained.
let approveBlockedByGit = "";

function applyGitStatus(git) {
  if (!git) {
    return;
  }
  if (git.switched) {
    addStatus(`✓ Switched to branch ${git.episodeBranch}`);
  }
  approveBlockedByGit =
    !git.clean && git.branch !== git.episodeBranch
      ? `Wrong branch: currently on "${git.branch}", but this episode requires "${git.episodeBranch}". Commit or stash uncommitted changes, then reselect this episode; the app can switch branches only from a clean working tree.`
      : "";
  approveButton.title = approveBlockedByGit;
  if (approveBlockedByGit) {
    approveButton.disabled = true;
    addStatus(`⚠ ${approveBlockedByGit}`);
  } else if (!isVideoRenderInProgress && !isVideoRenderCompleted) {
    approveButton.disabled = false;
  }
}

function buildDiscoverPayload() {
  const formData = new FormData(form);
  return {
    mp3Path: String(formData.get("mp3Path") || "").trim(),
    transcriptMdPath: String(formData.get("transcriptMdPath") || "").trim(),
    transcriptVttPath: String(formData.get("transcriptVttPath") || "").trim(),
    mainTopic: String(formData.get("mainTopic") || "").trim() || undefined,
    episodeTitle:
      String(formData.get("episodeTitle") || "").trim() || undefined,
    description: String(formData.get("description") || "").trim() || undefined,
    publishDate: String(formData.get("publishDate") || "").trim() || undefined,
    ...(descriptionRederivePending ? { rederiveDescription: true } : {}),
  };
}

// POSTs to an NDJSON-streaming endpoint: progress events invoke onProgress the moment
// each pipeline step starts, and the single result/error event is returned. Errors
// arrive as {type:"error"} events rather than HTTP failures.
async function postWithProgress(url, payload, onProgress) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok || !response.body) {
    throw new Error(`Request failed (${response.status})`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let final = null;

  const handleLine = (line) => {
    if (!line.trim()) {
      return;
    }
    const event = JSON.parse(line);
    if (event.type === "progress") {
      onProgress?.(event.message);
    } else {
      final = event;
    }
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      handleLine(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
    }
  }
  handleLine(buffer);

  if (!final) {
    throw new Error("The server stream ended without a result");
  }
  return final;
}

let isDiscovering = false;
let pendingDiscovery = false;
let autoDiscoverTimer = null;

async function runDiscovery() {
  const payload = buildDiscoverPayload();

  if (
    !payload.mp3Path ||
    !payload.transcriptMdPath ||
    !payload.transcriptVttPath
  ) {
    addStatus(
      "No episode loaded - pick one from the episode list once its files are exported (the list refreshes when you return to this window), or fill in the paths by hand.",
    );
    return;
  }

  if (isDiscovering) {
    pendingDiscovery = true;
    return;
  }

  const selectionVersion = episodeSelectionVersion;
  resetStatus();
  isDiscovering = true;
  currentTranscriptFindings = [];
  renderTranscriptFixSection();

  const stopDiscoverSpinner = startStatusSpinner("Discovering episode data...");
  previewSection.style.display = "none";

  try {
    const result = await postWithProgress("/api/discover", payload, (msg) => {
      if (selectionVersion === episodeSelectionVersion) {
        addStatus(`• ${msg}`);
      }
    });

    if (selectionVersion !== episodeSelectionVersion) {
      stopDiscoverSpinner("Discovery ignored because a different episode was selected");
      return;
    }

    stopDiscoverSpinner("✓ Discovery complete");

    if (result.type === "error" || !result.success) {
      addStatus(`❌ Discovery failed: ${result.error}`);
      return;
    }

    setInputValue("description", result.discovered.description || "");
    // The field now holds the freshly derived description; later discoveries may
    // defer to the saved overrides again.
    descriptionRederivePending = false;
    setInputValue("publishDate", result.discovered.dateString || "");
    setInputValue("episodeTitle", result.discovered.episodeTitle || "");
    setInputValue("mainTopic", result.discovered.mainTopic || "");
    renderEpisodePicker();

    renderProfanityStatus(
      result.discovered?.transcriptChecks,
      "Discovery",
      payload.transcriptMdPath,
    );
    renderAudioQc(result.discovered?.audioQc);
    currentEpisodeDir = String(result.discovered?.episodeDir || "").trim();
    applyGitStatus(result.discovered?.git);
    resumeVideoStatusPollingFromDiscover(result.discovered);
    resumeClipStatusPollingFromDiscover(result.discovered);
    resumeAiAnalysisPollingFromDiscover(result.discovered);
    renderBufferSchedulePanel();
    renderPublishChecklist();
    // Refresh Social after discovery if it is already visible; otherwise it stays lazy.
    socialTabLoadedFor = "";
    if (result.discovered?.jobs?.aiAnalysis?.status === "interrupted") {
      addStatus(
        "ℹ The last run's AI analysis was interrupted - Re-run Transcript Check and Suggest More Clips cover the same ground.",
      );
    }
    // A failed background draft is otherwise invisible until posting day: the
    // warning only shows live at run completion, and the button quietly
    // regenerates on click without ever saying the pre-drafts were missing.
    const lastAnalysis = result.discovered?.jobs?.aiAnalysis;
    const socialDraftsMissing =
      lastAnalysis?.status === "completed" &&
      lastAnalysis.socialDrafted === false;
    setSocialDraftsFailed(socialDraftsMissing);
    if (socialDraftsMissing) {
      addStatus(
        `⚠ The last run did NOT draft the social posts${
          lastAnalysis.socialWarning ? ` (${lastAnalysis.socialWarning})` : ""
        } - click Social Posts now so the drafts are ready before posting day.`,
      );
    }

    currentDiscoveryData = {
      discoveryData: result.discoveryData,
    };
    refreshActiveSocialTab(currentEpisodeDir);
    isEpisodeGenerated = result.discovered?.phase === "generated";
    currentMp3Upload = result.discovered?.mp3Upload || null;
    setProcessActionsVisibility();
    renderTranscriptFixSection();
    // After currentDiscoveryData: the suggestions fetch sends it to the server.
    maybeOfferTitleSuggestions(result.discovered.episodeTitle || "");
    currentRunResult = null;

    const mp4RenderStatus = String(
      result.discovered?.jobs?.mp4Render?.status || "",
    );
    const hasActiveVideoRun = mp4RenderStatus === "running";
    const hasCompletedVideoRun = mp4RenderStatus === "completed";

    setVideoRenderCompletedUiState(false);
    setVideoRenderUiState(hasActiveVideoRun);
    if (hasCompletedVideoRun) {
      setVideoRenderCompletedUiState(true);
    }

    // Suggestions the user already saw (from the last run or regenerate) come back
    // rather than forcing a regeneration, which re-picks and loses the old set. This
    // must run after the video-state calls above: setVideoRenderCompletedUiState hides
    // the whole clip section, and renderClipSuggestions re-shows it.
    const existingSuggestions =
      result.discovered?.existingClipSuggestions || [];
    // Saved approvals come back with the saved set; a set without saved approvals
    // starts undecided.
    clipApprovalState = Array.isArray(result.discovered?.existingClipApprovals)
      ? result.discovered.existingClipApprovals
      : [];
    renderClipSuggestions(existingSuggestions);
    if (existingSuggestions.length > 0 && !hasActiveVideoRun) {
      addStatus(
        `✓ Restored ${existingSuggestions.length} clip suggestion(s) from the last run`,
      );
    }

    // Shownotes links: the last run's edited list when there is one, otherwise the
    // auto-resolved Steam links as the starting point.
    const seedLinks = Array.isArray(result.discovered?.existingShownotesLinks)
      ? result.discovered.existingShownotesLinks
      : result.discovered?.shownotesLinkSeeds || [];
    shownotesLinks = seedLinks.map((link) => ({
      title: link.title || "",
      url: link.url || "",
    }));
    renderShownotesLinks();
    // Links are review-phase input: once a run has baked them into index.md the
    // editor stays hidden, like the chapter preview.
    if (!hasActiveVideoRun && !hasCompletedVideoRun) {
      shownotesLinksSection.style.display = "block";
    }

    // Unapplied medium-confidence findings come back the same way; ticks are keyed by
    // quote, so any made before the refresh carry over.
    dismissedTranscriptQuotes = new Set(
      result.discovered?.dismissedTranscriptFixes || [],
    );
    const existingFindings =
      result.discovered?.existingTranscriptFindings || [];
    if (existingFindings.length > 0) {
      currentTranscriptFindings = existingFindings;
      renderTranscriptFixSection();
      addStatus(
        `⚠ Restored ${existingFindings.length} medium-confidence transcript suggestion(s) from the last run - review below`,
      );
    }

    if (hasActiveVideoRun) {
      addStatus(
        "⏳ MP4 render is already in progress; clip generation will be available when it completes.",
      );
    } else if (hasCompletedVideoRun) {
      addStatus("✓ MP4 generation is already complete for this episode.");
    } else {
      addStatus("✓ Chapter images ready for review");
    }
    if (result.discovered?.mp3Upload?.uploadedAt) {
      const isPublic = result.discovered.mp3Upload.acl === "public-read";
      addStatus(
        `✓ MP3 uploaded to Spaces (${isPublic ? "public" : "private"}) ${new Date(
          result.discovered.mp3Upload.uploadedAt,
        ).toLocaleString()}`,
      );
    }
    if (result.discovered?.youtubeUpload?.url) {
      addStatus(
        `✓ Episode on YouTube: ${result.discovered.youtubeUpload.url}${
          result.discovered.youtubeUpload.publishAt
            ? ` (goes public ${new Date(result.discovered.youtubeUpload.publishAt).toLocaleString()})`
            : ""
        }`,
      );
    }

    renderDiscoverySummary(result.discovered);
    discoverySummarySection.style.display = "block";
    if (!hasActiveVideoRun && !hasCompletedVideoRun) {
      renderChapterPreviews(result.discovered);
      previewSection.style.display = "block";
    }
  } catch (error) {
    if (selectionVersion === episodeSelectionVersion) {
      stopDiscoverSpinner();
      addStatus(`❌ Request failed: ${error.message}`);
    } else {
      stopDiscoverSpinner("Discovery ignored because a different episode was selected");
    }
  } finally {
    isDiscovering = false;
    if (pendingDiscovery) {
      pendingDiscovery = false;
      runDiscovery();
    }
  }
}

function scheduleDiscovery() {
  if (autoDiscoverTimer) {
    clearTimeout(autoDiscoverTimer);
  }
  autoDiscoverTimer = setTimeout(() => {
    runDiscovery();
  }, 400);
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  runDiscovery();
});

// "change", not "input": re-discovery mid-typing would close the inline editor
// under the user's cursor. Committing the edit (blur or Enter) is the trigger.
["mp3Path", "transcriptMdPath", "transcriptVttPath", "episodeTitle"].forEach(
  (name) => {
    const input = form.elements.namedItem(name);
    if (input) {
      input.addEventListener("change", scheduleDiscovery);
    }
  },
);

["mp3Path", "transcriptMdPath", "transcriptVttPath"].forEach((name) => {
  const input = form.elements.namedItem(name);
  if (input) {
    input.addEventListener("change", () => {
      if (!updateEpisodeTabAvailability()) {
        setActiveTab("prep");
      }
    });
  }
});

["episodeTitle", "description", "mainTopic", "publishDate"].forEach((name) => {
  const input = form.elements.namedItem(name);
  if (input) {
    input.addEventListener("input", scheduleReviewOverridesSave);
  }
});

// Editing the main topic regenerates the derived description ("A and B talk about
// X."): clearing the description field stops it being sent back as an explicit
// override, so re-discovery derives it fresh from the new topic.
const mainTopicInput = form.elements.namedItem("mainTopic");
if (mainTopicInput) {
  mainTopicInput.addEventListener("change", () => {
    setInputValue("description", "");
    descriptionRederivePending = true;
    scheduleDiscovery();
  });
}

function formatVideoEta(etaSeconds) {
  if (!Number.isFinite(Number(etaSeconds)) || Number(etaSeconds) < 0) {
    return "";
  }
  const total = Math.round(Number(etaSeconds));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes > 0) {
    return `, ETA ${minutes}m ${seconds}s`;
  }
  return `, ETA ${seconds}s`;
}

function buildVideoProgressDetail(data) {
  const safeData = data || {};
  const percentSuffix =
    typeof safeData.percent === "number" ? ` (${safeData.percent}%)` : "";
  const etaSuffix = formatVideoEta(safeData.etaSeconds);

  if (safeData.phase === "segments") {
    const current = Number.isFinite(Number(safeData.current))
      ? Number(safeData.current)
      : 0;
    const total = Number.isFinite(Number(safeData.total))
      ? Number(safeData.total)
      : 0;
    return `MP4 generation in progress... segment ${current}/${total}${percentSuffix}${etaSuffix}`;
  }

  if (safeData.phase === "concat") {
    return `MP4 generation in progress... concatenating segments${percentSuffix}${etaSuffix}`;
  }

  if (safeData.phase === "mux") {
    return `MP4 generation in progress... muxing audio/video${percentSuffix}${etaSuffix}`;
  }

  return `MP4 generation in progress...${percentSuffix}${etaSuffix}`;
}

function setVideoRenderProgressUi(active, mp4 = null) {
  if (!active) {
    videoRenderProgress.style.display = "none";
    return;
  }

  const percent = Math.max(
    0,
    Math.min(100, Math.round(Number(mp4?.percent || 0))),
  );
  videoRenderProgress.style.display = "block";
  videoRenderProgressText.textContent = `⏳ ${buildVideoProgressDetail(mp4 || { percent })}`;
  videoRenderProgressPercent.textContent = `${percent}%`;
  videoRenderProgressFill.style.width = `${percent}%`;
}

function setAiAnalysisProgressUi(active, job = null) {
  if (!active) {
    aiAnalysisProgress.style.display = "none";
    return;
  }

  const stage = job?.stage;
  let step = "1/3";
  let percent = 15;
  let label = "checking the transcript";
  if (stage === "social-posts") {
    step = "3/3";
    percent = 85;
    label = "drafting social posts";
  } else if (stage === "clip-selection") {
    step = "2/3";
    percent = 50;
    label = "picking clips";
  }

  aiAnalysisProgress.style.display = "block";
  aiAnalysisProgressText.textContent = job?.note
    ? `⏳ AI analysis paused — ${job.note}`
    : `🧠 AI analysis (${step}) — ${label}...`;
  aiAnalysisProgressPercent.textContent = step;
  aiAnalysisProgressFill.style.width = `${percent}%`;
}

async function pollVideoStatus(episodeDir) {
  persistActiveVideoEpisodeDir(episodeDir);

  let videoLineId = findStatusLineId("MP4 generation");
  if (videoLineId === null) {
    videoLineId = addStatus("| MP4 generation in progress... 0% (starting)");
  }

  const frames = ["|", "/", "-", "\\"];
  let frameIndex = 0;
  let latestPercent = 0;
  let latestDetail = "MP4 generation in progress...";
  let missingPolls = 0;
  const spinner = setInterval(() => {
    setStatusLine(
      videoLineId,
      `${frames[frameIndex % frames.length]} MP4 generation ${latestPercent}% - ${latestDetail}`,
    );
    frameIndex += 1;
  }, 250);

  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 5000));

    try {
      const data = await fetchEpisodeState(episodeDir);
      const mp4 = data.exists ? data.jobs?.mp4Render : null;

      // A run that is starting writes its job within moments, so repeated misses mean
      // the state is gone for good (reset, or the episode folder was renamed).
      // Without this bail-out stale persisted tracking kept the UI in "render in
      // progress" - with every button disabled - forever.
      if (!mp4) {
        missingPolls += 1;
        if (missingPolls >= 3) {
          clearInterval(spinner);
          persistActiveVideoEpisodeDir("");
          setVideoRenderUiState(false);
          setStatusLine(
            videoLineId,
            "ℹ The tracked MP4 render's state no longer exists; cleared stale tracking.",
          );
          return { status: "missing" };
        }
        continue;
      }
      missingPolls = 0;

      if (mp4.status === "completed") {
        clearInterval(spinner);
        persistActiveVideoEpisodeDir("");
        setVideoRenderUiState(false);
        setVideoRenderCompletedUiState(true);
        // The completed-state call above hides the clip section, and the suggestions
        // from the run were stored (not shown) while the render was in flight - this
        // re-render is what puts the cards and the generate button on screen.
        renderClipSuggestions(currentClipSuggestions);
        setStatusLine(videoLineId, "✓ MP4 generation complete");
        return { status: "completed" };
      } else if (mp4.status === "interrupted") {
        clearInterval(spinner);
        persistActiveVideoEpisodeDir("");
        setVideoRenderUiState(false);
        setVideoRenderCompletedUiState(false);
        previewSection.style.display = "block";
        shownotesLinksSection.style.display = "block";
        setStatusLine(
          videoLineId,
          "ℹ Previous MP4 generation was interrupted by a server restart. Start a new run to continue.",
        );
        return { status: "interrupted", error: mp4.error };
      } else if (mp4.status === "failed") {
        clearInterval(spinner);
        persistActiveVideoEpisodeDir("");
        setVideoRenderUiState(false);
        setVideoRenderCompletedUiState(false);
        // Approve is enabled again after a failure, so what it acts on must be
        // visible too - otherwise the re-approve happens blind.
        previewSection.style.display = "block";
        shownotesLinksSection.style.display = "block";
        setStatusLine(videoLineId, `❌ MP4 generation failed: ${mp4.error}`);
        return { status: "failed", error: mp4.error };
      } else {
        if (typeof mp4.percent === "number") {
          latestPercent = Math.max(0, Math.min(100, Math.round(mp4.percent)));
        }
        latestDetail = buildVideoProgressDetail(mp4);
        if (!currentEpisodeDir || episodeDir === currentEpisodeDir) {
          setVideoRenderProgressUi(true, mp4);
        }
        setStatusLine(
          videoLineId,
          `${frames[frameIndex % frames.length]} MP4 generation ${latestPercent}% - ${latestDetail}`,
        );
      }
      // still "running" — keep polling
    } catch {
      // network error — keep polling
    }
  }

  // unreachable: loop returns on completion/failure states
}

// Checks the real status before claiming anything: a render that finished while the
// tab was closed used to greet the user with "Reconnected to in-progress MP4
// generation" and only correct itself after the first poll interval.
async function resumeVideoStatusPollingIfNeeded() {
  const episodeDir = readPersistedVideoEpisodeDir();
  if (!episodeDir) {
    return;
  }

  let data = null;
  try {
    data = await fetchEpisodeState(episodeDir);
  } catch {
    // Server briefly unreachable; the poller's own handling can sort it out.
  }

  const mp4 = data?.exists ? data.jobs?.mp4Render : null;
  if (!data || mp4?.status === "running") {
    startVideoStatusPolling(episodeDir, {
      startMessage:
        "⏳ Reconnected to in-progress MP4 generation after refresh",
      initialMp4: mp4,
    });
    return;
  }

  // Terminal or missing: nothing to reconnect to. Discovery reads the same state for
  // the current episode and reports it, so no extra message is needed.
  persistActiveVideoEpisodeDir("");
}

function resumeVideoStatusPollingFromDiscover(discovered) {
  if (discovered?.jobs?.mp4Render?.status !== "running") {
    return;
  }

  const episodeDir = String(discovered.episodeDir || "").trim();
  if (!episodeDir || activeVideoEpisodeDir === episodeDir) {
    return;
  }

  startVideoStatusPolling(episodeDir, {
    startMessage:
      "⏳ Reconnected to in-progress MP4 generation from server status",
    initialMp4: discovered.jobs.mp4Render,
  });
}

async function pollClipGenerationStatus(episodeDir) {
  persistActiveClipEpisodeDir(episodeDir);

  let lineId = findStatusLineId("Clip generation");
  if (lineId === null) {
    lineId = addStatus("⏳ Clip generation queued...");
  }

  let missingPolls = 0;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 2000));

    try {
      const data = await fetchEpisodeState(episodeDir);
      const clip = data.exists ? data.jobs?.clipGeneration : null;

      // The clip job is written before the queue endpoint even responds, so
      // repeatedly finding no state (or no clip job in it) means the tracked run's
      // state is gone - stop polling instead of holding the Cancel button forever.
      if (!clip || !clip.status) {
        missingPolls += 1;
        if (missingPolls >= 3) {
          persistActiveClipEpisodeDir("");
          setStatusLine(
            lineId,
            "ℹ The tracked clip run's status is no longer available; cleared stale tracking.",
          );
          return { status: "missing" };
        }
        continue;
      }
      missingPolls = 0;

      if (clip.status === "waiting") {
        setStatusLine(
          lineId,
          `⏳ Clip generation waiting for MP4 render... ${clip.current || 0}/${clip.total || 0} done (${clip.remaining || clip.total || 0} remaining)`,
        );
        if (!currentEpisodeDir || episodeDir === currentEpisodeDir) {
          setClipGenerationProgressUi(true, clip);
          publishClipsState.textContent = formatPublishClipsState(data).text;
        }
        continue;
      }

      if (clip.status === "running") {
        setStatusLine(
          lineId,
          `⏳ Clip generation ${clip.percent || 0}% - ${clip.current || 0}/${clip.total || 0} done (${clip.remaining || 0} remaining)`,
        );
        if (!currentEpisodeDir || episodeDir === currentEpisodeDir) {
          setClipGenerationProgressUi(true, clip);
          publishClipsState.textContent = formatPublishClipsState(data).text;
        }
        continue;
      }

      if (clip.status === "completed") {
        persistActiveClipEpisodeDir("");
        setStatusLine(
          lineId,
          `✓ Clip generation complete - ${clip.current || 0}/${clip.total || 0} done`,
        );
        return { status: "completed", clipGeneration: clip };
      }

      if (clip.status === "interrupted") {
        persistActiveClipEpisodeDir("");
        setStatusLine(
          lineId,
          `ℹ Clip generation was interrupted by a server restart after ${clip.current || 0}/${clip.total || 0} done. Generate again to continue.`,
        );
        return { status: "interrupted", clipGeneration: clip };
      }

      if (clip.status === "failed") {
        persistActiveClipEpisodeDir("");
        setStatusLine(
          lineId,
          `❌ Clip generation failed after ${clip.current || 0}/${clip.total || 0} done`,
        );
        addStatus(
          `❌ Clip generation failed: ${clip.error || "Unknown error"}`,
        );
        return { status: "failed", clipGeneration: clip };
      }

      if (clip.status === "cancelled") {
        persistActiveClipEpisodeDir("");
        setStatusLine(
          lineId,
          `⏹ Clip generation cancelled after ${clip.current || 0}/${clip.total || 0} clip(s) finished`,
        );
        return { status: "cancelled", clipGeneration: clip };
      }
    } catch {
      // keep polling
    }
  }
}

function startClipStatusPolling(
  episodeDir,
  { startMessage = "", initialClip = null } = {},
) {
  const normalizedEpisodeDir = String(episodeDir || "").trim();
  if (!normalizedEpisodeDir) {
    return Promise.resolve({ status: "pending" });
  }

  if (
    activeClipStatusPoll &&
    activeClipStatusPoll.episodeDir === normalizedEpisodeDir
  ) {
    return activeClipStatusPoll.promise;
  }

  activeClipEpisodeDir = normalizedEpisodeDir;
  cancelClipsButton.disabled = false;
  if (!currentEpisodeDir || currentEpisodeDir === normalizedEpisodeDir) {
    setClipGenerationProgressUi(true, initialClip);
  }
  if (startMessage) {
    addStatus(startMessage);
  }

  const pollPromise = pollClipGenerationStatus(normalizedEpisodeDir).finally(
    () => {
      if (
        activeClipStatusPoll &&
        activeClipStatusPoll.episodeDir === normalizedEpisodeDir
      ) {
        activeClipStatusPoll = null;
      }
      if (activeClipEpisodeDir === normalizedEpisodeDir) {
        activeClipEpisodeDir = null;
      }
      isGeneratingClips = false;
      if (!currentEpisodeDir || currentEpisodeDir === normalizedEpisodeDir) {
        setClipGenerationProgressUi(false);
        renderClipSuggestions(currentClipSuggestions);
        renderPublishChecklist();
      }
    },
  );

  activeClipStatusPoll = {
    episodeDir: normalizedEpisodeDir,
    promise: pollPromise,
  };

  pollPromise.then((outcome) => {
    if (outcome?.status === "completed") {
      renderBufferSchedulePanel();
    }
  });

  return pollPromise;
}

async function resumeClipStatusPollingIfNeeded() {
  const episodeDir = readPersistedClipEpisodeDir();
  if (!episodeDir) {
    return;
  }

  let data = null;
  try {
    data = await fetchEpisodeState(episodeDir);
  } catch {
    // Server briefly unreachable; the poller's own handling can sort it out.
  }

  const clip = data?.exists ? data.jobs?.clipGeneration : null;
  if (!data || (clip && ["waiting", "running"].includes(clip.status))) {
    startClipStatusPolling(episodeDir, {
      startMessage:
        "⏳ Reconnected to queued/in-progress clip generation after refresh",
    });
    return;
  }

  persistActiveClipEpisodeDir("");
  if (clip?.status === "completed") {
    addStatus(
      `✓ Clip generation finished while the tab was closed (${clip.current || 0}/${clip.total || 0} clips).`,
    );
  } else if (clip?.status === "failed") {
    addStatus(
      `❌ The tracked clip generation failed: ${clip.error || "unknown error"}`,
    );
  } else if (clip?.status === "cancelled") {
    addStatus("⏹ The tracked clip generation was cancelled.");
  }
}

function resumeClipStatusPollingFromDiscover(discovered) {
  const clip = discovered?.jobs?.clipGeneration;
  if (!clip || !["waiting", "running"].includes(clip.status)) {
    return;
  }

  const episodeDir = String(discovered.episodeDir || "").trim();
  if (!episodeDir || activeClipEpisodeDir === episodeDir) {
    return;
  }

  startClipStatusPolling(episodeDir, {
    startMessage:
      "⏳ Reconnected to queued/in-progress clip generation from server status",
    initialClip: clip,
  });
}

// ---------- Buffer clip scheduling ----------
// One dated video post per clip per channel; Buffer holds the schedule once
// created, so nothing here needs to be running when the posts go out.

const BUFFER_MAX_DAYS_BEFORE_PUBLISH = 3;

let bufferChannelsCache = null;
let bufferDayOptionsCache = [];
let bufferBookedDatesCache = new Set();
let draggedBufferRow = null;

function formatLondonDateKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function dateKeyToUtcMidnightMs(dateKey) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || ""));
  if (!match) {
    return NaN;
  }
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function getBufferEarlyScheduleBlock(publishValue, now = new Date()) {
  const publishKey = formatLondonDateKey(publishValue);
  const todayKey = formatLondonDateKey(now);
  if (!publishKey || !todayKey) {
    return null;
  }
  const daysUntil = Math.round(
    (dateKeyToUtcMidnightMs(publishKey) - dateKeyToUtcMidnightMs(todayKey)) /
      86_400_000,
  );
  if (daysUntil <= BUFFER_MAX_DAYS_BEFORE_PUBLISH) {
    return null;
  }
  const unlockDate = new Date(
    dateKeyToUtcMidnightMs(publishKey) -
      BUFFER_MAX_DAYS_BEFORE_PUBLISH * 86_400_000 +
      12 * 3_600_000,
  );
  const unlockDateLabel = unlockDate.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "Europe/London",
  });
  return {
    daysUntil,
    unlockDateLabel,
    message: `Too early to schedule clips — this episode goes out in ${daysUntil} days (scheduling opens ${unlockDateLabel}, ${BUFFER_MAX_DAYS_BEFORE_PUBLISH} days before release, so Buffer's free-plan cap isn't exceeded).`,
  };
}

function getAvailableBufferDayOptions(dayOptions, bookedDates) {
  const booked =
    bookedDates && typeof bookedDates.has === "function"
      ? bookedDates
      : new Set();
  const available = (Array.isArray(dayOptions) ? dayOptions : []).filter(
    (option) => !booked.has(option.value),
  );
  return available.length > 0
    ? available
    : Array.isArray(dayOptions)
      ? dayOptions
      : [];
}

// Brand icons (Simple Icons paths), inline so the page stays dependency-free.
// Unmapped services fall back to their name as text.
// Sized to the content up to six lines; only a longer caption scrolls. The six-line
// cap comes from rows=6 at auto height - the browser's own line metrics - rather
// than a computed line-height, which reads "normal" here and made a guessed cap
// clip six real lines. A textarea on a hidden tab has no layout to measure, so it
// keeps the six-row default until its tab is shown and resizeBufferCaptions runs.
function sizeCaptionTextarea(caption) {
  if (!caption.offsetParent) {
    return;
  }
  caption.style.height = "auto";
  if (caption.scrollHeight <= caption.clientHeight) {
    const borders = caption.offsetHeight - caption.clientHeight;
    caption.style.height = `${caption.scrollHeight + borders}px`;
  }
}

function resizeBufferCaptions() {
  for (const caption of bufferScheduleList.querySelectorAll("textarea")) {
    sizeCaptionTextarea(caption);
  }
}

const BUFFER_SERVICE_ICONS = {
  youtube:
    '<svg width="20" height="20" viewBox="0 0 24 24" fill="#FF0000" aria-hidden="true"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/></svg>',
  bluesky:
    '<svg width="20" height="20" viewBox="0 0 24 24" fill="#0285FF" aria-hidden="true"><path d="M12 10.8c-1.087-2.114-4.046-6.053-6.798-7.995C2.566.944 1.561 1.266.902 1.565.139 1.908 0 3.08 0 3.768c0 .69.378 5.65.624 6.479.815 2.736 3.713 3.66 6.383 3.364.136-.02.275-.039.415-.056-.138.022-.276.04-.415.056-3.912.58-7.387 2.005-2.83 7.078 5.013 5.19 6.87-1.113 7.823-4.308.953 3.195 2.05 9.271 7.733 4.308 4.267-4.308 1.172-6.498-2.74-7.078a8.741 8.741 0 0 1-.415-.056c.14.017.279.036.415.056 2.67.297 5.568-.628 6.383-3.364.246-.828.624-5.79.624-6.478 0-.69-.139-1.861-.902-2.206-.659-.298-1.664-.62-4.3 1.24C16.046 4.748 13.087 8.687 12 10.8Z"/></svg>',
};

// Days are positional: the first ticked row posts Thursday, the next Friday, and so
// on through Tuesday. Unticked rows take no slot. The date each row will post on is
// stamped onto the row here, so the label the user reads and the date that gets
// submitted can never disagree.
// The button is only clickable when the click would actually work; the tooltip
// names what's in the way. The 300 limit is Bluesky's, so it only blocks while a
// Bluesky channel is ticked.
function updateBufferScheduleButtonState() {
  const tickedChannels = [
    ...bufferChannelList.querySelectorAll("input:checked"),
  ];
  const rows = [...bufferScheduleList.querySelectorAll("[data-file-name]")];
  const ticked = rows.filter(
    (row) => row.querySelector(".buffer-include")?.checked,
  );
  const captionOf = (row) => row.querySelector("textarea")?.value.trim() || "";

  const problems = [];
  const earlyBlock = getBufferEarlyScheduleBlock(
    form.elements.namedItem("publishDate")?.value || "",
  );
  if (earlyBlock) {
    problems.push(
      `too early (${earlyBlock.daysUntil} days before release; opens ${earlyBlock.unlockDateLabel})`,
    );
  }
  if (tickedChannels.length === 0) {
    problems.push("no channel is ticked");
  }
  if (ticked.length === 0) {
    problems.push("no clip is ticked");
  }
  if (ticked.some((row) => !captionOf(row))) {
    problems.push("a ticked clip has an empty caption");
  }
  if (
    tickedChannels.some((box) => box.dataset.service === "bluesky") &&
    ticked.some((row) => captionOf(row).length > 300)
  ) {
    problems.push("a caption is over Bluesky's 300-character limit");
  }

  bufferScheduleButton.disabled = problems.length > 0;
  bufferScheduleButton.title = problems.length
    ? `Fix first: ${problems.join("; ")}`
    : "";
}

function updateBufferDayLabels() {
  const slotOptions = getAvailableBufferDayOptions(
    bufferDayOptionsCache,
    bufferBookedDatesCache,
  );
  let slot = 0;
  for (const row of bufferScheduleList.querySelectorAll("[data-file-name]")) {
    const dayLabel = row.querySelector(".buffer-day");
    if (!dayLabel) {
      continue;
    }
    if (!row.querySelector(".buffer-include")?.checked) {
      dayLabel.textContent = "not scheduled";
      dayLabel.style.color = "#94a3b8";
      delete row.dataset.date;
      continue;
    }
    if (slotOptions.length === 0) {
      dayLabel.textContent = "no date available";
      dayLabel.style.color = "#94a3b8";
      delete row.dataset.date;
      continue;
    }
    const option = slotOptions[Math.min(slot, slotOptions.length - 1)];
    slot += 1;
    dayLabel.textContent = `posts ${option.label}, 7pm`;
    dayLabel.style.color = "";
    row.dataset.date = option.value;
  }
}

async function fetchBufferChannels() {
  if (bufferChannelsCache) {
    return bufferChannelsCache;
  }
  const response = await fetch("/api/buffer-channels");
  const body = await response.json();
  if (!response.ok || !body.success) {
    throw new Error(body.error || "Buffer channels request failed");
  }
  bufferChannelsCache = body.channels || [];
  return bufferChannelsCache;
}

// The episode goes out on a Wednesday; the clips fill the following
// Thursday through Tuesday, one per day.
function bufferDayOptions() {
  const publishValue = String(
    form.elements.namedItem("publishDate")?.value || "",
  ).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(publishValue);
  if (!match) {
    return [];
  }
  const baseNoonUtc = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    12,
  );
  const options = [];
  for (let offset = 1; offset <= 6; offset += 1) {
    const day = new Date(baseNoonUtc + offset * 86_400_000);
    options.push({
      value: day.toISOString().slice(0, 10),
      label: day.toLocaleDateString("en-GB", {
        weekday: "short",
        day: "numeric",
        month: "short",
        timeZone: "UTC",
      }),
    });
  }
  return options;
}

function formatScheduledDue(dueAt) {
  try {
    return new Date(dueAt).toLocaleString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Europe/London",
    });
  } catch {
    return String(dueAt);
  }
}

function clipOutputFileName(output) {
  return String(output.outputPath || "")
    .split(/[\\/]/)
    .pop() || "";
}

function updateClipsTabSummary({ outputs = [], schedule = [] } = {}) {
  if (isClipGenerationActiveForCurrentEpisode() || outputs.length === 0) {
    clipsTabStatus.style.display = "none";
    clipsTabBlurb.style.display = "";
    bufferScheduleSummary.textContent = "Schedule Clips on Buffer";
    return;
  }

  const scheduledByFile = new Map(
    schedule.map((entry) => [entry.fileName, entry]),
  );
  const scheduledClips = outputs
    .map((output) => scheduledByFile.get(clipOutputFileName(output)))
    .filter(Boolean);
  const scheduledCount = scheduledClips.length;
  if (scheduledCount > 0) {
    const lastDue = scheduledClips
      .map((entry) => entry.dueAt)
      .filter(Boolean)
      .sort()
      .at(-1);
    const allScheduled = scheduledCount === outputs.length;
    const remaining = outputs.length - scheduledCount;
    clipsTabBlurb.style.display = "none";
    clipsTabStatus.style.display = "block";
    clipsTabStatusTitle.textContent = allScheduled
      ? `✓ All ${outputs.length} clips scheduled on Buffer`
      : `${scheduledCount} of ${outputs.length} clips scheduled on Buffer`;
    clipsTabStatusDetail.textContent = allScheduled
      ? lastDue
        ? `Scheduled through ${formatScheduledDue(lastDue)}. Expand a section below to review or add more posts.`
        : "Expand a section below to review or add more posts."
      : `${remaining} clip${remaining === 1 ? "" : "s"} still ready to schedule${
          lastDue ? `; scheduled through ${formatScheduledDue(lastDue)}` : ""
        }.`;
    bufferScheduleSummary.textContent = lastDue
      ? `Schedule Clips on Buffer (✓ ${scheduledCount}/${outputs.length} scheduled through ${formatScheduledDue(lastDue)})`
      : `Schedule Clips on Buffer (✓ ${scheduledCount}/${outputs.length} scheduled)`;
    return;
  }

  clipsTabBlurb.style.display = "";
  clipsTabStatus.style.display = "none";
  bufferScheduleSummary.textContent = `Schedule Clips on Buffer (${outputs.length} ready)`;
}

async function renderBufferSchedulePanel() {
  const episodeDir = currentEpisodeDir;
  if (!episodeDir || isClipGenerationActiveForCurrentEpisode()) {
    updateClipsTabSummary();
    bufferScheduleSection.style.display = "none";
    return;
  }

  let data = null;
  try {
    data = await fetchEpisodeState(episodeDir);
  } catch {
    return;
  }
  // The fetches are slow enough that the user may have loaded another episode.
  if (episodeDir !== currentEpisodeDir) {
    return;
  }

  const clipJob = data?.exists ? data.jobs?.clipGeneration : null;
  const outputs = clipJob?.status === "completed" ? clipJob.outputs || [] : [];
  const schedule = data?.clipSchedule || [];
  updateClipsTabSummary({ outputs, schedule });
  // Open where the work is: suggestions until the videos exist, then the
  // scheduler until the posts are booked. Manual toggling still works - this only
  // runs at the transitions (discover, render completion, after scheduling).
  const clipDetails = clipSuggestionsSection.querySelector("details");
  const bufferDetails = bufferScheduleSection.querySelector("details");
  if (outputs.length === 0) {
    if (clipDetails) {
      clipDetails.open = true;
    }
    bufferScheduleSection.style.display = "none";
    return;
  }
  const scheduledFileNames = new Set(schedule.map((entry) => entry.fileName));
  const hasUnscheduledOutputs = outputs.some(
    (output) => !scheduledFileNames.has(clipOutputFileName(output)),
  );
  if (clipDetails) {
    clipDetails.open = false;
  }
  if (bufferDetails) {
    bufferDetails.open = hasUnscheduledOutputs;
  }

  bufferScheduleSection.style.display = "block";
  bufferScheduleNote.textContent = "";
  bufferChannelList.innerHTML = "";
  bufferScheduleList.innerHTML = "";
  bufferScheduleButton.style.display = "none";

  const dayOptions = bufferDayOptions();
  if (dayOptions.length === 0) {
    bufferScheduleNote.textContent =
      "Set the publish date above to pick posting days.";
    return;
  }
  bufferDayOptionsCache = dayOptions;
  bufferBookedDatesCache = new Set(
    schedule.map((entry) => formatLondonDateKey(entry.dueAt)).filter(Boolean),
  );
  const earlyBlock = getBufferEarlyScheduleBlock(
    form.elements.namedItem("publishDate")?.value || "",
  );
  if (earlyBlock) {
    bufferScheduleNote.textContent = `⚠ ${earlyBlock.message}`;
    bufferScheduleNote.style.color = "#fbbf24";
  } else if (
    dayOptions.some((option) => bufferBookedDatesCache.has(option.value))
  ) {
    bufferScheduleNote.textContent =
      "Drag to reorder - ticked clips fill the next open days through Tuesday.";
    bufferScheduleNote.style.color = "#94a3b8";
  } else {
    bufferScheduleNote.textContent =
      "Drag to reorder - the top ticked clip posts Thursday, then one per day through Tuesday.";
    bufferScheduleNote.style.color = "#94a3b8";
  }

  let channels;
  try {
    channels = await fetchBufferChannels();
  } catch (error) {
    bufferScheduleNote.textContent = `⚠ ${error.message}`;
    return;
  }
  if (episodeDir !== currentEpisodeDir) {
    return;
  }
  if (channels.length === 0) {
    bufferScheduleNote.textContent =
      "The Buffer account has no connected channels.";
    return;
  }

  // The full paste-ready captions live in captions.txt, not in the clip job's
  // outputs (whose caption is the model's raw text, without the identity line and
  // hashtags). Prefill from the file so the panel matches what gets pasted
  // everywhere else.
  let fileCaptions = {};
  try {
    const captionsResponse = await fetch(
      `/api/clip-captions?mp3Path=${encodeURIComponent(
        buildDiscoverPayload().mp3Path || "",
      )}`,
    );
    const captionsBody = await captionsResponse.json();
    if (captionsBody.success) {
      fileCaptions = captionsBody.captions || {};
    }
  } catch {
    // The state captions below are a usable fallback.
  }
  if (episodeDir !== currentEpisodeDir) {
    return;
  }

  bufferChannelList.style.cssText = "display: flex; gap: 20px";
  for (const channel of channels) {
    const label = document.createElement("label");
    label.className = "checkbox";
    label.style.cursor = "pointer";
    // It's all The Harvest Season - the network is the only thing worth showing.
    label.title = `${channel.service}: ${channel.name}`;
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = true;
    checkbox.value = channel.id;
    checkbox.dataset.service = String(channel.service || "").toLowerCase();
    checkbox.addEventListener("change", updateBufferScheduleButtonState);
    label.appendChild(checkbox);
    const icon =
      BUFFER_SERVICE_ICONS[String(channel.service || "").toLowerCase()];
    if (icon) {
      const iconSpan = document.createElement("span");
      iconSpan.style.cssText = "display: inline-flex; align-items: center";
      iconSpan.innerHTML = icon;
      label.appendChild(iconSpan);
    } else {
      label.appendChild(document.createTextNode(channel.service));
    }
    bufferChannelList.appendChild(label);
  }

  const scheduledByFile = new Map(
    (data.clipSchedule || []).map((entry) => [entry.fileName, entry]),
  );

  outputs.forEach((output) => {
    const fileName = clipOutputFileName(output);
    const existing = scheduledByFile.get(fileName);

    const row = document.createElement("div");
    row.dataset.fileName = fileName;
    row.style.cssText =
      "border: 1px solid #334155; border-radius: 8px; padding: 10px; margin-top: 10px";

    const header = document.createElement("div");
    header.style.cssText = "display: flex; gap: 8px; align-items: center";

    // Dragging is armed only from the handle, matching the shownotes rows: a
    // draggable row would hijack text selection inside the caption.
    const handle = document.createElement("span");
    handle.textContent = "⠿";
    handle.title = "Drag to reorder - top posts Thursday, bottom Tuesday";
    handle.style.cssText =
      "cursor: grab; color: #94a3b8; user-select: none; padding: 0 2px;";
    handle.addEventListener("mousedown", () => {
      row.draggable = true;
    });
    handle.addEventListener("mouseup", () => {
      row.draggable = false;
    });

    row.addEventListener("dragstart", (event) => {
      draggedBufferRow = row;
      event.dataTransfer.effectAllowed = "move";
      row.style.opacity = "0.4";
    });
    const dropsBelow = (event) => {
      const rect = row.getBoundingClientRect();
      return event.clientY >= rect.top + rect.height / 2;
    };
    row.addEventListener("dragend", () => {
      row.draggable = false;
      row.style.opacity = "";
      draggedBufferRow = null;
      for (const sibling of bufferScheduleList.children) {
        sibling.style.boxShadow = "";
      }
    });
    row.addEventListener("dragover", (event) => {
      if (!draggedBufferRow || draggedBufferRow === row) {
        return;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      for (const sibling of bufferScheduleList.children) {
        sibling.style.boxShadow = "";
      }
      row.style.boxShadow = dropsBelow(event)
        ? "0 2px 0 var(--accent)"
        : "0 -2px 0 var(--accent)";
    });
    row.addEventListener("dragleave", () => {
      row.style.boxShadow = "";
    });
    row.addEventListener("drop", (event) => {
      event.preventDefault();
      if (!draggedBufferRow || draggedBufferRow === row) {
        return;
      }
      // The live nodes move rather than re-rendering, so unsaved caption edits
      // survive the reorder.
      bufferScheduleList.insertBefore(
        draggedBufferRow,
        dropsBelow(event) ? row.nextSibling : row,
      );
      row.style.boxShadow = "";
      updateBufferDayLabels();
    });

    const includeLabel = document.createElement("label");
    includeLabel.style.cssText =
      "display: flex; gap: 8px; align-items: center; cursor: pointer";
    const include = document.createElement("input");
    include.type = "checkbox";
    include.className = "buffer-include";
    // Already-booked clips start unticked so a repeat visit can't double-post.
    include.checked = !existing;
    include.addEventListener("change", () => {
      updateBufferDayLabels();
      updateBufferScheduleButtonState();
    });
    const title = document.createElement("strong");
    title.textContent = output.title || fileName;
    includeLabel.appendChild(include);
    includeLabel.appendChild(title);
    header.appendChild(handle);
    header.appendChild(includeLabel);
    row.appendChild(header);

    if (existing) {
      const note = document.createElement("div");
      note.style.cssText = "color: #4ade80; margin: 4px 0";
      note.textContent = `✓ Scheduled for ${formatScheduledDue(existing.dueAt)} - ticking it again creates new posts (the old ones stay on Buffer)`;
      row.appendChild(note);
    }

    const caption = document.createElement("textarea");
    caption.rows = 6;
    caption.style.cssText =
      "width: 100%; margin-top: 6px; box-sizing: border-box";
    caption.value =
      existing?.caption ||
      fileCaptions[fileName] ||
      output.caption ||
      output.summary ||
      "";
    row.appendChild(caption);
    caption.addEventListener("input", () => sizeCaptionTextarea(caption));

    const controls = document.createElement("div");
    controls.style.cssText =
      "display: flex; gap: 12px; align-items: center; margin-top: 6px";
    const dayLabel = document.createElement("span");
    dayLabel.className = "buffer-day";
    dayLabel.style.fontWeight = "600";
    const count = document.createElement("span");
    const updateCount = () => {
      const length = caption.value.trim().length;
      count.textContent = `${length}/300`;
      count.style.color = length > 300 ? "#f87171" : "#94a3b8";
    };
    caption.addEventListener("input", () => {
      updateCount();
      updateBufferScheduleButtonState();
    });
    updateCount();
    controls.appendChild(dayLabel);
    controls.appendChild(count);
    row.appendChild(controls);

    bufferScheduleList.appendChild(row);
    // Measured after the row is in the document, since a detached node has no
    // layout to size against.
    sizeCaptionTextarea(caption);
  });
  updateBufferDayLabels();

  bufferScheduleButton.style.display = "inline-block";
  updateBufferScheduleButtonState();
}

bufferScheduleButton.addEventListener("click", async () => {
  if (!currentDiscoveryData?.discoveryData) {
    addStatus("Run discovery first.");
    return;
  }

  const channelIds = [
    ...bufferChannelList.querySelectorAll("input:checked"),
  ].map((checkbox) => checkbox.value);
  if (channelIds.length === 0) {
    addStatus("Pick at least one Buffer channel.");
    return;
  }

  const clips = [];
  for (const row of bufferScheduleList.querySelectorAll("[data-file-name]")) {
    if (!row.querySelector(".buffer-include")?.checked) {
      continue;
    }
    clips.push({
      fileName: row.dataset.fileName,
      caption: row.querySelector("textarea").value.trim(),
      date: row.dataset.date,
    });
  }
  if (clips.length === 0) {
    addStatus("Tick at least one clip to schedule.");
    return;
  }

  bufferScheduleButton.disabled = true;
  try {
    const result = await postWithProgress(
      "/api/schedule-clips",
      {
        mp3Path: buildDiscoverPayload().mp3Path,
        discoveryData: currentDiscoveryData.discoveryData,
        channelIds,
        clips,
      },
      (msg) => addStatus(`• ${msg}`),
    );
    if (result.type === "error" || !result.success) {
      throw new Error(result.error || "Scheduling failed");
    }
    addStatus(
      `✓ ${result.scheduled.length} clip(s) scheduled on Buffer across ${channelIds.length} channel(s)`,
    );
    renderBufferSchedulePanel();
  } catch (error) {
    addStatus(`❌ Buffer scheduling failed: ${error.message}`);
  } finally {
    updateBufferScheduleButtonState();
    renderPublishChecklist();
  }
});

// ---------- Tabs & status dock ----------
// The status log is the feedback channel for actions on every tab, so it lives in
// a dock that stays visible rather than on a tab of its own.

const TAB_STORAGE_KEY = "ths-postprocess-active-tab";
let userSelectedTab = false;
const tabPanels = {
  prep: document.getElementById("tab-prep"),
  generation: document.getElementById("tab-generation"),
  clips: document.getElementById("tab-clips"),
  social: document.getElementById("tab-social"),
  publish: document.getElementById("tab-publish"),
};
const tabButtons = {
  prep: document.getElementById("tab-button-prep"),
  generation: document.getElementById("tab-button-generation"),
  clips: document.getElementById("tab-button-clips"),
  social: document.getElementById("tab-button-social"),
  publish: document.getElementById("tab-button-publish"),
};
const prepEmptyNote = document.getElementById("prep-empty-note");
const prepEpisodeDetails = document.getElementById("prep-episode-details");
const prepEpisodeCode = document.getElementById("prep-episode-code");
const prepEpisodeSubject = document.getElementById("prep-episode-subject");
const prepReleaseDate = document.getElementById("prep-release-date");
const prepRecordDate = document.getElementById("prep-record-date");
const prepHosts = document.getElementById("prep-hosts");
const prepFolderStatus = document.getElementById("prep-folder-status");
const prepNotionLink = document.getElementById("prep-notion-link");
const createDriveFolderButton = document.getElementById(
  "create-drive-folder-button",
);
const refreshEpisodeFilesButton = document.getElementById(
  "refresh-episode-files-button",
);
const prepFolderActionNote = document.getElementById(
  "prep-folder-action-note",
);
const prepTodoistStatus = document.getElementById("prep-todoist-status");
const prepTodoistLink = document.getElementById("prep-todoist-link");
const createTodoistProjectButton = document.getElementById(
  "create-todoist-project-button",
);
const resetTodoistDatesButton = document.getElementById(
  "reset-todoist-dates-button",
);
const deleteTodoistProjectButton = document.getElementById(
  "delete-todoist-project-button",
);
let isCreatingDriveFolder = false;
let isRefreshingEpisodeFiles = false;
let todoistConfigured = false;
let todoistProject = null;
let todoistStatusCode = "";
let isTodoistActionInFlight = false;
let todoistActionInProgress = null;
let todoistActionError = null;
const statusDock = document.getElementById("status-dock");
const statusDockHeader = document.getElementById("status-dock-header");
const statusDockToggle = document.getElementById("status-dock-toggle");

function hasEpisodeSourceFiles() {
  return [
    "mp3Path",
    "transcriptMdPath",
    "transcriptVttPath",
  ].every((name) =>
    String(form.elements.namedItem(name)?.value || "").trim(),
  );
}

function isGeneratedEpisodeStatus(episode) {
  const label = String(episode?.status?.label || "");
  return (
    episode?.status?.kind === "done" ||
    label === "Generated" ||
    label.startsWith("Live - missing:")
  );
}

function updateEpisodeTabAvailability() {
  const sourceFilesReady = hasEpisodeSourceFiles();
  const canOpenExistingPublishState =
    Boolean(selectedPickerEpisode?.outputDir) &&
    isGeneratedEpisodeStatus(selectedPickerEpisode);
  for (const key of ["generation", "clips", "social", "publish"]) {
    const button = tabButtons[key];
    const available =
      sourceFilesReady || (key === "publish" && canOpenExistingPublishState);
    button.disabled = !available;
    button.title = available
      ? ""
      : "Available when the MP3 and both transcripts are present";
    button.setAttribute("aria-disabled", String(!available));
  }
  return sourceFilesReady;
}

function formatPrepDate(value) {
  const text = String(value || "").trim();
  if (!text) {
    return "Not set";
  }
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const date = dateOnly
    ? new Date(
        Number(dateOnly[1]),
        Number(dateOnly[2]) - 1,
        Number(dateOnly[3]),
        12,
      )
    : new Date(text);
  return Number.isNaN(date.getTime())
    ? text
    : date.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric",
      });
}

function renderPrepTab() {
  if (!selectedPickerEpisode) {
    prepEmptyNote.style.display = "block";
    prepEpisodeDetails.style.display = "none";
    prepNotionLink.hidden = true;
    syncPrepFolderAction();
    syncPrepEpisodeFilesAction();
    todoistStatusCode = "";
    todoistConfigured = false;
    todoistProject = null;
    prepTodoistStatus.textContent = "Select an episode to check its Todoist project.";
    prepTodoistStatus.className = "prep-folder-action-note";
    prepTodoistLink.hidden = true;
    syncPrepTodoistActions();
    return;
  }

  const episode = selectedPickerEpisode;
  prepEmptyNote.style.display = "none";
  prepEpisodeDetails.style.display = "block";
  prepEpisodeCode.textContent = episode.code || "";
  prepEpisodeSubject.textContent = episode.subject || episode.name || "";
  prepReleaseDate.textContent = formatPrepDate(episode.releaseDate);
  prepRecordDate.textContent = formatPrepDate(episode.recordDate);
  prepHosts.textContent =
    Array.isArray(episode.hosts) && episode.hosts.length
      ? episode.hosts.join(", ")
      : "Not listed";
  prepFolderStatus.textContent = episode.folderExists
    ? `${episode.folderPath || "Local folder exists"}${
        episode.status?.label ? ` (${episode.status.label})` : ""
      }`
    : "No local Drive-synced folder yet";

  let notionUrl = null;
  try {
    const url = new URL(String(episode.notionUrl || ""));
    if (
      url.protocol === "https:" &&
      (url.hostname === "notion.so" ||
        url.hostname.endsWith(".notion.so") ||
        url.hostname === "notion.site" ||
        url.hostname.endsWith(".notion.site"))
    ) {
      notionUrl = url.href;
    }
  } catch {
    // Hide malformed or non-Notion URLs rather than rendering an unsafe link.
  }
  prepNotionLink.href = notionUrl || "";
  prepNotionLink.hidden = !notionUrl;
  syncPrepFolderAction();
  syncPrepEpisodeFilesAction();
  if (todoistStatusCode !== episode.code) {
    refreshTodoistStatus(episode);
  } else {
    renderTodoistStatus(episode);
  }
}

function syncPrepTodoistActions() {
  const episode = selectedPickerEpisode;
  const hasProject = Boolean(todoistProject);
  const partialProject = todoistProject?.status === "partial";
  createTodoistProjectButton.hidden = hasProject || !episode;
  createTodoistProjectButton.disabled =
    isTodoistActionInFlight ||
    !episode ||
    !todoistConfigured ||
    !episode.releaseDate ||
    hasProject;
  resetTodoistDatesButton.hidden = !hasProject || partialProject;
  resetTodoistDatesButton.disabled =
    isTodoistActionInFlight || !todoistConfigured || !episode?.releaseDate;
  deleteTodoistProjectButton.hidden = !hasProject;
  deleteTodoistProjectButton.disabled =
    isTodoistActionInFlight || !todoistConfigured;
  createTodoistProjectButton.textContent = isTodoistActionInFlight
    ? "Working..."
    : "Create Todoist Project";
}

function renderTodoistStatus(episode) {
  prepTodoistLink.hidden = true;
  prepTodoistLink.href = "";
  prepTodoistStatus.className = "prep-folder-action-note";
  if (todoistActionError?.code === episode.code) {
    prepTodoistStatus.textContent =
      `Todoist ${todoistActionError.action} failed: ${todoistActionError.message}`;
    prepTodoistStatus.className = "prep-folder-action-note error";
  } else if (todoistActionInProgress?.code === episode.code) {
    prepTodoistStatus.textContent =
      todoistActionInProgress.action === "create"
        ? "Creating Todoist project and tasks..."
        : todoistActionInProgress.action === "reset-dates"
          ? "Resetting Todoist task dates..."
          : "Removing Todoist project...";
  } else if (!todoistConfigured) {
    prepTodoistStatus.textContent =
      "Todoist is not configured. Add todoist.apiKey to postprocess.config.local.json or set TODOIST_API_TOKEN.";
  } else if (todoistProject?.status === "ready") {
    prepTodoistStatus.textContent = `Project ready: ${todoistProject.name}`;
    if (todoistProject.url) {
      try {
        const url = new URL(todoistProject.url);
        if (
          url.protocol === "https:" &&
          (url.hostname === "todoist.com" ||
            url.hostname.endsWith(".todoist.com"))
        ) {
          prepTodoistLink.href = url.href;
          prepTodoistLink.hidden = false;
        }
      } catch {
        // Hide malformed project URLs.
      }
    }
  } else if (todoistProject) {
    prepTodoistStatus.textContent =
      "Todoist project creation was incomplete. Remove the partial project before retrying.";
    prepTodoistStatus.className = "prep-folder-action-note error";
  } else if (!episode.releaseDate) {
    prepTodoistStatus.textContent =
      "Add a Release Date in Notion before creating a Todoist project.";
  } else {
    prepTodoistStatus.textContent = "No Todoist project created yet.";
  }
  syncPrepTodoistActions();
}

async function refreshTodoistStatus(episode, { force = false } = {}) {
  const code = String(episode?.code || "");
  if (!code) {
    return;
  }
  if (!force && todoistStatusCode === code) {
    renderTodoistStatus(episode);
    return;
  }

  const selectionVersion = episodeSelectionVersion;
  todoistStatusCode = code;
  todoistConfigured = false;
  todoistProject = null;
  prepTodoistStatus.textContent = "Checking Todoist project...";
  prepTodoistLink.hidden = true;
  syncPrepTodoistActions();
  try {
    const response = await fetch(
      `/api/prep/todoist?code=${encodeURIComponent(code)}`,
    );
    const body = await response.json();
    if (!response.ok || !body.success) {
      throw new Error(body.error || "Todoist status check failed");
    }
    if (
      selectionVersion !== episodeSelectionVersion ||
      selectedPickerEpisode?.code !== code
    ) {
      return;
    }
    todoistConfigured = Boolean(body.configured);
    todoistProject = body.project || null;
    renderTodoistStatus(episode);
  } catch (error) {
    if (
      selectionVersion === episodeSelectionVersion &&
      selectedPickerEpisode?.code === code
    ) {
      todoistStatusCode = "";
      prepTodoistStatus.textContent = `Todoist status unavailable: ${error.message}`;
      prepTodoistStatus.className = "prep-folder-action-note error";
      syncPrepTodoistActions();
    }
  }
}

async function runTodoistAction(action, confirmationText) {
  const episode = selectedPickerEpisode;
  if (!episode || isTodoistActionInFlight) {
    return;
  }
  if (confirmationText && !window.confirm(confirmationText)) {
    return;
  }

  const selectionVersion = episodeSelectionVersion;
  const isStillSelected = () =>
    selectionVersion === episodeSelectionVersion &&
    selectedPickerEpisode?.code === episode.code;
  todoistActionError = null;
  todoistActionInProgress = { code: episode.code, action };
  isTodoistActionInFlight = true;
  prepTodoistStatus.textContent =
    action === "create"
      ? "Creating Todoist project and tasks..."
      : action === "reset-dates"
        ? "Resetting Todoist task dates..."
        : "Removing Todoist project...";
  prepTodoistStatus.className = "prep-folder-action-note";
  syncPrepTodoistActions();

  try {
    const requestBody = { code: episode.code };
    if (action === "delete") {
      requestBody.confirm = true;
    }
    const response = await fetch(`/api/prep/todoist/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(requestBody),
    });
    const body = await response.json();
    if (!response.ok || !body.success) {
      throw new Error(body.error || "Todoist action failed");
    }
    todoistActionInProgress = null;
    await refreshTodoistStatus(episode, { force: true });
    if (isStillSelected()) {
      if (action === "create") {
        prepTodoistStatus.textContent = `Created Todoist project: ${body.project?.name || episode.code}`;
      } else if (action === "reset-dates") {
        prepTodoistStatus.textContent = `Reset dates for ${body.updated} tasks; skipped ${body.skipped}.`;
      } else {
        prepTodoistStatus.textContent = `Removed Todoist project: ${body.projectName}`;
      }
      prepTodoistStatus.className = "prep-folder-action-note";
    } else {
      addStatus(`Todoist ${action} completed for ${episode.code}`);
    }
  } catch (error) {
    todoistActionError = {
      code: episode.code,
      action,
      message: error.message,
    };
    addStatus(`Todoist ${action} failed for ${episode.code}: ${error.message}`);
    if (isStillSelected()) {
      renderTodoistStatus(episode);
    }
  } finally {
    isTodoistActionInFlight = false;
    todoistActionInProgress = null;
    syncPrepTodoistActions();
  }
}

createTodoistProjectButton.addEventListener("click", () =>
  runTodoistAction("create"),
);
resetTodoistDatesButton.addEventListener("click", () =>
  runTodoistAction("reset-dates"),
);
deleteTodoistProjectButton.addEventListener("click", () =>
  runTodoistAction(
    "delete",
    `Remove the Todoist project and all its tasks for ${selectedPickerEpisode?.code}? This cannot be undone.`,
  ),
);

function syncPrepFolderAction() {
  createDriveFolderButton.hidden =
    !selectedPickerEpisode || Boolean(selectedPickerEpisode.folderExists);
  createDriveFolderButton.disabled =
    isCreatingDriveFolder ||
    !selectedPickerEpisode ||
    Boolean(selectedPickerEpisode.folderExists);
  createDriveFolderButton.textContent = isCreatingDriveFolder
    ? "Creating..."
    : "Create Google Drive Sync Folder";
}

function syncPrepEpisodeFilesAction() {
  refreshEpisodeFilesButton.hidden = !selectedPickerEpisode;
  refreshEpisodeFilesButton.disabled =
    isRefreshingEpisodeFiles || !selectedPickerEpisode;
  refreshEpisodeFilesButton.textContent = isRefreshingEpisodeFiles
    ? "Checking..."
    : "Refresh Episode Files";
}

async function createDriveSyncFolder() {
  const episode = selectedPickerEpisode;
  if (!episode || episode.folderExists || isCreatingDriveFolder) {
    return;
  }
  const selectionVersion = episodeSelectionVersion;
  const isStillSelected = () =>
    selectionVersion === episodeSelectionVersion &&
    selectedPickerEpisode?.code === episode.code;

  isCreatingDriveFolder = true;
  prepFolderActionNote.hidden = false;
  prepFolderActionNote.className = "prep-folder-action-note";
  prepFolderActionNote.textContent = "Creating the local Drive-synced folder...";
  syncPrepFolderAction();

  try {
    const response = await fetch("/api/prep/create-drive-folder", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        code: episode.code,
        subject: episode.subject || episode.name,
      }),
    });
    const body = await response.json();
    if (!response.ok || !body.success) {
      if (body.folderPath && isStillSelected()) {
        selectedPickerEpisode = {
          ...episode,
          folderExists: true,
          folderPath: body.folderPath,
        };
        renderPrepTab();
        renderEpisodePicker();
        await refreshEpisodePicker();
      }
      throw new Error(body.error || "Folder creation failed");
    }
    if (typeof body.folderPath !== "string" || !body.folderPath) {
      throw new Error("Folder creation returned no local path");
    }

    if (isStillSelected()) {
      selectedPickerEpisode = {
        ...episode,
        folderExists: true,
        folderPath: body.folderPath,
      };
      renderPrepTab();
      renderEpisodePicker();
    }
    await refreshEpisodePicker();
    if (isStillSelected()) {
      prepFolderActionNote.hidden = false;
      prepFolderActionNote.className = "prep-folder-action-note";
      prepFolderActionNote.textContent = `Created: ${body.folderPath}`;
    } else {
      addStatus(`Created Drive Sync Folder for ${episode.code}: ${body.folderPath}`);
    }
  } catch (error) {
    const message = `Could not create the folder for ${episode.code}: ${error.message}`;
    if (isStillSelected()) {
      prepFolderActionNote.hidden = false;
      prepFolderActionNote.className = "prep-folder-action-note error";
      prepFolderActionNote.textContent = message;
    } else {
      addStatus(message);
    }
  } finally {
    isCreatingDriveFolder = false;
    syncPrepFolderAction();
  }
}

async function refreshSelectedEpisodeFiles() {
  const episode = selectedPickerEpisode;
  if (!episode || isRefreshingEpisodeFiles) {
    return;
  }
  const selectionVersion = episodeSelectionVersion;
  const isStillSelected = () =>
    selectionVersion === episodeSelectionVersion &&
    selectedPickerEpisode?.code === episode.code;

  isRefreshingEpisodeFiles = true;
  prepFolderActionNote.hidden = false;
  prepFolderActionNote.className = "prep-folder-action-note";
  prepFolderActionNote.textContent =
    "Checking the local episode folder for generation files...";
  syncPrepEpisodeFilesAction();

  try {
    const body = await refreshEpisodePicker();
    if (!body) {
      throw new Error(episodePickerNotice.textContent || "Episode list refresh failed");
    }
    if (!isStillSelected()) {
      return;
    }

    const refreshedEpisode =
      body.episodes.find((item) => item.code === episode.code) ||
      (body.source === "drive" ? episode : null);
    if (!refreshedEpisode) {
      throw new Error(`Episode ${episode.code} was not returned by the refresh`);
    }

    selectedPickerEpisode =
      body.source === "drive" && refreshedEpisode !== episode
        ? {
            ...episode,
            folderExists: refreshedEpisode.folderExists,
            folderPath: refreshedEpisode.folderPath,
            mp3Path: refreshedEpisode.mp3Path,
            transcriptMdPath: refreshedEpisode.transcriptMdPath,
            transcriptVttPath: refreshedEpisode.transcriptVttPath,
            outputDir: refreshedEpisode.outputDir || episode.outputDir,
            status: refreshedEpisode.status,
          }
        : refreshedEpisode;

    const missingFiles = [
      ["mp3Path", "MP3"],
      ["transcriptMdPath", "Markdown transcript"],
      ["transcriptVttPath", "VTT transcript"],
    ]
      .filter(([field]) => !String(selectedPickerEpisode[field] || "").trim())
      .map(([, label]) => label);

    if (missingFiles.length) {
      renderPrepTab();
      updateEpisodeTabAvailability();
      prepFolderActionNote.hidden = false;
      prepFolderActionNote.className = "prep-folder-action-note";
      prepFolderActionNote.textContent =
        `Still waiting for: ${missingFiles.join(", ")}. Sync the files into the local episode folder, then refresh again.`;
      return;
    }

    const readyEpisode = selectedPickerEpisode;
    await loadEpisodeFromPicker(readyEpisode);
    if (selectedPickerEpisode?.code === episode.code) {
      addStatus(
        `✓ ${episode.code}: required source files found; Generation opened for discovery.`,
      );
      prepFolderActionNote.hidden = false;
      prepFolderActionNote.className = "prep-folder-action-note";
      prepFolderActionNote.textContent =
        "Required files are present. Generation opened; check the status log for discovery results.";
    }
  } catch (error) {
    if (isStillSelected()) {
      prepFolderActionNote.hidden = false;
      prepFolderActionNote.className = "prep-folder-action-note error";
      prepFolderActionNote.textContent =
        `Could not check files for ${episode.code}: ${error.message}`;
    } else {
      addStatus(`Could not check files for ${episode.code}: ${error.message}`);
    }
  } finally {
    isRefreshingEpisodeFiles = false;
    syncPrepEpisodeFilesAction();
  }
}

function setActiveTab(name) {
  const sourceFilesReady = updateEpisodeTabAvailability();
  const requestedTab = tabPanels[name] ? name : "generation";
  const canOpenExistingPublishState =
    requestedTab === "publish" &&
    Boolean(selectedPickerEpisode?.outputDir) &&
    isGeneratedEpisodeStatus(selectedPickerEpisode);
  const tab =
    !sourceFilesReady &&
    requestedTab !== "prep" &&
    !canOpenExistingPublishState
      ? "prep"
      : requestedTab;
  for (const [key, panel] of Object.entries(tabPanels)) {
    const active = key === tab;
    panel.style.display = active ? "block" : "none";
    tabButtons[key].className = active ? "tab-button active" : "tab-button";
    tabButtons[key].setAttribute("aria-selected", String(active));
  }
  try {
    localStorage.setItem(TAB_STORAGE_KEY, tab);
  } catch {
    // Remembering the tab is a convenience only.
  }
  // Elements on a hidden tab have no layout, so anything that was rendered there
  // re-measures on arrival, and the checklist re-reads the state file so it is
  // never stale when looked at.
  if (tab === "clips") {
    resizeBufferCaptions();
  }
  if (tab === "social") {
    renderSocialTab();
  }
  if (tab === "publish") {
    renderPublishChecklist();
  }
  if (tab === "prep") {
    renderPrepTab();
  }
}

createDriveFolderButton.addEventListener("click", createDriveSyncFolder);
refreshEpisodeFilesButton.addEventListener(
  "click",
  refreshSelectedEpisodeFiles,
);

for (const [key, button] of Object.entries(tabButtons)) {
  button.addEventListener("click", () => {
    userSelectedTab = true;
    setActiveTab(key);
  });
}
document
  .getElementById("publish-goto-clips-button")
  .addEventListener("click", () => {
    userSelectedTab = true;
    setActiveTab("clips");
  });

// The initial setActiveTab call lives at the end of the file: restoring the
// publish tab runs renderPublishChecklist, whose element consts are declared
// below this block and would still be in their temporal dead zone here.

function setStatusDockExpanded(expanded) {
  statusDock.className = expanded ? "expanded" : "";
  statusDockToggle.textContent = expanded ? "Collapse" : "Expand";
  resultBox.scrollTop = resultBox.scrollHeight;
}

statusDockHeader.addEventListener("click", () => {
  setStatusDockExpanded(statusDock.className !== "expanded");
});

// ---------- Publish readiness checklist ----------
// Each row reads its state from the episode's state file, so the tab answers
// "what is left to do before Wednesday" at a glance.

const youtubeStudioButton = document.getElementById("youtube-studio-button");
const addToPlaylistButton = document.getElementById("add-to-playlist-button");
const createPlaylistButton = document.getElementById("create-playlist-button");
const publishGotoClipsButton = document.getElementById(
  "publish-goto-clips-button",
);
const generateSocialPostsButton = document.getElementById(
  "generate-social-posts-button",
);
const publishMp3State = document.getElementById("publish-mp3-state");
const publishYoutubeState = document.getElementById("publish-youtube-state");
const publishSocialState = document.getElementById("publish-social-state");
const publishClipsState = document.getElementById("publish-clips-state");
// The job state only knows about background drafting; a manual Social Posts click
// that generated drafts this session counts as ready too.
let socialDraftsGeneratedThisSession = false;

function formatPublishClipsState(data) {
  const clipJob = data.jobs?.clipGeneration;
  const rendered =
    clipJob?.status === "completed" ? (clipJob.outputs || []).length : 0;
  const schedule = data.clipSchedule || [];
  if (schedule.length > 0) {
    const lastDue = schedule
      .map((entry) => entry.dueAt)
      .sort()
      .at(-1);
    return {
      text: `✓ ${rendered} rendered, ${schedule.length} scheduled on Buffer through ${formatScheduledDue(lastDue)}.`,
      done: true,
    };
  }
  if (rendered > 0) {
    return {
      text: `${rendered} rendered, none scheduled on Buffer yet.`,
      done: false,
    };
  }
  if (clipJob?.status === "waiting") {
    return {
      text: `⏳ Generating ${clipJob.total || 0} clip(s) - waiting for MP4 render (${clipJob.current || 0}/${clipJob.total || 0} done).`,
      done: false,
    };
  }
  if (clipJob?.status === "running") {
    return {
      text: `⏳ Generating clips: ${clipJob.percent || 0}% (${clipJob.current || 0}/${clipJob.total || 0} done).`,
      done: false,
    };
  }
  const suggestions = Array.isArray(data.clipSuggestions)
    ? data.clipSuggestions
    : [];
  const approvals = Array.isArray(data.clipApprovals) ? data.clipApprovals : [];
  const approvedCount = approvals.filter((value) => value === true).length;
  const aiJob = data.jobs?.aiAnalysis;
  const aiActive =
    aiJob && (aiJob.status === "running" || aiJob.status === "waiting");
  if (suggestions.length > 0) {
    const base =
      approvedCount > 0
        ? `${suggestions.length} suggested (${approvedCount} approved) - ready to generate.`
        : `${suggestions.length} suggested - approve clips on the Clips tab to render.`;
    if (
      clipJob?.status &&
      ["cancelled", "failed", "interrupted"].includes(clipJob.status)
    ) {
      return {
        text: `${base} (Last render ${clipJob.status} at ${clipJob.current || 0}/${clipJob.total || 0}.)`,
        done: false,
      };
    }
    return { text: base, done: false };
  }
  if (aiActive) {
    return {
      text: "⏳ AI analysis running - clip suggestions will appear soon.",
      done: false,
    };
  }
  return { text: "No clip suggestions yet.", done: false };
}

async function renderPublishChecklist() {
  // Every action that can change release state re-renders this checklist, so the
  // episode picker's status chips ride along instead of waiting for a reload.
  refreshEpisodePicker();
  const episodeDir = currentEpisodeDir;
  const publishButtons = [
    uploadMp3Button,
    publishMp3Button,
    uploadYoutubeButton,
    addToPlaylistButton,
    youtubeStudioButton,
    socialPostsButton,
    generateSocialPostsButton,
  ];
  const setAll = (text) => {
    for (const element of [
      publishMp3State,
      publishYoutubeState,
      publishSocialState,
      publishClipsState,
    ]) {
      element.textContent = text;
      element.style.color = "";
    }
    for (const button of publishButtons) {
      button.style.display = "none";
    }
    uploadMp3Button.className = "";
    publishGotoClipsButton.className = "";
  };
  // A season's first episode means its podcast playlist does not exist yet; the
  // reminder shows regardless of how far through the process the episode is.
  const snapshot = getDiscoverySnapshot();
  const seasonOpener = Number(snapshot?.episodeMeta?.episodeCode) === 1;
  const seasonTitle = snapshot?.seasonInfo
    ? `Year ${snapshot.seasonInfo.year}, ${snapshot.seasonInfo.seasonName}`
    : "";
  createPlaylistButton.style.display = seasonOpener ? "inline-block" : "none";
  createPlaylistButton.title =
    seasonOpener && seasonTitle
      ? `New season - create the "${seasonTitle}" podcast in Studio so uploads land in it`
      : "";

  if (!episodeDir) {
    setAll("Load an episode to see its state.");
    return;
  }

  let data = null;
  try {
    data = await fetchEpisodeState(episodeDir);
  } catch {
    return;
  }
  if (episodeDir !== currentEpisodeDir) {
    return;
  }
  if (!data?.exists) {
    setAll("No processing state yet - run generation first.");
    return;
  }

  // A finished item's button disappears: the ✓ is the whole story, and what is
  // left to do is exactly what still shows a button. The generated gate stays:
  // these all read the generated index.md or the embedded MP3.
  const generated = data.phase === "generated";
  const markDone = (element, done) => {
    element.style.color = done ? "#4ade80" : "";
  };

  const mp3 = data.mp3Upload;
  const mp3Public = mp3?.acl === "public-read";
  publishMp3State.textContent = !mp3
    ? "Not uploaded yet."
    : mp3Public
      ? `✓ Public${mp3.publishedAt ? ` since ${new Date(mp3.publishedAt).toLocaleString("en-GB")}` : ""}.`
      : `Uploaded privately${mp3.size ? ` (${(mp3.size / (1024 * 1024)).toFixed(1)} MB)` : ""} - make it public at release time.`;
  markDone(publishMp3State, mp3Public);
  uploadMp3Button.style.display =
    generated && !mp3Public ? "inline-block" : "none";
  publishMp3Button.style.display =
    generated && mp3 && !mp3Public ? "inline-block" : "none";
  // Once the file is staged the needed click is Make MP3 Public; re-uploading
  // stays possible (the file may have changed) but parks itself.
  uploadMp3Button.className = mp3 && !mp3Public ? "secondary" : "";

  const youtube = data.youtubeUpload;
  // The playlist outcome is recorded by the upload endpoint; an uploaded episode
  // without a recorded membership still has playlist work to do.
  const inPlaylist = Boolean(youtube?.playlist);
  publishYoutubeState.textContent = youtube?.videoId
    ? `✓ Uploaded${youtube.publishAt ? ` - goes public ${new Date(youtube.publishAt).toLocaleString("en-GB")}` : ""}.${
        inPlaylist
          ? ` In "${youtube.playlist.title}".`
          : " ⚠ Not in its season playlist yet."
      }`
    : "Not uploaded yet - needs the finished MP4.";
  markDone(publishYoutubeState, Boolean(youtube?.videoId) && inPlaylist);
  uploadYoutubeButton.style.display =
    generated && !youtube?.videoId ? "inline-block" : "none";
  addToPlaylistButton.style.display =
    generated && youtube?.videoId && !inPlaylist ? "inline-block" : "none";
  youtubeStudioButton.dataset.videoId = youtube?.videoId || "";
  youtubeStudioButton.style.display = youtube?.videoId
    ? "inline-block"
    : "none";

  const drafted = data.jobs?.aiAnalysis?.socialDrafted;
  const socialDraftWarning = data.jobs?.aiAnalysis?.socialWarning;
  // "Drafted once" is not "drafts ready": the Social Posts button reads a cache
  // keyed on the episode's current material (title, description, clip hooks), so
  // the cache itself is what gets asked. Editing material after drafting
  // deliberately invalidates it, and the row must say so rather than promise an
  // instant click.
  // Pressing Social Posts records the moment on the episode; from then on the row
  // is done and the compose button just parks as a re-open.
  const socialPosted =
    data.jobs?.socialPosts?.status === "completed"
      ? data.jobs.socialPosts
      : null;
  let draftsReady = drafted === true || socialDraftsGeneratedThisSession;
  let draftsEdited = false;
  if (!socialPosted && generated && currentDiscoveryData?.discoveryData) {
    try {
      const probeResponse = await fetch("/api/social-posts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mp3Path: buildDiscoverPayload().mp3Path,
          discoveryData: currentDiscoveryData.discoveryData,
          probe: true,
        }),
      });
      const probeBody = await probeResponse.json();
      if (probeResponse.ok && probeBody.success) {
        draftsReady = Boolean(probeBody.cached);
        draftsEdited = Boolean(probeBody.edited);
      }
    } catch {
      // The flag-based guess above stands.
    }
    if (episodeDir !== currentEpisodeDir) {
      return;
    }
  }
  publishSocialState.textContent = socialPosted
    ? `✓ Posted${socialPosted.finishedAt ? ` ${new Date(socialPosted.finishedAt).toLocaleString("en-GB")}` : ""}.`
    : draftsReady
      ? `✓ Drafts ready${draftsEdited ? " (hand-edited)" : ""} - the button opens prefilled compose tabs.`
      : drafted === true || socialDraftsGeneratedThisSession
        ? "⚠ The episode material changed since the drafts were made - regenerate them."
        : drafted === false
          ? `⚠ Drafting failed during the run${socialDraftWarning ? ` (${socialDraftWarning})` : ""} - generate the drafts now.`
          : generated
            ? "Not drafted yet - generate the drafts now."
            : "Drafts are made during generation - run the process first.";
  markDone(publishSocialState, Boolean(socialPosted) || draftsReady);
  // One button at a time: generate until the drafts exist, then the compose
  // opener (posting is always a manual act, so that one never disappears - once
  // posted it parks as a secondary re-open).
  socialPostsButton.style.display =
    generated && (socialPosted || draftsReady) ? "inline-block" : "none";
  socialPostsButton.className = socialPosted ? "secondary" : "";
  generateSocialPostsButton.style.display =
    generated && !socialPosted && !draftsReady ? "inline-block" : "none";

  const clipsSummary = formatPublishClipsState(data);
  publishClipsState.textContent = clipsSummary.text;
  markDone(publishClipsState, clipsSummary.done);
  const schedule = data.clipSchedule || [];
  // With the clips booked, there is nothing left to do over there.
  publishGotoClipsButton.className = schedule.length > 0 ? "secondary" : "";
}

// ---------- Social drafts editor ----------
// The tab shows the effective drafts - hand edits when saved, the AI draft
// otherwise - and saves edits as they are typed, like the review overrides. The
// compose buttons read the same server-side merge, so what is shown here is
// exactly what gets posted.

const socialTabNote = document.getElementById("social-tab-note");
const socialEditor = document.getElementById("social-editor");
const socialGenerateButton = document.getElementById("social-generate-button");
const socialBlueskyText = document.getElementById("social-bluesky-text");
const socialBlueskyCount = document.getElementById("social-bluesky-count");
const socialTumblrTitle = document.getElementById("social-tumblr-title");
const socialTumblrBody = document.getElementById("social-tumblr-body");
const socialResetButton = document.getElementById("social-reset-button");

let socialEditsSaveTimer = null;
// Which episode's drafts the editor holds; re-entering the tab for the same
// episode must not stomp what is on screen.
let socialTabLoadedFor = "";

function socialRequestPayload() {
  return {
    mp3Path: buildDiscoverPayload().mp3Path,
    discoveryData: currentDiscoveryData.discoveryData,
  };
}

function updateSocialBlueskyCount() {
  const length = socialBlueskyText.value.trim().length;
  socialBlueskyCount.textContent = `${length}/300`;
  socialBlueskyCount.style.color = length > 300 ? "#f87171" : "#94a3b8";
}

function scheduleSocialEditsSave() {
  if (!currentDiscoveryData?.discoveryData) {
    return;
  }
  clearTimeout(socialEditsSaveTimer);
  socialEditsSaveTimer = setTimeout(async () => {
    try {
      await fetch("/api/social-edits", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...socialRequestPayload(),
          edits: {
            bluesky: socialBlueskyText.value,
            tumblrTitle: socialTumblrTitle.value,
            tumblrBody: socialTumblrBody.value,
          },
        }),
      });
      socialResetButton.style.display = "inline-block";
      socialTabNote.textContent =
        "Edited by hand - posting uses exactly this text.";
      renderPublishChecklist();
    } catch {
      // Retried by the next edit.
    }
  }, 1200);
}

for (const field of [socialBlueskyText, socialTumblrTitle, socialTumblrBody]) {
  field.addEventListener("input", () => {
    updateSocialBlueskyCount();
    scheduleSocialEditsSave();
  });
}

async function loadSocialDrafts() {
  const response = await fetch("/api/social-posts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(socialRequestPayload()),
  });
  const body = await response.json();
  if (!response.ok || !body.success) {
    throw new Error(body.error || "Social posts request failed");
  }
  socialBlueskyText.value = String(body.bluesky || "").trim();
  socialTumblrTitle.value = body.tumblrParts?.title || "";
  socialTumblrBody.value = body.tumblrParts?.body || "";
  updateSocialBlueskyCount();
  socialResetButton.style.display = body.edited ? "inline-block" : "none";
  socialTabNote.textContent = body.edited
    ? "Edited by hand - posting uses exactly this text."
    : "The AI draft - edits save as you type and become what gets posted.";
  socialEditor.style.display = "block";
  socialGenerateButton.style.display = "none";
}

async function renderSocialTab() {
  const episodeDir = currentEpisodeDir;
  if (!episodeDir || !currentDiscoveryData?.discoveryData) {
    socialTabNote.textContent = "Load an episode to see its drafts.";
    socialEditor.style.display = "none";
    socialGenerateButton.style.display = "none";
    return;
  }
  if (
    socialTabLoadedFor === episodeDir &&
    socialEditor.style.display === "block"
  ) {
    return;
  }

  socialTabNote.textContent = "Checking the drafts...";
  socialEditor.style.display = "none";
  socialGenerateButton.style.display = "none";
  try {
    // Probe first: just opening the tab must never spend LLM quota.
    const probeResponse = await fetch("/api/social-posts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...socialRequestPayload(), probe: true }),
    });
    const probeBody = await probeResponse.json();
    if (episodeDir !== currentEpisodeDir) {
      return;
    }
    if (!probeResponse.ok || !probeBody.success) {
      throw new Error(probeBody.error || "Probe failed");
    }
    if (!probeBody.cached) {
      socialTabNote.textContent =
        "No drafts yet - they are made during generation, or generate them now.";
      socialGenerateButton.style.display = "inline-block";
      return;
    }
    await loadSocialDrafts();
    if (episodeDir !== currentEpisodeDir) {
      return;
    }
    socialTabLoadedFor = episodeDir;
  } catch (error) {
    socialTabNote.textContent = `Could not load the drafts: ${error.message}`;
  }
}

function refreshActiveSocialTab(episodeDir) {
  if (
    episodeDir !== currentEpisodeDir ||
    tabPanels.social.style.display !== "block"
  ) {
    return;
  }
  return renderSocialTab();
}

socialGenerateButton.addEventListener("click", async () => {
  if (!currentDiscoveryData?.discoveryData) {
    addStatus("Run discovery first.");
    return;
  }
  socialGenerateButton.disabled = true;
  const stopSpinner = startStatusSpinner("Drafting social posts...");
  try {
    await loadSocialDrafts();
    socialTabLoadedFor = currentEpisodeDir;
    socialDraftsGeneratedThisSession = true;
    setSocialDraftsFailed(false);
    stopSpinner("✓ Social drafts generated");
    renderPublishChecklist();
  } catch (error) {
    stopSpinner();
    addStatus(`❌ Social post drafting failed: ${error.message}`);
    socialGenerateButton.style.display = "inline-block";
  } finally {
    socialGenerateButton.disabled = false;
  }
});

socialResetButton.addEventListener("click", async () => {
  if (!currentDiscoveryData?.discoveryData) {
    return;
  }
  // A save already in flight (or pending) would resurrect the edits.
  clearTimeout(socialEditsSaveTimer);
  socialResetButton.disabled = true;
  try {
    const response = await fetch("/api/social-edits", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...socialRequestPayload(), edits: null }),
    });
    const body = await response.json();
    if (!response.ok || !body.success) {
      throw new Error(body.error || "Reset failed");
    }
    addStatus("✓ Social drafts reset to the AI draft");
    socialTabLoadedFor = "";
    await renderSocialTab();
    renderPublishChecklist();
  } catch (error) {
    addStatus(`❌ Resetting the social drafts failed: ${error.message}`);
  } finally {
    socialResetButton.disabled = false;
  }
});

// The run's AI analysis (transcript check + clip picks) finishes in the background;
// this poller watches the job and puts its results on screen when they land.
let activeAiAnalysisPoll = null;

async function pollAiAnalysis(episodeDir) {
  let lineId = findStatusLineId("AI analysis");
  if (lineId === null) {
    lineId = addStatus("🧠 AI analysis running in the background...");
  }

  let missingPolls = 0;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 5000));

    try {
      const data = await fetchEpisodeState(episodeDir);
      const job = data.exists ? data.jobs?.aiAnalysis : null;
      if (!job || !job.status) {
        missingPolls += 1;
        if (missingPolls >= 3) {
          setStatusLine(
            lineId,
            "ℹ The tracked AI analysis is no longer available; cleared stale tracking.",
          );
          return;
        }
        continue;
      }
      missingPolls = 0;

      if (job.status === "running" || job.status === "waiting") {
        if (!currentEpisodeDir || episodeDir === currentEpisodeDir) {
          setAiAnalysisProgressUi(true, job);
        }
        setStatusLine(
          lineId,
          `🧠 AI analysis running in the background... (${
            job.note ||
            (job.stage === "social-posts"
              ? "drafting social posts"
              : job.stage === "clip-selection"
                ? "picking clips"
                : "checking the transcript")
          })`,
        );
        continue;
      }

      if (job.status === "completed") {
        // The full state rides in the same response: findings and suggestions go
        // straight on screen, exactly as a discovery restore would place them.
        currentTranscriptFindings = (
          data.transcriptReview?.findings || []
        ).filter(
          (finding) =>
            finding.confidence !== "high" &&
            !dismissedTranscriptQuotes.has(finding.quote),
        );
        renderTranscriptFixSection();
        clipApprovalState = [];
        renderClipSuggestions(data.clipSuggestions || []);
        // A run whose LLM steps never succeeded is not a success, whatever the job's
        // terminal status says.
        const counts = `${job.findings ?? 0} transcript finding(s), ${job.fixesApplied ?? 0} fix(es) applied, ${job.clipCount ?? 0} clip suggestion(s) (${job.clipSource || "heuristic"})${
          job.socialDrafted === undefined
            ? ""
            : job.socialDrafted
              ? ", social posts drafted"
              : ", social posts NOT drafted"
        }`;
        setStatusLine(
          lineId,
          job.reviewError || job.clipWarning || job.socialWarning
            ? `⚠ AI analysis finished with problems - ${counts}`
            : `✓ AI analysis complete - ${counts}`,
        );
        if (job.reviewError) {
          addStatus(`⚠ Transcript check failed: ${job.reviewError}`);
        }
        if (job.clipWarning) {
          addStatus(`⚠ AI clip selection: ${job.clipWarning}`);
        }
        if (job.socialWarning) {
          addStatus(
            `⚠ Social post drafting: ${job.socialWarning} - the Social Posts button will retry when clicked`,
          );
        }
        setSocialDraftsFailed(job.socialDrafted === false);
        refreshActiveSocialTab(episodeDir);
        renderPublishChecklist();
        if (currentTranscriptFindings.length > 0) {
          addStatus(
            `⚠ ${currentTranscriptFindings.length} medium-confidence transcript suggestion(s) - review below`,
          );
        }
        return;
      }

      setStatusLine(
        lineId,
        `❌ AI analysis ${job.status}: ${job.error || "unknown error"} - Re-run Transcript Check and Suggest More Clips cover the same ground`,
      );
      return;
    } catch {
      // keep polling
    }
  }
}

function startAiAnalysisPolling(episodeDir, { initialJob = null } = {}) {
  const normalizedEpisodeDir = String(episodeDir || "").trim();
  if (!normalizedEpisodeDir) {
    return;
  }
  if (activeAiAnalysisPoll?.episodeDir === normalizedEpisodeDir) {
    return;
  }
  if (!currentEpisodeDir || currentEpisodeDir === normalizedEpisodeDir) {
    setAiAnalysisProgressUi(true, initialJob);
  }
  const promise = pollAiAnalysis(normalizedEpisodeDir).finally(() => {
    if (activeAiAnalysisPoll?.episodeDir === normalizedEpisodeDir) {
      activeAiAnalysisPoll = null;
    }
    if (!currentEpisodeDir || currentEpisodeDir === normalizedEpisodeDir) {
      setAiAnalysisProgressUi(false);
    }
  });
  activeAiAnalysisPoll = { episodeDir: normalizedEpisodeDir, promise };
}

function resumeAiAnalysisPollingFromDiscover(discovered) {
  const job = discovered?.jobs?.aiAnalysis;
  if (!job || !["waiting", "running"].includes(job.status)) {
    return;
  }
  const episodeDir = String(discovered.episodeDir || "").trim();
  if (episodeDir) {
    startAiAnalysisPolling(episodeDir, { initialJob: job });
  }
}

function startVideoStatusPolling(
  episodeDir,
  { startMessage = "", initialMp4 = null, onComplete = null } = {},
) {
  const normalizedEpisodeDir = String(episodeDir || "").trim();
  if (!normalizedEpisodeDir) {
    return Promise.resolve({ status: "pending" });
  }

  if (
    activeVideoStatusPoll &&
    activeVideoStatusPoll.episodeDir === normalizedEpisodeDir
  ) {
    if (typeof onComplete === "function") {
      activeVideoStatusPoll.promise.then(onComplete);
    }
    return activeVideoStatusPoll.promise;
  }

  activeVideoEpisodeDir = normalizedEpisodeDir;
  setVideoRenderUiState(true);
  if (!currentEpisodeDir || currentEpisodeDir === normalizedEpisodeDir) {
    setVideoRenderProgressUi(true, initialMp4);
  }
  if (startMessage) {
    addStatus(startMessage);
  }

  const pollPromise = pollVideoStatus(normalizedEpisodeDir).finally(() => {
    if (
      activeVideoStatusPoll &&
      activeVideoStatusPoll.episodeDir === normalizedEpisodeDir
    ) {
      activeVideoStatusPoll = null;
    }
    if (activeVideoEpisodeDir === normalizedEpisodeDir) {
      activeVideoEpisodeDir = null;
    }
  });

  activeVideoStatusPoll = {
    episodeDir: normalizedEpisodeDir,
    promise: pollPromise,
  };

  if (typeof onComplete === "function") {
    pollPromise.then(onComplete);
  }

  return pollPromise;
}

restartProcessButton.addEventListener("click", async () => {
  if (isVideoRenderInProgress) {
    addStatus(
      "MP4 render is currently in progress. Wait for completion before restarting.",
    );
    return;
  }
  // A restart mid-clip-generation would clear the UI while the server keeps rendering,
  // orphaning a run that can no longer be watched or cancelled from here.
  if (isGeneratingClips || activeClipEpisodeDir) {
    addStatus(
      "Clip generation is in progress. Cancel it or wait for it to finish before restarting.",
    );
    return;
  }

  const confirmed = window.confirm(
    "Clear and restart process? This resets the episode's processing state: run status, suggestions, applied-fix memory, saved links and temporary overrides. Generated media files are not deleted.",
  );
  if (!confirmed) {
    addStatus("Clear & Restart cancelled.");
    return;
  }

  // The server-side half: discovery restores completed-run state, suggestions, links
  // and fix memory from the episode's status file and report, so those must go too or
  // the restart resurrects everything.
  if (currentDiscoveryData?.discoveryData) {
    try {
      const response = await fetch("/api/clear-episode-state", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          mp3Path: buildDiscoverPayload().mp3Path,
          discoveryData: currentDiscoveryData.discoveryData,
        }),
      });
      const body = await response.json();
      if (!response.ok || !body.success) {
        throw new Error(body.error || "Clear request failed");
      }
    } catch (error) {
      addStatus(`❌ Could not clear episode state: ${error.message}`);
      return;
    }
  }

  currentRunResult = null;
  currentClipSuggestions = [];
  clipApprovalState = [];
  chapterImageOverrides = {};
  currentTranscriptFindings = [];
  mediumFixAccepted = {};
  dismissedTranscriptQuotes = new Set();
  shownotesLinks = [];
  isEpisodeGenerated = false;
  currentMp3Upload = null;
  titleSuggestionsPromise = null;
  lastSuggestedTitles = [];
  titleSuggestionsManualOpen = false;
  titleSuggestionsSection.style.display = "none";
  setClipGenerationProgressUi(false);
  setVideoRenderProgressUi(false);
  setAiAnalysisProgressUi(false);
  bufferBookedDatesCache = new Set();
  updateClipsTabSummary();
  setProcessActionsVisibility();
  renderTranscriptFixSection();
  persistActiveVideoEpisodeDir("");
  persistActiveClipEpisodeDir("");
  resetStatus();
  addStatus("↺ Process state cleared. Re-running discovery...");
  await runDiscovery();
});

rerenderMp4Button.addEventListener("click", async () => {
  if (isVideoRenderInProgress) {
    addStatus("MP4 render is already in progress.");
    return;
  }

  const discoverySnapshot = getDiscoverySnapshot();
  const formData = new FormData(form);
  const mp3Path = String(formData.get("mp3Path") || "").trim();

  if (!discoverySnapshot || !mp3Path) {
    addStatus("❌ Missing discovery or MP3 data. Run discovery first.");
    return;
  }

  rerenderMp4Button.disabled = true;
  try {
    const response = await fetch("/api/rerender-mp4", {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        mp3Path,
        discoveryData: currentDiscoveryData.discoveryData,
      }),
    });
    const body = await response.json();
    if (!response.ok || !body.success || !body.episodeDir) {
      throw new Error(body.error || "Failed to start MP4 re-render");
    }

    clearClipSuggestionReviewPanel();
    startVideoStatusPolling(body.episodeDir, {
      startMessage: "⏳ MP4 re-render started...",
    });
  } catch (error) {
    addStatus(`❌ Failed to start MP4 re-render: ${error.message}`);
  } finally {
    if (!isVideoRenderInProgress) {
      rerenderMp4Button.disabled = false;
    }
  }
});

moreClipSuggestionsButton.addEventListener("click", async () => {
  if (!currentDiscoveryData?.discoveryData) {
    addStatus("Run discovery first.");
    return;
  }
  // Appending re-renders every card, which would destroy open editors' unsaved edits.
  const unsavedEdits = [...clipEditorDirtyChecks].reduce(
    (sum, check) => sum + check(),
    0,
  );
  if (unsavedEdits > 0) {
    addStatus(
      `⚠ ${unsavedEdits} unsaved transcript edit(s) - press "Save Transcript Edits" on the open card(s) first.`,
    );
    return;
  }

  moreClipSuggestionsButton.disabled = true;
  const stopSpinner = startStatusSpinner("Asking the AI for more clips...");
  try {
    const response = await fetch("/api/clip-suggestions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        mp3Path: buildDiscoverPayload().mp3Path,
        discoveryData: currentDiscoveryData.discoveryData,
        existingClipSuggestions: currentClipSuggestions,
      }),
    });
    const result = await response.json();
    if (!response.ok || !result.success) {
      throw new Error(result.error || "Failed to get more clip suggestions");
    }

    if (!result.added) {
      stopSpinner("ℹ No new distinct moments found beyond the existing clips");
      return;
    }
    if (result.replaced) {
      // The old set was pure heuristics (a quota-outage fallback); the AI's picks
      // replace it wholesale, so old approvals would point at the wrong cards.
      stopSpinner(
        `✓ ${result.added} AI clip suggestion(s) replaced the heuristic set`,
      );
      clipApprovalState = [];
    } else {
      stopSpinner(`✓ ${result.added} new clip suggestion(s) added`);
      // Existing approvals keep their positions; the new clips arrive undecided.
    }
    renderClipSuggestions(result.clipSuggestions || currentClipSuggestions);
    scheduleClipCurationSave();
  } catch (error) {
    stopSpinner();
    addStatus(`❌ More suggestions failed: ${error.message}`);
  } finally {
    moreClipSuggestionsButton.disabled = false;
  }
});

// "Find this moment": the description is only a locator; title and caption come from
// the model as for any other clip. Results join the list as undecided cards.
async function findClipMoment() {
  const description = findClipInput.value.trim();
  if (!description) {
    addStatus("Describe the moment you want to find first.");
    findClipInput.focus();
    return;
  }
  if (!currentDiscoveryData?.discoveryData) {
    addStatus("Run discovery first.");
    return;
  }
  const unsavedEdits = [...clipEditorDirtyChecks].reduce(
    (sum, check) => sum + check(),
    0,
  );
  if (unsavedEdits > 0) {
    addStatus(
      `⚠ ${unsavedEdits} unsaved transcript edit(s) - press "Save Transcript Edits" on the open card(s) first.`,
    );
    return;
  }

  findClipButton.disabled = true;
  findClipInput.disabled = true;
  const stopSpinner = startStatusSpinner(
    `🔍 Finding "${description}"`,
    " (quota retries can take a few minutes)",
  );
  try {
    const response = await fetch("/api/find-clip", {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        mp3Path: buildDiscoverPayload().mp3Path,
        discoveryData: currentDiscoveryData.discoveryData,
        description,
        existingClipSuggestions: currentClipSuggestions,
      }),
    });
    const result = await response.json();
    if (!response.ok || !result.success) {
      throw new Error(result.error || "Find moment request failed");
    }
    if (!result.added) {
      stopSpinner(`ℹ Nothing in the transcript matched "${description}"`);
      return;
    }
    stopSpinner(`✓ ${result.added} clip(s) found for "${description}"`);
    renderClipSuggestions(result.clipSuggestions || currentClipSuggestions);
    scheduleClipCurationSave();
    findClipInput.value = "";
  } catch (error) {
    stopSpinner(`❌ Find moment failed: ${error.message}`);
  } finally {
    findClipButton.disabled = false;
    findClipInput.disabled = false;
  }
}

findClipButton.addEventListener("click", findClipMoment);
findClipInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    findClipMoment();
  }
});

async function executeClipGenerationRequest(request) {
  if (!request || isGeneratingClips) {
    return;
  }

  const suggestions = Array.isArray(request.clipSuggestions)
    ? request.clipSuggestions
    : [];
  if (!suggestions.length) {
    addStatus("No approved clip suggestions to generate.");
    return;
  }

  isGeneratingClips = true;
  setClipGenerationProgressUi(true, {
    status: isVideoRenderInProgress ? "waiting" : "running",
    total: suggestions.length,
    current: 0,
    remaining: suggestions.length,
    percent: 0,
  });

  try {
    const response = await fetch("/api/generate-clip-videos", {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        ...request,
        discoveryData: currentDiscoveryData?.discoveryData,
      }),
    });

    const body = await response.json();
    if (!response.ok || !body.success || !body.episodeDir) {
      throw new Error(body.error || "Failed to queue clip generation");
    }

    startClipStatusPolling(body.episodeDir, {
      startMessage: "⏳ Clip generation queued on server...",
      initialClip: {
        status: isVideoRenderInProgress ? "waiting" : "running",
        total: suggestions.length,
        current: 0,
        remaining: suggestions.length,
        percent: 0,
      },
    });
    renderPublishChecklist();
  } catch (error) {
    addStatus(`❌ Clip generation failed: ${error.message}`);
    isGeneratingClips = false;
    setClipGenerationProgressUi(false);
    renderClipSuggestions(currentClipSuggestions);
  }
}

// Both buttons hit the same endpoint against the episode's written transcripts, but
// each does exactly what its label says: apply sends only the ticked
// medium-confidence fixes; recheck re-runs the AI review of the current file contents
// (auto-applying high-confidence findings) and leaves the ticks for the apply button.
async function postTranscriptReview({ recheck }) {
  if (!currentDiscoveryData?.discoveryData) {
    addStatus("Run discovery first.");
    return;
  }
  const ticked = recheck ? [] : getTickedTranscriptFixes();
  if (!recheck && ticked.length === 0) {
    addStatus("No transcript fixes ticked.");
    return;
  }

  applyTranscriptFixesButton.disabled = true;
  recheckTranscriptButton.disabled = true;
  const stopSpinner = startStatusSpinner(
    recheck
      ? "Re-running AI transcript check..."
      : "Applying ticked transcript fixes...",
  );

  try {
    const response = await fetch("/api/transcript-review", {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        mp3Path: buildDiscoverPayload().mp3Path,
        discoveryData: currentDiscoveryData.discoveryData,
        recheck,
        transcriptFixes: ticked,
      }),
    });
    const body = await response.json();
    if (!response.ok || !body.success) {
      throw new Error(body.error || "Transcript review request failed");
    }

    stopSpinner(
      recheck ? "✓ AI transcript check finished" : "✓ Ticked fixes applied",
    );

    const appliedQuotes = body.fixes?.appliedQuotes || [];
    if (body.review) {
      currentTranscriptFindings = (body.review.findings || []).filter(
        (finding) =>
          finding.confidence !== "high" &&
          !appliedQuotes.includes(finding.quote) &&
          !dismissedTranscriptQuotes.has(finding.quote),
      );
      if ((body.review.findings || []).length === 0) {
        addStatus("✓ AI transcript check: no likely mistranscriptions found");
      }
    } else {
      currentTranscriptFindings = currentTranscriptFindings.filter(
        (finding) => !appliedQuotes.includes(finding.quote),
      );
    }

    renderTranscriptFixResult(body.fixes);
    if (currentTranscriptFindings.length > 0) {
      addStatus(
        `⚠ ${currentTranscriptFindings.length} medium-confidence suggestion(s) need review below`,
      );
    }
    renderTranscriptFixSection();
  } catch (error) {
    stopSpinner();
    addStatus(`❌ Transcript review failed: ${error.message}`);
  } finally {
    applyTranscriptFixesButton.disabled = false;
    recheckTranscriptButton.disabled = false;
  }
}

// The button doubles as the standing alert: a run whose social drafts failed marks
// it, so the failure is still visible days later when it is time to post.
function setSocialDraftsFailed(failed) {
  socialPostsButton.textContent = failed ? "Social Posts ⚠" : "Social Posts";
  socialPostsButton.title = failed
    ? "The background drafts failed - clicking will generate them fresh, which can take a while"
    : "";
}

// Straight to Studio's Podcasts page when the channel id is configured; podcast
// playlists cannot be created through the API, so the person does this part.
let youtubeChannelIdPromise = null;
createPlaylistButton.addEventListener("click", async () => {
  if (!youtubeChannelIdPromise) {
    youtubeChannelIdPromise = fetch("/api/youtube-channel")
      .then((response) => response.json())
      .then((body) => body.channelId || null)
      .catch(() => null);
  }
  const channelId = await youtubeChannelIdPromise;
  window.open(
    channelId
      ? `https://studio.youtube.com/channel/${channelId}/podcasts`
      : "https://studio.youtube.com/",
  );
});

// The same endpoint as Upload to YouTube: for an already-uploaded episode it skips
// the upload and just ensures the season playlist membership, recording the
// outcome - which is exactly the repair this button exists for.
addToPlaylistButton.addEventListener("click", async () => {
  if (!currentDiscoveryData?.discoveryData) {
    addStatus("Run discovery first.");
    return;
  }
  addToPlaylistButton.disabled = true;
  const stopSpinner = startStatusSpinner(
    "Adding the episode to its season playlist...",
  );
  try {
    const body = await postWithProgress(
      "/api/upload-youtube",
      {
        mp3Path: buildDiscoverPayload().mp3Path,
        discoveryData: currentDiscoveryData.discoveryData,
      },
      (message) => addStatus(`• ${message}`),
    );
    if (body.type === "error" || !body.success) {
      throw new Error(body.error || "Request failed");
    }
    if (body.playlist) {
      stopSpinner(
        body.playlist.status === "added"
          ? `✓ Added to the "${body.playlist.title}" playlist`
          : `✓ Already in the "${body.playlist.title}" playlist`,
      );
    } else if (body.playlistWarning) {
      stopSpinner(`⚠ ${body.playlistWarning}`);
      if (body.authUrl) {
        window.open(body.authUrl, "_blank");
      }
    } else {
      stopSpinner("ℹ No playlist outcome reported");
    }
  } catch (error) {
    stopSpinner();
    addStatus(`❌ Season playlist: ${error.message}`);
  } finally {
    addToPlaylistButton.disabled = false;
    renderPublishChecklist();
  }
});

youtubeStudioButton.addEventListener("click", () => {
  const videoId = youtubeStudioButton.dataset.videoId;
  if (videoId) {
    window.open(`https://studio.youtube.com/video/${videoId}/edit`);
  }
});

// Drafting without posting: warms the same cache the Social Posts button reads, so
// a failed background draft can be repaired ahead of posting day without compose
// tabs popping up.
generateSocialPostsButton.addEventListener("click", async () => {
  if (!currentDiscoveryData?.discoveryData) {
    addStatus("Run discovery first.");
    return;
  }
  generateSocialPostsButton.disabled = true;
  const stopSpinner = startStatusSpinner("Drafting social posts...");
  try {
    const response = await fetch("/api/social-posts", {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        mp3Path: buildDiscoverPayload().mp3Path,
        discoveryData: currentDiscoveryData.discoveryData,
      }),
    });
    const body = await response.json();
    if (!response.ok || !body.success) {
      throw new Error(body.error || "Social posts request failed");
    }
    socialDraftsGeneratedThisSession = true;
    setSocialDraftsFailed(false);
    stopSpinner(
      `✓ Social drafts generated (${body.blueskyLength}/300 chars) - the Social Posts button is ready`,
    );
  } catch (error) {
    stopSpinner();
    addStatus(`❌ Social post drafting failed: ${error.message}`);
  } finally {
    generateSocialPostsButton.disabled = false;
    renderPublishChecklist();
  }
});

socialPostsButton.addEventListener("click", async () => {
  if (!currentDiscoveryData?.discoveryData) {
    addStatus("Run discovery first.");
    return;
  }

  socialPostsButton.disabled = true;
  // In the desktop app window.open routes straight to the system browser (no popup
  // blocking, and no way to retarget a placeholder). In a plain browser the blank
  // windows must open synchronously inside the click, before any await, or popup
  // blocking eats them; they get their real compose URLs once the drafts arrive.
  const opensInSystemBrowser = navigator.userAgent.includes("Electron");
  const blueskyWindow = opensInSystemBrowser
    ? null
    : window.open("about:blank");
  const tumblrWindow = opensInSystemBrowser ? null : window.open("about:blank");
  const closePlaceholders = () => {
    blueskyWindow?.close();
    tumblrWindow?.close();
  };
  try {
    const response = await fetch("/api/social-posts", {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        mp3Path: buildDiscoverPayload().mp3Path,
        discoveryData: currentDiscoveryData.discoveryData,
        posted: true,
      }),
    });
    const body = await response.json();
    if (!response.ok || !body.success) {
      throw new Error(body.error || "Social posts request failed");
    }

    const blueskyIntent = `https://bsky.app/intent/compose?text=${encodeURIComponent(body.bluesky.trim())}`;
    // A link post: the episode URL becomes the link card, the paragraphs its caption.
    // (The text posttype's content parameter is ignored by the share tool.)
    const tumblrIntent = body.tumblrParts
      ? `https://www.tumblr.com/widgets/share/tool?${new URLSearchParams({
          posttype: "link",
          canonicalUrl: body.tumblrParts.url,
          content: body.tumblrParts.url,
          title: body.tumblrParts.title,
          caption: body.tumblrParts.body,
          tags: (body.tumblrParts.tags || []).join(","),
        }).toString()}`
      : null;

    if (opensInSystemBrowser) {
      window.open(blueskyIntent);
      if (tumblrIntent) {
        window.open(tumblrIntent);
      }
    } else {
      if (blueskyWindow) {
        blueskyWindow.location = blueskyIntent;
      }
      if (tumblrWindow && tumblrIntent) {
        tumblrWindow.location = tumblrIntent;
      } else {
        tumblrWindow?.close();
      }
    }

    let copied = false;
    try {
      await navigator.clipboard.writeText(body.bluesky.trim());
      copied = true;
    } catch {
      // Clipboard access can be denied; the compose windows carry the text anyway.
    }
    addStatus(
      `✓ Social drafts opened in Bluesky and Tumblr compose tabs (${body.blueskyLength}/300 chars)${copied ? " - Bluesky text also on the clipboard" : ""}`,
    );
    setSocialDraftsFailed(false);
    socialDraftsGeneratedThisSession = true;
    renderPublishChecklist();
    if (!opensInSystemBrowser && (!blueskyWindow || !tumblrWindow)) {
      addStatus(
        "⚠ A popup was blocked - allow popups for this app to get both compose tabs.",
      );
    }
    if (body.blueskyOverLimit) {
      addStatus(
        "⚠ The Bluesky post is over the 300-character limit - trim it before posting.",
      );
    }
  } catch (error) {
    closePlaceholders();
    addStatus(`❌ Social posts failed: ${error.message}`);
  } finally {
    socialPostsButton.disabled = false;
  }
});

uploadMp3Button.addEventListener("click", async () => {
  if (!currentDiscoveryData?.discoveryData) {
    addStatus("Run discovery first.");
    return;
  }

  uploadMp3Button.disabled = true;
  const stopSpinner = startStatusSpinner(
    "Uploading MP3 to DigitalOcean Spaces...",
  );
  try {
    const body = await postWithProgress(
      "/api/upload-mp3",
      {
        mp3Path: buildDiscoverPayload().mp3Path,
        discoveryData: currentDiscoveryData.discoveryData,
      },
      (message) => addStatus(`• ${message}`),
    );
    if (body.type === "error" || !body.success) {
      throw new Error(body.error || "Upload failed");
    }

    const sizeMb = body.size
      ? ` (${(body.size / (1024 * 1024)).toFixed(1)} MB)`
      : "";
    const aclNote = body.acl === "public-read" ? "public" : "private";
    currentMp3Upload = { acl: body.acl || "private" };
    if (body.alreadyUploaded) {
      stopSpinner("ℹ MP3 unchanged since its last upload - nothing to do");
      addStatus(`ℹ Staged (${aclNote}) at ${body.url}${sizeMb}`);
      return;
    }
    stopSpinner("✓ MP3 uploaded (private)");
    addStatus(
      `✓ Staged at ${body.url}${sizeMb} - use "Make MP3 Public" at release time`,
    );
  } catch (error) {
    stopSpinner();
    addStatus(`❌ MP3 upload failed: ${error.message}`);
  } finally {
    setProcessActionsVisibility();
    renderPublishChecklist();
  }
});

publishMp3Button.addEventListener("click", async () => {
  if (!currentDiscoveryData?.discoveryData) {
    addStatus("Run discovery first.");
    return;
  }

  publishMp3Button.disabled = true;
  const stopSpinner = startStatusSpinner("Making the MP3 public...");
  try {
    const response = await fetch("/api/publish-mp3", {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        mp3Path: buildDiscoverPayload().mp3Path,
        discoveryData: currentDiscoveryData.discoveryData,
      }),
    });
    const body = await response.json();
    if (!response.ok || !body.success) {
      throw new Error(body.error || "Publish request failed");
    }

    currentMp3Upload = { ...(currentMp3Upload || {}), acl: "public-read" };
    if (body.alreadyPublic) {
      stopSpinner("ℹ MP3 is already public");
      return;
    }
    stopSpinner("✓ MP3 is now public");
    addStatus(`✓ Live at ${body.url}`);
  } catch (error) {
    stopSpinner();
    addStatus(`❌ Making the MP3 public failed: ${error.message}`);
  } finally {
    setProcessActionsVisibility();
    renderPublishChecklist();
  }
});

uploadYoutubeButton.addEventListener("click", async () => {
  if (!currentDiscoveryData?.discoveryData) {
    addStatus("Run discovery first.");
    return;
  }

  uploadYoutubeButton.disabled = true;
  const stopSpinner = startStatusSpinner("Uploading MP4 to YouTube...");
  try {
    const body = await postWithProgress(
      "/api/upload-youtube",
      {
        mp3Path: buildDiscoverPayload().mp3Path,
        discoveryData: currentDiscoveryData.discoveryData,
      },
      (message) => addStatus(`• ${message}`),
    );
    if (body.type === "error" || !body.success) {
      throw new Error(body.error || "Upload failed");
    }

    if (body.needsAuth) {
      stopSpinner("🔑 YouTube needs a one-time authorization");
      if (body.warning) {
        addStatus(`⚠ ${body.warning}`);
      }
      addStatus(
        "🔑 A Google sign-in tab is opening - authorize, then press Upload to YouTube again.",
      );
      window.open(body.authUrl, "_blank");
      return;
    }
    const reportPlaylistOutcome = () => {
      if (body.playlist) {
        addStatus(
          body.playlist.status === "added"
            ? `✓ Added to the "${body.playlist.title}" playlist`
            : `✓ Already in the "${body.playlist.title}" playlist`,
        );
      }
      if (body.playlistWarning) {
        addStatus(`⚠ ${body.playlistWarning}`);
        if (body.authUrl) {
          window.open(body.authUrl, "_blank");
        }
      }
    };
    if (body.alreadyUploaded) {
      stopSpinner("ℹ Episode already uploaded to YouTube");
      addStatus(`ℹ ${body.url}`);
      if (body.warning) {
        addStatus(`⚠ ${body.warning}`);
      }
      reportPlaylistOutcome();
      return;
    }
    stopSpinner(`✓ Uploaded to YouTube as "${body.title}"`);
    addStatus(
      body.scheduled
        ? `✓ ${body.url} - scheduled to go public ${new Date(body.publishAt).toLocaleString()}`
        : `✓ ${body.url} - public now (the publish date has passed)`,
    );
    reportPlaylistOutcome();
  } catch (error) {
    stopSpinner();
    addStatus(`❌ YouTube upload failed: ${error.message}`);
  } finally {
    setProcessActionsVisibility();
    renderPublishChecklist();
  }
});

cancelClipsButton.addEventListener("click", async () => {
  if (!activeClipEpisodeDir) {
    addStatus("No clip generation in progress.");
    return;
  }

  cancelClipsButton.disabled = true;
  try {
    const response = await fetch("/api/cancel-clip-generation", {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({ episodeDir: activeClipEpisodeDir }),
    });
    const body = await response.json();
    if (!response.ok || !body.success) {
      // Clicking Cancel just as the run completes is a benign race, not a failure.
      if (/no clip generation in progress/i.test(body.error || "")) {
        addStatus("ℹ Clip generation already finished; nothing to cancel.");
        return;
      }
      throw new Error(body.error || "Cancel request failed");
    }
    // The poller reports the actual "cancelled" state once the server has killed
    // ffmpeg and written it; this line just acknowledges the click immediately.
    clipGenerationProgressText.textContent = "⏹ Cancelling clip generation...";
    addStatus("⏹ Cancelling clip generation...");
  } catch (error) {
    cancelClipsButton.disabled = false;
    addStatus(`❌ Cancel failed: ${error.message}`);
  }
});

applyTranscriptFixesButton.addEventListener("click", () => {
  postTranscriptReview({ recheck: false });
});

recheckTranscriptButton.addEventListener("click", () => {
  postTranscriptReview({ recheck: true });
});

approveButton.addEventListener("click", async () => {
  // The server refuses too; this just explains it without burning a request.
  if (approveBlockedByGit) {
    addStatus(`⚠ ${approveBlockedByGit}`);
    return;
  }
  approveButton.disabled = true;
  isRunRequestInFlight = true;
  setProcessActionsVisibility();
  setVideoRenderUiState(true);
  resetStatus();
  const runFormData = new FormData(form);
  const runPayload = {
    mp3Path: String(runFormData.get("mp3Path") || "").trim(),
    transcriptMdPath: String(runFormData.get("transcriptMdPath") || "").trim(),
    transcriptVttPath: String(
      runFormData.get("transcriptVttPath") || "",
    ).trim(),
    episodeTitle:
      String(runFormData.get("episodeTitle") || "").trim() || undefined,
    description:
      String(runFormData.get("description") || "").trim() || undefined,
    mainTopic: String(runFormData.get("mainTopic") || "").trim() || undefined,
    publishDate:
      String(runFormData.get("publishDate") || "").trim() || undefined,
    skipVideo: Boolean(skipVideoCheckbox && skipVideoCheckbox.checked),
  };

  let stopRunSpinner;
  stopRunSpinner = startStatusSpinner("Generating files and outputs...");
  previewSection.style.display = "none";

  try {
    if (
      !runPayload.mp3Path ||
      !runPayload.transcriptMdPath ||
      !runPayload.transcriptVttPath
    ) {
      throw new Error("Missing MP3/transcript paths for run");
    }

    // Always rediscover from disk before run so transcript edits are reflected.
    const freshDiscoveryBody = await postWithProgress(
      "/api/discover",
      {
        mp3Path: runPayload.mp3Path,
        transcriptMdPath: runPayload.transcriptMdPath,
        transcriptVttPath: runPayload.transcriptVttPath,
        episodeTitle: runPayload.episodeTitle,
        description: runPayload.description,
        mainTopic: runPayload.mainTopic,
        publishDate: runPayload.publishDate,
      },
      (msg) => addStatus(`• ${msg}`),
    );
    if (freshDiscoveryBody.type === "error" || !freshDiscoveryBody.success) {
      throw new Error(
        freshDiscoveryBody.error || "Failed to refresh discovery data",
      );
    }

    let discoveryData = freshDiscoveryBody.discoveryData;
    currentDiscoveryData = {
      discoveryData,
    };
    addStatus("✓ Refreshed discovery data from transcript and chapter files");

    if (discoveryData) {
      const parsed = JSON.parse(discoveryData);

      if (Object.keys(chapterImageOverrides).length > 0) {
        parsed.chapters = parsed.chapters.map((chapter, idx) => {
          const override = chapterImageOverrides[idx];
          if (!override) {
            return chapter;
          }
          return {
            ...chapter,
            imagePath: override.imagePath,
            imageSource: override.imageSource,
          };
        });
      }

      if (runPayload.episodeTitle) {
        parsed.episodeTitle = runPayload.episodeTitle;
      }
      if (runPayload.description) {
        parsed.description = runPayload.description;
      }
      if (runPayload.mainTopic) {
        parsed.mainTopic = runPayload.mainTopic;
      }
      if (runPayload.publishDate) {
        parsed.dateString = runPayload.publishDate;
      }

      discoveryData = JSON.stringify(parsed);
    }

    const result = await postWithProgress(
      "/api/run",
      {
        ...runPayload,
        discoveryData,
        shownotesLinks,
      },
      (msg) => addStatus(`• ${msg}`),
    );
    const runFailed = result.type === "error" || Boolean(result.error);
    stopRunSpinner(
      runFailed ? "❌ Generation failed" : "✓ Generation completed",
    );
    currentRunResult = result;
    // With the AI analysis running in the background, the run's own suggestions are
    // only heuristics; the analysis poller renders the real cards when they arrive.
    const aiAnalysisStarted = Boolean(result.aiAnalysis?.started);
    // The run's suggestions replace whatever set was on screen before, so approvals
    // must not carry over by index onto different clips.
    clipApprovalState = [];
    if (!aiAnalysisStarted) {
      renderClipSuggestions(result.clipSuggestions || []);
    } else {
      clearClipSuggestionReviewPanel();
    }
    activeVideoEpisodeDir = null;

    if (runFailed) {
      // The approve click set the in-progress state up front; without unwinding it
      // here every action button (restart included) stays disabled until a refresh.
      setVideoRenderUiState(false);
      addStatus(
        `❌ Error: ${result.error || `Request failed (${response.status})`}`,
      );
    } else {
      renderProfanityStatus(
        result.transcriptChecks,
        "Run",
        runPayload.transcriptMdPath,
      );
      renderTranscriptFixResult(result.transcriptFixes);
      if (!aiAnalysisStarted) {
        renderTranscriptReview(result.transcriptReview);
      }
      if (result.gitBranch) {
        const verb = result.gitBranch.created ? "Created" : "Checked out";
        addStatus(`✓ ${verb} branch: ${result.gitBranch.name}`);
      }
      addStatus("✓ Episode files written");
      isEpisodeGenerated = true;
      // The run creates (or retitles) the episode folder, and the state file lives in
      // it: everything keyed on the directory must follow, or the publish tab reads
      // the stale path and reports no generation until a manual refresh.
      const runEpisodeDir = String(
        result.episode?.outputDirectory || "",
      ).trim();
      if (runEpisodeDir) {
        currentEpisodeDir = runEpisodeDir;
      }
      setProcessActionsVisibility();
      renderPublishChecklist();
      renderTranscriptFixSection();
      if (result.mp3ChapterImages && result.mp3ChapterImages.completed) {
        addStatus(
          result.mp3ChapterImages.unchanged
            ? "✓ MP3 chapter images unchanged - embed skipped"
            : `✓ MP3 chapter images embedded (${result.mp3ChapterImages.chaptersEmbedded} chapters)`,
        );
      }
      if (aiAnalysisStarted && runEpisodeDir) {
        startAiAnalysisPolling(runEpisodeDir);
      }
      if (result.videoStatus && result.videoStatus.skipped) {
        persistActiveVideoEpisodeDir("");
        setVideoRenderUiState(false);
        if (result.videoStatus.unchanged) {
          // The existing MP4 still matches its inputs: this is a finished render,
          // not a missing one.
          setVideoRenderCompletedUiState(true);
          addStatus("✓ MP4 unchanged - existing render kept");
        } else {
          addStatus("✓ MP4 generation skipped");
        }
        // The earlier render happened while the video-in-progress state still hid the
        // section; with no render coming, show the cards now.
        renderClipSuggestions(currentClipSuggestions);
      } else if (result.videoStatus?.started && runEpisodeDir) {
        activeVideoEpisodeDir = runEpisodeDir;
        setVideoRenderUiState(true);
        startVideoStatusPolling(runEpisodeDir, {
          startMessage: "⏳ MP4 generation in progress... (0%)",
        });
      } else {
        setVideoRenderUiState(false);
      }
    }
  } catch (error) {
    setVideoRenderUiState(false);
    if (stopRunSpinner) {
      stopRunSpinner();
    }
    addStatus(`❌ Request failed: ${error.message}`);
  } finally {
    isRunRequestInFlight = false;
    setProcessActionsVisibility();
    renderClipSuggestions(currentClipSuggestions);
    if (!isVideoRenderInProgress) {
      approveButton.disabled = false;
    }
  }
});

generateClipVideosButton.addEventListener("click", async () => {
  // Checked before the panel is cleared below - executeClipGenerationRequest's own
  // guard returns silently, which would eat the suggestions with no feedback.
  if (isGeneratingClips) {
    addStatus("Clip generation is already in progress.");
    return;
  }

  // Unsaved cue edits would render with the old text; force a decision on them first.
  const unsavedEdits = [...clipEditorDirtyChecks].reduce(
    (sum, check) => sum + check(),
    0,
  );
  if (unsavedEdits > 0) {
    addStatus(
      `⚠ ${unsavedEdits} unsaved transcript edit(s) - press "Save Transcript Edits" on the open card(s) first.`,
    );
    return;
  }

  // Every clip needs an explicit decision: an untouched card is not a yes.
  const undecided = countUndecidedClipSuggestions();
  if (undecided > 0) {
    addStatus(
      `⚠ ${undecided} clip suggestion(s) still need an Approve or Deny decision.`,
    );
    return;
  }

  const approvedSuggestions = getApprovedClipSuggestions();
  if (!approvedSuggestions.length) {
    addStatus("No approved clip suggestions to generate.");
    return;
  }

  const outputDirectory = currentRunResult?.episode?.outputDirectory;
  const imagePath = currentRunResult?.coverImagePath;
  const formData = new FormData(form);
  const mp3Path = String(formData.get("mp3Path") || "").trim();

  const requestPayload = {
    clipSuggestions: approvedSuggestions,
    outputDirectory,
    imagePath,
    mp3Path,
  };

  // Immediately hide the generate button to prevent duplicate requests.
  generateClipVideosButton.style.display = "none";

  executeClipGenerationRequest(requestPayload);
});

// Tail the server's own console output (LLM retry waits, failovers, background job
// errors) into the status area - in the packaged app that output is otherwise
// invisible. The first fetch only takes the cursor, so a reload never replays
// history.
let serverLogCursor = null;
// Two overlapping polls fetch the same window twice and print every line doubled
// (a slow response during heavy LLM traffic outlives the 4s interval), so only one
// runs at a time.
let serverLogPollInFlight = false;
async function pollServerLog() {
  if (serverLogPollInFlight) {
    return;
  }
  serverLogPollInFlight = true;
  try {
    const response = await fetch(
      `/api/server-log${serverLogCursor === null ? "" : `?after=${serverLogCursor}`}`,
    );
    const body = await response.json();
    if (serverLogCursor !== null) {
      for (const entry of body.entries) {
        addStatus(`⚙ ${entry.line}`, { secondary: true });
      }
    }
    serverLogCursor = body.last;
  } catch {
    // Server briefly unreachable; the next tick catches up.
  } finally {
    serverLogPollInFlight = false;
  }
}
pollServerLog();
setInterval(pollServerLog, 4000);

// ---------- Episode picker ----------
// Planned Notion episodes, enriched with local source folders. Rows with all required
// source files are clickable to load through the existing discovery flow.
const episodePickerSection = document.getElementById("episode-picker");
const episodePickerSummary = document.getElementById(
  "episode-picker-summary",
);
const episodePickerList = document.getElementById("episode-picker-list");
const episodePickerNotice = document.getElementById("episode-picker-notice");

const EPISODE_PICKER_CACHE_KEY = "ths-postprocess-episode-list-v1";
let episodePickerEpisodes = [];
let selectedPickerEpisode = null;
// The picker presents itself once when the app opens with nothing loaded - but
// only once, so a deliberate collapse isn't fought by later refreshes.
let episodePickerAutoOpened = false;

function readCachedEpisodePicker() {
  try {
    const episodes = JSON.parse(
      localStorage.getItem(EPISODE_PICKER_CACHE_KEY) || "null",
    );
    if (!Array.isArray(episodes)) {
      return [];
    }
    return episodes.filter(
      (episode) =>
        episode &&
        typeof episode.code === "string" &&
        typeof episode.name === "string" &&
        typeof episode.status?.label === "string",
    );
  } catch {
    return [];
  }
}

function cacheEpisodePicker(episodes) {
  try {
    localStorage.setItem(EPISODE_PICKER_CACHE_KEY, JSON.stringify(episodes));
  } catch {
    // The cache is a convenience; the live list remains authoritative.
  }
}

async function refreshEpisodePicker() {
  let body;
  try {
    const response = await fetch("/api/episode-list");
    body = await response.json();
    if (!response.ok || !body.success) {
      throw new Error(body.error || "Episode list failed");
    }
    if (!Array.isArray(body.episodes)) {
      throw new Error("Episode list returned an invalid response");
    }
    if (body.source !== "drive" || !episodePickerEpisodes.length) {
      episodePickerEpisodes = body.episodes;
    }
    if (selectedPickerEpisode) {
      selectedPickerEpisode =
        episodePickerEpisodes.find(
          (episode) => episode.code === selectedPickerEpisode.code,
        ) || selectedPickerEpisode;
    }
    if (body.source === "notion") {
      cacheEpisodePicker(body.episodes);
    }
  } catch (error) {
    episodePickerNotice.textContent = `Episode list refresh failed: ${error.message}`;
    episodePickerNotice.className = "episode-picker-notice error";
    episodePickerNotice.hidden = false;
    renderEpisodePicker();
    return null;
  }
  episodePickerNotice.textContent = body.warning || "";
  episodePickerNotice.className = "episode-picker-notice warning";
  episodePickerNotice.hidden = !body.warning;
  renderEpisodePicker();
  if (selectedPickerEpisode) {
    renderPrepTab();
  }
  return body;
}

function formatPickerDate(value) {
  const text = String(value || "");
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const date = dateOnly
    ? new Date(
        Number(dateOnly[1]),
        Number(dateOnly[2]) - 1,
        Number(dateOnly[3]),
        12,
      )
    : new Date(text);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return date.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

function appendEpisodeRowContent(target, episode) {
  const code = document.createElement("span");
  code.className = "episode-pick-code";
  code.textContent = episode.code;
  target.appendChild(code);

  const name = document.createElement("span");
  name.className = "episode-pick-name";
  name.textContent = episode.name;
  target.appendChild(name);

  const dateText = formatPickerDate(episode.releaseDate);
  if (dateText) {
    const date = document.createElement("span");
    date.className = "episode-pick-date";
    date.textContent = dateText;
    target.appendChild(date);
  }

  const status = document.createElement("span");
  status.className = `episode-pick-status ${episode.status?.kind || "ready"}`;
  status.textContent = episode.status?.label || "";
  target.appendChild(status);
}

function renderEpisodePicker() {
  const currentMp3 = String(
    form.elements.namedItem("mp3Path")?.value || "",
  ).trim();
  const cachedCurrentEpisode = episodePickerEpisodes.find(
    (episode) => episode.mp3Path && episode.mp3Path === currentMp3,
  );
  const currentEpisode =
    cachedCurrentEpisode ||
    episodePickerEpisodes.find(
      (episode) => episode.code === selectedPickerEpisode?.code,
    ) ||
    getCurrentEpisodePickerFallback();
  const displayEpisodes =
    episodePickerEpisodes.length || !currentEpisode
      ? episodePickerEpisodes
      : [currentEpisode];

  // Collapsed, the summary is just the current episode's row. Expanded, that row
  // also sits highlighted in the list, so repeating it in the summary reads as a
  // confusing extra entry - CSS swaps it for a plain label while open.
  episodePickerSummary.innerHTML = "";
  const chevron = document.createElement("span");
  chevron.className = "episode-pick-chevron";
  chevron.textContent = "▸";
  episodePickerSummary.appendChild(chevron);

  const openLabel = document.createElement("span");
  openLabel.className = "episode-pick-summary-label";
  openLabel.textContent = "Episodes";
  episodePickerSummary.appendChild(openLabel);

  const closedContent = document.createElement("span");
  closedContent.className = "episode-pick-summary-current";
  if (currentEpisode && displayEpisodes.includes(currentEpisode)) {
    appendEpisodeRowContent(closedContent, currentEpisode);
  } else {
    const label = document.createElement("span");
    label.className = "episode-pick-name";
    label.textContent = `Episodes (${displayEpisodes.length})`;
    closedContent.appendChild(label);
  }
  episodePickerSummary.appendChild(closedContent);

  episodePickerList.innerHTML = "";
  for (const episode of displayEpisodes) {
    const loadable = Boolean(
      episode.mp3Path && episode.transcriptMdPath && episode.transcriptVttPath,
    );
    const selectable =
      loadable ||
      Boolean(episode.notionBacked || episode.notionUrl || episode.subject);
    const selectedEpisodeIsPrep =
      selectedPickerEpisode?.code === episode.code &&
      !(
        selectedPickerEpisode.mp3Path &&
        selectedPickerEpisode.transcriptMdPath &&
        selectedPickerEpisode.transcriptVttPath
      );
    const isCurrent =
      (episode.mp3Path && episode.mp3Path === currentMp3) ||
      selectedEpisodeIsPrep;

    const row = document.createElement("div");
    row.className = `episode-pick-row${loadable ? " loadable" : ""}${selectable ? " selectable" : ""}${isCurrent ? " current" : ""}`;
    appendEpisodeRowContent(row, episode);

    if (selectable && !isCurrent) {
      row.title = `Load ${episode.code} - ${episode.name}`;
      row.addEventListener("click", () => loadEpisodeFromPicker(episode));
    } else if (!selectable) {
      row.title = episode.folderExists
        ? "Required source files are missing from the episode folder"
        : "No local Drive folder exists for this episode yet";
    }

    episodePickerList.appendChild(row);
  }
  episodePickerSection.style.display = displayEpisodes.length
    ? "block"
    : "none";

  if (!currentMp3 && displayEpisodes.length && !episodePickerAutoOpened) {
    episodePickerAutoOpened = true;
    episodePickerSection.open = true;
  }
}

function getCurrentEpisodePickerFallback() {
  const mp3Path = String(
    form.elements.namedItem("mp3Path")?.value || "",
  ).trim();
  const match = /ths-(\d{2})-(\d{2})\.mp3$/i.exec(mp3Path);
  if (!match) {
    return null;
  }

  const season = match[1];
  const episode = match[2];
  return {
    code: `${season}-${episode}`,
    name:
      String(form.elements.namedItem("episodeTitle")?.value || "").trim() ||
      `Current episode ${season}-${episode}`,
    releaseDate:
      String(form.elements.namedItem("publishDate")?.value || "").trim() ||
      null,
    status: { kind: "ready", label: "Current episode" },
    folderExists: true,
    mp3Path,
    transcriptMdPath:
      String(form.elements.namedItem("transcriptMdPath")?.value || "").trim() ||
      null,
    transcriptVttPath:
      String(form.elements.namedItem("transcriptVttPath")?.value || "").trim() ||
      null,
  };
}

function getDefaultTabForEpisode(episode) {
  const statusLabel = String(episode?.status?.label || "");
  if (
    isGeneratedEpisodeStatus(episode) &&
    (hasEpisodeSourceFiles() || Boolean(episode?.outputDir))
  ) {
    return "publish";
  }
  if (
    statusLabel === "Not prepped" ||
    statusLabel === "Not Prepped" ||
    statusLabel === "No files yet" ||
    !hasEpisodeSourceFiles()
  ) {
    return "prep";
  }
  return "generation";
}

function getCurrentEpisodeDefaultTab() {
  const currentEpisode = getCurrentEpisodePickerFallback();
  if (!currentEpisode) {
    return null;
  }

  const episode =
    episodePickerEpisodes.find(({ code }) => code === currentEpisode.code) ||
    currentEpisode;
  const statusAwareEpisode =
    isEpisodeGenerated && !isGeneratedEpisodeStatus(episode)
      ? { ...episode, status: { kind: "progress", label: "Generated" } }
      : episode;
  return getDefaultTabForEpisode(statusAwareEpisode);
}

function hasEpisodePrefill() {
  return [
    "mp3Path",
    "transcriptMdPath",
    "transcriptVttPath",
    "episodeTitle",
    "description",
    "publishDate",
  ].some((name) =>
    String(form.elements.namedItem(name)?.value || "").trim(),
  );
}

function findCachedUpcomingEpisode(episodes) {
  const now = new Date();
  const today = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
  const upcoming = episodes
    .map((episode) => ({
      episode,
      releaseDay:
        /^(\d{4}-\d{2}-\d{2})/.exec(String(episode.releaseDate || ""))?.[1] ||
        null,
    }))
    .filter(({ releaseDay }) => releaseDay && releaseDay >= today)
    .sort(
      (a, b) =>
        a.releaseDay.localeCompare(b.releaseDay) ||
        a.episode.code.localeCompare(b.episode.code),
    );
  return upcoming[0]?.episode || null;
}

function loadEpisodeFromPicker(episode) {
  episodeSelectionVersion += 1;
  selectedPickerEpisode = episode;
  // Pending debounced saves belong to the episode being left; firing them after
  // the paths change would write its edits into the new episode's state.
  clearTimeout(reviewOverridesSaveTimer);
  clearTimeout(socialEditsSaveTimer);
  currentDiscoveryData = null;
  currentEpisodeDir = episode.outputDir || "";
  currentRunResult = null;
  currentClipSuggestions = [];
  clipApprovalState = [];
  isEpisodeGenerated = false;
  currentMp3Upload = null;
  descriptionRederivePending = false;
  titleSuggestionsPromise = null;
  lastSuggestedTitles = [];
  titleSuggestionsManualOpen = false;
  titleSuggestionsSection.style.display = "none";
  prepFolderActionNote.hidden = true;
  prepFolderActionNote.textContent = "";
  discoverySummarySection.style.display = "none";
  previewSection.style.display = "none";
  shownotesLinksSection.style.display = "none";
  renderClipSuggestions([]);
  setClipGenerationProgressUi(false);
  setVideoRenderProgressUi(false);
  setAiAnalysisProgressUi(false);
  bufferBookedDatesCache = new Set();
  updateClipsTabSummary();
  setProcessActionsVisibility();
  // The override fields on screen belong to the old episode too - cleared, so
  // discovery restores the new episode's own saved values instead.
  setInputValue("episodeTitle", "");
  setInputValue("mainTopic", "");
  setInputValue("description", "");
  setInputValue("publishDate", episode.releaseDate || "");
  setInputValue("mp3Path", episode.mp3Path || "");
  setInputValue("transcriptMdPath", episode.transcriptMdPath || "");
  setInputValue("transcriptVttPath", episode.transcriptVttPath || "");
  updateEpisodeTabAvailability();
  episodePickerAutoOpened = true;
  episodePickerSection.open = false;
  renderEpisodePicker();
  const defaultTab = getDefaultTabForEpisode(episode);
  if (hasEpisodeSourceFiles()) {
    setActiveTab(defaultTab);
    return runDiscovery();
  }
  setActiveTab(defaultTab);
  if (defaultTab === "prep") {
    addStatus(
      `${episode.code} selected. Generation, Clips, Social, and Publish will be available when the MP3 and both transcripts are present.`,
    );
  }
}

// Coming back to the window usually means files were just exported or another
// surface changed something - one cheap folder scan keeps the list honest.
window.addEventListener("focus", () => {
  refreshEpisodePicker();
});

prefillFromQuery();
episodePickerEpisodes = readCachedEpisodePicker();
renderEpisodePicker();
const startupHadEpisodePrefill = hasEpisodePrefill();
let startupCachedEpisodeCode = null;
let cachedEpisodeLoad;
if (!startupHadEpisodePrefill) {
  const cachedUpcomingEpisode = findCachedUpcomingEpisode(episodePickerEpisodes);
  if (cachedUpcomingEpisode) {
    startupCachedEpisodeCode = cachedUpcomingEpisode.code;
    cachedEpisodeLoad = loadEpisodeFromPicker(cachedUpcomingEpisode);
  }
}
const startupEpisodeSelectionVersion = episodeSelectionVersion;
const initialPickerRefresh = refreshEpisodePicker();
const initialDiscovery = cachedEpisodeLoad || runDiscovery();
initialDiscovery.finally(() => {
  resumeVideoStatusPollingIfNeeded();
  resumeClipStatusPollingIfNeeded();
});
Promise.allSettled([initialPickerRefresh, initialDiscovery]).then(
  ([pickerRefreshResult]) => {
    if (
      userSelectedTab ||
      episodeSelectionVersion !== startupEpisodeSelectionVersion
    ) {
      return;
    }
    const liveUpcomingEpisode =
      pickerRefreshResult.status === "fulfilled" &&
      pickerRefreshResult.value?.source === "notion"
        ? episodePickerEpisodes.find((episode) => episode.nextUpcoming)
        : null;
    if (startupCachedEpisodeCode) {
      if (
        liveUpcomingEpisode &&
        liveUpcomingEpisode.code !== startupCachedEpisodeCode
      ) {
        loadEpisodeFromPicker(liveUpcomingEpisode);
      }
      return;
    }
    if (!startupHadEpisodePrefill && liveUpcomingEpisode) {
      loadEpisodeFromPicker(liveUpcomingEpisode);
      return;
    }
    const defaultTab = getCurrentEpisodeDefaultTab();
    if (defaultTab) {
      setActiveTab(defaultTab);
    }
  },
);

// Last, after every element const above exists: restoring the publish tab runs
// renderPublishChecklist immediately.
let initialTab = "generation";
try {
  initialTab =
    getCurrentEpisodeDefaultTab() ||
    localStorage.getItem(TAB_STORAGE_KEY) ||
    "generation";
} catch {
  initialTab = getCurrentEpisodeDefaultTab() || "generation";
}
setActiveTab(initialTab);
