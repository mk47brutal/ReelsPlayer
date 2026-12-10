import { open } from "@tauri-apps/plugin-dialog";
import { onBackButtonPress } from "@tauri-apps/api/app";
import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { applyLook } from "./look.js";
import PLAYER_CSS from "./ui/player.css?raw";
import MUSIC_CSS from "./ui/music.css?raw";
import { initThemes } from "./themes/index.js";
import { initMotion } from "./motion.js";
import { initLibraryTools } from "./library-tools.js";

const $ = (id) => document.getElementById(id);
const player = $("v");
const stage = $("stage");
const isAndroid = /Android/i.test(navigator.userAgent);
let playbackRequestId = 0;

/* ---------- persistence ---------- */
const load = (k, d) => {
  try { const v = localStorage.getItem("reelplay." + k); return v ? JSON.parse(v) : d; } catch { return d; }
};
const save = (k, v) => {
  const text = JSON.stringify(v);
  try { localStorage.setItem("reelplay." + k, text); return; } catch (e) { /* probably full */ }
  // Storage is full: drop the oldest watch history and subtitles, then try once more.
  if (trimStorage()) { try { localStorage.setItem("reelplay." + k, k === "history" ? JSON.stringify(history) : text); } catch (e) { /* still full */ } }
};
const HISTORY_MAX = 1500, SUBS_MAX = 12;
function pruneHistory(max) {
  const keys = Object.keys(history);
  if (keys.length <= max) return false;
  keys.sort((a, b) => (history[b].ts || 0) - (history[a].ts || 0)).slice(max).forEach((k) => delete history[k]);
  return true;
}
function pruneSubs(max) {
  const keys = Object.keys(subsStore); // insertion order = oldest first
  if (keys.length <= max) return false;
  keys.slice(0, keys.length - max).forEach((k) => delete subsStore[k]);
  return true;
}
function trimStorage() {
  let changed = false;
  try {
    if (pruneHistory(Math.min(300, Math.floor(Object.keys(history).length / 2)))) { localStorage.setItem("reelplay.history", JSON.stringify(history)); changed = true; }
    if (pruneSubs(Math.floor(Object.keys(subsStore).length / 2))) { localStorage.setItem("reelplay.subs", JSON.stringify(subsStore)); changed = true; }
  } catch (e) { /* nothing more we can free */ }
  return changed;
}

let folders = load("folders", []);
const likes = new Set(load("likes", []));
let history = load("history", {});
const settings = Object.assign(
  { random: false, autoNext: false, volume: 1, muted: false, filter: "all", last: null, mode: "video", sort: "folder", anVideo: false, fill: false, speed: 1, repeatOne: false },
  load("settings", {})
);
const saveSettings = () => save("settings", settings);
const repeatOn = () => !!settings.repeatOne && settings.mode === "music";
const syncLoop = () => { player.loop = repeatOn() || !settings.autoNext; };
const saveLikes = () => { save("likes", [...likes]); noteRefs(); };
const playlists = load("playlists", []); // [{id, name, mode: "video"|"music", items: [path...]}]
const savePlaylists = () => { save("playlists", playlists); noteRefs(); };

// Likes, playlists and watch history are stored by file address. Android can renumber its media (after a
// reset, a reinstall or a rescan), which used to leave them pointing at nothing. Each referenced file's
// name and size are remembered too, and every library scan moves stale addresses to the file that matches.
let refs = load("refs", {}); // address -> "name|size"
const refKey = (v) => v.name + "|" + (v.size || 0);
function noteRefs() {
  if (!library.length) return;
  const byPath = new Map(library.map((v) => [v.path, v]));
  let added = false;
  for (const p of [...likes, ...playlists.flatMap((l) => l.items)]) {
    const v = byPath.get(p);
    if (v && refs[p] !== refKey(v)) { refs[p] = refKey(v); added = true; }
  }
  if (added) save("refs", refs);
}
function healPaths() {
  if (!library.length) return;
  const byPath = new Map(library.map((v) => [v.path, v]));
  const byKey = new Map();
  library.forEach((v) => { const k = refKey(v); if (!byKey.has(k)) byKey.set(k, v); });
  const moved = new Map(); // old address -> new address
  const move = (p) => {
    if (byPath.has(p)) return p;
    const v = refs[p] && byKey.get(refs[p]);
    if (!v) return p; // not on this phone right now: keep it, it may come back
    moved.set(p, v.path);
    return v.path;
  };
  for (const p of [...likes]) { const q = move(p); if (q !== p) { likes.delete(p); likes.add(q); } }
  playlists.forEach((l) => { l.items = [...new Set(l.items.map(move))]; });
  for (const p of Object.keys(history)) {
    const q = move(p);
    if (q !== p) { if (!history[q] || (history[q].ts || 0) < (history[p].ts || 0)) history[q] = history[p]; delete history[p]; }
  }
  // remember name and size for everything still referenced; forget addresses nothing refers to
  const next = {};
  for (const p of new Set([...likes, ...playlists.flatMap((l) => l.items), ...Object.keys(history)])) {
    const v = byPath.get(p);
    const k = v ? refKey(v) : refs[p];
    if (k) next[p] = k;
  }
  refs = next;
  save("refs", refs);
  if (moved.size) {
    save("likes", [...likes]); save("playlists", playlists); save("history", history);
    console.info(`ReelPlay: found ${moved.size} moved file(s) again by name and size`);
  }
}
let searchQ = "";
let scanningLibrary = false; // true only while a scan runs and there is nothing to show yet
let fsOn = false;
const haptic = (ms = 8) => { try { if (settings.haptics !== false && navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* ignore */ } };
const subsStore = load("subs", {}); // path -> WebVTT text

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
let stallT = 0;

// A local file should give us its duration within a second or two. If it hasn't after
// this long, the decode is wedged (bad codec, a copy that never arrives, a huge file the
// WebView chokes on) and the player would otherwise sit at 0:00 forever. Recover instead.
const STALL_MS = 12000;
function clearStall() { clearTimeout(stallT); stallT = 0; }
function armStall(requestId) {
  clearStall();
  stallT = setTimeout(() => {
    if (requestId !== playbackRequestId || !current || ready) return; // loaded, or moved on
    if (isAndroid && !current._copyTried) { loadViaCopy(current, requestId); return; }
    cantPlay(); // skips to the next track, so a stuck song never traps the queue
  }, STALL_MS);
}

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
const isHidden = (v) => !!settings.hidden && settings.hidden.includes(v.dir);
const modeLib = () => library.filter((v) => v.kind === MODE_KIND[settings.mode] && !isHidden(v));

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
  const kind = MODE_KIND[settings.mode];
  if (!modeLib().length && library.some((v) => v.kind === kind)) return "All folders here are hidden. Open Library, then Playback & tools, then Hide folders.";
  if (scanningLibrary) return "Scanning your library\u2026";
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
      ? "No music found. Allow Music and audio access for ReelPlay in Settings, then tap Scan my library."
      : "No music found. Add a folder that contains music files.";
    return isAndroid
      ? "No videos found. Allow Videos access for ReelPlay in Settings, then tap Scan my library."
      : "Add a folder with videos to start your feed.";
  }
  const what = music ? "songs" : "videos";
  if (settings.filter === "shorts") return "No short videos (60 seconds or less) found.";
  if (settings.filter === "liked") return `No liked ${what} yet. Press L or double-click to like one.`;
  if (settings.filter === "continue") return `Nothing to continue yet. Play part of a ${music ? "song" : "video"} and it will show up here.`;
  return `No ${what} in this view.`;
}
function syncEmpty() {
  if (settings.mode === "photos") { $("stage").classList.remove("nomedia"); $("empty").classList.remove("show"); return true; }
  const empty = !queue.length;
  $("stage").classList.toggle("nomedia", empty);
  $("empty").classList.toggle("show", empty);
  if (empty) {
    $("emptyText").textContent = emptyMessage();
    // no scan button when the files are there but their folders are hidden
    $("emptyAdd").style.display = library.some((v) => v.kind === MODE_KIND[settings.mode]) ? "none" : "";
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
  pruneHistory(HISTORY_MAX);
  save("history", history);
  if (refs[current.path] !== refKey(current)) { refs[current.path] = refKey(current); save("refs", refs); }
}

function playVideo(v, dir) {
  hideCantPlay();
  clearStall();
  saveProgress(true);
  ready = false;
  current = v;
  settings.last = v.path;
  saveSettings();
  const h = history[v.path];
  pendingSeek = h && h.dur && h.pos > 3 && h.pos < h.dur - 3 ? h.pos : 0;
  syncLoop();
  const requestId = ++playbackRequestId;
  if (dir) animate(dir);
  updateUI();

  // Android: MediaStore items are content:// URIs, which the asset protocol can't read.
  // 1) try the real file path (fast, no copy); 2) fall back to a cached copy.
  if (isAndroid) {
    v._copyTried = false;
    if (v.filePath) {
      player.src = convertFileSrc(v.filePath); // setting src replaces the old video by itself
      tryPlay();
      armStall(requestId);
    } else {
      player.pause();
      player.removeAttribute("src");
      player.load();
      loadViaCopy(v, requestId);
    }
  } else {
    player.src = convertFileSrc(v.filePath || v.path);
    tryPlay();
    armStall(requestId);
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
      armStall(requestId);
    })
    .catch((e) => {
      if (requestId !== playbackRequestId) return;
      console.warn("could not open video", e);
      cantPlay();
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
  haptic(14);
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

// hidden folders or restored likes/playlists changed what the lists should show
function libraryChanged() {
  if (settings.filter.startsWith("dir:") && (settings.hidden || []).includes(settings.filter.slice(4))) settings.filter = "all";
  saveSettings();
  const wasEmpty = $("empty").classList.contains("show");
  const keep = rebuildQueue();
  if (!syncEmpty() && settings.mode !== "photos") {
    if (!keep) playVideo(queue[0], "next");
    else if (wasEmpty) tryPlay();
  }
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
  syncLoop();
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
  document.documentElement.dataset.mode = settings.mode;
  $("vtitle").textContent = current ? titleOf(current) : "ReelPlay";
  $("vsub").textContent = current
    ? `${current.kind === "audio" && current.artist ? current.artist : current.folder}  \u2022  ${queue.length ? idx + 1 : 0} / ${queue.length}`
    : "";
  syncSwitches();
  updateMusicView();
  const vav = $("vav");
  if (vav && current) {
    vav.style.setProperty("--h", hueOf(current.album || current.artist || current.folder || current.name));
    vav.innerHTML = ico(current.kind === "audio" ? "music" : "film", 22);
    if (current.path !== artFor || settings.mode !== "music") { vav.style.backgroundImage = ""; vav.classList.remove("art"); }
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
  $("randBtn").setAttribute("aria-pressed", String(!!settings.random));
  $("autoBtn").setAttribute("aria-pressed", String(!!settings.autoNext));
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
let lastSync = "", lastArtUri = null;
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
    const w = player.videoWidth || 0, h = player.videoHeight || 0;
    const key = [musicActive, playing, video, title, artist, w, h].join("|");
    if (key === lastSync) return;
    lastSync = key;
    if (bridge.setMedia) bridge.setMedia(musicActive, musicActive && playing, video, title, artist, w, h);
    const artUri = musicActive ? current.path : ""; // the widget and notification show this song's cover
    if (bridge.setArtUri && artUri !== lastArtUri) { lastArtUri = artUri; bridge.setArtUri(artUri); }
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

let listItems = [], listShown = 0, listObs = null;
const LCHUNK = 100;
function itemEl(v) {
  const el = document.createElement("div");
  el.className = "item" + (current && current.path === v.path ? " active" : "");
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
  thumbFor(el.querySelector(".av"), v);
  return el;
}
function addListItems() {
  const list = $("dlist");
  const old = list.querySelector(".lsent");
  if (old) old.remove();
  if (listObs) listObs.disconnect();
  if (listShown === 0) {
    list.innerHTML = "";
    list.scrollTop = 0;
  }
  // make sure the playing item is inside what we render
  const ci = current ? listItems.findIndex((v) => v.path === current.path) : -1;
  const end = Math.min(listItems.length, Math.max(listShown + LCHUNK, listShown === 0 ? ci + 15 : 0));
  const frag = document.createDocumentFragment();
  for (let i = listShown; i < end; i++) frag.appendChild(itemEl(listItems[i]));
  list.appendChild(frag);
  listShown = end;
  if (listShown < listItems.length) {
    const sent = document.createElement("div");
    sent.className = "lsent";
    sent.style.height = "1px";
    list.appendChild(sent);
    listObs = new IntersectionObserver((e) => { if (e[0].isIntersecting) addListItems(); }, { root: list, rootMargin: "600px" });
    listObs.observe(sent);
  }
}
function renderDrawer(opening) {
  renderGallery(); // shows the gallery in Photos mode and hides it again in every other mode
  renderModeControls();
  const st0 = $("searchTop");
  if (st0) st0.classList.toggle("on", !!searchQ);
  // The menu is closed: building its tabs and list now would only be thrown away (openDrawer builds it).
  if (!opening && !drawerOpen()) return;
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
  if (settings.mode === "photos") return;
  listItems = filtered();
  listShown = 0;
  addListItems();
  if (!listItems.length && searchQ) {
    list.innerHTML = `<div class="gempty">No results for \u201C${esc(searchQ)}\u201D.<br><br><button class="btn" id="clearSearch">Clear search</button></div>`;
    $("clearSearch").onclick = () => { const s = $("searchIn"); s.value = ""; s.dispatchEvent(new Event("input")); };
  }
  document.querySelectorAll("#dlist .item").forEach((el) => {
    el.classList.toggle("active", !!current && el.dataset.path === current.path);
  });
}

function openDrawer() {
  renderDrawer(true);
  $("drawer").classList.add("open");
  $("scrim").classList.add("show");
  requestAnimationFrame(() => {
    const a = $("dlist").querySelector(".item.active");
    if (a) a.scrollIntoView({ block: "center" });
  });
}
function closeDrawer() { $("drawer").classList.remove("open"); $("scrim").classList.remove("show"); }
const drawerOpen = () => $("drawer").classList.contains("open");

/* ---------- library scanning ---------- */
// Only one scan / permission request at a time. Android rejects a second permission
// request while the first dialog is open ("Can request only one set of permissions").
let refreshPromise = null;
function refresh() {
  if (refreshPromise) return refreshPromise;
  stage.classList.add("scanning");
  refreshPromise = doRefresh().finally(() => { refreshPromise = null; stage.classList.remove("scanning"); });
  return refreshPromise;
}

async function doRefresh() {
  if (!library.length) {
    scanningLibrary = true;
    syncEmpty();
    $("emptyAdd").style.display = "none";
    if (settings.mode === "photos") renderDrawer();
  }
  let scanFailed = false;
  const map = new Map();

  if (isAndroid) {
    try {
      try {
        await invoke("plugin:media-store|request_video_permissions");
      } catch (pe) {
        console.warn("permission request failed", pe);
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
      console.warn("library scan failed", e);
      scanFailed = true;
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

  scanningLibrary = false;
  if (scanFailed) toast("Couldn\u2019t scan your library. Allow access in your phone\u2019s Settings, then scan again.", 5000);

  library = tagLibrary([...map.values()]).sort(
    (a, b) => a.dir.localeCompare(b.dir) || b.name.localeCompare(a.name, undefined, { numeric: true })
  );
  healPaths();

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
    if (isAndroid) $("emptyAdd").style.display = "";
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
  if (!syncEmpty() && !stillThere && settings.mode !== "photos") {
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
    const n = (k) => library.filter((v) => v.kind === k).length;
    const plural = (c, one, many) => c + " " + (c === 1 ? one : many);
    toast(library.length
      ? `Found ${plural(n("video"), "video", "videos")}, ${plural(n("audio"), "song", "songs")} and ${plural(n("image"), "photo", "photos")}.`
      : "Nothing found. Allow media access in Settings > Apps > ReelPlay.", 3500);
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
    console.warn("folder picker failed", e);
    toast("Couldn\u2019t open the folder picker. Please try again.", 4000);
  }
}

/* ---------- fullscreen ---------- */
// Android: immersive full screen. A landscape movie also turns the phone sideways; a portrait clip stays upright.
function setFs(on, byUser) {
  if (on === fsOn) return;
  fsOn = on;
  stage.classList.toggle("fs", on);
  const b = $("fsBtn");
  if (b) b.innerHTML = ico(on ? "shrink" : "expand");
  try {
    if (window.ReelNative && window.ReelNative.setFullscreen) {
      const landscape = on && !!byUser && player.videoWidth > player.videoHeight;
      window.ReelNative.setFullscreen(on, landscape);
    }
  } catch (e) { /* ignore */ }
  if (on) toast(player.videoWidth > player.videoHeight ? "Landscape full screen" : "Full screen", 1200);
}
window.__fs = (on) => setFs(!!on, false);
// Android back button: returns true when it closed something
window.__back = () => {
  const sheet = $("plsheet");
  if (sheet && sheet.classList.contains("show")) { closePlaylistSheet(); return true; }
  const v = $("viewer");
  if (v && v.classList.contains("show") && !v.classList.contains("closing")) { closeViewer(); return true; }
  if (drawerOpen()) { closeDrawer(); return true; }
  if (fsOn) { setFs(false, true); return true; }
  return false;
};
// The phone's Back button / gesture only reaches the page through this listener. window.__back is read at
// press time, because Themes and Documents add their own screens to it.
if (isAndroid) {
  onBackButtonPress(() => {
    if (window.__back()) return;
    // nothing left to close: leave the app. A video stops; music carries on in the background.
    if (settings.mode === "video") player.pause();
    if (window.ReelNative && window.ReelNative.leaveApp) window.ReelNative.leaveApp();
  }).catch((e) => console.warn("Back button unavailable", e));
}

async function toggleFullscreen() {
  if (isAndroid) { setFs(!fsOn, true); return; }
  try {
    const w = getCurrentWindow();
    const next = !(await w.isFullscreen());
    await w.setFullscreen(next);
    fsOn = next;
    stage.classList.toggle("fs", next);
    const b = $("fsBtn");
    if (b) b.innerHTML = ico(next ? "shrink" : "expand");
  } catch {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {}
  }
}
async function exitFullscreen() {
  if (isAndroid) { setFs(false, true); return; }
  try { await getCurrentWindow().setFullscreen(false); } catch {}
  fsOn = false;
  stage.classList.remove("fs");
  const b = $("fsBtn");
  if (b) b.innerHTML = ico("expand");
}

/* ---------- video events ---------- */
player.addEventListener("loadedmetadata", () => {
  clearStall();
  if (pendingSeek) {
    player.currentTime = pendingSeek;
    toast("Resumed at " + fmt(pendingSeek));
    pendingSeek = 0;
  }
  ready = true;
  updateTime();
  if (settings.mode === "music") waveLoop(); // now that it is loaded, let the bars move
});
player.addEventListener("timeupdate", () => { updateTime(); saveProgress(false); });
player.addEventListener("play", updatePlayIcon);
player.addEventListener("pause", () => { updatePlayIcon(); saveProgress(true); });
player.addEventListener("playing", () => { skipCount = 0; });
player.addEventListener("ended", () => { if (settings.autoNext && !repeatOn()) go(1); });
player.addEventListener("error", () => {
  clearStall();
  if (!current) return;
  if (isAndroid && !current._copyTried) {
    loadViaCopy(current, playbackRequestId);
    return;
  }
  cantPlay();
});

// A file this player can't handle. On Android, give a few seconds to send it to another installed player.
let cantT = 0;
function hideCantPlay() {
  clearTimeout(cantT);
  const box = $("cantplay");
  if (box) box.remove();
}
function cantPlay() {
  hideCantPlay();
  const file = current;
  skipCount++;
  const skip = () => { hideCantPlay(); if (current === file && settings.mode !== "photos") go(lastDir); };
  if (!(isAndroid && window.ReelNative && window.ReelNative.openExternal && /^content:/.test(file.path))) {
    toast("Can't play this file (codec not supported). Skipping...", 2500);
    if (skipCount <= queue.length) cantT = setTimeout(skip, 1200);
    return;
  }
  const box = document.createElement("div");
  box.id = "cantplay";
  box.setAttribute("role", "alert");
  box.innerHTML = `<b>ReelPlay can\u2019t play this file</b><span></span><button type="button" class="btn" data-a="open">Open in another player</button><button type="button" class="btn ghost" data-a="skip">Skip</button>`;
  const note = box.querySelector("span");
  note.textContent = "Skipping in a few seconds.";
  box.querySelector('[data-a="open"]').onclick = () => {
    clearTimeout(cantT); // stay on this file while the other app is used
    note.textContent = "It opens only if another app supports this file.";
    window.ReelNative.openExternal(file.path, file.kind || "video");
  };
  box.querySelector('[data-a="skip"]').onclick = skip;
  stage.appendChild(box);
  if (skipCount <= queue.length) cantT = setTimeout(skip, 8000);
}
window.addEventListener("beforeunload", () => saveProgress(true));

/* ---------- gestures: swipe, tap, double-tap ---------- */
const vwrap = $("vwrap");
let pd = null;
let lastTap = 0;
let tapTimer = null;
const DOUBLE_TAP_MS = 280; // a single tap waits exactly this long, so it can't fire inside a double-tap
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
  if (now - lastTap < DOUBLE_TAP_MS) {
    clearTimeout(tapTimer);
    lastTap = 0;
    const r = x / (stage.clientWidth || innerWidth);
    if (settings.gSeek !== false && settings.mode !== "photos" && r < 0.3) skipBy(-10);
    else if (settings.gSeek !== false && settings.mode !== "photos" && r > 0.7) skipBy(10);
    else toggleLike();
  } else {
    lastTap = now;
    tapTimer = setTimeout(() => { lastTap = 0; togglePlay(); }, DOUBLE_TAP_MS);
  }
}
vwrap.addEventListener("pointerdown", (e) => {
  pd = { x: e.clientX, y: e.clientY };
  try { vwrap.setPointerCapture(e.pointerId); } catch {}
  clearTimeout(holdT);
  holdT = setTimeout(() => {
    if (pd && current && settings.gHold !== false && !player.paused && settings.mode !== "photos") {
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
  if (Math.abs(dy) > 70 && Math.abs(dy) > Math.abs(dx)) { if (!fsOn) go(dy < 0 ? 1 : -1); return; }
  if (Math.abs(dx) < 10 && Math.abs(dy) < 10) tap(e.clientX);
});
vwrap.addEventListener("pointercancel", () => { pd = null; endHold(); });

let wheelLock = false;
stage.addEventListener("wheel", (e) => {
  if (settings.mode === "photos" || (e.target.closest && e.target.closest("#gallery,#viewer,#drawer,#plsheet,#cantplay"))) return;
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
$("rescanBtn").onclick = () => { toast("Rescanning folders\u2026", 1200); refresh().then(() => toast("Rescan finished")); };
$("tgRandom").onclick = () => setRandom(!settings.random);
$("tgAuto").onclick = () => setAutoNext(!settings.autoNext);
let clearArm = 0;
$("clearHist").onclick = () => {
  const b = $("clearHist");
  if (Date.now() - clearArm > 3000) {
    clearArm = Date.now();
    b.dataset.label = b.dataset.label || b.textContent;
    b.textContent = "Tap again to clear watch history";
    setTimeout(() => { if (Date.now() - clearArm >= 2900) b.textContent = b.dataset.label; }, 3000);
    return;
  }
  clearArm = 0;
  b.textContent = b.dataset.label || "Clear history";
  history = {}; save("history", history); renderDrawer(); toast("Watch history cleared");
};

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
  if (document.body.classList.contains("docs-open")) return; // the Documents screen handles its own keys
  const k = e.key;
  // Don't steal keys while the user is typing in a text box or choosing from a dropdown
  const t = e.target;
  const typing = t && (t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT" ||
    (t.tagName === "INPUT" && t.type !== "range"));
  if (typing && k !== "Escape") return;
  const viewerEl = $("viewer");
  if (viewerEl && viewerEl.classList.contains("show")) return; // the photo viewer handles its own keys
  const sheetEl = $("plsheet");
  if (k === "Escape" && sheetEl && sheetEl.classList.contains("show")) { closePlaylistSheet(); e.preventDefault(); return; }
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
  idleTimer = setTimeout(() => { if (!player.paused && !drawerOpen() && settings.mode === "video") stage.classList.add("idle"); }, 3000);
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
  play: '<path fill="currentColor" stroke="none" d="M7 4l13 8-13 8z"/>',
  pause: '<path fill="currentColor" stroke="none" d="M6.5 4.5h3.8v15H6.5zM13.7 4.5h3.8v15h-3.8z"/>',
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
  shrink: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  listPlus: '<path d="M3 6h13M3 12h9M3 18h9M18 14v6M15 17h6"/>',
  check: '<path d="m5 12 5 5L20 7"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
};
function ico(name, size = 24) {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;
}

const THEME_CSS = PLAYER_CSS;

/* gallery + viewer */
const gTiles = new Map();
let vScale = 1, vTx = 0, vTy = 0, vAxis = "";
let resetZoom = () => {};
let gKey = "", gShown = 0, gObs = null, gTileObs = null, vIdx = -1, vTimer = null, vZoom = false;
const GCHUNK = 60;
const nativeThumbs = () => !!(window.ReelNative && window.ReelNative.requestThumbs);
const imgSrc = (v) => (v && v.filePath ? convertFileSrc(v.filePath) : null);

function tileHTML(v, i) {
  // On Android the grid only ever shows small cached thumbnails made by the app (see __thumb below);
  // loading the full-size photos here ran the WebView out of memory and crashed it.
  const src = nativeThumbs() ? null : imgSrc(v);
  return `<div class="gt" data-i="${i}" data-u="${esc(v.path)}">${src ? `<img loading="lazy" decoding="async" src="${src}" alt="">` : `<span class="ph">${ico("image", 22)}</span>`}${likes.has(v.path) ? `<span class="hrt">${ico("heartFill", 16)}</span>` : ""}</div>`;
}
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
  $("gTitle").textContent = queue.length === 1 ? "1 photo" : `${queue.length} photos`;
  const grid = $("ggrid");
  grid.scrollTop = 0;
  if (!queue.length) {
    grid.innerHTML = `<div class="gempty">${esc(emptyMessage())}<br><br><button class="btn" id="gRescan">Rescan</button></div>`;
    $("gRescan").onclick = () => refresh();
    return;
  }
  grid.innerHTML = "";
  gTiles.clear();
  if (gTileObs) gTileObs.disconnect();
  gShown = 0;
  addTiles();
}
function addTiles() {
  const grid = $("ggrid");
  // one listener for every tile picture (inline onload= attributes are blocked by the app's security policy)
  if (!grid.dataset.ld) {
    grid.dataset.ld = "1";
    grid.addEventListener("load", (e) => {
      const img = e.target;
      if (img.tagName === "IMG" && img.parentNode && img.parentNode.classList.contains("gt")) { img.classList.add("loaded"); img.parentNode.classList.add("ld"); }
    }, true);
  }
  const old = grid.querySelector(".gsent");
  if (old) old.remove();
  if (gObs) gObs.disconnect();
  const end = Math.min(queue.length, gShown + GCHUNK);
  let html = "";
  for (let i = gShown; i < end; i++) html += tileHTML(queue[i], i);
  grid.insertAdjacentHTML("beforeend", html);
  const fresh = [...grid.querySelectorAll(".gt:not([data-seen])")];
  // A tile asks for its picture only when it comes near the screen, so a fast scroll doesn't queue
  // hundreds of photos the phone has to make before the ones you are looking at.
  if (!gTileObs || gTileObs.root !== grid) {
    if (gTileObs) gTileObs.disconnect();
    gTileObs = window.IntersectionObserver ? new IntersectionObserver((es) => {
      for (const e of es) {
        if (!e.isIntersecting) continue;
        gTileObs.unobserve(e.target);
        const el = e.target, v = queue[Number(el.dataset.i)];
        if (v) whenThumb(v, (p) => { setThumb(el, p); el.classList.add("ld"); });
      }
    }, { root: grid, rootMargin: "400px 0px" }) : null;
  }
  fresh.forEach((el) => {
    el.dataset.seen = "1";
    if (gTileObs) { gTileObs.observe(el); return; }
    const v = queue[Number(el.dataset.i)];
    if (v) whenThumb(v, (p) => { setThumb(el, p); el.classList.add("ld"); });
  });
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

const previewCache = new Map(), previewWaiters = new Map();
window.__preview = (uri, path) => {
  previewCache.set(uri, path);
  const cb = previewWaiters.get(uri);
  if (cb) { previewWaiters.delete(uri); cb(path); }
};
// Pinch-zooming far in loads the original once, so detail is sharp without decoding it for every photo.
function upgradeFull() {
  const v = queue[vIdx];
  if (!v || v._full || !v.filePath || !(window.ReelNative && window.ReelNative.requestPreviews)) return;
  v._full = true;
  const full = new Image();
  full.decoding = "async";
  full.onload = () => { if (queue[vIdx] === v) $("vimg").src = full.src; };
  full.src = convertFileSrc(v.filePath);
}
async function showViewerImage() {
  const v = queue[vIdx];
  if (!v) return;
  resetZoom();
  v._full = false;
  const img = $("vimg");
  $("vName").innerHTML = `${esc(titleOf(v))}<small>${esc(v.folder || "")} \u2022 ${vIdx + 1} / ${queue.length}</small>`;
  $("vLike").classList.toggle("on", likes.has(v.path));
  $("vLike").innerHTML = ico(likes.has(v.path) ? "heartFill" : "heart");

  if (isAndroid && window.ReelNative && window.ReelNative.requestPreviews) {
    img.classList.remove("ready");
    const show = (path) => {
      if (queue[vIdx] !== v) return;
      img.onload = () => img.classList.add("ready");
      img.onerror = () => { img.classList.add("ready"); toast("This photo format can't be displayed"); };
      img.src = convertFileSrc(path);
    };
    const sm = $("vName").querySelector("small");
    if (sm && v.size) sm.textContent += " \u2022 " + (v.size / 1048576).toFixed(1) + " MB";
    const th = thumbCache.get(v.path);
    if (th) show(th); // instant (blurry) while the sharp preview is made
    if (previewCache.has(v.path)) show(previewCache.get(v.path));
    else {
      previewWaiters.set(v.path, show);
      native("requestPreviews", JSON.stringify([v.path]));
      setTimeout(() => { if (queue[vIdx] === v && !previewCache.has(v.path) && v.filePath) show(v.filePath); }, 5000);
    }
    const nb = [queue[vIdx + 1], queue[vIdx - 1]].filter(Boolean).map((x) => x.path).filter((p) => !previewCache.has(p));
    if (nb.length) native("requestPreviews", JSON.stringify(nb));
    return;
  }

  let src = imgSrc(v);
  if (!src && isAndroid) {
    try { src = convertFileSrc(await invoke("plugin:media-store|prepare_video", { uri: v.path })); } catch (e) { console.warn("could not open photo", e); toast("Can't open this photo.", 3500); }
  }
  if (src && queue[vIdx] === v) {
    img.classList.remove("ready");
    img.onload = () => {
      img.classList.add("ready");
      const sm = $("vName").querySelector("small");
      if (sm && queue[vIdx] === v) sm.textContent += ` \u2022 ${img.naturalWidth}\u00D7${img.naturalHeight}${v.size ? " \u2022 " + (v.size / 1048576).toFixed(1) + " MB" : ""}`;
    };
    img.onerror = () => { img.classList.add("ready"); toast("This photo format can't be displayed"); };
    img.src = src;
    setTimeout(() => { if (img.complete && img.naturalWidth) img.classList.add("ready"); }, 120);
  }
}
function openViewer(i) {
  vIdx = i;
  stage.classList.add("viewing");
  if (!settings.seenPhotoHint) { settings.seenPhotoHint = true; saveSettings(); setTimeout(() => toast("Swipe up or down to scroll through photos", 2600), 500); }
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
  if (stage.classList.contains("photo-only")) {
    stage.classList.remove("open");
    setTimeout(() => { if (!stage.classList.contains("open")) stage.classList.remove("photo-only"); }, 480);
  }
}
// Moves to the next / previous photo. The photo you leave slides away (a frozen copy), the new one slides in.
// axis "y" = swiping up/down (feed style), "x" = buttons and sideways swipes. `off` = how far your finger already dragged it.
function viewerNav(d, axis = "x", off = 0) {
  if (!queue.length) return;
  const im = $("vimg"), vw = $("viewer");
  const g = im.cloneNode(false);
  g.removeAttribute("id");
  g.className = "vghost " + (axis === "y" ? (d > 0 ? "oU" : "oD") : (d > 0 ? "oL" : "oR"));
  g.style.transform = "";
  g.style.setProperty("--o", off + "px");
  vw.insertBefore(g, im);
  setTimeout(() => g.remove(), 440);
  vIdx = (vIdx + d + queue.length) % queue.length;
  im.classList.remove("iU", "iD", "iL", "iR", "sn", "sp");
  void im.offsetWidth;
  im.classList.add(axis === "y" ? (d > 0 ? "iU" : "iD") : (d > 0 ? "iL" : "iR"));
  showViewerImage();
}
function stopSlideshow() { if (vTimer) { clearInterval(vTimer); vTimer = null; } const b = $("vPlay"); if (b) b.classList.remove("on"); }
function toggleSlideshow() {
  if (vTimer) { stopSlideshow(); return; }
  $("vPlay").classList.add("on");
  $("viewer").classList.add("ui-hidden");
  vTimer = setInterval(() => viewerNav(1, "y"), 3500);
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


/* ---------- subtitles (.srt / .vtt) ---------- */
function srtToVtt(txt) {
  txt = txt.replace(/^\uFEFF/, "").replace(/\r/g, "");
  if (/^WEBVTT/.test(txt)) return txt;
  return "WEBVTT\n\n" + txt
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2")
    .replace(/(-->\s*\d{2}:\d{2}:\d{2}\.\d{3})/g, "$1 line:82%");
}
let subUrl = null;
function applySubs(v) {
  player.querySelectorAll("track").forEach((t) => t.remove());
  if (subUrl) { URL.revokeObjectURL(subUrl); subUrl = null; }
  if (!v || !subsStore[v.path]) return;
  subUrl = URL.createObjectURL(new Blob([subsStore[v.path]], { type: "text/vtt" }));
  const t = document.createElement("track");
  t.kind = "subtitles";
  t.label = "Subtitles";
  t.srclang = "en";
  t.default = true;
  t.src = subUrl;
  player.appendChild(t);
  setTimeout(() => { if (player.textTracks[0]) player.textTracks[0].mode = "showing"; }, 50);
}
function pickSubtitles() {
  if (!current || current.kind !== "video") { toast("Open a video first"); return; }
  $("subIn").click();
}
async function loadSubtitleFile(file) {
  if (!file || !current) return;
  try {
    const vtt = srtToVtt(await file.text());
    if (vtt.length > 400000) { toast("Subtitle file is too large"); return; }
    delete subsStore[current.path]; // re-adding moves it to the newest end
    subsStore[current.path] = vtt;
    pruneSubs(SUBS_MAX);
    save("subs", subsStore);
    applySubs(current);
    toast("Subtitles loaded");
  } catch (e) { console.warn("subtitles failed", e); toast("Couldn\u2019t read this subtitle file.", 3500); }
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
window.__openMode = (m) => { if (MODE_KIND[m]) { if (settings.mode !== m) setMode(m); } };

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



  if (isAndroid && window.matchMedia) {
    const mq = matchMedia("(orientation: landscape)");
    mq.addEventListener("change", (e) => {
      if (settings.mode !== "video") return;
      if (e.matches && player.videoWidth > player.videoHeight && !player.paused) setFs(true, false);
      else if (!e.matches && fsOn) setFs(false, false);
    });
  }

  // top mode switch: Videos | Music | Photos
  const bar = document.createElement("div");
  bar.id = "modebar";
  bar.innerHTML = [["video", "film", "Videos"], ["music", "music", "Music"], ["photos", "image", "Photos"]]
    .map(([m, i, l]) => `<button data-m="${m}">${ico(i)}<span>${l}</span><em></em></button>`).join("");
  stage.appendChild(bar);
  bar.querySelectorAll("button").forEach((b) => (b.onclick = () => setMode(b.dataset.m)));
  const docsBtn = document.createElement("button");
  docsBtn.id = "docsBtn";
  docsBtn.dataset.m = "docs";
  docsBtn.innerHTML = "<span>Docs</span><em></em>";
  docsBtn.onclick = () => import("./docs-ui.js").then((m) => m.openDocs()).catch((e) => { console.error(e); toast("Couldn\u2019t open Documents"); });
  bar.appendChild(docsBtn);
  const ind = document.createElement("i");
  ind.id = "mind";
  bar.appendChild(ind);
  addEventListener("resize", moveModeIndicator);
  if (document.fonts) document.fonts.ready.then(moveModeIndicator);
  requestAnimationFrame(moveModeIndicator);

  // video follows your finger while you swipe, then settles
  const vwp = $("vwrap");
  let dragging = false, dsx = 0, dsy = 0, axis = "";
  vwp.addEventListener("pointerdown", (e) => {
    if (settings.mode === "photos" || drawerOpen() || fsOn) return;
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

  player.addEventListener("loadstart", () => applySubs(current));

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
  // pinch to zoom, drag to pan when zoomed, swipe to browse when not zoomed
  const pts = new Map();
  let sx = 0, sy = 0, lastTap = 0, pinchStart = 0, scaleStart = 1, multi = false, panX = 0, panY = 0;
  const img = $("vimg");
  img.draggable = false;
  vw.addEventListener("dragstart", (e) => e.preventDefault());
  const apply = (smooth) => {
    img.style.transition = smooth ? "transform .25s var(--ease)" : "none";
    img.style.transform = vScale === 1 && !vTx && !vTy ? "" : `translate(${vTx}px,${vTy}px) scale(${vScale})`;
  };
  resetZoom = () => { vScale = 1; vTx = 0; vTy = 0; vZoom = false; apply(true); };
  const clampPan = () => {
    const mx = (innerWidth * (vScale - 1)) / 2, my = (innerHeight * (vScale - 1)) / 2;
    vTx = Math.max(-mx, Math.min(mx, vTx));
    vTy = Math.max(-my, Math.min(my, vTy));
  };
  const dist = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  vw.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".vbtn")) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { vw.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    if (pts.size === 1) { sx = panX = e.clientX; sy = panY = e.clientY; multi = false; vAxis = ""; }
    if (pts.size === 2) { multi = true; pinchStart = dist(); scaleStart = vScale; }
  });
  vw.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2 && pinchStart) {
      vScale = Math.max(1, Math.min(5, (scaleStart * dist()) / pinchStart));
      if (vScale > 2.2) upgradeFull();
      vZoom = vScale > 1.02;
      clampPan();
      apply(false);
    } else if (pts.size === 1 && vScale > 1.02 && !multi) {
      vTx += e.clientX - panX; vTy += e.clientY - panY;
      panX = e.clientX; panY = e.clientY;
      clampPan();
      apply(false);
    } else if (pts.size === 1 && vScale <= 1.02 && !multi) {
      // finger-follow: the photo moves with you while you swipe
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (!vAxis && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) vAxis = Math.abs(dy) > Math.abs(dx) ? "y" : "x";
      if (vAxis) {
        img.style.transition = "none";
        img.style.transform = vAxis === "y" ? `translateY(${dy}px)` : `translateX(${dx}px)`;
      }
    }
  });
  const finish = (e) => {
    if (!pts.has(e.pointerId)) return;
    const was = pts.size;
    pts.delete(e.pointerId);
    if (pts.size > 0) return;
    pinchStart = 0;
    if (vScale < 1.05) { resetZoom(); }
    if (multi || e.target.closest(".vbtn")) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (vScale > 1.05) { return; }
    const axis = vAxis;
    vAxis = "";
    if (axis === "y" && Math.abs(dy) > 70) { stopSlideshow(); viewerNav(dy < 0 ? 1 : -1, "y", dy); return; }
    if (axis === "x" && Math.abs(dx) > 60) { stopSlideshow(); viewerNav(dx < 0 ? 1 : -1, "x", dx); return; }
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) return;
    const n = Date.now();
    if (n - lastTap < 300) {
      lastTap = 0;
      if (vScale > 1.05) resetZoom(); else { vScale = 2.5; vTx = 0; vTy = 0; vZoom = true; apply(true); upgradeFull(); }
    } else {
      lastTap = n;
      setTimeout(() => { if (lastTap === n) { vw.classList.toggle("ui-hidden"); lastTap = 0; } }, 300);
    }
  };
  vw.addEventListener("pointerup", finish);
  vw.addEventListener("pointercancel", (e) => { pts.delete(e.pointerId); pinchStart = 0; });
  addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.body.classList.contains("docs-open")) return; // Documents has its own keys
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName))) return;
    if (e.key === "s" || e.key === "S") shareItem(vw.classList.contains("show") ? queue[vIdx] : current);
    if (!vw.classList.contains("show")) return;
    if (e.key === "Escape") closeViewer();
    else if (e.key === "ArrowRight") viewerNav(1);
    else if (e.key === "ArrowLeft") viewerNav(-1);
    else if (e.key === "ArrowDown") viewerNav(1, "y");
    else if (e.key === "ArrowUp") viewerNav(-1, "y");
  });
}

/* ---------- music mode, sorting & music player look ---------- */
const MODE_ORDER = ["video", "music", "photos"];
function modeAnim(dir) {
  const w = $("vwrap");
  w.classList.remove("in-next", "in-prev", "m-l", "m-r");
  void w.offsetWidth;
  w.classList.add(dir >= 0 ? "m-r" : "m-l");
}
function setMode(m, silent) {
  if (settings.mode === m) return;
  haptic(10);
  hideCantPlay();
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
  syncLoop();
  rebuildQueue();
  if (silent) { updateUI(); return; } // the new shell picks what to play
  if (!syncEmpty()) playVideo(queue[0], "next");
  modeAnim(MODE_ORDER.indexOf(m) - MODE_ORDER.indexOf(prevMode));
  updateUI();
  renderDrawer();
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
  if (m.dataset.tint !== current.path) { // colours from the song name until the cover (if any) tints them
    m.dataset.tint = current.path;
    const h1 = hueOf(key);
    const h2 = (h1 + 55) % 360;
    m.style.setProperty("--c1", `hsl(${h1} 75% 55%)`);
    m.style.setProperty("--c2", `hsl(${h2} 80% 42%)`);
    wave.color = `hsl(${h1} 75% 55%)`;
  }
  $("mInit").textContent = (titleOf(current).trim()[0] || "\u266A").toUpperCase();
  const artistName = current.artist && current.artist !== "<unknown>" ? current.artist : "";
  $("mSlTitle").textContent = titleOf(current);
  $("mSlArtist").textContent = artistName;
  showCoverArt(current);
  $("mTitle").textContent = titleOf(current);
  $("mArtist").textContent = current.artist && current.artist !== "<unknown>" ? current.artist : "Unknown artist";
  $("mAlbum").textContent = current.album && current.album !== "<unknown>" ? current.album : current.folder || "";
  // Update play/pause icon to match current state
  const pb = $("mPlayBtn");
  if (pb) pb.innerHTML = ico(player.paused ? "play" : "pause", 28);
  // Sync repeat button state
  const rb = $("mRepeat");
  if (rb) { rb.classList.toggle("on", !!settings.repeatOne); rb.innerHTML = ico(settings.repeatOne ? "repeatOne" : "repeat", 18) + "<span>Repeat</span>"; }
  // Show up-next track name
  const nextEl = $("mNext");
  if (nextEl) {
    const ni = (queue.indexOf(current) + 1) % queue.length;
    const nxt = queue.length > 1 ? queue[ni] : null;
    nextEl.textContent = nxt ? "Up next: " + titleOf(nxt) : "";
  }
  updateMusicProgress();
}

/* ---------- music: cover art and waveform ---------- */
// The song's own cover (Android reads it from the file); without one, the sleeve is a typographic cover.
let artFor = "";
function showCoverArt(v) {
  if (artFor === v.path) return;
  artFor = v.path;
  const m = $("music");
  const set = (url) => {
    if (artFor !== v.path) return;
    const css = url ? `url("${url}")` : "";
    m.classList.toggle("has-art", !!url);
    ["mSleeve", "mBg", "mLabel"].forEach((id) => { const e = $(id); if (e) e.style.backgroundImage = css; });
    const av = $("vav");
    if (av) { av.style.backgroundImage = css; av.classList.toggle("art", !!url); }
  };
  set("");
  whenThumb(v, (p) => {
    const img = new Image();
    img.onload = () => { set(img.src); tintFromCover(img, v); };
    img.src = convertFileSrc(p);
  });
}

// Take the waveform and backdrop colours from the cover itself, when the WebView lets us read its pixels.
function tintFromCover(img, v) {
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 12;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, 12, 12);
    const d = ctx.getImageData(0, 0, 12, 12).data;
    let best = null, bestScore = -1, sum = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) {
      const [r, g, b] = [d[i], d[i + 1], d[i + 2]];
      sum[0] += r; sum[1] += g; sum[2] += b;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const score = (mx - mn) * (mx > 40 ? 1 : 0.2); // the most colourful pixel that is not near-black
      if (score > bestScore) { bestScore = score; best = [r, g, b]; }
    }
    const n = d.length / 4, avg = sum.map((x) => Math.round(x / n));
    if (artFor !== v.path || !best) return;
    const m = $("music");
    m.style.setProperty("--c1", `rgb(${best.join(",")})`);
    wave.color = `rgb(${best.join(",")})`;
    m.style.setProperty("--c2", `rgb(${avg.join(",")})`);
    drawWave();
  } catch (e) { /* the cover comes from another origin: keep the colours made from the song name */ }
}

// A waveform drawn from the song's name (the same song always gets the same shape).
// The played part takes the cover colour; tap or drag it to seek.
const wave = { key: "", bars: [], raf: 0, drag: false, color: "#8b5cf6", live: false, w: 0, h: 0 };
// Motion is looked up when playback starts, not on every frame.
const waveMotion = () => document.documentElement.dataset.motion !== "off" && !matchMedia("(prefers-reduced-motion: reduce)").matches;
function waveShape(seed, n) {
  let x = hueOf(seed) * 2654435761 % 4294967296 || 1;
  const rnd = () => ((x = (x * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const raw = Array.from({ length: n }, (_, i) => 0.35 + 0.65 * rnd() * (0.6 + 0.4 * Math.sin((i / n) * Math.PI)));
  return raw.map((v, i) => (v + (raw[i - 1] ?? v) + (raw[i + 1] ?? v)) / 3); // smooth neighbours
}
function drawWave() {
  const c = $("mWave");
  if (!c || !current || settings.mode !== "music") return;
  if (!wave.w) { wave.w = c.clientWidth; wave.h = c.clientHeight; } // later sizes come from the ResizeObserver
  if (!wave.w) return;
  const dpr = window.devicePixelRatio || 1, w = wave.w, h = wave.h; // no layout reads on every frame
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const n = Math.max(28, Math.floor(w / 6));
  if (wave.key !== current.path + "|" + n) { wave.key = current.path + "|" + n; wave.bars = waveShape(current.path, n); }
  const ctx = c.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const d = player.duration;
  const prog = isFinite(d) && d > 0 ? player.currentTime / d : 0;
  const live = wave.live && !player.paused;
  const t = performance.now() / 1000;
  const played = wave.color;
  const step = w / n, bw = Math.max(2, step * 0.56);
  for (let i = 0; i < n; i++) {
    let a = wave.bars[i];
    const near = Math.abs(i / n - prog) * n; // bars around the playhead breathe while it plays
    if (live && near < 9) a *= 0.8 + 0.2 * Math.sin(t * 7 + i * 0.9) * (1 - near / 9) + 0.2 * (near / 9);
    const bh = Math.max(3, a * h), x = i * step + (step - bw) / 2, y = (h - bh) / 2;
    ctx.fillStyle = i / n <= prog ? played : "rgba(255,255,255,.26)";
    if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(x, y, bw, bh, bw / 2); ctx.fill(); } else ctx.fillRect(x, y, bw, bh);
  }
}
function waveLoop() {
  cancelAnimationFrame(wave.raf);
  wave.live = waveMotion();
  if (!wave.live) { drawWave(); return; } // still bars: timeupdate redraws them a few times a second
  if (!ready) { drawWave(); return; } // still loading: draw static bars, don't spin the UI thread
  let odd = false;
  const tick = () => {
    odd = !odd;
    if (odd) drawWave(); // 30 frames a second is plenty for the moving bars and halves the work
    if (!player.paused && ready && settings.mode === "music" && !document.hidden) wave.raf = requestAnimationFrame(tick);
  };
  wave.raf = requestAnimationFrame(tick);
}
function initWave() {
  const c = $("mWave");
  const seekTo = (e) => {
    const r = c.getBoundingClientRect(), d = player.duration;
    if (!isFinite(d) || !r.width) return;
    player.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * d;
    drawWave();
  };
  c.addEventListener("pointerdown", (e) => { wave.drag = true; try { c.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ } seekTo(e); e.stopPropagation(); });
  c.addEventListener("pointermove", (e) => { if (wave.drag) seekTo(e); });
  const end = () => { wave.drag = false; };
  c.addEventListener("pointerup", end);
  c.addEventListener("pointercancel", end);
  // Reading the canvas size on every frame forced the page to recalculate styles 60 times a second.
  if (window.ResizeObserver) new ResizeObserver((es) => { const r = es[0].contentRect; wave.w = r.width; wave.h = r.height; drawWave(); }).observe(c);
  else addEventListener("resize", () => { wave.w = 0; drawWave(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) waveLoop(); });
}

function updateMusicProgress() {
  if (settings.mode !== "music") return;
  if (player.paused || !wave.live) drawWave();
  const s = $("mSeek"), c = $("mCur"), d = $("mDur");
  if (!s) return;
  const dur = player.duration;
  const pos = player.currentTime;
  if (isFinite(dur) && dur > 0) {
    const pct = ((pos / dur) * 100).toFixed(1);
    s.value = Math.round((pos / dur) * 1000);
    s.style.setProperty("--p", pct + "%");
    if (c) c.textContent = fmt(pos);
    if (d) d.textContent = fmt(dur);
  } else {
    s.value = 0;
    s.style.setProperty("--p", "0%");
    if (c) c.textContent = "0:00";
    if (d) d.textContent = current && current.duration ? fmt(current.duration / 1000) : "0:00";
  }
}

// On narrow phones, or with a large system font, the centred tabs can run under the search button.
// Only then are they moved to the left and, if still needed, made a little tighter and smaller.
let fitW = -1, tabPos = null;
function fitModeBar(force) {
  if (!force && fitW === innerWidth) return; // nothing that changes the tab widths has happened
  const bar = $("modebar"), search = $("searchTop");
  if (!bar || !search || !bar.offsetWidth || !search.offsetWidth) return;
  fitW = innerWidth;
  tabPos = null;
  const tabs = [...bar.querySelectorAll("button")];
  bar.classList.remove("tight");
  bar.style.gap = "";
  tabs.forEach((t) => (t.style.fontSize = ""));
  const full = bar.parentNode.clientWidth;
  const limit = search.offsetLeft + 4; // the search icon starts a few pixels inside its button
  if ((full + bar.offsetWidth) / 2 <= limit) return;
  bar.classList.add("tight");
  const room = limit - bar.offsetLeft;
  let gap = parseFloat(getComputedStyle(bar).columnGap) || 20;
  while (bar.offsetWidth > room && gap > 10) bar.style.gap = (gap -= 1) + "px";
  let size = parseFloat(getComputedStyle(tabs[0]).fontSize) || 16.5;
  while (bar.offsetWidth > room && size > 11) { size -= 0.5; tabs.forEach((t) => (t.style.fontSize = size + "px")); }
}
function moveModeIndicator(e) {
  const bar = $("modebar"), ind = $("mind");
  if (!bar || !ind) return;
  fitModeBar(!!e); // resize, fonts loaded or a theme change measure again; a mode switch does not
  // tab positions are measured once per fit, so switching modes moves the line without a layout pass
  const tabs = [...bar.querySelectorAll("button")];
  if (!tabPos || tabPos.length !== tabs.length || !tabPos.some((p) => p[1])) tabPos = tabs.map((t) => [t.offsetLeft, t.offsetWidth]);
  const i = tabs.findIndex((t) => t.classList.contains("active"));
  if (i < 0 || !tabPos[i][1]) return;
  ind.style.left = tabPos[i][0] + tabPos[i][1] * 0.22 + "px";
  ind.style.width = tabPos[i][1] * 0.56 + "px";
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


// Visual polish that needs DOM work (switches, header mark, onboarding, haptics).
function injectPolish() {
  if (isAndroid) document.documentElement.classList.add("android");

  // drawer header: app mark + close icon
  const h3 = document.querySelector(".dhead h3");
  if (h3) h3.innerHTML = `<span class="mark">${ico("play", 14)}</span>Library`;
  $("closeDrawer").innerHTML = ico("close", 20);

  // drawer actions as one tidy row
  const add = $("addBtn"), resc = $("rescanBtn");
  if (add && add.parentElement) {
    const row = document.createElement("div");
    row.className = "dacts";
    add.parentElement.insertBefore(row, add);
    add.innerHTML = isAndroid ? `${ico("refresh", 18)}<span>Scan library</span>` : `${ico("menu", 18)}<span>Add folder</span>`;
    row.appendChild(add);
    if (resc && !isAndroid) { resc.textContent = "Rescan"; row.appendChild(resc); }
  }

  // real switches instead of "Random: OFF" buttons
  const rows = [
    ["swRand", "Shuffle", "Play in random order", "tgRandom", () => settings.random],
    ["swAuto", "Auto-next", "Continue with the next item", "tgAuto", () => settings.autoNext],
    ["swFill", "Fill screen", "Crop videos to cover the screen", "tgFill", () => settings.fill],
  ];
  const holder = document.createElement("div");
  holder.id = "switches";
  rows.forEach(([id, label, sub, btn]) => {
    const r = document.createElement("div");
    r.className = "swrow";
    r.innerHTML = `<div>${label}<small>${sub}</small></div><div class="sw" id="${id}"></div>`;
    r.onclick = () => { haptic(8); $(btn).click(); };
    holder.appendChild(r);
  });
  const tg = $("tgRandom").parentElement;
  tg.parentElement.insertBefore(holder, tg);
  syncSwitches = () => rows.forEach(([id, , , , get]) => { const e = $(id); if (e) e.classList.toggle("on", !!get()); });
  syncSwitches();

  // onboarding / empty state
  const empty = $("empty");
  if (empty && !empty.querySelector(".elogo")) {
    empty.insertAdjacentHTML("afterbegin", `<div class="elogo">${ico("play", 42)}</div><div class="etitle">ReelPlay</div>`);
    empty.insertAdjacentHTML("beforeend", `<div class="esub">Your files stay on your device.</div>`);
    if (isAndroid) $("emptyAdd").textContent = "Scan my library";
  }

  // top progress bar while scanning
  const sb = document.createElement("div");
  sb.id = "scanbar";
  stage.appendChild(sb);

  // tiny haptic tick on the side buttons
  $("rail").addEventListener("click", () => haptic(6));
  tidyDrawer();
}
// Library menu: search + sort + tabs + the list come first; everything else folds into "Playback & tools".
function tidyDrawer() {
  const dr = $("drawer");
  if (!dr || dr.dataset.tidy || !$("searchIn") || !$("sortSel")) return;
  dr.dataset.tidy = "1";
  const search = $("searchIn"), sort = $("sortSel");
  const s1 = search.parentElement;
  const s4 = $("switches") ? $("switches").parentElement : null;
  const cap = [...s1.children].find((c) => c.classList.contains("slbl"));
  if (cap) cap.remove();
  const top = div("dsec");
  top.id = "topSec";
  top.append(search, sort);
  s1.parentElement.insertBefore(top, s1);
  const tools = div("dsec tools");
  tools.innerHTML = `<button id="toolsHead" class="toolsHead">${ico("sliders", 20)}<span>Playback &amp; tools</span>${ico("right", 18)}</button><div id="toolsBody"></div>`;
  const body = tools.querySelector("#toolsBody");
  [document.querySelector(".dacts"), $("rescanBtn"), $("folders"), ...s1.querySelectorAll(".pair"), $("tgFill"), $("subIn"), $("switches"), dr.querySelector(".toggles"), dr.querySelector(".keys")]
    .forEach((n) => { if (n) body.append(n); });
  dr.insertBefore(tools, $("dlist"));
  $("toolsHead").onclick = () => { tools.classList.toggle("open"); haptic(6); };
  if (!s1.children.length) s1.remove();
  if (s4 && !s4.children.length) s4.remove();
}
let syncSwitches = () => {};
let sleepApi = null; // set by injectMusicUI(): one timer for the Library menu and the Music screen

// Runs after injectMusicUI() has created the sort select and the Fill button it hooks into.
function injectExtras() {
  // ---- search / speed / sleep timer / playlists / gesture hints ----
  $("sortSel").parentElement.insertAdjacentHTML("afterbegin", `<input id="searchIn" type="search" placeholder="Search library\u2026" autocomplete="off">`);
  $("tgFill").insertAdjacentHTML("beforebegin", `<div class="pair">
      <div><div class="slbl">Speed</div><select id="speedSel">${[0.5, 0.75, 1, 1.25, 1.5, 2].map((x) => `<option value="${x}">${x}x</option>`).join("")}</select></div>
      <div><div class="slbl">Sleep timer</div><select id="sleepSel"><option value="0">Off</option><option value="15">15 min</option><option value="30">30 min</option><option value="45">45 min</option><option value="60">60 min</option></select></div></div>`);
  $("tgFill").insertAdjacentHTML("afterend", `<div class="pair"><button class="btn ghost" id="subAdd" style="flex:1">Add subtitles</button><button class="btn ghost" id="subOff" style="flex:1">Subtitles off</button></div><input type="file" id="subIn" accept=".srt,.vtt,text/vtt,application/x-subrip,text/plain" hidden>`);
  $("subAdd").onclick = pickSubtitles;
  $("subIn").onchange = (e) => { loadSubtitleFile(e.target.files[0]); e.target.value = ""; };
  $("subOff").onclick = () => {
    if (current) { delete subsStore[current.path]; save("subs", subsStore); applySubs(null); toast("Subtitles off"); }
  };
  $("speedSel").value = String(settings.speed || 1);
  player.defaultPlaybackRate = player.playbackRate = settings.speed || 1;
  $("speedSel").onchange = (e) => {
    settings.speed = Number(e.target.value);
    player.defaultPlaybackRate = player.playbackRate = settings.speed;
    saveSettings();
    toast("Speed " + settings.speed + "x");
  };
  $("sleepSel").onchange = (e) => { if (sleepApi) sleepApi.set(Number(e.target.value)); };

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
  injectPolish();
}

function injectMusicUI() {
  injectTheme();
  const css = document.createElement("style");
  css.textContent = MUSIC_CSS;
  document.head.appendChild(css);

  const m = document.createElement("div");
  m.id = "music";
  m.innerHTML = `<div class="mbg" id="mBg" aria-hidden="true"></div>
    <div class="deck">
      <div class="disc"><div class="lbl" id="mLabel"><span id="mInit">\u266A</span></div></div>
      <div class="sleeve" id="mSleeve"><b id="mSlTitle"></b><small id="mSlArtist"></small></div>
    </div>
    <canvas id="mWave" role="slider" aria-label="Song position" tabindex="-1"></canvas>
    <div id="mTitle"></div><div id="mArtist"></div><div id="mAlbum"></div>
    <div id="mProgress">
      <input type="range" id="mSeek" min="0" max="1000" value="0" style="--p:0%">
      <div id="mTime"><span id="mCur">0:00</span><span id="mDur">0:00</span></div>
    </div>
    <div id="mSkips">
      <button class="mskip mtrack" id="mPrevBtn" title="Previous song" aria-label="Previous song">${ico("skipBack",22)}</button>
      <button class="mskip" id="mSkipBack" title="Back 15s" style="flex-direction:column;gap:2px">${ico("back15",20)}<span style="font-size:9px;opacity:.8">15s</span></button>
      <button id="mPlayBtn" title="Play / Pause">${ico("play",28)}</button>
      <button class="mskip" id="mSkipFwd" title="Forward 15s" style="flex-direction:column;gap:2px">${ico("fwd15",20)}<span style="font-size:9px;opacity:.8">15s</span></button>
      <button class="mskip mtrack" id="mNextBtn" title="Next song" aria-label="Next song">${ico("skipFwd",22)}</button>
    </div>
    <div id="mNext"></div>
    <div id="mExtras">
      <button class="mextra" id="mRepeat" title="Repeat one song">${ico("repeat",18)}<span>Repeat</span></button>
      <button class="mextra" id="mSleep" title="Sleep timer">${ico("moon",18)}<span>Sleep</span></button>
    </div>
    <div id="mSleepLabel"></div>`;
  $("vwrap").appendChild(m);

  // Music progress bar wiring
  $("mSeek").addEventListener("input", (e) => {
    if (isFinite(player.duration)) player.currentTime = (Number(e.target.value) / 1000) * player.duration;
  });
  $("mSkipBack").addEventListener("click", () => skipBy(-15));
  $("mPrevBtn").addEventListener("click", () => go(-1));
  $("mNextBtn").addEventListener("click", () => go(1));
  initWave();
  $("mSkipFwd").addEventListener("click", () => skipBy(15));
  $("mPlayBtn").addEventListener("click", () => togglePlay());
  player.addEventListener("play", () => { const b = $("mPlayBtn"); if (b) b.innerHTML = ico("pause", 28); const mu = $("music"); if (mu) mu.classList.add("playing"); waveLoop(); });
  player.addEventListener("pause", () => { const b = $("mPlayBtn"); if (b) b.innerHTML = ico("play", 28); const mu = $("music"); if (mu) mu.classList.remove("playing"); });
  player.addEventListener("timeupdate", updateMusicProgress);
  player.addEventListener("loadedmetadata", updateMusicProgress);

  // Repeat-one toggle
  $("mRepeat").addEventListener("click", () => {
    settings.repeatOne = !settings.repeatOne;
    saveSettings();
    syncLoop();
    $("mRepeat").classList.toggle("on", !!settings.repeatOne);
    $("mRepeat").innerHTML = ico(settings.repeatOne ? "repeatOne" : "repeat", 18) + "<span>Repeat</span>";
    toast(settings.repeatOne ? "Repeating this song" : "Repeat off");
  });

  // Sleep timer
  const SLEEP_STEPS = [0, 15, 30, 45, 60]; // minutes; 0 = off (same steps as the Library menu)
  let sleepTimer = 0, sleepEnd = 0, sleepTick = 0;
  function clearSleep() {
    clearTimeout(sleepTimer); clearInterval(sleepTick);
    sleepTimer = sleepEnd = 0;
    const lbl = $("mSleepLabel"); if (lbl) lbl.textContent = "";
    const btn = $("mSleep"); if (btn) btn.classList.remove("on");
    const sel = $("sleepSel"); if (sel) sel.value = "0";
  }
  function setSleep(mins) {
    clearSleep();
    if (!mins) { toast("Sleep timer off"); return; }
    sleepEnd = Date.now() + mins * 60000;
    sleepTimer = setTimeout(() => { player.pause(); toast("Sleep timer: playback paused", 3500); clearSleep(); }, mins * 60000);
    const btn = $("mSleep"); if (btn) btn.classList.add("on");
    const sel = $("sleepSel"); if (sel) sel.value = String(mins);
    const tick = () => {
      const left = Math.max(0, sleepEnd - Date.now());
      const lbl = $("mSleepLabel");
      if (lbl) lbl.textContent = left > 0 ? "Sleep in " + Math.ceil(left / 60000) + " min" : "";
    };
    tick();
    sleepTick = setInterval(tick, 30000);
    toast("Sleep timer: " + mins + " min");
  }
  $("mSleep").addEventListener("click", () => {
    // find current step and advance
    const minLeft = sleepEnd ? Math.ceil((sleepEnd - Date.now()) / 60000) : 0;
    const cur = SLEEP_STEPS.findIndex((s) => s >= minLeft && (s === 0 ? !sleepEnd : true));
    const next = SLEEP_STEPS[(cur < 0 ? 0 : cur + 1) % SLEEP_STEPS.length];
    setSleep(next);
  });
  sleepApi = { set: setSleep };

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

/* ====================================================================
   Premium shell: Home / Folders / Favorites / Settings + new player UI
   ==================================================================== */

Object.assign(ICONS, {
  home: '<path d="M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  gear: '<path d="M12.2 2h-.4a2 2 0 0 0-2 2v.2a2 2 0 0 1-1 1.7l-.4.3a2 2 0 0 1-2 0l-.2-.1a2 2 0 0 0-2.7.7l-.2.4a2 2 0 0 0 .7 2.7l.2.1a2 2 0 0 1 1 1.7v.5a2 2 0 0 1-1 1.8l-.2.1a2 2 0 0 0-.7 2.7l.2.4a2 2 0 0 0 2.7.7l.2-.1a2 2 0 0 1 2 0l.4.3a2 2 0 0 1 1 1.7v.2a2 2 0 0 0 2 2h.4a2 2 0 0 0 2-2v-.2a2 2 0 0 1 1-1.7l.4-.3a2 2 0 0 1 2 0l.2.1a2 2 0 0 0 2.7-.7l.2-.4a2 2 0 0 0-.7-2.7l-.2-.1a2 2 0 0 1-1-1.8v-.5a2 2 0 0 1 1-1.7l.2-.1a2 2 0 0 0 .7-2.7l-.2-.4a2 2 0 0 0-2.7-.7l-.2.1a2 2 0 0 1-2 0l-.4-.3a2 2 0 0 1-1-1.7V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  kebab: '<circle cx="12" cy="5" r="1.7" fill="currentColor"/><circle cx="12" cy="12" r="1.7" fill="currentColor"/><circle cx="12" cy="19" r="1.7" fill="currentColor"/>',
  scan: '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path fill="currentColor" d="M10 9v6l5-3z"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2.2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2.2"/><path d="M8 11V8a4 4 0 0 1 7.4-2"/>',
  skipBack: '<path fill="currentColor" stroke="none" d="M19 5 9 12l10 7zM5 5h2.4v14H5z"/>',
  skipFwd: '<path fill="currentColor" stroke="none" d="M5 5l10 7-10 7zM16.6 5H19v14h-2.4z"/>',
  back15: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4 3.5v4h4"/>',
  fwd15: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M20 3.5v4h-4"/>',
  rotate: '<rect x="3" y="7" width="13" height="10" rx="2"/><path d="M19 9v5a3 3 0 0 1-3 3M21 12l-2 2-2-2"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>',
  repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
  repeatOne: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/><text x="11" y="14" font-size="6" fill="currentColor" text-anchor="middle" font-weight="700">1</text>',
  hand: '<path d="M9 11V5.5a1.8 1.8 0 0 1 3.6 0V10M12.6 9.5V8a1.8 1.8 0 0 1 3.6 0v3M16.2 10.5a1.8 1.8 0 0 1 3.6 0V15a7 7 0 0 1-7 7h-.6a7 7 0 0 1-5.6-2.8L3.8 14.6a1.8 1.8 0 0 1 2.8-2.2L9 14.5"/>',
  db: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  subs: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M7 11h4M13 11h4M7 15h7"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.5M9 2h6"/>',
  gauge: '<path d="M4 18a9 9 0 1 1 16 0M12 13l4-4"/>',
});
const h = (html) => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstChild; };
const div = (cls) => { const d = document.createElement("div"); if (cls) d.className = cls; return d; };
const native = (name, ...a) => { try { const n = window.ReelNative; return n && n[name] ? n[name](...a) : null; } catch (e) { return null; } };

/* ---------- thumbnails (shared by every screen) ---------- */
const thumbCache = new Map(), thumbWaiters = new Map(), thumbAsked = new Set();
let thumbQueue = [], thumbTimer = 0;
function whenThumb(v, cb) {
  const uri = v.path;
  if (thumbCache.has(uri)) { cb(thumbCache.get(uri)); return; }
  if (!window.ReelNative || !window.ReelNative.requestThumbs) { if (v.kind === "image" && v.filePath) cb(v.filePath); return; }
  let set = thumbWaiters.get(uri);
  if (!set) thumbWaiters.set(uri, (set = new Set()));
  set.add(cb);
  if (!thumbAsked.has(uri)) {
    thumbAsked.add(uri);
    thumbQueue.push(uri);
    clearTimeout(thumbTimer);
    thumbTimer = setTimeout(flushThumbs, 40);
  }
}
function flushThumbs() {
  while (thumbQueue.length) native("requestThumbs", JSON.stringify(thumbQueue.splice(0, 60)));
}
// The phone couldn't make it (or dropped it after a fast scroll): allow asking again next time it's shown.
window.__thumbFail = (uri) => { thumbAsked.delete(uri); thumbWaiters.delete(uri); };
window.__thumb = (uri, path) => {
  thumbCache.set(uri, path);
  const set = thumbWaiters.get(uri);
  if (set) { set.forEach((cb) => cb(path)); thumbWaiters.delete(uri); }
};
function setThumb(el, path) {
  if (el.querySelector("img")) return;
  const img = new Image();
  img.decoding = "async";
  img.alt = "";
  img.onload = () => {
    img.classList.add("loaded");
    el.classList.add("ld");
    const ph = el.querySelector(":scope > .ph"); // the picture is there now, so drop the placeholder icon
    if (ph) ph.remove();
  };
  img.src = convertFileSrc(path);
  el.prepend(img);
}
const thumbFor = (el, v) => whenThumb(v, (p) => setThumb(el, p));


/* ---------- init ---------- */
try {
  const lm = window.ReelNative && window.ReelNative.consumeLaunchMode && window.ReelNative.consumeLaunchMode();
  if (lm && MODE_KIND[lm]) { settings.mode = lm; settings.filter = "all"; saveSettings(); }
} catch (e) { /* not on Android */ }
injectMusicUI();
initThemes({ settings, saveSettings, relayout: moveModeIndicator }); // theme data is loaded first; the product look below is the final visual layer
applyLook(); // final visual system; overrides decorative theme treatments without changing behavior
initMotion({ settings, saveSettings }); // animations, with an on/off switch in the Library
initLibraryTools({
  getLibrary: () => library, getKind: () => MODE_KIND[settings.mode], likes, playlists, saveLikes, savePlaylists, settings, saveSettings, toast, isAndroid,
  getHistory: () => history, saveHistory: () => save("history", history),
  onChange: libraryChanged,
}); // hide folders, back up and restore
player.addEventListener("pause", () => stage.classList.remove("idle"));
player.volume = settings.volume;
player.muted = settings.muted;
updateUI();
refresh();

/* ---------- "Open with ReelPlay": a document sent by another app ---------- */
window.__openDoc = () => {
  const n = window.ReelNative;
  const raw = n && n.consumeOpenDoc ? n.consumeOpenDoc() : "";
  if (!raw) return;
  let info;
  try { info = JSON.parse(raw); } catch (e) { return; }
  closeDrawer();
  import("./docs-ui.js").then((d) => d.openExternalDoc(info)).catch((e) => { console.error(e); toast("Couldn\u2019t open Documents"); });
};
window.__openDoc(); // the file may have arrived before the page was ready
