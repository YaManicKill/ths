// The archive contains Markdown speaker turns, inline timecodes and caption ranges.
function parseTranscript(lines) {
  const cues = [];
  let speaker = "";
  let heading;
  for (const line of lines) {
    if (typeof line !== "string") {
      heading = line;
      speaker = "";
      continue;
    }
    const text = line.trim();
    if (!text) continue;
    const match = text.match(/^\((\d+:\d+:\d+)\)\s*(.*)$/)
      || text.match(/^\[([\d:.]+)\s*[-–]+>\s*[\d:.]+\]\s*(.*)$/);
    const units = text.match(/^\((?=\d)(?:(\d+)h\s*)?(?:(\d+)m\s*)?(?:(\d+)s)?\)\s*(.*)$/);
    if (!match && !units) {
      if (cues.length) cues.at(-1).text += " " + text;
      continue;
    }
    const start = match ? match[1].split(":").reduce((n, t) => n * 60 + Number(t), 0)
      : Number(units[1] || 0) * 3600 + Number(units[2] || 0) * 60 + Number(units[3] || 0);
    const body = match ? match[2] : units[4];
    const name = body.match(/^([^:]{1,50}):\s*(.*)$/);
    if (name) speaker = name[1];
    cues.push({ start, speaker, text: name ? name[2] : body, heading });
    heading = null;
  }
  return cues;
}

function groupTranscript(cues) {
  const passages = [];
  for (const [cueIndex, cue] of cues.entries()) {
    const last = passages.at(-1);
    if (!cue.heading && last && last.speaker === cue.speaker &&
        cue.start - last.start < 25 && last.text.length < 350) {
      last.text += " " + cue.text.trim();
    } else {
      passages.push({ ...cue, cueIndex, text: cue.text.trim() });
    }
  }
  return passages;
}

function passageAt(passages, time) {
  let low = 0;
  let high = passages.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (passages[mid].start <= time) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

function transcriptSearch(panel, rows, follow) {
  const input = panel.querySelector("input[type=search]");
  const count = panel.querySelector("output");
  const [prev, next] = panel.querySelectorAll(".matches button");
  let matches = [];
  let index = -1;
  function move(step) {
    if (!matches.length) return;
    follow.checked = false;
    matches[index]?.classList.remove("found");
    index = (index + step + matches.length) % matches.length;
    const row = matches[index];
    row.classList.add("found");
    count.textContent = (index + 1) + " / " + matches.length;
    row.scrollIntoView({ block: "center" });
  }
  input.oninput = () => {
    matches[index]?.classList.remove("found");
    const query = input.value.trim().toLowerCase();
    matches = query ? rows.filter(row => row.search.includes(query)).map(row => row.el) : [];
    index = -1;
    prev.disabled = next.disabled = !matches.length;
    count.textContent = query ? "No results" : "";
    if (matches.length) move(1);
  };
  input.onkeydown = event => {
    if (event.key === "Enter") move(event.shiftKey ? -1 : 1);
  };
  prev.onclick = () => move(-1);
  next.onclick = () => move(1);
}

function setupTranscript(audio, seek, clock) {
  const title = document.querySelector(".post #transcript");
  if (!title) return;
  const lines = [];
  const original = [];
  for (let node = title.nextSibling; node; node = node.nextSibling) {
    original.push(node);
    if (node.nodeName === "H2") lines.push({ title: node.textContent, id: node.id });
    else lines.push(...(node.innerText ?? node.textContent).split("\n"));
  }
  const cues = parseTranscript(lines);
  if (!cues.length) return;

  const panel = document.createElement("section");
  panel.className = "transcript";
  panel.innerHTML = `<div class="transcript-tools">
    <input type="search" placeholder="Search transcript" aria-label="Search transcript">
    <div class="matches"><output aria-live="polite"></output>
      <button disabled aria-label="Previous match">↑</button>
      <button disabled aria-label="Next match">↓</button>
    </div>
    <label><input type="checkbox"> Follow playback</label>
  </div><div class="passages"></div>`;
  const toggle = document.createElement("button");
  const play = document.querySelector(".post .play");
  const syncPlay = () => { toggle.textContent = audio.paused ? "Play" : "Pause"; };
  toggle.onclick = () => play.click();
  audio.addEventListener("play", syncPlay);
  audio.addEventListener("pause", syncPlay);
  syncPlay();
  panel.querySelector(".transcript-tools").append(toggle);
  const follow = panel.querySelector("[type=checkbox]");
  const list = panel.querySelector(".passages");
  // Older transcripts have no headings. Reuse the existing chapter navigation.
  if (!cues.some(cue => cue.heading)) {
    for (const link of document.querySelectorAll("#episode-chapters a")) {
      const cue = cues.find(item => item.start >= Math.floor(Number(link.hash.slice(3))));
      if (cue) cue.heading = { title: link.firstChild.textContent };
    }
  }
  const passages = groupTranscript(cues);
  const colors = new Map();
  const rows = passages.map(passage => {
    const { heading, speaker, start, text } = passage;
    if (heading) {
      const h = document.createElement("h2");
      if (heading.id) h.id = heading.id;
      h.textContent = heading.title;
      list.append(h);
    }
    const el = document.createElement("div");
    el.className = "passage";
    const link = document.createElement("a");
    link.href = "#t=" + start;
    link.textContent = clock(start);
    link.onclick = event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      seek(passage.start);
    };
    const name = document.createElement("strong");
    name.textContent = speaker;
    const hash = Array.from(speaker).reduce((n, char) => n * 31 + char.codePointAt(0) | 0, 0);
    if (!colors.has(speaker)) {
      let color = Math.abs(hash) % 6;
      const used = new Set(colors.values());
      while (used.size < 6 && used.has(color)) color = (color + 1) % 6;
      colors.set(speaker, color);
    }
    name.dataset.color = colors.get(speaker);
    const copy = document.createElement("button");
    copy.textContent = "Copy link";
    copy.setAttribute("aria-label", "Copy link to " + clock(start));
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(link.href);
        copy.textContent = "Copied";
        setTimeout(() => { copy.textContent = "Copy link"; }, 1800);
      } catch {
        window.prompt("Copy this link", link.href);
      }
    };
    const body = document.createElement("p");
    body.textContent = text;
    el.append(link, name, copy, body);
    list.append(el);
    return { el, link, search: (speaker + " " + text).toLowerCase() };
  });
  transcriptSearch(panel, rows, follow);
  original.forEach(node => node.remove());
  title.after(panel);
  const jump = document.createElement("a");
  jump.href = "#transcript";
  jump.className = "jump-transcript";
  jump.textContent = "Read transcript ↓";
  document.querySelector(".post .player").after(jump);

  let current = -1;
  let position = 0;
  function center() {
    if (follow.checked) rows[current]?.el.scrollIntoView({ block: "center" });
  }
  follow.onchange = center;
  function highlight(seconds) {
    position = seconds;
    const index = passageAt(passages, seconds);
    if (current === index) return;
    rows[current]?.el.removeAttribute("aria-current");
    current = index;
    rows[current]?.el.setAttribute("aria-current", "true");
    center();
  }
  const vtt = document.querySelector("script[data-vtt]")?.dataset.vtt;
  if (vtt) {
    // Read just the cue boundaries independently of audio loading and retries.
    fetch(vtt).then(response => response.ok ? response.text() : "").then(text => {
      const times = Array.from(text.matchAll(/^([\d:.]+) --> /gm), match =>
        match[1].split(":").reduce((n, part) => n * 60 + Number(part), 0));
      if (times.length !== cues.length ||
          cues.some((cue, i) => !Number.isFinite(times[i]) || Math.abs(times[i] - cue.start) > 1)) return;
      passages.forEach((passage, i) => {
        passage.start = times[passage.cueIndex];
        rows[i].link.href = "#t=" + passage.start;
      });
      highlight(position);
    }).catch(() => { /* The rendered transcript already has usable timestamps. */ });
  }
  return highlight;
}

if (typeof module !== "undefined") module.exports = { parseTranscript, groupTranscript, passageAt };
