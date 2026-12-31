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

function setupChapters() {
  const audio = document.querySelector(".post audio");
  let timings = document.querySelector("#timings + p");
  while (timings?.matches("p") && !/^\[?\d+:/.test(timings.textContent.trim())) {
    timings = timings.nextElementSibling;
  }
  if (!audio || !timings?.matches("p")) return;

  const data = document.getElementById("chapter-data");
  const chapters = data ? JSON.parse(data.textContent).filter((chapter) => chapter.toc !== false) : parseTimings(timings.innerText);
  if (!chapters.length) return;

  const controls = document.createElement("div");
  controls.className = "chapter-controls";
  const list = document.createElement("ol");
  list.className = "episode-chapters";
  let current;

  function jump(index) {
    audio.currentTime = chapters[index].startTime;
    update();
  }

  function button(label, step) {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = label;
    el.onclick = () => jump(current + step);
    controls.append(el);
    return el;
  }
  const previous = button("Previous chapter", -1);
  const next = button("Next chapter", 1);
  audio.after(controls);

  const links = chapters.map(({ startTime, title }, index) => {
    const row = document.createElement("li");
    const link = document.createElement("a");
    link.href = "#t=" + startTime;
    const time = document.createElement("span");
    time.textContent = new Date(startTime * 1000).toISOString().slice(11, 19);
    link.append(time, title);
    link.onclick = (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (location.hash !== link.hash) history.pushState(null, "", link.hash);
      jump(index);
    };
    row.append(link);
    list.append(row);
    return link;
  });
  timings.replaceWith(list);

  function update() {
    const index = chapters.findLastIndex(({ startTime }) => startTime <= audio.currentTime);
    if (index === current) return;
    links[current]?.removeAttribute("aria-current");
    current = index;
    links[current]?.setAttribute("aria-current", "true");
    previous.disabled = current <= 0;
    next.disabled = current === chapters.length - 1;
  }
  function seekFromHash() {
    const match = location.hash.match(/^#t=(\d+(?:\.\d+)?)$/);
    if (match && Number.isFinite(Number(match[1]))) audio.currentTime = Number(match[1]);
  }
  audio.addEventListener("timeupdate", update);
  audio.addEventListener("seeking", update);
  window.addEventListener("hashchange", seekFromHash);
  seekFromHash();
  update();
}

if (typeof document !== "undefined") setupChapters();
else module.exports = { parseTimings };
