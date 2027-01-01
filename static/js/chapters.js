function parseTimings(text, unmatched = []) {
  const chapters = [];
  for (const line of text.split("\n")) {
    const match = line.trim().match(/^\[?(\d+:\d\d(?::\d\d)?)\]?:?\s+(.+)$/);
    if (!match) {
      if (line.trim()) unmatched.push(line);
      continue;
    }
    const startTime = match[1].split(":").reduce((n, part) => n * 60 + Number(part), 0);
    const last = chapters.at(-1);
    if (last && startTime < last.startTime) {
      unmatched.push(line);
      continue;
    }
    if (last?.startTime === startTime) last.title += " / " + match[2];
    else chapters.push({ startTime, title: match[2] });
  }
  return chapters;
}

function clock(seconds) {
  const padded = new Date(Math.floor(seconds) * 1000).toISOString().slice(11, 19);
  return padded.replace(/^(00:)?0?/, "");
}

function firstVisible(current, count) {
  return Math.max(0, Math.min(current - 1, count - 3));
}

function savedPosition(value, duration) {
  const seconds = Number(value);
  return seconds > 0 && seconds < duration ? seconds : 0;
}

function setupPosition(audio, player, get, declared, seek) {
  const key = "ths:position:" + player.dataset.guid;
  const resume = get(".resume");
  let pending = null;
  try {
    pending = savedPosition(localStorage.getItem(key), declared) || null;
  } catch { /* Storage may be blocked. */ }
  resume.hidden = !pending;
  get(".resume span").textContent = clock(pending ?? 0);
  get(".resume button").onclick = () => {
    seek(0);
    try { localStorage.removeItem(key); } catch { /* Storage may be blocked. */ }
    get(".play").focus();
  };
  let started = false;
  let lastSave = 0;
  let savedTime;
  function save() {
    // A paused tab can receive pagehide long after another tab saved progress.
    if (!started || pending !== null) return;
    const seconds = audio.ended ? 0 : audio.currentTime;
    if (seconds === savedTime) return;
    lastSave = Date.now();
    try {
      if (!seconds) localStorage.removeItem(key);
      else localStorage.setItem(key, String(seconds));
      savedTime = seconds;
    } catch { /* Keep playback available without storage. */ }
  }

  audio.addEventListener("play", () => {
    started = true;
    savedTime = undefined;
    save();
  });
  audio.addEventListener("timeupdate", () => {
    if (!audio.paused && Date.now() - lastSave >= 5000) save();
  });
  audio.addEventListener("pause", save);
  audio.addEventListener("ended", () => {
    save();
    started = false;
  });
  window.addEventListener("pagehide", save);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) save();
  });
  return {
    seconds: () => pending ?? audio.currentTime,
    hold() {
      pending ??= audio.currentTime;
      started = false;
    },
    choose(seconds) {
      resume.hidden = true;
      // Before first play, keep the selection in the UI without requesting audio.
      if (!started && audio.paused) pending = seconds;
      else {
        pending = null;
        audio.currentTime = seconds;
      }
    },
    apply() {
      if (pending !== null) audio.currentTime = pending;
      pending = null;
      resume.hidden = true;
    },
  };
}

function setupSpeed(audio, get) {
  const speed = get(".speed-toggle");
  const options = get("#speed-options");
  function showSpeeds(open) {
    options.hidden = !open;
    speed.setAttribute("aria-expanded", String(open));
  }

  function syncSpeed() {
    speed.textContent = audio.playbackRate + "×";
    speed.setAttribute("aria-label", "Playback speed " + speed.textContent);
    for (const button of options.children) {
      button.setAttribute("aria-pressed", String(Number(button.value) === audio.playbackRate));
    }
  }

  speed.onclick = () => showSpeeds(options.hidden);
  for (const button of options.children) {
    button.onclick = () => {
      audio.defaultPlaybackRate = audio.playbackRate = Number(button.value);
      syncSpeed();
      showSpeeds(false);
      speed.focus({ preventScroll: true });
    };
  }
  const speedControl = get(".speed");
  speedControl.onkeydown = (event) => {
    if (event.key === "Escape") {
      showSpeeds(false);
      speed.focus();
    }
  };
  document.addEventListener("click", (event) => {
    if (!speedControl.contains(event.target)) showSpeeds(false);
  });
  speedControl.onfocusout = (event) => {
    if (event.relatedTarget && !speedControl.contains(event.relatedTarget)) showSpeeds(false);
  };
  audio.addEventListener("ratechange", syncSpeed);
  syncSpeed();
}

function setupVolume(audio, get) {
  const slider = get(".volume input");
  const mute = get(".mute");
  function sync() {
    const silent = audio.muted || audio.volume === 0;
    mute.setAttribute("aria-label", silent ? "Unmute" : "Mute");
    get(".mute .waves").style.display = silent ? "none" : "";
    slider.value = audio.volume;
    slider.setAttribute("aria-valuetext", Math.round(audio.volume * 100) + "%");
  }
  mute.onclick = () => {
    if (!audio.volume) {
      audio.volume = 1;
      audio.muted = false;
    } else audio.muted = !audio.muted;
  };
  slider.oninput = () => {
    audio.volume = Number(slider.value);
    audio.muted = false;
    sync();
  };
  audio.addEventListener("volumechange", sync);
  sync();
}

function setupMini(audio, player, get) {
  const play = get(".play");
  let started = false;
  // Keep the original deck in the document so scrolling never jumps.
  const mini = document.createElement("section");
  mini.className = "player mini";
  mini.hidden = true;
  mini.setAttribute("aria-label", "Mini player");
  mini.innerHTML = `<button type="button" class="return" aria-label="Return to episode player"><strong></strong><span></span><span class="mini-status"></span></button>
    <div class="transport"></div><button type="button" class="dismiss" aria-label="Hide mini player">×</button>`;
  const miniTime = mini.querySelector("span");
  mini.querySelector("strong").textContent = get(".deck strong").textContent;
  for (const name of [".back", ".play", ".forward"]) {
    const button = get(name).cloneNode(true);
    button.onclick = () => get(name).click();
    mini.querySelector(".transport").append(button);
  }
  const miniPlay = mini.querySelector(".play");
  let dismissed = false;
  function positionMini() {
    const rect = get(".deck").getBoundingClientRect();
    if (rect.bottom > 0) dismissed = false;
    mini.hidden = !started || audio.ended || dismissed || rect.bottom > 0;
    if (!mini.hidden) {
      const bounds = player.getBoundingClientRect();
      mini.style.left = bounds.left + "px";
      mini.style.width = bounds.width + "px";
    }
  }
  mini.querySelector(".return").onclick = () => {
    player.scrollIntoView({ block: "start" });
    play.focus({ preventScroll: true });
  };
  mini.querySelector(".dismiss").onclick = () => {
    dismissed = true;
    mini.hidden = true;
  };
  document.body.append(mini);
  window.addEventListener("resize", positionMini);
  if (window.IntersectionObserver) {
    new IntersectionObserver(positionMini).observe(get(".deck"));
  } else {
    window.addEventListener("scroll", positionMini, { passive: true });
  }

  audio.addEventListener("play", () => {
    started = true;
    positionMini();
  });
  audio.addEventListener("ended", () => {
    started = false;
    positionMini();
  });
  return { time: miniTime, play: miniPlay, status: mini.querySelector(".mini-status") };
}

function setupPlayback(audio, get, mini, position) {
  const play = get(".play");
  const status = get('[role="status"]');
  let failed = false;
  let attempt = 0;

  function render(loading = false) {
    const label = failed ? "Retry" : audio.paused ? "Play" : "Pause";
    const icon = audio.paused ? "M6 4v16l14-8z" : "M5 4h5v16H5zM14 4h5v16h-5z";
    for (const button of [play, mini.play]) {
      button.setAttribute("aria-label", label);
      button.querySelector("path").setAttribute("d", icon);
    }
    const message = loading ? "Loading audio…" : "";
    status.textContent = failed ? "Unable to load this episode. Check your connection and retry." : message;
    mini.status.textContent = failed ? "Audio unavailable" : message;
    mini.time.hidden = failed || loading;
  }

  function fail() {
    if (failed) return;
    failed = true;
    attempt++;
    position.hold();
    audio.pause();
    render();
  }

  async function start() {
    const id = ++attempt;
    if (failed) {
      failed = false;
      audio.load();
    }
    try {
      position.apply();
      render(true);
      await audio.play();
      if (id === attempt) render();
    } catch (error) {
      if (id === attempt && error.name !== "AbortError") fail();
    }
  }

  play.onclick = () => failed || audio.paused ? start() : audio.pause();
  audio.addEventListener("play", () => render(true));
  audio.addEventListener("waiting", () => render(!audio.paused));
  audio.addEventListener("playing", () => render());
  audio.addEventListener("pause", () => render());
  audio.addEventListener("error", fail);
  // A failed <source> may never reject play() or fire an error on <audio>.
  const source = audio.querySelector("source");
  source?.addEventListener("error", fail);
  if (audio.error || (source && audio.networkState === audio.NETWORK_NO_SOURCE)) fail();
  else render();
  return start;
}

function setupChapters(get, declared, seek) {
  const previous = get(".prev");
  const next = get(".next");
  const more = get(".more");
  let timings = document.querySelector("#timings + p");
  while (timings?.matches("p") && !/^\[?\d+:/.test(timings.textContent.trim())) {
    timings = timings.nextElementSibling;
  }
  const unmatched = [];
  const data = document.getElementById("chapter-data");
  const chapters = data
    ? JSON.parse(data.textContent).filter((chapter) => chapter.toc !== false)
    : parseTimings(timings?.matches("p") ? timings.innerText : "", unmatched);
  let current;
  let expanded = false;

  const links = chapters.map(({ startTime, title }, index) => {
    const row = document.createElement("li");
    const link = document.createElement("a");
    link.href = "#t=" + startTime;
    link.dataset.number = String(index + 1).padStart(2, "0");
    const time = document.createElement("span");
    time.textContent = clock(startTime);
    link.append(title, time);
    link.onclick = (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      seek(startTime);
    };
    row.append(link);
    get("ol").append(row);
    if (index) {
      const marker = document.createElement("i");
      marker.style.left = (100 * startTime / declared) + "%";
      get(".markers").append(marker);
    }
    return link;
  });

  function showChapters() {
    const first = firstVisible(current, chapters.length);
    links.forEach((link, index) => {
      link.parentElement.hidden = !expanded && (index < first || index >= first + 3);
    });
    more.setAttribute("aria-expanded", String(expanded));
    more.textContent = expanded ? "Show fewer chapters ⌃" : `Show all ${links.length} chapters ⌄`;
  }

  previous.onclick = () => seek(chapters[current - 1].startTime);
  next.onclick = () => seek(chapters[current + 1].startTime);
  more.onclick = () => {
    expanded = !expanded;
    showChapters();
  };
  previous.hidden = next.hidden = get(".chapter-panel").hidden = !links.length;
  more.hidden = links.length <= 3;
  if (links.length && timings?.matches("p")) {
    if (unmatched.length) {
      timings.textContent = unmatched.join("\n");
    } else {
      timings.remove();
      document.querySelector("#timings").remove();
    }
  }
  return function updateChapter(seconds) {
    const index = chapters.findLastIndex(({ startTime }) => startTime <= seconds);
    if (index === current) return;
    links[current]?.removeAttribute("aria-current");
    current = index;
    links[current]?.setAttribute("aria-current", "true");
    get(".now").textContent = current < 0 ? "" :
      `${current + 1} / ${chapters.length}　${chapters[current].title}`;
    previous.disabled = current <= 0;
    next.disabled = current === chapters.length - 1;
    showChapters();
  };
}

function setupMediaSession(audio, get, start, seek) {
  if (navigator.mediaSession && window.MediaMetadata) {
    const session = navigator.mediaSession;
    session.metadata = new MediaMetadata({
      title: get(".deck strong").textContent,
      artist: "The Harvest Season",
      artwork: [{ src: get("img").src, type: "image/png" }],
    });
    const actions = {
      play: start,
      pause: () => audio.pause(),
      seekto: ({ seekTime }) => seek(seekTime),
      seekbackward: ({ seekOffset }) => seek(audio.currentTime - (seekOffset ?? 15)),
      seekforward: ({ seekOffset }) => seek(audio.currentTime + (seekOffset ?? 30)),
    };
    if (!get(".prev").hidden) {
      actions.previoustrack = () => get(".prev").click();
      actions.nexttrack = () => get(".next").click();
    }
    for (const [action, handler] of Object.entries(actions)) {
      try { session.setActionHandler(action, handler); }
      catch { /* Supported actions vary by device. */ }
    }
  }
}

function setupPlayer() {
  const audio = document.querySelector(".post audio");
  const player = document.querySelector(".player");
  if (!audio || !player) return;
  const get = (selector) => player.querySelector(selector);
  const range = get(".timeline input");
  const declared = player.dataset.duration.split(":").reduce((n, part) => n * 60 + Number(part), 0);

  const position = setupPosition(audio, player, get, declared, seek);
  const updateChapter = setupChapters(get, declared, seek);
  let transcript;
  const mini = setupMini(audio, player, get);
  setupSpeed(audio, get);
  setupVolume(audio, get);

  function clearTimestamp() {
    if (/^#t=\d+(?:\.\d+)?$/.test(location.hash)) {
      history.replaceState(history.state, "", location.pathname + location.search);
    }
  }

  function seek(seconds, fromLink = false) {
    if (!fromLink || !audio.paused) clearTimestamp();
    position.choose(Math.max(0, Math.min(seconds, Number(range.max))));
    update();
  }

  function update() {
    const seconds = position.seconds();
    mini.time.textContent = clock(seconds) + " / " + clock(Number(range.max));
    range.value = Math.floor(seconds);
    range.style.setProperty("--played", (100 * seconds / range.max) + "%");
    get(".elapsed").textContent = clock(seconds);
    range.setAttribute("aria-valuetext", clock(seconds));
    updateChapter(seconds);
    transcript?.(seconds);
  }

  function durationChanged() {
    const duration = Number.isFinite(audio.duration) ? audio.duration : declared;
    range.max = Math.ceil(duration);
    get(".duration").textContent = clock(duration);
    update();
  }

  function seekFromHash() {
    const match = location.hash.match(/^#t=(\d+(?:\.\d+)?)$/);
    if (!match || !Number.isFinite(Number(match[1]))) return;
    // Keep the link across reloads until playback or a manual seek supersedes it.
    seek(Number(match[1]), true);
  }

  const start = setupPlayback(audio, get, mini, position);
  range.oninput = () => seek(Number(range.value));
  get(".back").onclick = () => seek(position.seconds() - 15);
  get(".forward").onclick = () => seek(position.seconds() + 30);
  audio.addEventListener("timeupdate", update);
  audio.addEventListener("seeking", update);
  audio.addEventListener("durationchange", durationChanged);
  audio.addEventListener("play", clearTimestamp);
  window.addEventListener("hashchange", seekFromHash);
  durationChanged();
  seekFromHash();
  audio.controls = false;
  player.hidden = false;
  setupMediaSession(audio, get, start, seek);
  transcript = window.setupTranscript?.(audio, seek, clock);
  transcript?.(position.seconds());
}

if (typeof document !== "undefined") setupPlayer();
else module.exports = { parseTimings, clock, firstVisible, savedPosition };
