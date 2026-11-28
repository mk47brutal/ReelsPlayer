import { open } from "@tauri-apps/plugin-dialog";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

const $ = (id) => document.getElementById(id);
const player = $("v");
const stage = $("stage");
const isAndroid = /Android/i.test(navigator.userAgent);
let playbackRequestId = 0;

/* ---------- persistence ---------- */
const load = (k, d) => {
  try { const v = localStorage.getItem("reelplay." + k); return v ? JSON.parse(v) : d; } catch { return d; }
};
const save = (k, v) => { try { localStorage.setItem("reelplay." + k, JSON.stringify(v)); } catch {} };

let folders = load("folders", []);
const likes = new Set(load("likes", []));
let history = load("history", {});
const settings = Object.assign(
  { random: false, autoNext: false, volume: 1, muted: false, filter: "all", last: null, mode: "video", sort: "folder", anVideo: false, fill: false, speed: 1 },
  load("settings", {})
);
const saveSettings = () => save("settings", settings);
const saveLikes = () => save("likes", [...likes]);
const playlists = load("playlists", []); // [{id, name, mode: "video"|"music", items: [path...]}]
const savePlaylists = () => save("playlists", playlists);
let searchQ = "";

/* ---------- state ---------- */
let library = [];
let queue = [];
let idx = 0;
let current = null;
let pendingSeek = 0;
let ready = false;
let lastSave = 0;
let skipCount = 0;
let lastDir = 1;

/* ---------- helpers ---------- */
const fmt = (s) => {
  if (!isFinite(s)) return "0:00";
  s = Math.floor(s);
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const parentDir = (p) => p.slice(0, Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/")));
const lastSeg = (p) => p.slice(Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/")) + 1);
const stripExt = (n) => n.replace(/\.[^.]+$/, "");
const shuffle = (a) => {
  a = a.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

function toast(msg, ms = 1800) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove("show"), ms);
}

/* ---------- smart discovery: filters ---------- */
const isResumable = (path) => {
  const h = history[path];
  return !!(h && h.dur && h.pos > 3 && h.pos < h.dur - 3);
};

const AUDIO_RE = /\.(mp3|m4a|aac|flac|wav|ogg|oga|opus|wma|amr)$/i;
const titleOf = (v) => v.title || stripExt(v.name);
const IMAGE_RE = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i;
const MODE_KIND = { video: "video", music: "audio", photos: "image" };
const modeLib = () => library.filter((v) => v.kind === MODE_KIND[settings.mode]);

function tagLibrary(arr) {
  arr.forEach((v, i) => {
    v._order = i; // original order = newest first on Android (MediaStore DATE_ADDED DESC)
    v.kind = v.kind || (AUDIO_RE.test(v.name || "") ? "audio" : IMAGE_RE.test(v.name || "") ? "image" : "video");
  });
  return arr;
}

const SORTS = [
  ["folder", "Folder"], ["new", "Newest first"], ["old", "Oldest first"],
  ["az", "Name A-Z"], ["za", "Name Z-A"], ["artist", "Artist A-Z"],
  ["long", "Longest"], ["short", "Shortest"], ["big", "Largest file"],
];
function sortList(list) {
  const s = settings.sort;
  if (s === "folder") return list;
  const nm = (v) => titleOf(v).toLowerCase();
  const num = (x) => Number(x) || 0;
  const by = {
    new: (a, b) => a._order - b._order,
    old: (a, b) => b._order - a._order,
    az: (a, b) => nm(a).localeCompare(nm(b), undefined, { numeric: true }),
    za: (a, b) => nm(b).localeCompare(nm(a), undefined, { numeric: true }),
    artist: (a, b) => (a.artist || "~").localeCompare(b.artist || "~") || nm(a).localeCompare(nm(b)),
    long: (a, b) => num(b.duration) - num(a.duration),
    short: (a, b) => num(a.duration) - num(b.duration),
    big: (a, b) => num(b.size) - num(a.size),
  }[s];
  return by ? list.sort(by) : list;
}

const isShort = (v) => v.kind === "video" && Number(v.duration) > 0 && Number(v.duration) <= 61000;

const matchesSearch = (v) => {
  const hay = (titleOf(v) + " " + (v.artist || "") + " " + (v.album || "") + " " + (v.folder || "") + " " + (v.name || "")).toLowerCase();
  return searchQ.split(/\s+/).every((w) => hay.includes(w));
};
function filtered() {
  const l = filteredRaw();
  return searchQ ? l.filter(matchesSearch) : l;
}
function filteredRaw() {
  const f = settings.filter;
  const base = modeLib();
  if (f.startsWith("pl:")) {
    const pl = playlists.find((p) => p.id === f.slice(3));
    if (!pl) return [];
    const byPath = new Map(base.map((v) => [v.path, v]));
    return pl.items.map((x) => byPath.get(x)).filter(Boolean);
  }
  if (f === "continue") {
    return base
      .filter((v) => isResumable(v.path))
      .sort((a, b) => history[b.path].ts - history[a.path].ts);
  }
  if (f === "shorts") return sortList(base.filter(isShort));
  if (f === "liked") return sortList(base.filter((v) => likes.has(v.path)));
  if (f.startsWith("dir:")) {
    const d = f.slice(4);
    return sortList(base.filter((v) => v.dir === d));
  }
  return sortList(base.slice());
}

function rebuildQueue() {
  let list = filtered();
  if (settings.random) list = shuffle(list);
  queue = list;
  if (current) {
    const i = queue.findIndex((v) => v.path === current.path);
    if (i >= 0) {
      if (settings.random && i > 0) {
        const [c] = queue.splice(i, 1);
        queue.unshift(c);
        idx = 0;
      } else {
        idx = i;
      }
      return true;
    }
  }
  idx = 0;
  return false;
}

/* ---------- empty state ---------- */
function emptyMessage() {
  if (searchQ && !queue.length) return `No results for \u201C${searchQ}\u201D.`;
  if (settings.filter.startsWith("pl:") && !queue.length) return "This playlist is empty. Use the Save button on a video or song to add it.";
  const music = settings.mode === "music";
  if (settings.mode === "photos") {
    if (!modeLib().length) return isAndroid
      ? "No photos found. Allow Photos access for ReelPlay in Settings, then tap Rescan."
      : "No photos found. Add a folder that contains pictures.";
    return settings.filter === "liked" ? "No liked photos yet." : "No photos in this view.";
  }
  if (!modeLib().length) {
    if (music) return isAndroid
      ? "No music found. Allow Music and audio access for ReelPlay in Settings, then tap Rescan."
      : "No music found. Add a folder that contains music files.";
    return "Add a folder with videos to start your feed.";
  }
  const what = music ? "songs" : "videos";
  if (settings.filter === "shorts") return "No short videos (60 seconds or less) found.";
  if (settings.filter === "liked") return `No liked ${what} yet. Press L or double-click to like one.`;
  if (settings.filter === "continue") return `Nothing to continue yet. Play part of a ${music ? "song" : "video"} and it will show up here.`;
  return `No ${what} in this view.`;
}
function syncEmpty() {
  if (settings.mode === "photos") { $("empty").classList.remove("show"); return true; }
  const empty = !queue.length;
  $("empty").classList.toggle("show", empty);
  if (empty) {
    $("emptyText").textContent = emptyMessage();
    $("emptyAdd").style.display = modeLib().length ? "none" : "";
    player.pause();
  }
  return empty;
}

/* ---------- playback ---------- */
function tryPlay() {
  player.muted = settings.muted;
  player.volume = settings.volume;
  player.play().catch((e) => {
    if (e && e.name === "NotAllowedError") {
      player.muted = true;
      updateVolUI();
      player.play().catch(() => {});
      toast("Autoplay was blocked, playing muted. Tap the speaker to unmute.");
    } else if (e && e.name !== "AbortError") {
      // e.g. NotSupportedError: the real reason, instead of a misleading autoplay message
      console.warn("play() failed", e);
    }
  });
}

function animate(dir) {
  const w = $("vwrap");
  w.classList.remove("in-next", "in-prev");
  void w.offsetWidth;
  w.classList.add(dir === "next" ? "in-next" : "in-prev");
}

function saveProgress(force) {
  if (!current || !ready || !isFinite(player.duration)) return;
  const now = Date.now();
  if (!force && now - lastSave < 2000) return;
  lastSave = now;
  const pos = player.currentTime;
  const dur = player.duration;
  history[current.path] = { pos: pos > dur - 1 ? 0 : pos, dur, ts: now };
  save("history", history);
}

function playVideo(v, dir) {
  saveProgress(true);
  ready = false;
  current = v;
  settings.last = v.path;
  saveSettings();
  const h = history[v.path];
  pendingSeek = h && h.dur && h.pos > 3 && h.pos < h.dur - 3 ? h.pos : 0;
  player.loop = !settings.autoNext;
  const requestId = ++playbackRequestId;
  if (dir) animate(dir);
  updateUI();

  // Android: MediaStore items are content:// URIs, which the asset protocol can't read.
  // 1) try the real file path (fast, no copy); 2) fall back to a cached copy.
  if (isAndroid) {
    v._copyTried = false;
    player.pause();
    player.removeAttribute("src");
    player.load();
    if (v.filePath) {
      player.src = convertFileSrc(v.filePath);
      tryPlay();
    } else {
      loadViaCopy(v, requestId);
    }
  } else {
    player.src = convertFileSrc(v.filePath || v.path);
    tryPlay();
  }
}

function loadViaCopy(v, requestId) {
  v._copyTried = true;
  toast("Preparing video...", 1500);
  invoke("plugin:media-store|prepare_video", { uri: v.path })
    .then((cachedPath) => {
      if (requestId !== playbackRequestId || !current || current.path !== v.path) return;
      player.src = convertFileSrc(cachedPath);
      tryPlay();
    })
    .catch((e) => {
      if (requestId !== playbackRequestId) return;
      toast("Unable to open video: " + String(e), 4500);
    });
}

function go(delta) {
  if (!queue.length || settings.mode === "photos") return;
  lastDir = delta >= 0 ? 1 : -1;
  let n = idx + delta;
  if (n >= queue.length) {
    if (settings.random) {
      const lastPath = current && current.path;
      queue = shuffle(filtered());
      if (queue.length > 1 && queue[0].path === lastPath) queue.push(queue.shift());
    }
    n = 0;
  } else if (n < 0) {
    n = queue.length - 1;
  }
  idx = n;
  playVideo(queue[n], delta >= 0 ? "next" : "prev");
}

function playFromList(v) {
  const i = queue.findIndex((x) => x.path === v.path);
  if (i < 0) return;
  idx = i;
  playVideo(v, i >= 0 ? "next" : null);
  closeDrawer();
}

function togglePlay() {
  if (!current) return;
  if (player.paused) player.play().catch(() => {}); else player.pause();
}

function seekBy(sec) {
  if (!isFinite(player.duration)) return;
  player.currentTime = Math.max(0, Math.min(player.duration, player.currentTime + sec));
}

/* ---------- likes ---------- */
function toggleLike() {
  if (!current) return;
  if (likes.has(current.path)) {
    likes.delete(current.path);
    toast("Removed from favourites");
  } else {
    likes.add(current.path);
    const p = $("heartpop");
    p.classList.remove("go");
    void p.offsetWidth;
    p.classList.add("go");
  }
  saveLikes();
  updateUI();
  renderDrawer();
}

/* ---------- modes ---------- */
function setRandom(on) {
  settings.random = on;
  saveSettings();
  rebuildQueue();
  updateUI();
  toast(on ? "Random mode on" : "Random mode off");
}
function setAutoNext(on) {
  settings.autoNext = on;
  player.loop = !on;
  saveSettings();
  updateUI();
  toast(on ? "Auto-next on" : "Looping current video");
}
function applyFilter(f) {
  const wasEmpty = $("empty").classList.contains("show");
  settings.filter = f;
  saveSettings();
  const keep = rebuildQueue();
  if (!syncEmpty()) {
    if (!keep) playVideo(queue[0], "next");
    else if (wasEmpty) tryPlay();
  }
  updateUI();
  renderDrawer();
}

/* ---------- UI ---------- */
function updateUI() {
  $("vtitle").textContent = current ? titleOf(current) : "ReelPlay";
  $("vsub").textContent = current
    ? `${current.kind === "audio" && current.artist ? current.artist : current.folder}  \u2022  ${queue.length ? idx + 1 : 0} / ${queue.length}`
    : "";
  updateMusicView();
  const vav = $("vav");
  if (vav && current) {
    vav.style.setProperty("--h", hueOf(current.album || current.artist || current.folder || current.name));
    vav.innerHTML = ico(current.kind === "audio" ? "music" : "film", 22);
  }
  syncNative();
  player.style.objectFit = settings.fill || settings.filter === "shorts" ? "cover" : "contain";
  const tf = $("tgFill");
  if (tf) tf.textContent = "Fill screen: " + (settings.fill ? "ON" : "OFF");
  const liked = current && likes.has(current.path);
  $("likeIcon").innerHTML = liked ? ico("heartFill") : ico("heart");
  $("likeBtn").classList.toggle("on", !!liked);
  $("randBtn").classList.toggle("on", settings.random);
  $("autoBtn").classList.toggle("on", settings.autoNext);
  $("tgRandom").textContent = "Random: " + (settings.random ? "ON" : "OFF");
  $("tgAuto").textContent = "Auto-next: " + (settings.autoNext ? "ON" : "OFF");
  updatePlayIcon();
  updateVolUI();
  document.querySelectorAll("#dlist .item").forEach((el) => {
    el.classList.toggle("active", !!current && el.dataset.path === current.path);
  });
}
function updatePlayIcon() {
  $("playBtn").innerHTML = player.paused ? ico("play") : ico("pause");
  const m = $("music");
  if (m) m.classList.toggle("playing", !player.paused);
  const hint = $("pausehint");
  if (hint) hint.classList.toggle("show", player.paused && !!current && settings.mode === "video");
  syncNative();
}

// Tell the Android shell what is playing so it can keep music alive in the background
// and float the video in a small Picture-in-Picture window when you leave the app.
function syncNative() {
  try {
    const bridge = window.ReelNative;
    if (!bridge) return;
    const loaded = !!current;
    const playing = !player.paused && loaded;
    const musicActive = loaded && settings.mode === "music";
    const video = playing && settings.mode === "video";
    const title = current ? titleOf(current) : "";
    const artist = current && current.artist && current.artist !== "<unknown>" ? current.artist : "";
    if (bridge.setMedia) {
      bridge.setMedia(musicActive, musicActive && playing, video, title, artist, player.videoWidth || 0, player.videoHeight || 0);
    }
  } catch (e) { /* not on Android */ }
}
// Notification / lock-screen buttons call this (from the Android shell).
window.__media = (a) => {
  if (a === "toggle") togglePlay();
  else if (a === "play") { if (current) player.play().catch(() => {}); }
  else if (a === "pause") player.pause();
  else if (a === "next") go(1);
  else if (a === "prev") go(-1);
  else if (a === "close") player.pause();
};
// Called by the Android shell when the PiP window opens / closes: hide the controls in the small window.
window.__pip = (on) => stage.classList.toggle("pip", !!on);
function updateVolUI() {
  const muted = player.muted || player.volume === 0;
  $("muteBtn").innerHTML = muted ? ico("mute") : ico("volume");
  $("vol").value = muted ? 0 : Math.round(player.volume * 100);
}
function updateTime() {
  const d = player.duration;
  $("time").textContent = fmt(player.currentTime) + " / " + fmt(d);
  if (isFinite(d) && d > 0) {
    $("seek").value = Math.round((player.currentTime / d) * 1000);
    $("seek").style.setProperty("--p", ((player.currentTime / d) * 100).toFixed(1) + "%");
  }
}

function renderDrawer() {
  renderModeControls();
  // folders
  const fl = $("folders");
  fl.innerHTML = "";
  if (!folders.length) fl.innerHTML = '<div class="frow">No folders yet.</div>';
  folders.forEach((f) => {
    const row = document.createElement("div");
    row.className = "frow";
    row.innerHTML = `<span title="${esc(f)}">${esc(f)}</span><a>remove</a>`;
    row.querySelector("a").onclick = () => {
      folders = folders.filter((x) => x !== f);
      save("folders", folders);
      refresh();
    };
    fl.appendChild(row);
  });

  // tabs: All / Liked / Continue / per-folder
  const tabs = $("tabs");
  tabs.innerHTML = "";
  const mk = (label, f) => {
    const b = document.createElement("button");
    b.className = "tab" + (settings.filter === f ? " active" : "");
    b.textContent = label;
    b.onclick = () => applyFilter(f);
    tabs.appendChild(b);
  };
  const base = modeLib();
  const contCount = base.filter((v) => isResumable(v.path)).length;
  const likedCount = base.filter((v) => likes.has(v.path)).length;
  mk(`All (${base.length})`, "all");
  if (settings.mode === "video") mk(`Shorts (${base.filter(isShort).length})`, "shorts");
  mk(`Liked (${likedCount})`, "liked");
  mk(`Continue (${contCount})`, "continue");
  const dirs = new Map();
  base.forEach((v) => dirs.set(v.dir, (dirs.get(v.dir) || 0) + 1));
  if (dirs.size > 1) {
    [...dirs.entries()].forEach(([d, n]) => mk(`${lastSeg(d)} (${n})`, "dir:" + d));
  }
  const basePaths = new Set(base.map((v) => v.path));
  playlists.filter((p) => p.mode === settings.mode).forEach((p) => {
    mk(`${p.name} (${p.items.filter((x) => basePaths.has(x)).length})`, "pl:" + p.id);
  });
  const pa = $("plActions");
  if (pa) pa.style.display = settings.filter.startsWith("pl:") ? "block" : "none";
  const st = $("searchTop");
  if (st) st.classList.toggle("on", !!searchQ);

  // list
  const list = $("dlist");
  list.innerHTML = "";
  if (settings.mode === "photos") { renderGallery(); return; }
  filtered().forEach((v) => {
    const el = document.createElement("div");
    el.className = "item";
    el.dataset.path = v.path;
    const h = history[v.path];
    const pct = h && h.dur ? Math.min(100, Math.round((h.pos / h.dur) * 100)) : 0;
    const hue = hueOf(v.album || v.artist || v.folder || v.name);
    el.innerHTML =
      `<div class="av" style="--h:${hue}">${ico(v.kind === "audio" ? "music" : "film", 20)}</div>` +
      `<div class="meta"><div class="nm">${esc(titleOf(v))}</div>` +
      `<div class="fd">${esc(v.kind === "audio" && v.artist ? v.artist + (v.album ? " \u2022 " + v.album : "") : v.folder)}${v.duration ? " \u2022 " + fmt(v.duration / 1000) : ""}</div>` +
      (pct > 0 ? `<div class="pb"><i style="width:${pct}%"></i></div>` : "") +
      `</div>` + (likes.has(v.path) ? `<span class="hrt">${ico("heartFill", 16)}</span>` : "");
    el.onclick = () => playFromList(v);
    list.appendChild(el);
  });
  document.querySelectorAll("#dlist .item").forEach((el) => {
    el.classList.toggle("active", !!current && el.dataset.path === current.path);
  });
}

function openDrawer() { renderDrawer(); $("drawer").classList.add("open"); $("scrim").classList.add("show"); }
function closeDrawer() { $("drawer").classList.remove("open"); $("scrim").classList.remove("show"); }
const drawerOpen = () => $("drawer").classList.contains("open");

/* ---------- library scanning ---------- */
// Only one scan / permission request at a time. Android rejects a second permission
// request while the first dialog is open ("Can request only one set of permissions").
let refreshPromise = null;
function refresh() {
  if (refreshPromise) return refreshPromise;
  refreshPromise = doRefresh().finally(() => { refreshPromise = null; });
  return refreshPromise;
}

async function doRefresh() {
  const map = new Map();

  if (isAndroid) {
    try {
      try {
        await invoke("plugin:media-store|request_video_permissions");
      } catch (pe) {
        toast("Permission request failed: " + String(pe), 4000);
      }
      const response = await invoke("plugin:media-store|scan_videos");
      const found = Array.isArray(response) ? response : (response?.videos || []);
      console.log("scan_videos returned", found.length, "videos");
      for (const v of found) {
        v.dir = v.dir || "Videos";
        v.folder = v.folder || lastSeg(v.dir) || "Videos";
        map.set(v.path, v);
      }
    } catch (e) {
      toast("Video access is required to scan your library: " + String(e), 5000);
    }
  } else {
    for (const f of folders) {
      try {
        const r = await invoke("scan_folder", { path: f });
        for (const v of r) {
          v.dir = parentDir(v.path);
          v.folder = lastSeg(v.dir);
          map.set(v.path, v);
        }
      } catch (e) {
        toast("Can't read folder: " + f, 3500);
      }
    }
  }

  library = tagLibrary([...map.values()]).sort(
    (a, b) => a.dir.localeCompare(b.dir) || b.name.localeCompare(a.name, undefined, { numeric: true })
  );

  if (!library.length) {
    current = null;
    queue = [];
    idx = 0;
    player.pause();
    player.removeAttribute("src");
    player.load();
    syncEmpty();
    updateUI();
    renderDrawer();
    if (isAndroid) {
      $("emptyText").textContent = "No videos found. Allow ReelPlay video access and tap Rescan.";
      $("emptyAdd").style.display = "none";
    }
    return;
  }

  if (settings.filter.startsWith("dir:") && !library.some((v) => "dir:" + v.dir === settings.filter)) {
    settings.filter = "all";
    saveSettings();
  }

  const stillThere = current && library.some((v) => v.path === current.path);
  let startWith = null;
  if (!stillThere) {
    current = null;
    startWith = library.find((v) => v.path === settings.last) || null;
  } else {
    current = library.find((v) => v.path === current.path);
  }

  rebuildQueue();
  if (!syncEmpty() && !stillThere) {
    let i = startWith ? queue.findIndex((v) => v.path === startWith.path) : -1;
    if (i < 0) i = 0;
    idx = i;
    playVideo(queue[i], null);
  }
  updateUI();
  renderDrawer();
}

async function addFolder() {
  if (isAndroid) {
    await refresh();
    toast(library.length
      ? "Found " + library.length + " videos. Use the folder tabs in Library to browse."
      : "No videos found. Allow video access in Settings > Apps > ReelPlay.", 3500);
    return;
  }
  try {
    const dir = await open({ directory: true, multiple: false });
    if (dir && !folders.includes(dir)) {
      folders.push(dir);
      save("folders", folders);
      await refresh();
    }
  } catch (e) {
    toast("Dialog error: " + e, 4000);
  }
}

/* ---------- fullscreen ---------- */
async function toggleFullscreen() {
  try {
    const w = getCurrentWindow();
    await w.setFullscreen(!(await w.isFullscreen()));
  } catch {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {}
  }
}
async function exitFullscreen() {
  try { await getCurrentWindow().setFullscreen(false); } catch {}
}

/* ---------- video events ---------- */
player.addEventListener("loadedmetadata", () => {
  if (pendingSeek) {
    player.currentTime = pendingSeek;
    toast("Resumed at " + fmt(pendingSeek));
    pendingSeek = 0;
  }
  ready = true;
  updateTime();
});
player.addEventListener("timeupdate", () => { updateTime(); saveProgress(false); });
player.addEventListener("play", updatePlayIcon);
player.addEventListener("pause", () => { updatePlayIcon(); saveProgress(true); });
player.addEventListener("playing", () => { skipCount = 0; });
player.addEventListener("ended", () => { if (settings.autoNext) go(1); });
player.addEventListener("error", () => {
  if (!current) return;
  if (isAndroid && !current._copyTried) {
    loadViaCopy(current, playbackRequestId);
    return;
  }
  toast("Can't play this file (codec not supported). Skipping...", 2500);
  skipCount++;
  if (skipCount <= queue.length) setTimeout(() => go(lastDir), 1200);
});
window.addEventListener("beforeunload", () => saveProgress(true));

/* ---------- gestures: swipe, tap, double-tap ---------- */
const vwrap = $("vwrap");
let pd = null;
let lastTap = 0;
let tapTimer = null;
let holdT = 0;
let holding = false;

function skipBy(sec) {
  if (!current || !isFinite(player.duration)) return;
  seekBy(sec);
  const el = $(sec < 0 ? "skipL" : "skipR");
  if (!el) return;
  el.textContent = sec < 0 ? "\u00AB " + Math.abs(sec) + "s" : sec + "s \u00BB";
  el.classList.remove("go");
  void el.offsetWidth;
  el.classList.add("go");
}
function endHold() {
  clearTimeout(holdT);
  if (!holding) return false;
  holding = false;
  player.playbackRate = settings.speed || 1;
  const hh = $("holdhint");
  if (hh) hh.classList.remove("show");
  return true;
}

function tap(x) {
  const now = Date.now();
  if (now - lastTap < 300) {
    clearTimeout(tapTimer);
    lastTap = 0;
    const r = x / (stage.clientWidth || innerWidth);
    if (settings.mode !== "photos" && r < 0.3) skipBy(-10);
    else if (settings.mode !== "photos" && r > 0.7) skipBy(10);
    else toggleLike();
  } else {
    lastTap = now;
    tapTimer = setTimeout(togglePlay, 260);
  }
}
vwrap.addEventListener("pointerdown", (e) => {
  pd = { x: e.clientX, y: e.clientY };
  try { vwrap.setPointerCapture(e.pointerId); } catch {}
  clearTimeout(holdT);
  holdT = setTimeout(() => {
    if (pd && current && !player.paused && settings.mode !== "photos") {
      holding = true;
      player.playbackRate = 2;
      const hh = $("holdhint");
      if (hh) hh.classList.add("show");
    }
  }, 450);
});
vwrap.addEventListener("pointermove", (e) => {
  if (pd && !holding && (Math.abs(e.clientX - pd.x) > 10 || Math.abs(e.clientY - pd.y) > 10)) clearTimeout(holdT);
});
vwrap.addEventListener("pointerup", (e) => {
  if (!pd) return;
  if (endHold()) { pd = null; return; }
  clearTimeout(holdT);
  const dx = e.clientX - pd.x;
  const dy = e.clientY - pd.y;
  pd = null;
  if (Math.abs(dy) > 70 && Math.abs(dy) > Math.abs(dx)) { go(dy < 0 ? 1 : -1); return; }
  if (Math.abs(dx) < 10 && Math.abs(dy) < 10) tap(e.clientX);
});
vwrap.addEventListener("pointercancel", () => { pd = null; endHold(); });

let wheelLock = false;
stage.addEventListener("wheel", (e) => {
  e.preventDefault();
  if (wheelLock || Math.abs(e.deltaY) < 15) return;
  wheelLock = true;
  go(e.deltaY > 0 ? 1 : -1);
  setTimeout(() => { wheelLock = false; }, 600);
}, { passive: false });

/* ---------- controls ---------- */
$("playBtn").onclick = togglePlay;
$("likeBtn").onclick = toggleLike;
$("randBtn").onclick = () => setRandom(!settings.random);
$("autoBtn").onclick = () => setAutoNext(!settings.autoNext);
$("libBtn").onclick = openDrawer;
$("closeDrawer").onclick = closeDrawer;
$("scrim").onclick = closeDrawer;
$("fsBtn").onclick = toggleFullscreen;
$("addBtn").onclick = addFolder;
$("emptyAdd").onclick = addFolder;
$("rescanBtn").onclick = () => { refresh(); toast("Rescanned folders"); };
$("tgRandom").onclick = () => setRandom(!settings.random);
$("tgAuto").onclick = () => setAutoNext(!settings.autoNext);
$("clearHist").onclick = () => { history = {}; save("history", history); renderDrawer(); toast("Watch history cleared"); };

$("muteBtn").onclick = () => {
  player.muted = !player.muted;
  settings.muted = player.muted;
  if (!player.muted && player.volume === 0) { player.volume = 0.5; settings.volume = 0.5; }
  saveSettings();
  updateVolUI();
};
$("vol").oninput = (e) => {
  const v = Number(e.target.value) / 100;
  player.volume = v;
  player.muted = v === 0;
  settings.volume = v;
  settings.muted = player.muted;
  saveSettings();
  updateVolUI();
};
$("seek").oninput = (e) => {
  if (isFinite(player.duration)) player.currentTime = (Number(e.target.value) / 1000) * player.duration;
};

// stop buttons/sliders from keeping focus (so Space and arrows go to our handler)
document.addEventListener("click", (e) => { if (e.target.closest("button")) e.target.closest("button").blur(); });
["seek", "vol"].forEach((id) => $(id).addEventListener("change", (e) => e.target.blur()));

/* ---------- keyboard ---------- */
window.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key;
  // Don't steal keys while the user is typing in a text box or choosing from a dropdown
  const t = e.target;
  const typing = t && (t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT" ||
    (t.tagName === "INPUT" && t.type !== "range"));
  if (typing && k !== "Escape") return;
  let handled = true;
  switch (k) {
    case "ArrowDown": case "j": case "J": go(1); break;
    case "ArrowUp": case "k": case "K": go(-1); break;
    case "ArrowRight": seekBy(5); break;
    case "ArrowLeft": seekBy(-5); break;
    case " ": togglePlay(); break;
    case "l": case "L": toggleLike(); break;
    case "m": case "M": $("muteBtn").click(); break;
    case "r": case "R": setRandom(!settings.random); break;
    case "f": case "F": toggleFullscreen(); break;
    case "b": case "B": drawerOpen() ? closeDrawer() : openDrawer(); break;
    case "Escape": if (drawerOpen()) closeDrawer(); else exitFullscreen(); break;
    default: handled = false;
  }
  if (handled) {
    e.preventDefault();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }
}, true);

/* ---------- auto-hide controls ---------- */
let idleTimer = null;
function wake() {
  stage.classList.remove("idle");
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { if (!player.paused && !drawerOpen()) stage.classList.add("idle"); }, 2500);
}
stage.addEventListener("mousemove", wake);
stage.addEventListener("pointerdown", wake);
wake();

/* ---------- shared design system: icons, theme, gallery ---------- */
const ICONS = {
  heart: '<path d="M12 21s-7-4.5-9.5-9A5.5 5.5 0 0 1 12 6a5.5 5.5 0 0 1 9.5 6C19 16.5 12 21 12 21z"/>',
  heartFill: '<path fill="currentColor" d="M12 21s-7-4.5-9.5-9A5.5 5.5 0 0 1 12 6a5.5 5.5 0 0 1 9.5 6C19 16.5 12 21 12 21z"/>',
  shuffle: '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
  next: '<path d="M5 4l10 8-10 8zM19 5v14"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  play: '<path fill="currentColor" d="M7 4l13 8-13 8z"/>',
  pause: '<path fill="currentColor" d="M7 4h4v16H7zM13 4h4v16h-4z"/>',
  volume: '<path d="M11 5 6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
  mute: '<path d="M11 5 6 9H3v6h3l5 4zM16 9l5 6M21 9l-5 6"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-8 8"/>',
  close: '<path d="M5 5l14 14M19 5 5 19"/>',
  left: '<path d="m15 5-7 7 7 7"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
  slideshow: '<path d="M4 5h16v14H4zM10 9l5 3-5 3z"/>',
  share: '<path d="M22 3 11 14M22 3l-7 19-4-8-8-4z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  listPlus: '<path d="M3 6h13M3 12h9M3 18h9M18 14v6M15 17h6"/>',
  check: '<path d="m5 12 5 5L20 7"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
};
function ico(name, size = 24) {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;
}

const THEME_CSS = `
:root{--accent:#fe2c55;--glass:rgba(18,18,26,.58);--glass-b:rgba(255,255,255,.09);--panel:#14141b;--panel2:#1f1f29;--mut:#9a9aa8;--top:calc(max(env(safe-area-inset-top,0px),24px) + 8px);--bot:env(safe-area-inset-bottom,0px)}
body{font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.btn{border-radius:12px;padding:11px 18px}
.rbtn{width:52px;padding:11px 0 8px;border-radius:20px;background:var(--glass);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid var(--glass-b);font-size:0;gap:5px}
.rbtn svg{width:24px;height:24px}.rbtn small{font-size:10px;font-weight:600;opacity:.92}
#rail{gap:12px;right:12px;bottom:calc(132px + var(--bot))}
.cbtn{width:42px;height:42px;display:flex;align-items:center;justify-content:center;font-size:0;border-radius:50%}
.cbtn svg{width:22px;height:22px}
#playBtn{background:#fff;color:#000}#playBtn:hover{background:#e9e9ee}
#bar{padding-bottom:calc(14px + var(--bot))}
input[type=range]{-webkit-appearance:none;appearance:none;background:transparent;height:22px}
input[type=range]::-webkit-slider-runnable-track{height:4px;border-radius:4px;background:rgba(255,255,255,.28)}
input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;margin-top:-5px;border-radius:50%;background:#fff;box-shadow:0 0 0 3px rgba(254,44,85,.55)}
#modebar{position:absolute;top:var(--top);left:50%;transform:translateX(-50%);display:flex;gap:2px;padding:4px;border-radius:999px;background:var(--glass);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid var(--glass-b);z-index:12;transition:opacity .25s}
#modebar button{display:flex;align-items:center;gap:6px;padding:7px 13px;border-radius:999px;font-size:13px;font-weight:600;color:#cfcfda}
#modebar button svg{width:16px;height:16px}
#modebar button em{font-style:normal;font-size:10px;opacity:.7}
#modebar button.active{background:#fff;color:#000}
@media(max-width:380px){#modebar button{padding:7px 10px}#modebar button em{display:none}}
#stage.idle #modebar{opacity:0}
#stage.pip #modebar{display:none}
#stage.photos #bar,#stage.photos #rail,#stage.photos #info{display:none!important}
#stage.viewing #modebar{display:none}
#toast{top:calc(var(--top) + 54px)}
#drawer{padding-top:env(safe-area-inset-top,0px);background:var(--panel)}
.dsec{padding:14px 16px}.dhead h3{font-size:18px}
.tab{padding:7px 13px;border-radius:999px;background:var(--panel2);font-size:12px;font-weight:600}
.item{padding:10px 16px;gap:12px}
.item .av{width:42px;height:42px;border-radius:12px;flex:none;display:flex;align-items:center;justify-content:center;color:#fff;background:linear-gradient(135deg,hsl(var(--h) 70% 52%),hsl(calc(var(--h) + 50) 75% 40%))}
.item .nm{font-size:14px;font-weight:600}.item .hrt{display:flex;color:var(--accent)}
#gallery{position:absolute;inset:0;display:none;flex-direction:column;background:#0b0b10;z-index:6}
#gallery.show{display:flex}
.ghead{display:flex;align-items:center;gap:10px;padding:calc(var(--top) + 52px) 14px 10px}
.ghead h2{margin:0;flex:1;font-size:20px;font-weight:700}
.gbtn{width:42px;height:42px;border-radius:12px;background:var(--panel2);display:flex;align-items:center;justify-content:center}
#ggrid{flex:1;overflow-y:auto;display:grid;grid-template-columns:repeat(3,1fr);gap:3px;padding:0 3px calc(20px + var(--bot));align-content:start;-webkit-user-select:none}
@media(min-width:700px){#ggrid{grid-template-columns:repeat(6,1fr)}}
.gt{position:relative;aspect-ratio:1;background:#1a1a22;overflow:hidden;border-radius:6px;cursor:pointer}
.gt img{width:100%;height:100%;object-fit:cover;display:block}
.gt .hrt{position:absolute;right:5px;bottom:5px;color:var(--accent);display:flex;filter:drop-shadow(0 1px 3px rgba(0,0,0,.7))}
.gempty{grid-column:1/-1;text-align:center;color:var(--mut);padding:70px 24px;line-height:1.6}
#viewer{position:absolute;inset:0;background:#000;display:none;z-index:8;touch-action:none}
#viewer.show{display:block}
#vimg{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;transition:transform .18s}
.vtop,.vbot{position:absolute;left:0;right:0;display:flex;align-items:center;gap:10px;padding:12px 14px;z-index:2;transition:opacity .2s}
.vtop{top:0;padding-top:var(--top);background:linear-gradient(rgba(0,0,0,.65),transparent)}
.vtop .t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.vtop small{display:block;font-weight:400;opacity:.7;font-size:12px}
.vbot{bottom:0;justify-content:center;gap:18px;padding-bottom:calc(14px + var(--bot));background:linear-gradient(transparent,rgba(0,0,0,.65))}
.vbtn{width:46px;height:46px;border-radius:50%;background:var(--glass);border:1px solid var(--glass-b);display:flex;align-items:center;justify-content:center}
.vbtn.on{color:var(--accent)}
#viewer.ui-hidden .vtop,#viewer.ui-hidden .vbot{opacity:0;pointer-events:none}

/* ---- reels-style polish ---- */
#rail{gap:20px;right:8px;bottom:calc(150px + var(--bot));align-items:center}
.rbtn{width:58px;padding:0;gap:4px;background:none!important;border:0!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;color:#fff;filter:drop-shadow(0 1px 4px rgba(0,0,0,.6))}
.rbtn:hover{background:none!important}
.rbtn svg{width:32px;height:32px;stroke-width:1.7}
#likeBtn svg{width:35px;height:35px}
.rbtn small{font-size:11px;font-weight:600;opacity:1;text-shadow:0 1px 3px rgba(0,0,0,.7)}
.rbtn.on{color:var(--accent)}
.rbtn.on svg{animation:rpop .35s ease-out}
@keyframes rpop{0%{transform:scale(.6)}60%{transform:scale(1.25)}100%{transform:scale(1)}}
#modebar{background:none!important;border:0!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;padding:0;gap:22px}
#modebar button{position:relative;padding:6px 2px;background:none!important;border-radius:0;color:rgba(255,255,255,.62);font-size:16px;font-weight:700;text-shadow:0 1px 4px rgba(0,0,0,.65)}
#modebar button svg,#modebar button em{display:none}
#modebar button.active{color:#fff}
#modebar button.active::after{content:"";position:absolute;left:22%;right:22%;bottom:-3px;height:3px;border-radius:2px;background:#fff}
#stage::before{content:"";position:absolute;left:0;right:0;top:0;height:130px;background:linear-gradient(rgba(0,0,0,.5),transparent);z-index:9;pointer-events:none}
#stage.photos::before{display:none}
#bar{padding:34px 16px calc(10px + var(--bot))}
#playBtn,#playBtn:hover{background:none;color:#fff}
#playBtn svg{width:26px;height:26px}
#seek::-webkit-slider-runnable-track{height:3px;background:linear-gradient(to right,#fff var(--p,0%),rgba(255,255,255,.28) var(--p,0%))}
#seek::-webkit-slider-thumb{width:10px;height:10px;margin-top:-3.5px;box-shadow:none}
#pausehint{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) scale(.8);opacity:0;pointer-events:none;z-index:4;transition:opacity .18s,transform .18s;color:#fff;filter:drop-shadow(0 4px 16px rgba(0,0,0,.55))}
#pausehint.show{opacity:.92;transform:translate(-50%,-50%) scale(1)}
#stage.music #pausehint,#stage.photos #pausehint{display:none}
#info{display:grid;grid-template-columns:auto 1fr;column-gap:12px;align-items:center;bottom:calc(96px + var(--bot))}
#vav{grid-row:1/3;width:46px;height:46px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:#fff;border:2px solid #fff;background:linear-gradient(135deg,hsl(var(--h,340) 75% 55%),hsl(calc(var(--h,340) + 55) 80% 42%))}
#vtitle{font-size:16px;font-weight:700}
.gt .ph{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#3a3a46}

/* ---- motion ---- */
:root{--ease:cubic-bezier(.22,1,.36,1)}
@keyframes reelInNext{from{transform:translateY(34%) scale(.95);opacity:0}to{transform:none;opacity:1}}
@keyframes reelInPrev{from{transform:translateY(-34%) scale(.95);opacity:0}to{transform:none;opacity:1}}
@keyframes modeInR{from{transform:translateX(16%);opacity:0}to{transform:none;opacity:1}}
@keyframes modeInL{from{transform:translateX(-16%);opacity:0}to{transform:none;opacity:1}}
#vwrap.in-next{animation:reelInNext .42s var(--ease)}
#vwrap.in-prev{animation:reelInPrev .42s var(--ease)}
#vwrap.m-r{animation:modeInR .4s var(--ease)}
#vwrap.m-l{animation:modeInL .4s var(--ease)}
#modebar button{transition:color .25s}
#mind{position:absolute;bottom:-3px;height:3px;border-radius:2px;background:#fff;left:0;width:0;transition:left .38s var(--ease),width .38s var(--ease);pointer-events:none}
#modebar button.active::after{display:none}
#scrim{display:block!important;opacity:0;pointer-events:none;transition:opacity .35s ease}
#scrim.show{opacity:1;pointer-events:auto}
#drawer{transition:transform .4s var(--ease)}
@keyframes itemIn{from{opacity:0;transform:translateX(-14px)}to{opacity:1;transform:none}}
.item{animation:itemIn .38s var(--ease) both;transition:background .2s}
.item:nth-child(2){animation-delay:.03s}.item:nth-child(3){animation-delay:.06s}.item:nth-child(4){animation-delay:.09s}
.item:nth-child(5){animation-delay:.12s}.item:nth-child(6){animation-delay:.15s}.item:nth-child(7){animation-delay:.18s}
.item:nth-child(n+8){animation-delay:.21s}
.tab,.btn{transition:background .22s,transform .15s,color .22s}
.tab:active,.btn:active{transform:scale(.95)}
.rbtn svg,.cbtn svg,.vbtn svg,.gbtn svg{transition:transform .18s var(--ease)}
.rbtn:active svg,.cbtn:active svg,.vbtn:active svg,.gbtn:active svg{transform:scale(.82)}
.rbtn,.cbtn,.vbtn,.gbtn{transition:color .2s,background .2s,opacity .2s}
#toast{transform:translate(-50%,-14px);transition:opacity .25s,transform .35s var(--ease)}
#toast.show{transform:translate(-50%,0)}
#empty{opacity:0;pointer-events:none;display:flex!important;transition:opacity .3s}
#empty.show{opacity:1;pointer-events:auto}
@keyframes galIn{from{opacity:0;transform:translateY(18px)}to{opacity:1;transform:none}}
#gallery.show{animation:galIn .38s var(--ease)}
@keyframes tileIn{from{opacity:0;transform:scale(.92)}to{opacity:1;transform:none}}
.gt{animation:tileIn .38s var(--ease) both;transition:transform .15s}
.gt:active{transform:scale(.95)}
.gt img{opacity:0;transform:scale(1.07);transition:opacity .45s ease,transform .6s var(--ease)}
.gt img.loaded{opacity:1;transform:none}
@keyframes vwIn{from{opacity:0;transform:scale(.92)}to{opacity:1;transform:none}}
@keyframes vwOut{from{opacity:1;transform:none}to{opacity:0;transform:scale(.94)}}
#viewer.show{animation:vwIn .32s var(--ease)}
#viewer.show.closing{animation:vwOut .22s ease-in forwards}
#vimg{opacity:0;transition:opacity .28s ease,transform .22s var(--ease)}
#vimg.ready{opacity:1}
@keyframes imgSlideN{from{translate:7% 0}to{translate:0 0}}
@keyframes imgSlideP{from{translate:-7% 0}to{translate:0 0}}
#vimg.sn{animation:imgSlideN .36s var(--ease)}
#vimg.sp{animation:imgSlideP .36s var(--ease)}
@keyframes mSwap{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}
@keyframes lblPop{from{transform:scale(.6);opacity:0}to{transform:none;opacity:1}}
#music.swap #mTitle,#music.swap #mArtist,#music.swap #mAlbum,#music.swap .eq{animation:mSwap .5s var(--ease) both}
#music.swap #mArtist{animation-delay:.05s}#music.swap #mAlbum{animation-delay:.1s}
#music.swap .disc .lbl{animation:lblPop .55s var(--ease)}
#music.show{animation:galIn .4s var(--ease)}
#v{will-change:opacity}
/* ---- gallery grid: fixed square cells so photos can never overlap ---- */
#ggrid{min-height:0;align-items:start;grid-auto-rows:auto;grid-template-columns:repeat(3,minmax(0,1fr))}
@media(min-width:700px){#ggrid{grid-template-columns:repeat(6,minmax(0,1fr))}}
.gt{position:relative;display:block;width:100%;height:0;padding-bottom:100%;aspect-ratio:auto;overflow:hidden;min-width:0}
.gt img,.gt .ph{position:absolute;left:0;top:0;width:100%;height:100%;max-width:none}
.gt img{object-fit:cover}
/* ---- search, speed, sleep, playlists, gesture hints ---- */
#searchTop{position:absolute;right:10px;top:var(--top);width:42px;height:42px;display:flex;align-items:center;justify-content:center;color:#fff;z-index:12;filter:drop-shadow(0 1px 4px rgba(0,0,0,.6));transition:opacity .25s,color .2s}
#searchTop svg{width:26px;height:26px}
#searchTop.on{color:var(--accent)}
#stage.idle #searchTop{opacity:0}
#stage.pip #searchTop,#stage.viewing #searchTop{display:none}
#searchIn,#speedSel,#sleepSel{width:100%;background:#22222b;color:#fff;border:0;border-radius:10px;padding:10px 12px;font-size:14px;outline:none}
#searchIn{margin-bottom:12px}
.pair{display:flex;gap:10px;margin-top:10px}.pair>div{flex:1;min-width:0}
.skiph{position:absolute;top:50%;margin-top:-36px;width:72px;height:72px;border-radius:50%;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;font-weight:700;font-size:14px;opacity:0;pointer-events:none;z-index:7}
#skipL{left:10%}#skipR{right:10%}
@keyframes skipGo{0%{opacity:0;transform:scale(.7)}18%{opacity:1;transform:scale(1)}70%{opacity:1}100%{opacity:0;transform:scale(1.08)}}
.skiph.go{animation:skipGo .65s ease-out}
#holdhint{position:absolute;left:50%;top:calc(var(--top) + 46px);transform:translateX(-50%) translateY(-6px);padding:6px 14px;border-radius:999px;background:rgba(0,0,0,.55);font-size:13px;font-weight:700;opacity:0;pointer-events:none;z-index:12;transition:opacity .2s,transform .25s var(--ease)}
#holdhint.show{opacity:1;transform:translateX(-50%)}
#plscrim{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:25;opacity:0;pointer-events:none;transition:opacity .3s}
#plscrim.show{opacity:1;pointer-events:auto}
#plsheet{position:fixed;left:0;right:0;bottom:0;max-height:72vh;background:#14141b;border-radius:22px 22px 0 0;z-index:26;transform:translateY(105%);transition:transform .42s var(--ease);display:flex;flex-direction:column;padding:8px 16px calc(16px + var(--bot))}
#plsheet.show{transform:none}
#plsheet .grab{width:42px;height:4px;border-radius:2px;background:#3a3a46;margin:6px auto 12px}
#plsheet h3{margin:0 0 10px;font-size:17px}
#plList{overflow-y:auto;flex:1;min-height:0}
.plrow{display:flex;align-items:center;gap:12px;width:100%;padding:13px 4px;border-bottom:1px solid #1f1f29;text-align:left}
.plrow .plname{flex:1;font-weight:600;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.plrow .plcount{color:#8a8a98;font-size:12px}
.plrow .plchk{width:22px;color:var(--accent);display:flex}
.plempty{color:#8a8a98;padding:18px 4px;font-size:14px}
.plnew{display:flex;gap:8px;margin-top:12px}
.plnew input{flex:1;background:#22222b;color:#fff;border:0;border-radius:12px;padding:12px 14px;font-size:14px;outline:none;min-width:0}
#rail{gap:15px}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.01ms!important;animation-delay:0s!important;transition-duration:.01ms!important}}
`;

/* gallery + viewer */
const gTiles = new Map();
let gKey = "", gShown = 0, gObs = null, vIdx = -1, vTimer = null, vZoom = false;
const GCHUNK = 60;
const nativeThumbs = () => !!(window.ReelNative && window.ReelNative.requestThumbs);
const imgSrc = (v) => (v && v.filePath ? convertFileSrc(v.filePath) : null);

function tileHTML(v, i) {
  // On Android the grid only ever shows small cached thumbnails made by the app (see __thumb below);
  // loading the full-size photos here ran the WebView out of memory and crashed it.
  const src = nativeThumbs() ? null : imgSrc(v);
  return `<div class="gt" data-i="${i}" data-u="${esc(v.path)}">${src ? `<img loading="lazy" decoding="async" src="${src}" alt="" onload="this.classList.add('loaded')">` : `<span class="ph">${ico("image", 22)}</span>`}${likes.has(v.path) ? `<span class="hrt">${ico("heartFill", 16)}</span>` : ""}</div>`;
}
window.__thumb = (uri, path) => {
  const el = gTiles.get(uri);
  if (!el || el.querySelector("img")) return;
  const img = new Image();
  img.decoding = "async";
  img.alt = "";
  img.onload = () => img.classList.add("loaded");
  img.src = convertFileSrc(path);
  el.prepend(img);
  const ph = el.querySelector(".ph");
  if (ph) ph.remove();
};
function renderGallery(force) {
  const g = $("gallery");
  if (!g) return;
  const on = settings.mode === "photos";
  g.classList.toggle("show", on);
  stage.classList.toggle("photos", on);
  if (!on) { gKey = ""; return; }
  const key = [settings.filter, settings.sort, searchQ, queue.length, library.length].join("|");
  if (!force && key === gKey) return;
  gKey = key;
  $("gTitle").textContent = `Photos (${queue.length})`;
  const grid = $("ggrid");
  grid.scrollTop = 0;
  if (!queue.length) {
    grid.innerHTML = `<div class="gempty">${esc(emptyMessage())}<br><br><button class="btn" id="gRescan">Rescan</button></div>`;
    $("gRescan").onclick = () => refresh();
    return;
  }
  grid.innerHTML = "";
  gTiles.clear();
  gShown = 0;
  addTiles();
}
function addTiles() {
  const grid = $("ggrid");
  const old = grid.querySelector(".gsent");
  if (old) old.remove();
  if (gObs) gObs.disconnect();
  const end = Math.min(queue.length, gShown + GCHUNK);
  let html = "";
  for (let i = gShown; i < end; i++) html += tileHTML(queue[i], i);
  grid.insertAdjacentHTML("beforeend", html);
  const fresh = [...grid.querySelectorAll(".gt:not([data-seen])")];
  fresh.forEach((el) => { el.dataset.seen = "1"; gTiles.set(el.dataset.u, el); });
  if (nativeThumbs() && fresh.length) {
    try { window.ReelNative.requestThumbs(JSON.stringify(fresh.map((el) => el.dataset.u))); } catch (e) { /* ignore */ }
  }
  gShown = end;
  if (gShown < queue.length) {
    const sent = document.createElement("div");
    sent.className = "gsent";
    sent.style.cssText = "grid-column:1/-1;height:1px";
    grid.appendChild(sent);
    gObs = new IntersectionObserver((e) => { if (e[0].isIntersecting) addTiles(); }, { root: grid, rootMargin: "800px" });
    gObs.observe(sent);
  }
}

async function showViewerImage() {
  const v = queue[vIdx];
  if (!v) return;
  vZoom = false;
  const img = $("vimg");
  img.style.transform = "";
  $("vName").innerHTML = `${esc(titleOf(v))}<small>${esc(v.folder || "")} \u2022 ${vIdx + 1} / ${queue.length}</small>`;
  $("vLike").classList.toggle("on", likes.has(v.path));
  $("vLike").innerHTML = ico(likes.has(v.path) ? "heartFill" : "heart");
  let src = imgSrc(v);
  if (!src && isAndroid) {
    try { src = convertFileSrc(await invoke("plugin:media-store|prepare_video", { uri: v.path })); } catch (e) { toast("Can't open photo: " + e, 3500); }
  }
  if (src && queue[vIdx] === v) {
    img.classList.remove("ready");
    img.onload = () => img.classList.add("ready");
    img.onerror = () => { img.classList.add("ready"); toast("This photo format can't be displayed"); };
    img.src = src;
    setTimeout(() => { if (img.complete && img.naturalWidth) img.classList.add("ready"); }, 120);
  }
}
function openViewer(i) {
  vIdx = i;
  stage.classList.add("viewing");
  clearTimeout(closeViewer.t);
  $("viewer").classList.remove("closing", "ui-hidden");
  $("viewer").classList.add("show");
  $("vimg").classList.remove("ready", "sn", "sp");
  showViewerImage();
}
function closeViewer() {
  stopSlideshow();
  const v = $("viewer");
  vIdx = -1;
  stage.classList.remove("viewing");
  if (!v || !v.classList.contains("show")) return;
  v.classList.add("closing");
  clearTimeout(closeViewer.t);
  closeViewer.t = setTimeout(() => v.classList.remove("show", "closing"), 230);
}
function viewerNav(d) {
  if (!queue.length) return;
  vIdx = (vIdx + d + queue.length) % queue.length;
  const im = $("vimg");
  im.classList.remove("sn", "sp");
  void im.offsetWidth;
  im.classList.add(d >= 0 ? "sn" : "sp");
  showViewerImage();
}
function stopSlideshow() { if (vTimer) { clearInterval(vTimer); vTimer = null; } const b = $("vPlay"); if (b) b.classList.remove("on"); }
function toggleSlideshow() {
  if (vTimer) { stopSlideshow(); return; }
  $("vPlay").classList.add("on");
  $("viewer").classList.add("ui-hidden");
  vTimer = setInterval(() => viewerNav(1), 3500);
}
function viewerLike() {
  const v = queue[vIdx];
  if (!v) return;
  likes.has(v.path) ? likes.delete(v.path) : likes.add(v.path);
  saveLikes();
  showViewerImage();
  gKey = ""; // refresh heart badges next time the grid is shown
  renderDrawer();
}


/* ---------- playlists ---------- */
let plTarget = null;
function openPlaylistSheet(v) {
  v = v || current;
  if (!v) { toast("Play something first"); return; }
  plTarget = v;
  renderPlaylistSheet();
  $("plsheet").classList.add("show");
  $("plscrim").classList.add("show");
}
function closePlaylistSheet() {
  $("plsheet").classList.remove("show");
  $("plscrim").classList.remove("show");
}
function renderPlaylistSheet() {
  const v = plTarget;
  if (!v) return;
  const mode = v.kind === "audio" ? "music" : "video";
  const mine = playlists.filter((p) => p.mode === mode);
  const box = $("plList");
  box.innerHTML = mine.length
    ? mine.map((p) => `<button class="plrow" data-id="${p.id}"><span class="plname">${esc(p.name)}</span><span class="plcount">${p.items.length}</span><span class="plchk">${p.items.includes(v.path) ? ico("check", 20) : ""}</span></button>`).join("")
    : '<div class="plempty">No playlists yet. Create one below.</div>';
  box.querySelectorAll(".plrow").forEach((b) => {
    b.onclick = () => {
      const p = playlists.find((x) => x.id === b.dataset.id);
      if (!p) return;
      const i = p.items.indexOf(v.path);
      if (i >= 0) { p.items.splice(i, 1); toast("Removed from " + p.name); }
      else { p.items.push(v.path); toast("Added to " + p.name); }
      savePlaylists();
      renderPlaylistSheet();
      renderDrawer();
    };
  });
}
function createPlaylist() {
  const name = $("plName").value.trim();
  if (!name || !plTarget) return;
  const mode = plTarget.kind === "audio" ? "music" : "video";
  playlists.push({ id: Date.now().toString(36), name, mode, items: [plTarget.path] });
  savePlaylists();
  $("plName").value = "";
  renderPlaylistSheet();
  renderDrawer();
  toast("Created \u201C" + name + "\u201D");
}

async function shareItem(v) {
  v = v || current;
  if (!v) return;
  if (window.ReelNative && window.ReelNative.share) {
    window.ReelNative.share(v.path, v.kind || "video", titleOf(v));
    return;
  }
  try {
    await navigator.clipboard.writeText(v.filePath || v.path);
    toast("File path copied");
  } catch (e) {
    toast("Sharing works in the Android app");
  }
}
// Home-screen widget: open a section while the app is already running
window.__openMode = (m) => { if (MODE_KIND[m] && settings.mode !== m) setMode(m); };

function injectTheme() {
  const css = document.createElement("style");
  css.textContent = THEME_CSS;
  document.head.appendChild(css);

  // static icons (replaces the emoji so every device renders the same)
  const setIcon = (id, name, sel) => { const el = $(id); const t = sel ? el.querySelector(sel) : el; if (t) t.innerHTML = ico(name); };
  setIcon("randBtn", "shuffle", "span");
  setIcon("autoBtn", "next", "span");
  setIcon("libBtn", "menu", "span");
  setIcon("fsBtn", "expand");

  const sb = document.createElement("button");
  sb.className = "rbtn";
  sb.id = "shareBtn";
  sb.title = "Share (S)";
  sb.innerHTML = `${ico("share")}<small>Share</small>`;
  sb.onclick = () => shareItem();
  $("rail").insertBefore(sb, $("libBtn"));

  const av = document.createElement("div");
  av.id = "vav";
  $("info").prepend(av);
  const ph = document.createElement("div");
  ph.id = "pausehint";
  ph.innerHTML = ico("play", 76);
  stage.appendChild(ph);



  // top mode switch: Videos | Music | Photos
  const bar = document.createElement("div");
  bar.id = "modebar";
  bar.innerHTML = [["video", "film", "Videos"], ["music", "music", "Music"], ["photos", "image", "Photos"]]
    .map(([m, i, l]) => `<button data-m="${m}">${ico(i)}<span>${l}</span><em></em></button>`).join("");
  stage.appendChild(bar);
  bar.querySelectorAll("button").forEach((b) => (b.onclick = () => setMode(b.dataset.m)));
  const ind = document.createElement("i");
  ind.id = "mind";
  bar.appendChild(ind);
  addEventListener("resize", moveModeIndicator);
  requestAnimationFrame(moveModeIndicator);

  // video follows your finger while you swipe, then settles
  const vwp = $("vwrap");
  let dragging = false, dsx = 0, dsy = 0, axis = "";
  vwp.addEventListener("pointerdown", (e) => {
    if (settings.mode === "photos" || drawerOpen()) return;
    dragging = true; dsx = e.clientX; dsy = e.clientY; axis = "";
  });
  vwp.addEventListener("pointermove", (e) => {
    if (!dragging || queue.length < 2) return;
    const dx = e.clientX - dsx, dy = e.clientY - dsy;
    if (!axis && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) axis = Math.abs(dy) > Math.abs(dx) ? "y" : "x";
    if (axis !== "y") return;
    vwp.classList.remove("in-next", "in-prev", "m-l", "m-r");
    vwp.style.transition = "none";
    vwp.style.transform = "translateY(" + dy * 0.4 + "px)";
    vwp.style.opacity = String(1 - Math.min(Math.abs(dy) / 700, 0.35));
  });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    if (axis === "y") {
      vwp.style.transition = "transform .35s var(--ease), opacity .35s";
      vwp.style.transform = "";
      vwp.style.opacity = "";
      setTimeout(() => { vwp.style.transition = ""; }, 380);
    }
  };
  vwp.addEventListener("pointerup", endDrag);
  vwp.addEventListener("pointercancel", endDrag);

  // soft fade-in for each new video (never leaves it hidden: fallback timer)
  let fadeT = 0;
  const showV = () => { clearTimeout(fadeT); player.style.opacity = "1"; };
  player.addEventListener("loadstart", () => {
    player.style.transition = "none";
    player.style.opacity = "0";
    requestAnimationFrame(() => { player.style.transition = "opacity .35s ease"; });
    clearTimeout(fadeT);
    fadeT = setTimeout(showV, 1800);
  });
  ["loadeddata", "canplay", "error", "emptied"].forEach((ev) => player.addEventListener(ev, showV));

  // gallery + viewer
  const gal = document.createElement("div");
  gal.id = "gallery";
  gal.innerHTML = `<div class="ghead"><button class="gbtn" id="gMenu">${ico("menu")}</button><h2 id="gTitle">Photos</h2><button class="gbtn" id="gRefresh">${ico("refresh")}</button></div><div id="ggrid"></div>`;
  stage.appendChild(gal);
  $("gMenu").onclick = openDrawer;
  $("gRefresh").onclick = () => refresh();
  $("ggrid").addEventListener("click", (e) => {
    const t = e.target.closest(".gt");
    if (t) openViewer(Number(t.dataset.i));
  });

  const vw = document.createElement("div");
  vw.id = "viewer";
  vw.innerHTML = `<img id="vimg" alt="">
    <div class="vtop"><button class="vbtn" id="vClose">${ico("close")}</button><div class="t" id="vName"></div></div>
    <div class="vbot"><button class="vbtn" id="vPrev">${ico("left")}</button><button class="vbtn" id="vPlay">${ico("slideshow")}</button><button class="vbtn" id="vLike">${ico("heart")}</button><button class="vbtn" id="vShare">${ico("share")}</button><button class="vbtn" id="vNext">${ico("right")}</button></div>`;
  stage.appendChild(vw);
  $("vClose").onclick = closeViewer;
  $("vPrev").onclick = () => viewerNav(-1);
  $("vNext").onclick = () => viewerNav(1);
  $("vPlay").onclick = toggleSlideshow;
  $("vLike").onclick = viewerLike;
  $("vShare").onclick = () => shareItem(queue[vIdx]);
  let sx = 0, sy = 0, st = 0, lastTap = 0;
  vw.addEventListener("pointerdown", (e) => { sx = e.clientX; sy = e.clientY; st = Date.now(); });
  vw.addEventListener("pointerup", (e) => {
    if (e.target.closest(".vbtn")) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.3 && !vZoom) { stopSlideshow(); viewerNav(dx < 0 ? 1 : -1); return; }
    if (dy > 90 && Math.abs(dy) > Math.abs(dx) * 1.3 && !vZoom) { closeViewer(); return; }
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) return;
    const n = Date.now();
    if (n - lastTap < 300) {
      vZoom = !vZoom;
      $("vimg").style.transform = vZoom ? "scale(2.4)" : "";
      lastTap = 0;
    } else {
      lastTap = n;
      setTimeout(() => { if (lastTap === n) { vw.classList.toggle("ui-hidden"); lastTap = 0; } }, 300);
    }
  });
  addEventListener("keydown", (e) => {
    if (e.key === "s" || e.key === "S") { if (!(e.target.tagName === "INPUT" || e.target.tagName === "SELECT")) shareItem(vw.classList.contains("show") ? queue[vIdx] : current); }
    if (!vw.classList.contains("show")) return;
    if (e.key === "Escape") closeViewer();
    else if (e.key === "ArrowRight") viewerNav(1);
    else if (e.key === "ArrowLeft") viewerNav(-1);
  });
}

/* ---------- music mode, sorting & music player look ---------- */
const MODE_NAME = { video: "Videos", music: "Music", photos: "Photos" };
const MODE_ORDER = ["video", "music", "photos"];
function modeAnim(dir) {
  const w = $("vwrap");
  w.classList.remove("in-next", "in-prev", "m-l", "m-r");
  void w.offsetWidth;
  w.classList.add(dir >= 0 ? "m-r" : "m-l");
}
function setMode(m) {
  if (settings.mode === m) return;
  const prevMode = settings.mode;
  saveProgress(true);
  if (m === "music" && settings.mode !== "music") { settings.anVideo = settings.autoNext; settings.autoNext = true; }
  else if (m !== "music" && settings.mode === "music") { settings.autoNext = !!settings.anVideo; }
  settings.mode = m;
  settings.filter = "all";
  searchQ = "";
  if ($("searchIn")) $("searchIn").value = "";
  saveSettings();
  closeViewer();
  player.pause();
  player.removeAttribute("src");
  player.load();
  current = null;
  player.loop = !settings.autoNext;
  rebuildQueue();
  if (!syncEmpty()) playVideo(queue[0], "next");
  modeAnim(MODE_ORDER.indexOf(m) - MODE_ORDER.indexOf(prevMode));
  updateUI();
  renderDrawer();
  toast(MODE_NAME[m]);
}

function hueOf(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return h % 360;
}

function updateMusicView() {
  const m = $("music");
  if (!m) return;
  const show = settings.mode === "music" && !!current && current.kind === "audio";
  m.classList.toggle("show", show);
  stage.classList.toggle("music", show);
  if (!show) return;
  const key = current.album || current.artist || titleOf(current);
  if (m.dataset.track !== current.path) {
    m.dataset.track = current.path;
    m.classList.remove("swap");
    void m.offsetWidth;
    m.classList.add("swap");
  }
  const h1 = hueOf(key);
  const h2 = (h1 + 55) % 360;
  m.style.setProperty("--c1", `hsl(${h1} 75% 55%)`);
  m.style.setProperty("--c2", `hsl(${h2} 80% 42%)`);
  $("mInit").textContent = (titleOf(current).trim()[0] || "\u266A").toUpperCase();
  $("mTitle").textContent = titleOf(current);
  $("mArtist").textContent = current.artist && current.artist !== "<unknown>" ? current.artist : "Unknown artist";
  $("mAlbum").textContent = current.album && current.album !== "<unknown>" ? current.album : current.folder || "";
}

function moveModeIndicator() {
  const bar = $("modebar"), ind = $("mind");
  if (!bar || !ind) return;
  const b = bar.querySelector("button.active");
  if (!b || !b.offsetWidth) return;
  ind.style.left = b.offsetLeft + b.offsetWidth * 0.22 + "px";
  ind.style.width = b.offsetWidth * 0.56 + "px";
}
function renderModeControls() {
  const bar = $("modebar");
  if (!bar) return;
  const count = (k) => library.filter((v) => v.kind === k).length;
  bar.querySelectorAll("button").forEach((b) => {
    b.classList.toggle("active", b.dataset.m === settings.mode);
    b.querySelector("em").textContent = count(MODE_KIND[b.dataset.m]) || "";
  });
  moveModeIndicator();
  const sel = $("sortSel");
  if (!sel) return;
  const allow = settings.mode === "photos" ? ["folder", "new", "old", "az", "za", "big"]
    : settings.mode === "music" ? SORTS.map(([k]) => k)
    : SORTS.map(([k]) => k).filter((k) => k !== "artist");
  const opts = SORTS.filter(([k]) => allow.includes(k));
  if (!allow.includes(settings.sort)) { settings.sort = "folder"; saveSettings(); }
  sel.innerHTML = opts.map(([k, l]) => `<option value="${k}">${l}</option>`).join("");
  sel.value = settings.sort;
}

// Runs after injectMusicUI() has created the sort select and the Fill button it hooks into.
function injectExtras() {
  // ---- search / speed / sleep timer / playlists / gesture hints ----
  $("sortSel").parentElement.insertAdjacentHTML("afterbegin", `<input id="searchIn" type="search" placeholder="Search title, artist, folder\u2026" autocomplete="off">`);
  $("tgFill").insertAdjacentHTML("beforebegin", `<div class="pair">
      <div><div class="slbl">Speed</div><select id="speedSel">${[0.5, 0.75, 1, 1.25, 1.5, 2].map((x) => `<option value="${x}">${x}x</option>`).join("")}</select></div>
      <div><div class="slbl">Sleep timer</div><select id="sleepSel"><option value="0">Off</option><option value="15">15 min</option><option value="30">30 min</option><option value="45">45 min</option><option value="60">60 min</option></select></div></div>`);
  $("speedSel").value = String(settings.speed || 1);
  player.defaultPlaybackRate = player.playbackRate = settings.speed || 1;
  $("speedSel").onchange = (e) => {
    settings.speed = Number(e.target.value);
    player.defaultPlaybackRate = player.playbackRate = settings.speed;
    saveSettings();
    toast("Speed " + settings.speed + "x");
  };
  let sleepT = 0;
  $("sleepSel").onchange = (e) => {
    clearTimeout(sleepT);
    const min = Number(e.target.value);
    if (!min) { toast("Sleep timer off"); return; }
    toast("Stopping playback in " + min + " min");
    sleepT = setTimeout(() => {
      player.pause();
      $("sleepSel").value = "0";
      toast("Sleep timer: playback stopped", 3500);
    }, min * 60000);
  };

  let searchT = 0;
  $("searchIn").oninput = (e) => {
    clearTimeout(searchT);
    searchT = setTimeout(() => {
      searchQ = e.target.value.trim().toLowerCase();
      rebuildQueue();
      renderDrawer();
      updateUI();
    }, 140);
  };
  $("searchIn").onkeydown = (e) => {
    if (e.key !== "Enter") return;
    e.target.blur();
    if (settings.mode !== "photos" && queue.length) playVideo(queue[0], "next");
    closeDrawer();
  };
  const searchBtn = document.createElement("button");
  searchBtn.id = "searchTop";
  searchBtn.title = "Search";
  searchBtn.innerHTML = ico("search");
  searchBtn.onclick = () => { openDrawer(); setTimeout(() => $("searchIn").focus(), 380); };
  stage.appendChild(searchBtn);

  ["skipL", "skipR"].forEach((id) => {
    const d = document.createElement("div");
    d.id = id;
    d.className = "skiph";
    stage.appendChild(d);
  });
  const hh = document.createElement("div");
  hh.id = "holdhint";
  hh.textContent = "2x \u00BB\u00BB";
  stage.appendChild(hh);

  // playlists
  const pb = document.createElement("button");
  pb.className = "rbtn";
  pb.id = "plBtn";
  pb.title = "Add to playlist";
  pb.innerHTML = `${ico("listPlus")}<small>Save</small>`;
  pb.onclick = () => openPlaylistSheet();
  $("rail").insertBefore(pb, $("libBtn"));
  document.body.insertAdjacentHTML("beforeend", `<div id="plscrim"></div><div id="plsheet"><div class="grab"></div><h3>Add to playlist</h3><div id="plList"></div><div class="plnew"><input id="plName" maxlength="40" placeholder="New playlist name"><button class="btn" id="plCreate">Create</button></div></div>`);
  $("plscrim").onclick = closePlaylistSheet;
  $("plCreate").onclick = createPlaylist;
  $("plName").onkeydown = (e) => { if (e.key === "Enter") createPlaylist(); };
  $("tabs").parentElement.insertAdjacentHTML("afterend", `<div class="dsec" id="plActions" style="display:none"><button class="btn ghost" id="plDelete" style="width:100%">Delete this playlist</button></div>`);
  let delArm = 0;
  $("plDelete").onclick = () => {
    if (Date.now() - delArm > 3000) {
      delArm = Date.now();
      $("plDelete").textContent = "Tap again to delete";
      setTimeout(() => { $("plDelete").textContent = "Delete this playlist"; }, 3000);
      return;
    }
    const i = playlists.findIndex((p) => p.id === settings.filter.slice(3));
    if (i >= 0) playlists.splice(i, 1);
    savePlaylists();
    delArm = 0;
    $("plDelete").textContent = "Delete this playlist";
    applyFilter("all");
    toast("Playlist deleted");
  };
}

function injectMusicUI() {
  injectTheme();
  const css = document.createElement("style");
  css.textContent = `
  #music{position:absolute;inset:0;display:none;align-items:center;justify-content:center;flex-direction:column;
    padding:70px 24px 190px;text-align:center;overflow:hidden;
    background:radial-gradient(120% 80% at 50% 0%,color-mix(in srgb,var(--c1,#fe2c55) 40%,#0b0b10),#0b0b10 70%);z-index:2}
  #music.show{display:flex}
  #music::before{content:"";position:absolute;width:140%;aspect-ratio:1;left:-20%;top:-10%;border-radius:50%;
    background:radial-gradient(circle,color-mix(in srgb,var(--c2,#7a2cff) 45%,transparent),transparent 65%);filter:blur(30px);opacity:.7;pointer-events:none}
  #music>*{position:relative}
  .disc{width:min(66vw,42vh,380px);aspect-ratio:1;border-radius:50%;position:relative;
    background:repeating-radial-gradient(circle at 50% 50%,#0d0d0d 0 2px,#1c1c1c 3px 4px);
    box-shadow:0 24px 70px rgba(0,0,0,.65),0 0 0 6px rgba(255,255,255,.05);
    animation:mspin 7s linear infinite;animation-play-state:paused}
  #music.playing .disc{animation-play-state:running}
  .disc::after{content:"";position:absolute;inset:0;border-radius:50%;
    background:conic-gradient(from 30deg,transparent 0 20%,rgba(255,255,255,.10) 28%,transparent 36% 70%,rgba(255,255,255,.08) 78%,transparent 86%)}
  .disc .lbl{position:absolute;inset:31%;border-radius:50%;background:linear-gradient(135deg,var(--c1),var(--c2));
    display:flex;align-items:center;justify-content:center;font-size:clamp(22px,8vw,46px);font-weight:800;
    box-shadow:inset 0 0 0 3px rgba(255,255,255,.18)}
  .disc .lbl::after{content:"";position:absolute;width:11%;aspect-ratio:1;border-radius:50%;background:#0b0b10}
  .disc .lbl span{position:relative;top:-14%;opacity:.95}
  @keyframes mspin{to{transform:rotate(360deg)}}
  .eq{display:flex;gap:5px;align-items:flex-end;height:26px;margin:26px 0 14px}
  .eq i{width:5px;height:100%;border-radius:3px;background:linear-gradient(var(--c1),var(--c2));
    transform-origin:bottom;transform:scaleY(.25);animation:meq 1s ease-in-out infinite;animation-play-state:paused}
  #music.playing .eq i{animation-play-state:running}
  .eq i:nth-child(2){animation-delay:-.7s;animation-duration:.8s}
  .eq i:nth-child(3){animation-delay:-.3s;animation-duration:1.1s}
  .eq i:nth-child(4){animation-delay:-.5s;animation-duration:.9s}
  .eq i:nth-child(5){animation-delay:-.9s;animation-duration:1.2s}
  @keyframes meq{0%,100%{transform:scaleY(.2)}50%{transform:scaleY(1)}}
  #mTitle{font-size:clamp(20px,6vw,28px);font-weight:700;line-height:1.2;max-width:88%;
    display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  #mArtist{font-size:16px;margin-top:8px;opacity:.9}
  #mAlbum{font-size:12px;margin-top:6px;opacity:.6;letter-spacing:.4px}
  #stage.music #info{display:none}
  #stage.pip #bar,#stage.pip #rail,#stage.pip #info,#stage.pip #toast{display:none!important}
  #sortSel{width:100%;background:#22222b;color:#fff;border:0;border-radius:10px;padding:10px 12px;font-size:14px}
  .seg{display:flex;gap:6px;margin-bottom:10px}.seg .tab{flex:1;padding:9px 6px;font-size:13px}
  .slbl{font-size:11px;color:#8a8a98;margin:2px 0 6px;text-transform:uppercase;letter-spacing:.6px}
  `;
  document.head.appendChild(css);

  const m = document.createElement("div");
  m.id = "music";
  m.innerHTML = `<div class="disc"><div class="lbl"><span id="mInit">\u266A</span></div></div>
    <div class="eq"><i></i><i></i><i></i><i></i><i></i></div>
    <div id="mTitle"></div><div id="mArtist"></div><div id="mAlbum"></div>`;
  $("vwrap").appendChild(m);

  const sec = document.createElement("div");
  sec.className = "dsec";
  sec.innerHTML = `<div class="slbl">Sort by</div><select id="sortSel"></select>
    <button class="btn ghost" id="tgFill" style="margin-top:10px;width:100%">Fill screen: OFF</button>`;
  $("tabs").parentElement.insertAdjacentElement("beforebegin", sec);
  $("tgFill").onclick = () => {
    settings.fill = !settings.fill;
    saveSettings();
    updateUI();
  };
  $("sortSel").onchange = (e) => {
    settings.sort = e.target.value;
    saveSettings();
    rebuildQueue();
    updateUI();
    renderDrawer();
    toast("Sorted: " + (SORTS.find(([k]) => k === settings.sort) || [, ""])[1]);
  };

  player.addEventListener("play", updatePlayIcon);
  player.addEventListener("pause", updatePlayIcon);
  player.addEventListener("loadedmetadata", syncNative);
  injectExtras();
}

/* ---------- init ---------- */
try {
  const lm = window.ReelNative && window.ReelNative.consumeLaunchMode && window.ReelNative.consumeLaunchMode();
  if (lm && MODE_KIND[lm]) { settings.mode = lm; settings.filter = "all"; saveSettings(); }
} catch (e) { /* not on Android */ }
injectMusicUI();
player.volume = settings.volume;
player.muted = settings.muted;
updateUI();
refresh();