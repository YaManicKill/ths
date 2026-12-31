function parseTimings(text) {
  let last = -1;
  return text.split("\n").flatMap((line) => {
    const match = line.trim().match(/^\[?(\d+:\d\d(?::\d\d)?)\]?:?\s+(.+)$/);
    if (!match) return [];
    const startTime = match[1].split(":").reduce((n, part) => n * 60 + Number(part), 0);
    if (startTime <= last) return [];
    last = startTime;
    return [{ startTime, title: match[2] }];
  });
}

function clock(seconds) {
  const padded = new Date(Math.floor(seconds) * 1000).toISOString().slice(11, 19);
  return padded.replace(/^(00:)?0?/, "");
}

function firstVisible(current, count) {
  return Math.max(0, Math.min(current - 1, count - 3));
}

function setupPlayer() {
  const audio = document.querySelector(".post audio");
  const player = document.querySelector(".player");
  if (!audio || !player) return;
  const get = (selector) => player.querySelector(selector);
  const play = get(".play");
  const range = get("input");
  const speed = get(".speed-toggle");
  const options = get("#speed-options");
  const previous = get(".prev");
  const next = get(".next");
  const more = get(".more");
  const status = get('[role="status"]');
  const declared = player.dataset.duration.split(":").reduce((n, part) => n * 60 + Number(part), 0);

  let timings = document.querySelector("#timings + p");
  while (timings?.matches("p") && !/^\[?\d+:/.test(timings.textContent.trim())) {
    timings = timings.nextElementSibling;
  }
  const data = document.getElementById("chapter-data");
  const chapters = data
    ? JSON.parse(data.textContent).filter((chapter) => chapter.toc !== false)
    : parseTimings(timings?.matches("p") ? timings.innerText : "");
  let current;
  let expanded = false;

  function seek(seconds) {
    audio.currentTime = Math.max(0, Math.min(seconds, Number(range.max)));
    update();
  }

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
      if (location.hash !== link.hash) history.pushState(null, "", link.hash);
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

  function update() {
    const seconds = audio.currentTime;
    range.value = Math.floor(seconds);
    range.style.setProperty("--played", (100 * seconds / range.max) + "%");
    get(".elapsed").textContent = clock(seconds);
    range.setAttribute("aria-valuetext", clock(seconds));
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
  }

  function durationChanged() {
    const duration = Number.isFinite(audio.duration) ? audio.duration : declared;
    range.max = Math.ceil(duration);
    get(".duration").textContent = clock(duration);
    update();
  }

  function playbackChanged() {
    play.setAttribute("aria-label", audio.paused ? "Play" : "Pause");
    get(".play path").setAttribute("d", audio.paused ? "M6 4v16l14-8z" : "M5 4h5v16H5zM14 4h5v16h-5z");
  }

  function seekFromHash() {
    const match = location.hash.match(/^#t=(\d+(?:\.\d+)?)$/);
    if (match && Number.isFinite(Number(match[1]))) seek(Number(match[1]));
  }

  play.onclick = async () => {
    if (!audio.paused) return audio.pause();
    status.textContent = "";
    try {
      await audio.play();
    } catch (error) {
      if (error.name !== "AbortError") status.textContent = "Unable to play this episode. Please try again.";
    }
  };
  range.oninput = () => seek(Number(range.value));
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
  get(".back").onclick = () => seek(audio.currentTime - 15);
  get(".forward").onclick = () => seek(audio.currentTime + 30);
  previous.onclick = () => seek(chapters[current - 1].startTime);
  next.onclick = () => seek(chapters[current + 1].startTime);
  more.onclick = () => {
    expanded = !expanded;
    showChapters();
  };
  previous.hidden = next.hidden = get(".chapter-panel").hidden = !links.length;
  more.hidden = links.length <= 3;
  audio.addEventListener("timeupdate", update);
  audio.addEventListener("seeking", update);
  audio.addEventListener("durationchange", durationChanged);
  audio.addEventListener("play", playbackChanged);
  audio.addEventListener("pause", playbackChanged);
  window.addEventListener("hashchange", seekFromHash);
  durationChanged();
  seekFromHash();
  playbackChanged();
  if (links.length && timings?.matches("p")) {
    timings.remove();
    document.querySelector("#timings").remove();
  }
  audio.controls = false;
  player.hidden = false;
}

if (typeof document !== "undefined") setupPlayer();
else module.exports = { parseTimings, clock, firstVisible };
