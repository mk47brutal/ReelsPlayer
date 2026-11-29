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
let fsOn = false;
const ui = { built: false, tab: "home", stack: [], saved: [], pausedByHide: false, locked: false, favScope: "liked", anim: null, ctlT: 0, lockT: 0, sheet: false };
// The original reels layout is the app. The Home/Folders/Favorites shell below stays in the file but is switched off.
const MODERN_SHELL = false;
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
  if (settings.mode === "photos") { $("stage").classList.remove("nomedia"); $("empty").classList.remove("show"); return true; }
  const empty = !queue.length;
  $("stage").classList.toggle("nomedia", empty);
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
  if (dir) swipeGhost(dir); // freeze the outgoing frame so it can slide away while the new video slides in
  releasePreload();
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
  document.documentElement.dataset.mode = settings.mode;
  shellSync();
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
let lastSync = "";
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
function renderDrawer() {
  renderGallery(); // shows the gallery in Photos mode and hides it again in every other mode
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
  if (settings.mode === "photos") return;
  listItems = filtered();
  listShown = 0;
  addListItems();
  document.querySelectorAll("#dlist .item").forEach((el) => {
    el.classList.toggle("active", !!current && el.dataset.path === current.path);
  });
}

function openDrawer() {
  renderDrawer();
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
  refreshPromise = doRefresh().finally(() => { refreshPromise = null; stage.classList.remove("scanning"); shellAfterRefresh(); });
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
      $("emptyAdd").style.display = "";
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
  if (!syncEmpty() && !stillThere && feedVisible()) {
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
    if (settings.gSeek !== false && settings.mode !== "photos" && r < 0.3) skipBy(-10);
    else if (settings.gSeek !== false && settings.mode !== "photos" && r > 0.7) skipBy(10);
    else toggleLike();
  } else {
    lastTap = now;
    tapTimer = setTimeout(() => { togglePlay(); showCtl(); }, 230);
  }
}
vwrap.addEventListener("pointerdown", (e) => {
  pd = { x: e.clientX, y: e.clientY };
  try { vwrap.setPointerCapture(e.pointerId); } catch {}
  clearTimeout(holdT);
  holdT = setTimeout(() => {
    if (pd && current && !ui.locked && settings.gHold !== false && !player.paused && settings.mode !== "photos") {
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
  if (ui.locked) { pokeLock(); pd = null; endHold(); return; }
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
  if (document.body.classList.contains("docs-open")) return; // the Documents screen handles its own keys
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
#plsheet{background:#14151d!important;border-radius:28px 28px 0 0!important;padding:10px 20px calc(22px + var(--bot))!important;border-top:1px solid var(--line)}
#plsheet h3{font-size:20px!important;font-weight:800;margin:0 0 12px!important}
#plsheet .grab{height:5px!important;width:44px!important;margin:2px auto 14px!important}
#plscrim{background:rgba(0,0,0,.6)!important}
.plrow{font-size:15px}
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
/* ---- full screen + subtitles ---- */
#stage.fs #modebar,#stage.fs #searchTop,#stage.fs #rail,#stage.fs #info,#stage.fs::before{display:none!important}
#stage.fs #v{object-fit:contain!important}
#stage.fs #bar{padding-left:max(18px,env(safe-area-inset-left));padding-right:max(18px,env(safe-area-inset-right));padding-bottom:calc(10px + var(--bot))}
#stage.fs #toast{top:14px}
video::cue{background-color:rgba(0,0,0,.66);color:#fff;font-family:Inter,system-ui,sans-serif;font-size:1.05em;line-height:1.25}
#vimg{touch-action:none;will-change:transform}
/* ---- UI/UX pass: tokens, drawer, switches, onboarding, feedback ---- */
:root{--card:#181821;--line:rgba(255,255,255,.07)}
#stage{animation:appIn .6s ease both}
@keyframes appIn{from{opacity:0}to{opacity:1}}
body{-webkit-font-smoothing:antialiased;letter-spacing:.1px}
.btn:not(.ghost){color:#fff}
#stage.nomedia #bar,#stage.nomedia #info,#stage.nomedia #rail>:not(#libBtn){display:none!important}
.btn{background:var(--accent);font-weight:700;box-shadow:0 8px 22px rgba(0,0,0,.35)}
.btn.ghost{background:rgba(255,255,255,.08);box-shadow:none;font-weight:600}
#toast{background:rgba(24,24,32,.84);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);border:1px solid rgba(255,255,255,.09);border-radius:16px;padding:10px 16px;font-size:13px;font-weight:600;box-shadow:0 10px 34px rgba(0,0,0,.45)}
#time{font-size:12px;font-variant-numeric:tabular-nums;opacity:.92}
#scanbar{position:absolute;top:0;left:0;right:0;height:3px;z-index:30;overflow:hidden;opacity:0;transition:opacity .3s;pointer-events:none}
#stage.scanning #scanbar{opacity:1}
#scanbar::after{content:"";position:absolute;top:0;bottom:0;width:45%;background:linear-gradient(90deg,transparent,#fe2c55,#7a2cff,transparent);animation:scanMove 1.1s ease-in-out infinite}
@keyframes scanMove{from{left:-45%}to{left:100%}}
/* drawer */
#drawer{border-radius:0 26px 26px 0;box-shadow:12px 0 50px rgba(0,0,0,.55);background:#101017}
.dhead{margin-bottom:14px}
.dhead h3{display:flex;align-items:center;gap:10px;font-size:22px;font-weight:800;letter-spacing:-.3px;margin:0}
.dhead .mark{width:30px;height:30px;border-radius:10px;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#fe2c55,#7a2cff);box-shadow:0 6px 16px rgba(254,44,85,.35)}
#closeDrawer{width:40px;height:40px;padding:0;border-radius:12px;display:flex;align-items:center;justify-content:center}
.dsec{border-bottom:1px solid var(--line)}
.dacts{display:flex;gap:10px}.dacts .btn{flex:1;display:flex;align-items:center;justify-content:center;gap:8px;padding:12px 10px;font-size:14px}
.tabs{display:flex!important;flex-wrap:nowrap!important;overflow-x:auto;gap:8px;margin:0 -16px;padding:2px 16px;scrollbar-width:none;scroll-snap-type:x proximity}
.tabs::-webkit-scrollbar{display:none}
.tab{flex:none;scroll-snap-align:start;background:rgba(255,255,255,.07);color:#cfcfda;white-space:nowrap}
.tab.active{background:#fff;color:#000}
.item{border-radius:16px;margin:2px 10px;padding:9px 10px;border-bottom:0}
.item.active{background:rgba(254,44,85,.13)}
.item.active .nm{color:#ff7b95}
.item .pb{height:3px;border-radius:2px;background:rgba(255,255,255,.1)}
.slbl{font-size:11px;font-weight:700;color:#8a8a98;text-transform:uppercase;letter-spacing:.8px;margin:2px 0 8px}
.swrow{display:flex;align-items:center;justify-content:space-between;padding:13px 2px;border-bottom:1px solid var(--line);font-weight:600;font-size:14px;cursor:pointer;-webkit-user-select:none;user-select:none}
.swrow small{display:block;font-weight:400;color:#8a8a98;font-size:12px;margin-top:2px}
.sw{flex:none;width:48px;height:28px;border-radius:14px;background:#383844;position:relative;transition:background .28s}
.sw::after{content:"";position:absolute;left:3px;top:3px;width:22px;height:22px;border-radius:50%;background:#fff;box-shadow:0 2px 6px rgba(0,0,0,.35);transition:transform .3s var(--ease)}
.sw.on{background:var(--accent)}.sw.on::after{transform:translateX(20px)}
#tgRandom,#tgAuto,#tgFill{display:none!important}
#clearHist{width:100%;margin-top:12px;background:none!important;color:#8a8a98;box-shadow:none;font-weight:600}
.android .keys,.android #rescanBtn{display:none!important}
#searchIn,#speedSel,#sleepSel,#sortSel{background:#1c1c26;border:1px solid var(--line);border-radius:14px;padding:12px 14px}
#searchIn:focus,#speedSel:focus,#sleepSel:focus,#sortSel:focus{border-color:rgba(254,44,85,.6)}
/* onboarding / empty */
#empty{gap:14px;background:radial-gradient(80% 55% at 50% 0%,rgba(254,44,85,.24),transparent 70%),radial-gradient(70% 50% at 95% 100%,rgba(122,44,255,.26),transparent 70%),#0b0b10!important}
.elogo{width:92px;height:92px;border-radius:29px;display:flex;align-items:center;justify-content:center;color:#fff;background:linear-gradient(135deg,#fe2c55,#7a2cff);box-shadow:0 22px 60px rgba(254,44,85,.38);animation:floaty 3.6s ease-in-out infinite}
@keyframes floaty{0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}}
.etitle{font-size:34px;font-weight:800;letter-spacing:-.8px;background:linear-gradient(90deg,#fff,#ffb3c2);-webkit-background-clip:text;background-clip:text;color:transparent}
#emptyText{max-width:320px;color:#b4b4c2;line-height:1.55;font-size:15px}
.esub{font-size:12px;color:#7a7a88;margin-top:2px}
#emptyAdd{padding:14px 28px;font-size:16px;border-radius:16px}
/* gallery */
@keyframes shimmer{from{background-position:200% 0}to{background-position:-200% 0}}
.gt{background:linear-gradient(110deg,#15151d 30%,#20202b 45%,#15151d 60%);background-size:200% 100%;animation:tileIn .38s var(--ease) both,shimmer 1.5s linear infinite}
.ghead{background:linear-gradient(#0b0b10 70%,transparent)}
.ghead h2{font-size:26px;font-weight:800;letter-spacing:-.5px}
.gbtn,.vbtn{border:1px solid var(--line)}
/* ---- classic UI polish ---- */
#bar{padding:46px 18px calc(10px + var(--bot));background:linear-gradient(transparent,rgba(0,0,0,.72) 58%)}
#seek{-webkit-appearance:none;appearance:none;width:100%;height:28px;margin:0 0 0;background:transparent;display:block;cursor:pointer}
#seek::-webkit-slider-runnable-track{height:5px;border-radius:3px;background:linear-gradient(to right,var(--accent),#fff var(--p,0%),rgba(255,255,255,.22) var(--p,0%))}
#seek::-webkit-slider-thumb{-webkit-appearance:none;width:16px;height:16px;margin-top:-5.5px;border-radius:50%;background:#fff;box-shadow:0 0 0 5px rgba(255,255,255,.16),0 3px 12px rgba(0,0,0,.5);transition:box-shadow .2s}
#seek:active::-webkit-slider-thumb{box-shadow:0 0 0 9px rgba(255,255,255,.2),0 3px 12px rgba(0,0,0,.5)}
#ctrl{gap:8px;align-items:center}
#bar #playBtn,#bar #playBtn:hover{width:44px;height:44px;border-radius:50%;background:rgba(255,255,255,.13);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);border:1px solid rgba(255,255,255,.16);color:#fff;display:flex;align-items:center;justify-content:center}
#bar #playBtn svg{width:22px;height:22px}
#bar #muteBtn,#bar #fsBtn{width:42px;height:42px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:#fff}
#bar #muteBtn:active,#bar #fsBtn:active{background:rgba(255,255,255,.12)}
#bar #muteBtn svg,#bar #fsBtn svg{width:22px;height:22px}
#time{font-size:12.5px;font-weight:600;color:#eef0f7;letter-spacing:.2px;opacity:1;margin-left:4px}
#vol{-webkit-appearance:none;appearance:none;width:84px;height:22px;background:transparent}
#vol::-webkit-slider-runnable-track{height:4px;border-radius:2px;background:rgba(255,255,255,.28)}
#vol::-webkit-slider-thumb{-webkit-appearance:none;width:12px;height:12px;margin-top:-4px;border-radius:50%;background:#fff;box-shadow:none}
.android #vol{display:none}
#pausehint{width:92px;height:92px;border-radius:50%;background:rgba(0,0,0,.34);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,.24);display:flex;align-items:center;justify-content:center;filter:none;box-shadow:0 14px 40px rgba(0,0,0,.35)}
#pausehint svg{width:40px;height:40px;margin-left:4px}
#vtitle{font-size:17px;font-weight:700;letter-spacing:-.2px;text-shadow:0 1px 8px rgba(0,0,0,.6)}
#vsub{font-size:13px;opacity:.8;text-shadow:0 1px 6px rgba(0,0,0,.6)}
#vav{width:44px;height:44px;border:2px solid rgba(255,255,255,.92);box-shadow:0 6px 18px rgba(0,0,0,.35)}
#modebar button{font-size:16.5px;letter-spacing:-.1px}
#scrim{backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px)}
#rail,#bar,#info,#searchTop{transition:opacity .35s ease,transform .5s var(--ease)}
#modebar{transition:opacity .35s ease,transform .5s var(--ease)}
#stage.idle #rail{transform:translateX(18px)}
#stage.idle #bar{transform:translateY(14px)}
#stage.idle #info{transform:translateY(10px)}
#stage.idle #modebar{transform:translate(-50%,-10px)}
#stage.idle #searchTop{transform:translateY(-10px)}
/* ---- photo viewer: scroll through photos ---- */
#vimg,.vghost,.gt img{-webkit-user-drag:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
.vghost{position:absolute;left:0;top:0;width:100%;height:100%;object-fit:contain;pointer-events:none;z-index:1;will-change:transform}
@keyframes vOU{from{transform:translateY(var(--o,0px))}to{transform:translateY(-100%)}}
@keyframes vOD{from{transform:translateY(var(--o,0px))}to{transform:translateY(100%)}}
@keyframes vOL{from{transform:translateX(var(--o,0px))}to{transform:translateX(-100%)}}
@keyframes vOR{from{transform:translateX(var(--o,0px))}to{transform:translateX(100%)}}
.vghost.oU{animation:vOU .4s var(--ease) both}.vghost.oD{animation:vOD .4s var(--ease) both}
.vghost.oL{animation:vOL .4s var(--ease) both}.vghost.oR{animation:vOR .4s var(--ease) both}
@keyframes vIU{from{transform:translateY(100%)}to{transform:none}}
@keyframes vID{from{transform:translateY(-100%)}to{transform:none}}
@keyframes vIL{from{transform:translateX(100%)}to{transform:none}}
@keyframes vIR{from{transform:translateX(-100%)}to{transform:none}}
#vimg.iU{animation:vIU .4s var(--ease)}#vimg.iD{animation:vID .4s var(--ease)}
#vimg.iL{animation:vIL .4s var(--ease)}#vimg.iR{animation:vIR .4s var(--ease)}
/* ---- Library menu: tidy ---- */
#topSec{display:flex;gap:10px;align-items:center;padding:4px 16px 12px}
#topSec #searchIn{flex:1;margin:0;min-width:0;width:auto}
#topSec #sortSel{width:132px;flex:none;padding:12px 10px}
.tools{padding:0!important}
.toolsHead{display:flex;align-items:center;gap:12px;width:100%;padding:14px 16px;font-weight:700;font-size:14px;color:#e4e6ee}
.toolsHead span{flex:1;text-align:left}
.toolsHead svg:last-child{transition:transform .4s var(--ease);color:#8a8a98}
.tools.open .toolsHead svg:last-child{transform:rotate(90deg)}
#toolsBody{max-height:0;overflow:hidden;padding:0 16px;transition:max-height .5s var(--ease)}
.tools.open #toolsBody{max-height:52vh;overflow-y:auto;padding:4px 16px 14px}
/* ---- real thumbnails in the Library list ---- */
.android #folders{display:none!important}
.item .av{position:relative;overflow:hidden}
.item .av svg{position:relative;z-index:0}
.item .av img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .4s ease}
.item .av img.loaded{opacity:1}
/* ---- performance ---- */
.rbtn{filter:none!important}
#rail{filter:drop-shadow(0 1px 4px rgba(0,0,0,.6))}
.gt.ld,.gt:has(img.loaded){animation:none;background:#15151d}
#dlist,#ggrid{overscroll-behavior:contain}
#ggrid .gt{contain:layout paint}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.01ms!important;animation-delay:0s!important;transition-duration:.01ms!important}}
`;

/* gallery + viewer */
const gTiles = new Map();
let vScale = 1, vTx = 0, vTy = 0, vAxis = "";
let resetZoom = () => {};
let gKey = "", gShown = 0, gObs = null, vIdx = -1, vTimer = null, vZoom = false;
const GCHUNK = 60;
const nativeThumbs = () => !!(window.ReelNative && window.ReelNative.requestThumbs);
const imgSrc = (v) => (v && v.filePath ? convertFileSrc(v.filePath) : null);

function tileHTML(v, i) {
  // On Android the grid only ever shows small cached thumbnails made by the app (see __thumb below);
  // loading the full-size photos here ran the WebView out of memory and crashed it.
  const src = nativeThumbs() ? null : imgSrc(v);
  return `<div class="gt" data-i="${i}" data-u="${esc(v.path)}">${src ? `<img loading="lazy" decoding="async" src="${src}" alt="" onload="this.classList.add('loaded');this.parentNode.classList.add('ld')">` : `<span class="ph">${ico("image", 22)}</span>`}${likes.has(v.path) ? `<span class="hrt">${ico("heartFill", 16)}</span>` : ""}</div>`;
}
window.__thumb = (uri, path) => {
  const el = gTiles.get(uri);
  if (!el || el.querySelector("img")) return;
  const img = new Image();
  img.decoding = "async";
  img.alt = "";
  img.onload = () => { img.classList.add("loaded"); el.classList.add("ld"); };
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
  fresh.forEach((el) => {
    el.dataset.seen = "1";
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
    try { src = convertFileSrc(await invoke("plugin:media-store|prepare_video", { uri: v.path })); } catch (e) { toast("Can't open photo: " + e, 3500); }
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
    subsStore[current.path] = vtt;
    save("subs", subsStore);
    applySubs(current);
    toast("Subtitles loaded");
  } catch (e) { toast("Could not read subtitles: " + e, 3500); }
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
window.__openMode = (m) => { if (MODE_KIND[m]) { if (settings.mode !== m) switchMode(m); else if (ui.built) { ui.tab = "home"; ui.stack = []; renderPage(); applyLayers(); } } };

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
  requestAnimationFrame(moveModeIndicator);

  // video follows your finger while you swipe, then settles
  const vwp = $("vwrap");
  let dragging = false, dsx = 0, dsy = 0, axis = "";
  vwp.addEventListener("pointerdown", (e) => {
    if (settings.mode === "photos" || drawerOpen() || fsOn || ui.locked) return;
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
    applySubs(current);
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
    if (e.key === "s" || e.key === "S") { if (!(e.target.tagName === "INPUT" || e.target.tagName === "SELECT")) shareItem(vw.classList.contains("show") ? queue[vIdx] : current); }
    if (!vw.classList.contains("show")) return;
    if (e.key === "Escape") closeViewer();
    else if (e.key === "ArrowRight") viewerNav(1);
    else if (e.key === "ArrowLeft") viewerNav(-1);
    else if (e.key === "ArrowDown") viewerNav(1, "y");
    else if (e.key === "ArrowUp") viewerNav(-1, "y");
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
function setMode(m, silent) {
  if (settings.mode === m) return;
  haptic(10);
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
  injectPolish();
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

/* ====================================================================
   Premium shell: Home / Folders / Favorites / Settings + new player UI
   ==================================================================== */
const SHELL_CSS = `/* ====== ReelPlay premium shell (matches the design mockup) ====== */
:root{--bg:#0a0b10;--card:#14151d;--card2:#1c1d27;--line:rgba(255,255,255,.075);--mut:#9ba0b0;--navh:52px;--ease:cubic-bezier(.22,1,.36,1)}
html,body{background:#0a0b10}
*{-webkit-tap-highlight-color:transparent}
button,.tile,.frow2,.srow,.row-item,.chip{touch-action:manipulation}
#rail,#info,#bar,#pausehint,#gallery,#scrim,#drawer{display:none!important}
#empty.show~#pui{display:none}
#stage{visibility:hidden;opacity:0;pointer-events:none;transform:translateY(5%) scale(.985);transition:opacity .32s ease,transform .42s var(--ease),visibility 0s linear .42s;z-index:60;animation:none}
#stage.open{visibility:visible;opacity:1;pointer-events:auto;transform:none;transition:opacity .28s ease,transform .42s var(--ease),visibility 0s}
#stage.photo-only #vwrap,#stage.photo-only #pui{display:none}
#toast{position:fixed!important;z-index:300!important}
#plsheet{z-index:120!important}#plscrim{z-index:119!important}
#shell{position:fixed;inset:0;z-index:40;display:flex;flex-direction:column;color:#fff;background:radial-gradient(130% 55% at 50% -8%,#1a1e36 0%,#0a0b10 58%);font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
#view{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-width:none;overscroll-behavior:contain;padding-bottom:calc(var(--navh) + var(--bot) + 30px)}
#view::-webkit-scrollbar{display:none}
#view.mini-on{padding-bottom:calc(var(--navh) + var(--bot) + 96px)}
.pg{animation:pgIn .42s var(--ease) both}
.pg.push{animation:pgPush .42s var(--ease) both}
@keyframes pgIn{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
@keyframes pgPush{from{opacity:0;transform:translateX(34px)}to{opacity:1;transform:none}}
.hdr{position:sticky;top:0;z-index:6;display:flex;align-items:center;gap:6px;padding:calc(max(env(safe-area-inset-top,0px),24px) + 6px) 14px 10px 18px;background:linear-gradient(#0a0b10 62%,rgba(10,11,16,0))}
.hdr h2{margin:0;flex:1;font-size:25px;font-weight:800;letter-spacing:-.5px;display:flex;align-items:center;gap:10px}
.hdr .brand{flex:1;display:flex;align-items:center;gap:9px;font-size:23px;font-weight:800;letter-spacing:-.5px}
.hdr .logo{width:32px;height:32px;border-radius:10px;background:linear-gradient(135deg,#fff,#c9cbe0);color:#0a0b10;display:flex;align-items:center;justify-content:center}
.ib{width:42px;height:42px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:#fff;transition:background .2s,transform .2s var(--ease)}
.ib:active{background:rgba(255,255,255,.1);transform:scale(.9)}
.ib svg{width:23px;height:23px}
.chips{display:flex;gap:8px;padding:2px 18px 10px;overflow-x:auto;scrollbar-width:none}
.chips::-webkit-scrollbar{display:none}
.chip{flex:none;padding:8px 16px;border-radius:999px;background:rgba(255,255,255,.07);color:#c8cbd8;font-size:13px;font-weight:600;transition:background .25s,color .25s,transform .2s var(--ease)}
.chip:active{transform:scale(.94)}
.chip.on{background:#fff;color:#000}
.hero{position:relative;margin:6px 16px 4px;height:212px;border-radius:26px;overflow:hidden;background:linear-gradient(135deg,#1c2142,#0f1020 60%,#24102c);border:1px solid var(--line);display:flex;flex-direction:column;justify-content:center;padding:0 24px}
.hero .bg{position:absolute;inset:-12%;background-size:cover;background-position:center;filter:blur(7px) saturate(1.25) brightness(.9);transform:scale(1.08);opacity:0;transition:opacity .8s}
.hero .bg.on{opacity:1}
.hero::after{content:"";position:absolute;inset:0;background:linear-gradient(95deg,rgba(7,8,14,.94) 12%,rgba(7,8,14,.5) 60%,rgba(7,8,14,.15))}
.hero>*:not(.bg){position:relative;z-index:1}
.hero h1{margin:0 0 6px;font-size:31px;line-height:1.07;font-weight:800;letter-spacing:-.9px}
.hero p{margin:0 0 18px;color:#c6cadb;font-size:15px}
.pillbtn{align-self:flex-start;display:flex;align-items:center;gap:9px;padding:12px 20px;border-radius:999px;background:#fff;color:#08090e;font-weight:700;font-size:15px;box-shadow:0 8px 26px rgba(0,0,0,.35);transition:transform .2s var(--ease)}
.pillbtn:active{transform:scale(.95)}
.pillbtn svg{width:19px;height:19px}
.sec{display:flex;align-items:baseline;justify-content:space-between;padding:22px 18px 11px}
.sec h3{margin:0;font-size:19px;font-weight:700;letter-spacing:-.2px}
.sec button{color:#aeb2c2;font-size:13px;font-weight:600;padding:4px 0}
.row{display:flex;gap:10px;overflow-x:auto;padding:0 18px 2px;scrollbar-width:none;scroll-snap-type:x proximity;scroll-padding-left:18px}
.row::-webkit-scrollbar{display:none}
.row .tile{flex:none;width:108px;height:118px;scroll-snap-align:start}
.row .tile.wide{width:150px;height:96px}
.tile{position:relative;border-radius:18px;overflow:hidden;cursor:pointer;background:linear-gradient(135deg,hsl(var(--h) 52% 30%),hsl(calc(var(--h) + 55) 58% 13%));transition:transform .25s var(--ease);animation:tileUp .5s var(--ease) both;animation-delay:calc(var(--i,0) * 24ms)}
.tile:active{transform:scale(.95)}
@keyframes tileUp{from{opacity:0;transform:translateY(12px) scale(.97)}to{opacity:1;transform:none}}
.tile img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .45s ease}
.tile img.loaded{opacity:1}
.tile .ph{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:rgba(255,255,255,.4)}
.tile .ph svg{width:30px;height:30px}
.tile .badge{position:absolute;right:7px;bottom:7px;padding:3px 8px;border-radius:999px;background:rgba(0,0,0,.6);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);font-size:11px;font-weight:700;letter-spacing:.2px}
.tile .hrt{position:absolute;right:8px;top:8px;display:flex;color:#fff;filter:drop-shadow(0 1px 3px rgba(0,0,0,.6))}
.tile .hrt.red{color:var(--accent)}
.tile .hrt svg{width:19px;height:19px}
.tile .cap{position:absolute;left:0;right:0;bottom:0;padding:22px 9px 8px;background:linear-gradient(transparent,rgba(0,0,0,.75));font-size:11.5px;font-weight:600;line-height:1.2}
.tile .prog{position:absolute;left:0;right:0;bottom:0;height:4px;background:rgba(255,255,255,.2)}
.tile .prog i{display:block;height:100%;background:#fff;border-radius:0 2px 2px 0}
.ftiles{display:flex;gap:10px;padding:0 18px}
.ftile{flex:0 0 calc((100% - 30px) / 4);min-width:0;height:96px;border-radius:20px;background:var(--card);border:1px solid var(--line);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;padding:0 4px;transition:transform .25s var(--ease),background .2s}
.ftile:active{transform:scale(.94);background:var(--card2)}
.ftile svg{width:34px;height:34px;color:#d9dcec;fill:rgba(255,255,255,.14)}
.ftile b{font-size:11.5px;font-weight:700;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ftile span{font-size:11px;color:var(--mut);margin-top:-3px}
.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;padding:0 16px}
.grid .tile{aspect-ratio:1/1.06}
.frow2{display:flex;align-items:center;gap:14px;margin:0 16px 12px;padding:12px 14px 12px 12px;background:var(--card);border:1px solid var(--line);border-radius:22px;transition:transform .25s var(--ease),background .2s}
.frow2:active{transform:scale(.975);background:var(--card2)}
.frow2 .tile{width:64px;height:64px;border-radius:17px;flex:none;animation:none}
.frow2 .txt{flex:1;min-width:0}
.frow2 .nm{font-size:17px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.frow2 .sub{font-size:13px;color:var(--mut);margin-top:3px}
.frow2>svg{color:#c2c6d6;width:22px;height:22px;flex:none}
.stor{margin:6px 16px 12px;padding:16px 18px;background:var(--card);border:1px solid var(--line);border-radius:22px}
.stor h4{margin:0 0 12px;font-size:15px;font-weight:700}
.stor .in{display:flex;align-items:center;gap:20px}
.ring{position:relative;width:78px;height:78px;flex:none}
.ring svg{width:78px;height:78px;transform:rotate(-90deg)}
.ring circle{fill:none;stroke-width:8;stroke-linecap:round}
.ring .bgc{stroke:rgba(255,255,255,.12)}
.ring .fgc{stroke:#fff;transition:stroke-dashoffset 1.1s var(--ease)}
.ring b{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:17px}
.stor .t1{font-size:15px;font-weight:700}.stor .t2{font-size:15px;color:#d5d8e6;margin-top:3px}
.stor .bar{height:6px;border-radius:3px;background:rgba(255,255,255,.12);margin-top:12px;overflow:hidden}
.stor .bar i{display:block;height:100%;border-radius:3px;background:#fff;width:0;transition:width 1.1s var(--ease)}
.group{margin:8px 16px;background:var(--card);border:1px solid var(--line);border-radius:22px;overflow:hidden}
.srow{display:flex;align-items:center;gap:16px;padding:17px 18px;border-bottom:1px solid var(--line);transition:background .2s}
.srow:last-child{border-bottom:0}
.srow:active{background:var(--card2)}
.srow>svg:first-child{width:26px;height:26px;flex:none;color:#fff}
.srow .txt{flex:1;min-width:0}
.srow .nm{font-size:16px;font-weight:600}.srow .sub{font-size:12.5px;color:var(--mut);margin-top:2px}
.srow>svg:last-child{width:20px;height:20px;color:#9ba0b0}
.wide{display:flex;align-items:center;justify-content:center;gap:9px;margin:14px 16px;padding:15px;border-radius:999px;background:var(--card2);border:1px solid var(--line);font-weight:600;font-size:15px;width:calc(100% - 32px);transition:transform .2s var(--ease)}
.wide:active{transform:scale(.97)}
.wide svg{width:19px;height:19px}
.row-item{display:flex;align-items:center;gap:13px;padding:8px 18px;transition:background .2s}
.row-item:active{background:rgba(255,255,255,.05)}
.row-item .tile{width:58px;height:58px;border-radius:14px;flex:none;animation:none}
.row-item .txt{flex:1;min-width:0}
.row-item .nm{font-size:15px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.row-item .sub{font-size:12.5px;color:var(--mut);margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.row-item .hrt{display:flex;color:var(--accent)}
.row-item.act .nm{color:var(--accent)}
.empty-card{margin:14px 18px;padding:34px 22px;text-align:center;border-radius:24px;background:var(--card);border:1px dashed rgba(255,255,255,.14);color:#b4b8c8;line-height:1.55;font-size:14.5px}
.empty-card svg{width:38px;height:38px;color:#7f8499;margin-bottom:8px}
.searchbox{flex:1;display:flex;align-items:center;gap:10px;height:46px;padding:0 16px;border-radius:999px;background:var(--card2);border:1px solid var(--line)}
.searchbox input{flex:1;min-width:0;background:none;border:0;outline:none;color:#fff;font-size:16px;font-family:inherit;-webkit-user-select:text;user-select:text}
.searchbox svg{width:20px;height:20px;color:var(--mut)}
#nav{position:fixed;left:0;right:0;bottom:0;display:flex;height:calc(var(--navh) + var(--bot));padding-bottom:var(--bot);background:rgba(11,12,18,.9);backdrop-filter:blur(22px);-webkit-backdrop-filter:blur(22px);border-top:1px solid var(--line);z-index:70;transition:background .3s}
body.feed #nav{background:rgba(8,9,14,.55);border-top-color:rgba(255,255,255,.05)}
body:has(#stage.fs) #nav,body:has(#stage.viewing) #nav,body:has(#stage.locked) #nav{display:none}
#nav button{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;color:#8c91a2;font-size:10px;font-weight:600;transition:color .25s}
#nav button svg{width:21px;height:21px;transition:transform .4s var(--ease)}
#nav button.active{color:#fff}
#nav button.active svg{transform:translateY(-1px) scale(1.1);fill:currentColor}
#nav button:active svg{transform:scale(.88)}
#nav button[data-t=settings].active svg{fill:none;stroke-width:2.6}
#mini{position:absolute;left:12px;right:12px;bottom:calc(var(--navh) + var(--bot) + 10px);height:62px;border-radius:20px;background:rgba(28,29,40,.94);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);border:1px solid var(--line);box-shadow:0 12px 36px rgba(0,0,0,.5);display:flex;align-items:center;gap:12px;padding:0 10px 0 8px;z-index:11;transform:translateY(130%);opacity:0;transition:transform .5s var(--ease),opacity .3s;overflow:hidden}
#mini.show{transform:none;opacity:1}
#mini .tile{width:46px;height:46px;border-radius:13px;animation:none;flex:none}
#mini .txt{flex:1;min-width:0}
#mini .nm{font-size:14.5px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#mini .sub{font-size:12px;color:var(--mut);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#mini .ib svg{width:22px;height:22px}
#mini .mp{position:absolute;left:0;bottom:0;height:3px;background:#fff;width:0}
/* sheets */
#sheets{position:fixed;inset:0;z-index:100;pointer-events:none}
#sheets .bd{position:absolute;inset:0;background:rgba(0,0,0,.6);opacity:0;transition:opacity .35s}
#sheets.show{pointer-events:auto}
#sheets.show .bd{opacity:1}
#sheets .sheet{position:absolute;left:0;right:0;bottom:0;max-height:82vh;overflow-y:auto;background:#14151d;border-radius:28px 28px 0 0;border-top:1px solid var(--line);padding:10px 20px calc(22px + var(--bot));transform:translateY(105%);transition:transform .48s var(--ease);scrollbar-width:none}
#sheets.show .sheet{transform:none}
.sheet .grab{width:44px;height:5px;border-radius:3px;background:#3a3c4a;margin:2px auto 14px}
.sheet h3{margin:0 0 14px;font-size:20px;font-weight:800;letter-spacing:-.3px}
.sheet .lbl{font-size:11.5px;font-weight:700;color:var(--mut);text-transform:uppercase;letter-spacing:.8px;margin:16px 0 9px}
.sheet .chips{padding:0;flex-wrap:wrap}
.sw2{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:14px 2px;border-bottom:1px solid var(--line);cursor:pointer}
.sw2:last-child{border-bottom:0}
.sw2 b{font-weight:600;font-size:15px;display:block}.sw2 small{display:block;color:var(--mut);font-size:12.5px;margin-top:2px}
.sw2 .sw{flex:none;width:50px;height:30px;border-radius:15px;background:#3a3c4a;position:relative;transition:background .3s}
.sw2 .sw::after{content:"";position:absolute;left:3px;top:3px;width:24px;height:24px;border-radius:50%;background:#fff;box-shadow:0 2px 6px rgba(0,0,0,.4);transition:transform .35s var(--ease)}
.sw2 .sw.on{background:var(--accent)}.sw2 .sw.on::after{transform:translateX(20px)}
.act{display:flex;align-items:center;gap:16px;width:100%;padding:15px 2px;border-bottom:1px solid var(--line);font-size:15.5px;font-weight:600;text-align:left}
.act svg{width:23px;height:23px;flex:none}
.act:last-child{border-bottom:0}
.act:active{opacity:.6}
.swatches{display:flex;gap:14px;flex-wrap:wrap;padding:4px 0}
.swatch{width:46px;height:46px;border-radius:50%;border:3px solid transparent;transition:transform .25s var(--ease),border-color .2s}
.swatch.on{border-color:#fff;transform:scale(1.1)}
.sheet .btn2{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;padding:14px;margin-top:10px;border-radius:16px;background:var(--card2);font-weight:600;font-size:15px}
.sheet .btn2.danger{color:#ff6b7f}
.sheet .big{display:flex;flex-direction:column;align-items:center;text-align:center;padding:10px 0 4px}
.sheet .big .logo{width:76px;height:76px;border-radius:24px;background:linear-gradient(135deg,#fe2c55,#7a2cff);display:flex;align-items:center;justify-content:center;box-shadow:0 16px 44px rgba(254,44,85,.35);margin-bottom:12px}
.sheet .big p{color:var(--mut);font-size:14px;line-height:1.55;margin:6px 0 0;max-width:290px}
/* player */
#pui{position:absolute;inset:0;z-index:20;pointer-events:none;color:#fff;font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
#pui>*{transition:opacity .3s ease,transform .4s var(--ease)}
#pui.hidden .ptop,#pui.hidden .pmid,#pui.hidden .pbot{opacity:0;pointer-events:none}
#pui.hidden .ptop{transform:translateY(-10px)}#pui.hidden .pbot{transform:translateY(14px)}
.ptop{position:absolute;top:0;left:0;right:0;display:flex;align-items:center;justify-content:flex-end;padding:calc(max(env(safe-area-inset-top,0px),24px) + 4px) 10px 22px;background:linear-gradient(rgba(0,0,0,.7),transparent);pointer-events:none}
.ptop button,.pbot input,.pbot button{pointer-events:auto}
.ptop .grow{flex:1}
.pmid{position:absolute;left:0;right:0;top:50%;transform:translateY(-62%);display:flex;align-items:center;justify-content:center;gap:34px}
.pmid{pointer-events:none;padding-right:66px;gap:22px!important}.pmid>button{pointer-events:auto}
.pc{position:relative;width:60px;height:60px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,.07);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);border:1px solid rgba(255,255,255,.28);box-shadow:0 6px 22px rgba(0,0,0,.25);transition:transform .25s var(--ease),box-shadow .3s}
.pc:active{transform:scale(.9)}
.pc svg{width:26px;height:26px}
.pc.big{width:60px;height:60px}
.pc .i{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;transition:opacity .25s ease,transform .45s var(--ease)}
.pc.big .i svg{width:26px;height:26px}
.pc .pring{display:none}
.pc .i-play svg{margin-left:2px}
.pc.paused .i-pause,.pc.big:not(.paused) .i-play{opacity:0;transform:scale(.4) rotate(-40deg)}
.pc .pring{position:absolute;left:-5px;top:-5px;width:calc(100% + 10px);height:calc(100% + 10px);transform:rotate(-90deg);pointer-events:none}
.pring circle{fill:none;stroke-width:2.4;stroke-linecap:round}
.pring .bgc{stroke:rgba(255,255,255,.16)}
.pring .fgc{stroke:#fff;stroke-dasharray:264;stroke-dashoffset:264;filter:drop-shadow(0 0 4px rgba(255,255,255,.7))}
.pbot{position:absolute;left:0;right:0;bottom:0;padding:90px 22px calc(var(--navh) + var(--bot) + 8px);background:linear-gradient(transparent,rgba(0,0,0,.88) 52%);pointer-events:none}
#pTitle{font-size:19px;font-weight:700;letter-spacing:-.2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#pMeta{font-size:14px;color:#b8bccb;margin-top:4px}
#pSeek{-webkit-appearance:none;appearance:none;width:100%;height:26px;margin:18px 0 0;background:transparent;display:block;--p:0%}
#pSeek::-webkit-slider-runnable-track{height:5px;border-radius:3px;background:linear-gradient(to right,var(--accent),#fff var(--p),rgba(255,255,255,.22) var(--p))}
#pSeek::-webkit-slider-thumb{-webkit-appearance:none;width:17px;height:17px;margin-top:-6px;border-radius:50%;background:#fff;box-shadow:0 0 0 5px rgba(255,255,255,.16),0 4px 14px rgba(0,0,0,.55);transition:box-shadow .2s}
#pSeek:active::-webkit-slider-thumb{box-shadow:0 0 0 9px rgba(255,255,255,.2),0 4px 14px rgba(0,0,0,.55)}
.ptimes{display:flex;align-items:center;font-size:13px;font-variant-numeric:tabular-nums;color:#e6e8f0;margin-top:2px}
.ptimes span:first-child{flex:1}
.ptimes span:nth-child(2){margin-right:14px}
.ptimes .ib{width:34px;height:34px;margin:-6px -6px -6px 0}
.ptimes .ib svg{width:20px;height:20px}
.pacts{display:flex;justify-content:space-around;margin-top:18px}
.pacts button{display:flex;flex-direction:column;align-items:center;gap:6px;min-width:64px;font-size:12.5px;font-weight:500;color:#e8eaf2;transition:transform .2s var(--ease),color .2s}
.pacts button:active{transform:scale(.9)}
.pacts svg{width:26px;height:26px}
.pacts button.on{color:#fff}
.pacts #pFav.on{color:var(--accent)}
.pacts #pFav.on svg{animation:rpop .35s ease-out}
.pacts .hl{width:130px;height:5px;border-radius:3px;background:rgba(255,255,255,.55);margin:16px auto 0}
#stage.fs .pacts,#stage.fs #pMeta{display:none}
#stage.fs .pbot{padding-top:60px;padding-bottom:calc(14px + var(--bot))}
#unlock{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) scale(.8);width:74px;height:74px;border-radius:50%;background:rgba(0,0,0,.55);backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,.2);display:flex;align-items:center;justify-content:center;opacity:0;pointer-events:none;z-index:25;transition:opacity .25s,transform .35s var(--ease)}
#unlock svg{width:30px;height:30px}
#stage.locked.showlock #unlock{opacity:1;pointer-events:auto;transform:translate(-50%,-50%)}
#stage.locked #pui{display:none}
#music{padding:calc(max(env(safe-area-inset-top,0px),24px) + 86px) 24px calc(330px + var(--navh) + var(--bot))!important}
#stage.music .pmid{top:60%;transform:translateY(-50%)}
#stage.music #mTitle,#stage.music #mArtist,#stage.music #mAlbum{display:none}
#stage.music .eq{margin:30px 0 0}
.disc{width:min(62vw,34vh,320px)!important}
#searchTop{right:54px!important}
#modebar{left:16px!important;transform:none!important;gap:20px!important}
#scopepill{position:absolute;left:50%;top:calc(max(env(safe-area-inset-top,0px),24px) + 52px);transform:translate(-50%,-6px);display:flex;align-items:center;gap:7px;padding:6px 8px 6px 14px;border-radius:999px;background:rgba(20,21,29,.7);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border:1px solid rgba(255,255,255,.1);font-size:12.5px;font-weight:700;opacity:0;pointer-events:none;z-index:13;transition:opacity .3s,transform .4s var(--ease);max-width:70%}
#scopepill.show{opacity:1;pointer-events:auto;transform:translate(-50%,0)}
#scopepill span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#scopepill svg{width:16px;height:16px;flex:none}
#stage.fs #scopepill,#stage.locked #scopepill,#stage.locked #modebar,#stage.locked #searchTop{display:none}
#rail2{position:absolute;right:8px;bottom:calc(var(--navh) + var(--bot) + 118px);display:flex;flex-direction:column;align-items:center;gap:7px;z-index:22}
.rb{display:flex;flex-direction:column;align-items:center;gap:2px;width:54px;color:#fff;font-size:10px;line-height:11px;font-weight:700;letter-spacing:.2px;text-shadow:0 1px 4px rgba(0,0,0,.75)}
.rb .c{width:44px;height:28px;border-radius:0;display:flex;align-items:center;justify-content:center;background:none;border:0;box-shadow:none;backdrop-filter:none;-webkit-backdrop-filter:none;font-size:15px;font-weight:800;letter-spacing:-.4px;text-shadow:0 1px 4px rgba(0,0,0,.8);filter:drop-shadow(0 1px 4px rgba(0,0,0,.65));transition:transform .3s var(--ease),color .3s}
.rb .c svg{width:27px;height:27px;stroke-width:1.9}
#rbLike .c svg{width:29px;height:29px}
.rb:active .c{transform:scale(.82)}
.rb.on .c{color:var(--accent)}
.rb.on{color:#fff}
.rb.pop .c{animation:rpop .45s var(--ease)}
#stage.fs #rail2,#stage.locked #rail2,#stage.photo-only #rail2{display:none}
#empty.show~#rail2{display:none}
#pTitle,#pMeta{max-width:calc(100% - 74px)}
.calm *,.calm *::before,.calm *::after{animation-duration:.01ms!important;transition-duration:.01ms!important}

.noanim,.noanim *{animation:none!important}
@keyframes pgPop{from{opacity:0;transform:translateX(-26px)}to{opacity:1;transform:none}}
.pg.pop{animation:pgPop .4s var(--ease) both}
`;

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
  rotate: '<rect x="3" y="7" width="13" height="10" rx="2"/><path d="M19 9v5a3 3 0 0 1-3 3M21 12l-2 2-2-2"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>',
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
const fmtSize = (b) => { b = Number(b) || 0; return b >= 1073741824 ? (b / 1073741824).toFixed(1) + " GB" : (b / 1048576).toFixed(b >= 104857600 ? 0 : 1) + " MB"; };
const native = (name, ...a) => { try { const n = window.ReelNative; return n && n[name] ? n[name](...a) : null; } catch (e) { return null; } };
const NOUN = { video: ["Videos", "Video"], music: ["Songs", "Song"], photos: ["Photos", "Photo"] };
const HERO = { video: ["Your Videos.", "Your Way."], music: ["Your Music.", "Your Way."], photos: ["Your Photos.", "Your Way."] };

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
  img.onload = () => img.classList.add("loaded");
  img.src = convertFileSrc(path);
  el.prepend(img);
}
const thumbFor = (el, v) => whenThumb(v, (p) => setThumb(el, p));

function tileEl(v, o = {}) {
  const d = div("tile" + (o.cls ? " " + o.cls : ""));
  d.style.setProperty("--h", hueOf(v.album || v.artist || v.folder || v.name));
  if (o.i != null) d.style.setProperty("--i", Math.min(o.i, 14));
  d.innerHTML = `<div class="ph">${ico(v.kind === "audio" ? "music" : v.kind === "image" ? "image" : "film")}</div>`;
  if (o.badge !== false && v.duration) d.insertAdjacentHTML("beforeend", `<span class="badge">${fmt(v.duration / 1000)}</span>`);
  if (o.heart && (o.heart === "always" || likes.has(v.path))) d.insertAdjacentHTML("beforeend", `<span class="hrt ${likes.has(v.path) ? "red" : ""}">${ico("heartFill")}</span>`);
  if (o.cap) d.insertAdjacentHTML("beforeend", `<div class="cap">${esc(titleOf(v))}</div>`);
  if (o.prog) {
    const hh = history[v.path];
    if (hh && hh.dur) d.insertAdjacentHTML("beforeend", `<div class="prog"><i style="width:${Math.min(100, (hh.pos / hh.dur) * 100)}%"></i></div>`);
  }
  thumbFor(d, v);
  return d;
}

/* ---------- opening things ---------- */
function itemsFor(scope) {
  const f = settings.filter;
  settings.filter = scope;
  try { return filtered(); } finally { settings.filter = f; }
}
function feedVisible() { return ui.tab === "home" && !ui.stack.length && settings.mode !== "photos"; }
// The reel feed is the main screen; every other screen slides over it.
function applyLayers() {
  if (!ui.built) return;
  const feed = feedVisible();
  const photo = stage.classList.contains("photo-only");
  stage.classList.toggle("open", feed || photo);
  $("shell").style.display = feed ? "none" : "";
  document.body.classList.toggle("feed", feed);
  if (!feed && !photo) {
    if (settings.mode === "video" && !player.paused) { player.pause(); ui.pausedByHide = true; }
  } else if (feed && ui.pausedByHide) {
    ui.pausedByHide = false;
    if (current && settings.mode !== "photos") player.play().catch(() => {});
  }
  if (feed) showCtl();
  shellSync();
}
function openItem(v, scope) {
  if (v.kind === "image") { openPhoto(v, scope); return; }
  saveProgress(true);
  ready = false;
  ui.pausedByHide = false;
  settings.filter = scope;
  saveSettings();
  current = v;
  rebuildQueue();
  const i = queue.findIndex((x) => x.path === v.path);
  idx = i < 0 ? 0 : i;
  ui.tab = "home";
  ui.stack = [];
  ui.saved = [];
  renderPage();
  applyLayers();
  playVideo(queue[idx] || v, "next");
}
function openPhoto(v, scope) {
  settings.filter = scope;
  saveSettings();
  rebuildQueue();
  const i = queue.findIndex((x) => x.path === v.path);
  stage.classList.add("open", "photo-only");
  openViewer(i < 0 ? 0 : i);
}
// tapping the top tabs inside the feed
function switchMode(m) {
  if (settings.mode === m) return;
  ui.tab = "home";
  ui.stack = [];
  ui.saved = [];
  setMode(m); // videos / music start playing straight away, photos show the grid
  renderPage();
  applyLayers();
}
function resetScope() {
  settings.filter = "all";
  searchQ = "";
  saveSettings();
  rebuildQueue();
  updateUI();
  toast("Showing everything");
}
function scopeLabel() {
  const f = settings.filter;
  if (searchQ) return "\u201C" + searchQ + "\u201D";
  if (f === "all") return "";
  if (f === "liked") return "Favorites";
  if (f === "continue") return "Recent";
  if (f === "shorts") return "Shorts";
  if (f.startsWith("dir:")) return String(f.slice(4)).replace(/\/+$/, "").split("/").pop();
  if (f.startsWith("pl:")) { const p = playlists.find((x) => "pl:" + x.id === f); return p ? p.name : ""; }
  return "";
}

/* ---------- pages ---------- */
function hdr(o) {
  const d = div("hdr");
  d.innerHTML =
    (o.back ? `<button class="ib" data-a="back" aria-label="Back">${ico("left")}</button>` : "") +
    (o.home ? `<div class="brand"><span class="logo">${ico("play", 18)}</span>ReelPlay</div>` : `<h2>${o.icon ? ico(o.icon, 27) : ""}${esc(o.title || "")}</h2>`) +
    (o.search === false ? "" : `<button class="ib" data-a="search" aria-label="Search">${ico("search")}</button>`) +
    (o.more === false ? "" : `<button class="ib" data-a="more" aria-label="More">${ico("kebab")}</button>`);
  return d;
}
function modeChips() {
  const d = div("chips");
  [["video", "Videos"], ["music", "Music"], ["photos", "Photos"]].forEach(([m, l]) => {
    const b = h(`<button class="chip${settings.mode === m ? " on" : ""}">${l}</button>`);
    b.onclick = () => {
      if (settings.mode === m) return;
      haptic(8);
      if (ui.tab === "home") { switchMode(m); return; }
      ui.stack = [];
      ui.saved = [];
      setMode(m, true);
      renderPage();
    };
    d.append(b);
  });
  return d;
}
function sectionHead(title, a) {
  return h(`<div class="sec"><h3>${esc(title)}</h3>${a ? `<button data-a="${a}">See All \u2192</button>` : ""}</div>`);
}
function gridOf(items, scope, o = {}) {
  const g = div("grid");
  items.forEach((v, i) => {
    const t = tileEl(v, { i, heart: o.heart, badge: v.kind !== "image", prog: o.prog });
    t.onclick = () => openItem(v, scope);
    g.append(t);
  });
  return g;
}
function chunked(container, items, build, size = 45) {
  let shown = 0, obs = null;
  const more = () => {
    const sent = container.querySelector(".sent");
    if (sent) sent.remove();
    if (obs) obs.disconnect();
    const end = Math.min(items.length, shown + size);
    const frag = document.createDocumentFragment();
    for (let i = shown; i < end; i++) frag.append(build(items[i], i));
    container.append(frag);
    shown = end;
    if (shown < items.length) {
      const s = div("sent");
      s.style.cssText = "grid-column:1/-1;height:1px";
      container.append(s);
      obs = new IntersectionObserver((e) => { if (e[0].isIntersecting) more(); }, { root: $("view"), rootMargin: "700px" });
      obs.observe(s);
    }
  };
  more();
}
function rowItem(v, scope) {
  const r = div("row-item" + (current && current.path === v.path ? " act" : ""));
  const t = tileEl(v, { badge: false });
  r.append(t);
  const sub = v.kind === "audio"
    ? (v.artist && v.artist !== "<unknown>" ? v.artist : "Unknown artist") + (v.duration ? " \u2022 " + fmt(v.duration / 1000) : "")
    : (v.duration ? fmt(v.duration / 1000) + " \u2022 " : "") + fmtSize(v.size);
  r.insertAdjacentHTML("beforeend", `<div class="txt"><div class="nm">${esc(titleOf(v))}</div><div class="sub">${esc(sub)}</div></div>${likes.has(v.path) ? `<span class="hrt">${ico("heartFill", 18)}</span>` : ""}`);
  r.onclick = () => openItem(v, scope);
  return r;
}
function listOf(items, scope, o = {}) {
  const music = settings.mode === "music";
  if (music) {
    const c = div("rows");
    chunked(c, items, (v) => rowItem(v, scope), 60);
    return c;
  }
  const g = div("grid");
  chunked(g, items, (v, i) => {
    const t = tileEl(v, { i: i < 15 ? i : 0, heart: o.heart, badge: v.kind !== "image", prog: o.prog });
    t.onclick = () => openItem(v, scope);
    return t;
  });
  return g;
}
function emptyCard(msg) {
  return h(`<div class="empty-card">${ico(settings.mode === "music" ? "music" : settings.mode === "photos" ? "image" : "film", 38)}<div>${msg}</div></div>`);
}
function folderList() {
  const m = new Map();
  modeLib().forEach((v) => {
    const f = m.get(v.dir) || { dir: v.dir, name: String(v.dir || "").replace(/\/+$/, "").split("/").pop() || "Library", items: [], size: 0 };
    f.items.push(v);
    f.size += Number(v.size) || 0;
    m.set(v.dir, f);
  });
  return [...m.values()].sort((a, b) => b.items.length - a.items.length);
}

function pagePhotos() {
  const p = div("pg");
  p.append(hdr({ title: "Photos", icon: "image", back: false }));
  p.append(modeChips());
  const items = itemsFor("all");
  const sortName = (SORTS.find(([k]) => k === settings.sort) || ["", "Sort"])[1];
  const bar = div("chips");
  bar.append(h(`<span class="chip on" style="pointer-events:none">${items.length} Photos</span>`));
  const sb = h(`<button class="chip">${ico("sliders", 15)} ${esc(sortName)}</button>`);
  sb.style.cssText = "display:flex;align-items:center;gap:6px";
  sb.onclick = () => openSortSheet();
  bar.append(sb);
  p.append(bar);
  if (!items.length) p.append(emptyCard(isAndroid ? "No photos found yet.<br>Allow access to photos, then scan from the \u22EE menu." : "No photos found.<br>Scan a folder from the \u22EE menu."));
  else p.append(listOf(items, "all", {}));
  return p;
}
function pageHome() {
  const p = div("pg");
  const mode = settings.mode;
  p.append(hdr({ home: true }));
  p.append(modeChips());
  const all = modeLib();
  const recent = all.slice().sort((a, b) => a._order - b._order).slice(0, 12);
  const hero = h(`<div class="hero"><div class="bg"></div><h1>${HERO[mode][0]}<br>${HERO[mode][1]}</h1><p>Play. Enjoy. Offline.</p><button class="pillbtn" data-a="scan">${ico("scan")}<span>Scan ${NOUN[mode][0]}</span></button></div>`);
  p.append(hero);
  if (recent[0]) whenThumb(recent[0], (path) => { const bg = hero.querySelector(".bg"); bg.style.backgroundImage = `url("${convertFileSrc(path)}")`; requestAnimationFrame(() => bg.classList.add("on")); });
  if (!all.length) {
    p.append(emptyCard(isAndroid
      ? `No ${NOUN[mode][0].toLowerCase()} found yet.<br>Tap <b>Scan ${NOUN[mode][0]}</b> and allow access when Android asks.`
      : `Nothing here yet.<br>Tap <b>Scan ${NOUN[mode][0]}</b> and choose a folder.`));
    return p;
  }
  const cont = mode === "photos" ? [] : all.filter((v) => isResumable(v.path)).sort((a, b) => history[b.path].ts - history[a.path].ts).slice(0, 10);
  if (cont.length) {
    p.append(sectionHead("Continue Watching"));
    const r = div("row");
    cont.forEach((v, i) => { const t = tileEl(v, { cls: "wide", i, cap: true, badge: false, prog: true }); t.onclick = () => openItem(v, "continue"); r.append(t); });
    p.append(r);
  }
  p.append(sectionHead("Recently Added", "all"));
  const row = div("row");
  recent.forEach((v, i) => { const t = tileEl(v, { i, cap: mode === "music", badge: v.kind === "video" }); t.onclick = () => openItem(v, "all"); row.append(t); });
  p.append(row);
  const fl = folderList();
  if (fl.length) {
    p.append(sectionHead("Folders", "folders"));
    const ft = div("ftiles");
    fl.slice(0, 4).forEach((f) => {
      const b = h(`<button class="ftile">${ico("folder", 34)}<b>${esc(f.name)}</b><span>(${f.items.length})</span></button>`);
      b.onclick = () => pushPage({ type: "list", title: f.name, scope: "dir:" + f.dir });
      ft.append(b);
    });
    p.append(ft);
  }
  p.append(sectionHead("Your Collection", "all"));
  p.append(gridOf(sortList(all.slice()).slice(0, 9), "all"));
  return p;
}
function storageCard() {
  const raw = native("storageInfo");
  if (!raw) return null;
  const [used, total] = String(raw).split(",").map(Number);
  if (!total) return null;
  const pct = Math.round((used / total) * 100);
  const C = 2 * Math.PI * 32;
  const d = h(`<div class="stor"><h4>Storage Info</h4><div class="in"><div class="ring"><svg viewBox="0 0 80 80"><circle class="bgc" cx="40" cy="40" r="32"/><circle class="fgc" cx="40" cy="40" r="32" stroke-dasharray="${C}" stroke-dashoffset="${C}"/></svg><b>${pct}%</b></div><div style="flex:1;min-width:0"><div class="t1">Used Space</div><div class="t2">${(used / 1e9).toFixed(1)} GB / ${(total / 1e9).toFixed(0)} GB</div><div class="bar"><i></i></div></div></div></div>`);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    d.querySelector(".fgc").style.strokeDashoffset = C * (1 - pct / 100);
    d.querySelector(".bar i").style.width = pct + "%";
  }));
  return d;
}
function pageFolders() {
  const p = div("pg");
  p.append(hdr({ title: "Folders", back: true }));
  p.append(modeChips());
  const fl = folderList();
  if (!fl.length) p.append(emptyCard(`No folders yet.<br>Scan your ${NOUN[settings.mode][0].toLowerCase()} from Home first.`));
  fl.forEach((f) => {
    const newest = f.items.slice().sort((a, b) => a._order - b._order)[0];
    const r = div("frow2");
    r.append(tileEl(newest, { badge: false }));
    r.insertAdjacentHTML("beforeend", `<div class="txt"><div class="nm">${esc(f.name)}</div><div class="sub">${f.items.length} ${NOUN[settings.mode][f.items.length === 1 ? 1 : 0]} \u2022 ${fmtSize(f.size)}</div></div>${ico("right")}`);
    r.onclick = () => pushPage({ type: "list", title: f.name, scope: "dir:" + f.dir });
    p.append(r);
  });
  const sc = storageCard();
  if (sc) p.append(sc);
  return p;
}
function pageFavorites() {
  const p = div("pg");
  p.append(hdr({ title: "Favorites", icon: "heartFill", back: true }));
  p.append(modeChips());
  const sc = div("chips");
  const scopes = [["liked", "Favorites"], ["continue", "Recent"]].concat(playlists.filter((x) => x.mode === settings.mode).map((x) => ["pl:" + x.id, x.name]));
  if (!scopes.some(([k]) => k === ui.favScope)) ui.favScope = "liked";
  scopes.forEach(([k, l]) => {
    const b = h(`<button class="chip${ui.favScope === k ? " on" : ""}">${esc(l)}</button>`);
    b.onclick = () => { ui.favScope = k; haptic(6); renderPage(); };
    sc.append(b);
  });
  p.append(sc);
  const items = itemsFor(ui.favScope);
  if (!items.length) {
    p.append(emptyCard(ui.favScope === "liked" ? "No favorites yet.<br>Tap the heart in the player to save one here."
      : ui.favScope === "continue" ? "Nothing to continue yet.<br>Watch or listen for a while and it will appear here."
      : "This playlist is empty.<br>Use the \u22EE menu in the player to add items."));
    return p;
  }
  p.append(listOf(items, ui.favScope, { heart: ui.favScope === "liked" ? "always" : true, prog: ui.favScope === "continue" }));
  if (ui.favScope.startsWith("pl:")) {
    const del = h(`<button class="wide">${ico("trash")}<span>Delete this playlist</span></button>`);
    let armed = 0;
    del.onclick = () => {
      if (Date.now() - armed > 3000) { armed = Date.now(); del.querySelector("span").textContent = "Tap again to delete"; return; }
      const i = playlists.findIndex((x) => "pl:" + x.id === ui.favScope);
      if (i >= 0) playlists.splice(i, 1);
      savePlaylists();
      ui.favScope = "liked";
      renderPage();
      toast("Playlist deleted");
    };
    p.append(del);
  }
  return p;
}
function pageList(o) {
  const p = div("pg push");
  p.append(hdr({ title: o.title, back: true }));
  const items = itemsFor(o.scope);
  const sortName = (SORTS.find(([k]) => k === settings.sort) || ["", "Sort"])[1];
  const bar = div("chips");
  bar.append(h(`<span class="chip on" style="pointer-events:none">${items.length} ${NOUN[settings.mode][items.length === 1 ? 1 : 0]}</span>`));
  const sb = h(`<button class="chip">${ico("sliders", 15)} ${esc(sortName)}</button>`);
  sb.style.cssText = "display:flex;align-items:center;gap:6px";
  sb.onclick = () => openSortSheet();
  bar.append(sb);
  p.append(bar);
  if (!items.length) p.append(emptyCard("Nothing here."));
  else p.append(listOf(items, o.scope, { heart: true }));
  return p;
}
function pageSearch() {
  const p = div("pg push");
  const head = div("hdr");
  head.innerHTML = `<button class="ib" data-a="back" aria-label="Back">${ico("left")}</button><div class="searchbox">${ico("search")}<input id="q" type="search" placeholder="Search ${NOUN[settings.mode][0].toLowerCase()}\u2026" autocomplete="off" value="${esc(searchQ)}"></div>`;
  p.append(head);
  const res = div("res");
  p.append(res);
  const run = () => {
    res.replaceChildren();
    if (!searchQ) { res.append(emptyCard("Type to search by title, artist or folder.")); return; }
    const items = itemsFor("all");
    if (!items.length) { res.append(emptyCard(`No results for \u201C${esc(searchQ)}\u201D.`)); return; }
    const c = div("rows");
    chunked(c, items, (v) => rowItem(v, "all"), 40);
    res.append(c);
  };
  const input = head.querySelector("#q");
  let t = 0;
  input.oninput = () => { clearTimeout(t); t = setTimeout(() => { searchQ = input.value.trim().toLowerCase(); run(); }, 130); };
  input.onkeydown = (e) => { if (e.key === "Enter") input.blur(); };
  run();
  setTimeout(() => { if (!searchQ) input.focus(); }, 380);
  return p;
}
function pageSettings() {
  const p = div("pg");
  p.append(hdr({ title: "Settings", icon: "gear", back: true, search: false, more: false }));
  const g = div("group");
  const row = (icon, title, sub, fn) => {
    const r = h(`<button class="srow" style="width:100%;text-align:left">${ico(icon)}<div class="txt"><div class="nm">${title}</div><div class="sub">${sub}</div></div>${ico("right")}</button>`);
    r.onclick = fn;
    g.append(r);
  };
  row("play", "Playback Settings", "Speed, autoplay, shuffle", openPlaybackSheet);
  row("moon", "Appearance", "Accent color, motion", openAppearanceSheet);
  row("hand", "Gestures", "Seek, hold for 2x, haptics", openGesturesSheet);
  row("db", "Storage Management", "Clear cache, history", openStorageSheet);
  row("info", "About ReelPlay", "Version 0.1.0", openAboutSheet);
  p.append(g);
  const clr = h(`<button class="wide">${ico("trash")}<span>Clear Cache</span></button>`);
  clr.onclick = clearCache;
  p.append(clr);
  return p;
}

/* ---------- navigation ---------- */
ui.saved = [];
function renderPage(keep) {
  if (!ui.built) return;
  const view = $("view");
  $("nav").querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.t === ui.tab));
  if (feedVisible()) { view.replaceChildren(); return; }
  const top = ui.stack[ui.stack.length - 1];
  const prev = keep ? view.scrollTop : 0;
  let node;
  if (top) node = top.type === "search" ? pageSearch() : pageList(top);
  else node = { home: pagePhotos, folders: pageFolders, favorites: pageFavorites, settings: pageSettings }[ui.tab]();
  if (keep) node.classList.add("noanim");
  else if (ui.anim === "pop") { node.classList.remove("push"); node.classList.add("pop"); }
  ui.anim = null;
  view.replaceChildren(node);
  view.scrollTop = prev;
  $("nav").querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.t === ui.tab));
}
function pushPage(o) {
  ui.saved.push($("view").scrollTop);
  ui.stack.push(o);
  haptic(6);
  renderPage();
  applyLayers();
}
function popPage() {
  if (!ui.stack.length) { if (ui.tab !== "home") goTab("home"); return; }
  const top = ui.stack.pop();
  if (top.type === "search") { searchQ = ""; rebuildQueue(); }
  ui.anim = "pop";
  renderPage();
  applyLayers();
  $("view").scrollTop = ui.saved.pop() || 0;
}
function goTab(t) {
  haptic(6);
  if (ui.tab === t && !ui.stack.length) { $("view").scrollTo({ top: 0, behavior: "smooth" }); return; }
  if (searchQ) { searchQ = ""; rebuildQueue(); }
  ui.tab = t;
  ui.stack = [];
  ui.saved = [];
  renderPage();
  applyLayers();
}
function shellAfterRefresh() { if (ui.built) { renderPage(true); shellSync(); } }

/* ---------- sheets ---------- */
function openSheet(title, build) {
  closeSheet(true);
  const w = $("sheets");
  w.innerHTML = `<div class="bd"></div><div class="sheet"><div class="grab"></div>${title ? `<h3>${esc(title)}</h3>` : ""}<div class="body"></div></div>`;
  build(w.querySelector(".body"));
  w.querySelector(".bd").onclick = () => closeSheet();
  const sh = w.querySelector(".sheet");
  let y0 = null;
  sh.addEventListener("pointerdown", (e) => { if (sh.scrollTop <= 0 && e.target.closest(".grab, h3")) y0 = e.clientY; });
  sh.addEventListener("pointermove", (e) => { if (y0 != null) { const d = Math.max(0, e.clientY - y0); sh.style.transition = "none"; sh.style.transform = `translateY(${d}px)`; } });
  const end = (e) => {
    if (y0 == null) return;
    const d = e.clientY - y0;
    y0 = null;
    sh.style.transition = "";
    sh.style.transform = "";
    if (d > 90) closeSheet();
  };
  sh.addEventListener("pointerup", end);
  sh.addEventListener("pointercancel", end);
  ui.sheet = true;
  requestAnimationFrame(() => requestAnimationFrame(() => w.classList.add("show")));
}
function closeSheet(instant) {
  const w = $("sheets");
  if (!w) return;
  w.classList.remove("show");
  ui.sheet = false;
  if (instant) w.innerHTML = "";
  else setTimeout(() => { if (!ui.sheet) w.innerHTML = ""; }, 500);
}
function swRow(parent, label, sub, get, set) {
  const r = h(`<div class="sw2"><div><b>${label}</b>${sub ? `<small>${sub}</small>` : ""}</div><div class="sw${get() ? " on" : ""}"></div></div>`);
  r.onclick = () => { haptic(8); set(!get()); r.querySelector(".sw").classList.toggle("on", !!get()); };
  parent.append(r);
}
function chipsRow(parent, label, opts, get, set) {
  if (label) parent.append(h(`<div class="lbl">${label}</div>`));
  const c = div("chips");
  opts.forEach(([val, text]) => {
    const b = h(`<button class="chip${String(get()) === String(val) ? " on" : ""}">${text}</button>`);
    b.onclick = () => { set(val); haptic(6); c.querySelectorAll(".chip").forEach((x) => x.classList.remove("on")); b.classList.add("on"); };
    c.append(b);
  });
  parent.append(c);
}
function actRow(parent, icon, text, fn, cls) {
  const b = h(`<button class="act${cls ? " " + cls : ""}">${ico(icon)}<span>${text}</span></button>`);
  b.onclick = () => { closeSheet(); setTimeout(fn, 160); };
  parent.append(b);
}
let sleepT = 0, sleepMin = 0;
function setSleep(min) {
  clearTimeout(sleepT);
  sleepMin = Number(min);
  if (!sleepMin) { toast("Sleep timer off"); return; }
  toast("Stopping playback in " + sleepMin + " min");
  sleepT = setTimeout(() => { player.pause(); sleepMin = 0; toast("Sleep timer: playback stopped", 3500); }, sleepMin * 60000);
}
const SPEEDS = [[0.5, "0.5x"], [0.75, "0.75x"], [1, "1x"], [1.25, "1.25x"], [1.5, "1.5x"], [2, "2x"]];
const setSpeed = (v) => { settings.speed = Number(v); player.defaultPlaybackRate = player.playbackRate = settings.speed; saveSettings(); };
function openSortSheet() {
  openSheet("Sort by", (b) => {
    const allow = settings.mode === "photos" ? ["folder", "new", "old", "az", "za", "big"] : settings.mode === "music" ? SORTS.map(([k]) => k) : SORTS.map(([k]) => k).filter((k) => k !== "artist");
    chipsRow(b, "", SORTS.filter(([k]) => allow.includes(k)), () => settings.sort, (v) => {
      settings.sort = v; saveSettings(); rebuildQueue(); renderPage(true); setTimeout(closeSheet, 220);
    });
  });
}
function openPageMenu() {
  openSheet("", (b) => {
    actRow(b, "refresh", "Scan library", () => addFolder());
    actRow(b, "sliders", "Sort by\u2026", openSortSheet);
    actRow(b, "gear", "Settings", () => goTab("settings"));
    actRow(b, "info", "About ReelPlay", openAboutSheet);
  });
}
function openPlayerMenu() {
  const v = current;
  openSheet(v ? titleOf(v) : "", (b) => {
    actRow(b, "share", "Share", () => shareItem(v));
    actRow(b, "listPlus", "Add to playlist", () => openPlaylistSheet(v));
    if (v && v.kind === "video") {
      actRow(b, "subs", "Add subtitles", pickSubtitles);
      if (subsStore[v.path]) actRow(b, "close", "Remove subtitles", () => { delete subsStore[v.path]; save("subs", subsStore); applySubs(null); toast("Subtitles off"); });
    }
    chipsRow(b, "Playback speed", SPEEDS, () => settings.speed || 1, setSpeed);
    chipsRow(b, "Sleep timer", [[0, "Off"], [15, "15 min"], [30, "30 min"], [45, "45 min"], [60, "60 min"]], () => sleepMin, setSleep);
    b.append(h(`<div style="height:6px"></div>`));
    swRow(b, "Auto-next", "Continue with the next item", () => settings.autoNext, (x) => setAutoNext(x));
    if (v && v.kind === "video") swRow(b, "Fill screen", "Crop videos to cover the screen", () => settings.fill, (x) => { settings.fill = x; saveSettings(); updateUI(); });
  });
}
function openPlaybackSheet() {
  openSheet("Playback Settings", (b) => {
    chipsRow(b, "Default speed", SPEEDS, () => settings.speed || 1, setSpeed);
    chipsRow(b, "Sleep timer", [[0, "Off"], [15, "15 min"], [30, "30 min"], [45, "45 min"], [60, "60 min"]], () => sleepMin, setSleep);
    b.append(h(`<div style="height:6px"></div>`));
    swRow(b, "Auto-next", "Play the next item when one ends", () => settings.autoNext, (x) => setAutoNext(x));
    swRow(b, "Shuffle", "Play in random order", () => settings.random, (x) => setRandom(x));
    swRow(b, "Fill screen", "Crop videos to cover the screen", () => settings.fill, (x) => { settings.fill = x; saveSettings(); updateUI(); });
  });
}
const ACCENTS = [["#fe2c55", "Pink"], ["#7a5cff", "Violet"], ["#2f8cff", "Blue"], ["#22c37b", "Green"], ["#ff9f1c", "Amber"], ["#ffffff", "White"]];
function applyAccent() {
  document.documentElement.style.setProperty("--accent", settings.accent || "#fe2c55");
  document.documentElement.classList.toggle("calm", !!settings.calm);
}
function openAppearanceSheet() {
  openSheet("Appearance", (b) => {
    b.append(h(`<div class="lbl">Accent color</div>`));
    const sw = div("swatches");
    ACCENTS.forEach(([c, n]) => {
      const s = h(`<button class="swatch${(settings.accent || "#fe2c55") === c ? " on" : ""}" style="background:${c}" aria-label="${n}"></button>`);
      s.onclick = () => { settings.accent = c; saveSettings(); applyAccent(); haptic(8); sw.querySelectorAll(".swatch").forEach((x) => x.classList.remove("on")); s.classList.add("on"); };
      sw.append(s);
    });
    b.append(sw);
    b.append(h(`<div class="lbl">Motion</div>`));
    swRow(b, "Reduce animations", "Turns off most transitions", () => !!settings.calm, (x) => { settings.calm = x; saveSettings(); applyAccent(); });
    b.append(h(`<div class="lbl">Theme</div>`));
    b.append(h(`<div class="sw2" style="cursor:default"><div><b>Dark</b><small>ReelPlay is built for dark mode</small></div>${ico("check", 22)}</div>`));
  });
}
function openGesturesSheet() {
  openSheet("Gestures", (b) => {
    swRow(b, "Double-tap to seek", "Left side \u221210s, right side +10s, middle likes", () => settings.gSeek !== false, (x) => { settings.gSeek = x; saveSettings(); });
    swRow(b, "Hold for 2x speed", "Press and hold the screen while playing", () => settings.gHold !== false, (x) => { settings.gHold = x; saveSettings(); });
    swRow(b, "Haptic feedback", "Tiny vibrations on taps and switches", () => settings.haptics !== false, (x) => { settings.haptics = x; saveSettings(); });
    b.append(h(`<div class="lbl">Also</div><div style="color:var(--mut);font-size:14px;line-height:1.6">Swipe up or down in the player to move between items. Tap once to show or hide controls. Use Lock to ignore touches.</div>`));
  });
}
function openStorageSheet() {
  openSheet("Storage Management", (b) => {
    const total = library.reduce((s, v) => s + (Number(v.size) || 0), 0);
    const cache = Number(native("cacheSize")) || 0;
    b.append(h(`<div class="sw2" style="cursor:default"><div><b>Library size</b><small>${library.length} files found</small></div><b>${fmtSize(total)}</b></div>`));
    b.append(h(`<div class="sw2" style="cursor:default"><div><b>Thumbnail cache</b><small>Safe to clear, rebuilds automatically</small></div><b>${fmtSize(cache)}</b></div>`));
    const c1 = h(`<button class="btn2">${ico("trash", 19)}<span>Clear cache</span></button>`);
    c1.onclick = () => { clearCache(); closeSheet(); };
    const c2 = h(`<button class="btn2 danger">${ico("trash", 19)}<span>Clear watch history</span></button>`);
    c2.onclick = () => { Object.keys(history).forEach((k) => delete history[k]); save("hist", history); toast("Watch history cleared"); renderPage(true); closeSheet(); };
    b.append(c1, c2);
  });
}
function openAboutSheet() {
  openSheet("", (b) => {
    b.append(h(`<div class="big"><div class="logo">${ico("play", 36)}</div><h3 style="margin:0">ReelPlay</h3><p>Version 0.1.0<br>Simple. Powerful. Offline.<br>Your files never leave your device \u2014 there is no account, no ads and no internet needed.</p></div>`));
  });
}
function clearCache() {
  const freed = Number(native("cacheSize")) || 0;
  native("clearCache");
  thumbCache.clear();
  thumbAsked.clear();
  toast("Cache cleared" + (freed ? " \u2022 " + fmtSize(freed) + " freed" : ""));
  renderPage(true);
}

/* ---------- player UI (matches the mockup) ---------- */
function buildPlayerUI() {
  const p = h(`<div id="pui">
    <div class="ptop"><button class="ib" id="pMore" aria-label="More">${ico("kebab")}</button></div>
    <div class="pmid"><button class="pc" id="pPrev" aria-label="Previous">${ico("skipBack")}</button><button class="pc big" id="pPlay" aria-label="Play or pause"><svg class="pring" viewBox="0 0 90 90"><circle class="bgc" cx="45" cy="45" r="42"/><circle class="fgc" cx="45" cy="45" r="42"/></svg><span class="i i-play">${ico("play")}</span><span class="i i-pause">${ico("pause")}</span></button><button class="pc" id="pNext" aria-label="Next">${ico("skipFwd")}</button></div>
    <div class="pbot"><div id="pTitle"></div><div id="pMeta"></div><input id="pSeek" type="range" min="0" max="1000" value="0">
      <div class="ptimes"><span id="pCur">0:00</span><span id="pDur">0:00</span><button class="ib" id="pFs" aria-label="Full screen">${ico("expand")}</button></div></div>
  </div>`);
  stage.appendChild(p);
  stage.appendChild(h(`<div id="rail2">
    <button class="rb" id="rbLike" aria-label="Like"><span class="c">${ico("heart")}</span><span>Like</span></button>
    <button class="rb" id="rbShare" aria-label="Share"><span class="c">${ico("share")}</span><span>Share</span></button>
    <button class="rb" id="rbSave" aria-label="Add to playlist"><span class="c">${ico("listPlus")}</span><span>Save</span></button>
    <button class="rb" id="rbShuf" aria-label="Shuffle"><span class="c">${ico("shuffle")}</span><span>Shuffle</span></button>
    <button class="rb" id="rbSpeed" aria-label="Playback speed"><span class="c">1x</span><span>Speed</span></button>
    <button class="rb" id="rbLock" aria-label="Lock screen"><span class="c">${ico("lock")}</span><span>Lock</span></button>
  </div>`));
  stage.appendChild(h(`<button id="unlock" aria-label="Unlock">${ico("lock")}</button>`));
  $("pFs").onclick = () => { haptic(8); $("fsBtn").click(); };
  $("pMore").onclick = openPlayerMenu;
  $("pPrev").onclick = () => { go(-1); showCtl(); };
  $("pNext").onclick = () => { go(1); showCtl(); };
  $("pPlay").onclick = () => { haptic(8); togglePlay(); showCtl(); };
  const pop = (el) => { el.classList.remove("pop"); void el.offsetWidth; el.classList.add("pop"); setTimeout(() => el.classList.remove("pop"), 480); };
  $("rbLike").onclick = () => { toggleLike(); pop($("rbLike")); };
  $("rbShare").onclick = () => { haptic(8); shareItem(current); };
  $("rbSave").onclick = () => { haptic(8); openPlaylistSheet(current); };
  $("rbShuf").onclick = () => { haptic(8); setRandom(!settings.random); pop($("rbShuf")); };
  $("rbSpeed").onclick = () => {
    haptic(8);
    const list = [0.5, 0.75, 1, 1.25, 1.5, 2];
    const k = list.indexOf(settings.speed || 1);
    setSpeed(list[(k + 1) % list.length]);
    shellSync();
    toast("Speed " + settings.speed + "x", 900);
  };
  $("rbLock").onclick = lockUI;
  $("unlock").onclick = (e) => { e.stopPropagation(); unlockUI(); haptic(12); };
  const seek = $("pSeek");
  seek.addEventListener("input", () => {
    if (isFinite(player.duration)) player.currentTime = (seek.value / 1000) * player.duration;
    seek.style.setProperty("--p", seek.value / 10 + "%");
    showCtl();
  });
  player.addEventListener("timeupdate", () => {
    const d = player.duration;
    if (!(isFinite(d) && d > 0)) return;
    const pct = (player.currentTime / d) * 100;
    if (document.activeElement !== seek) { seek.value = pct * 10; seek.style.setProperty("--p", pct.toFixed(2) + "%"); }
    const ring = document.querySelector("#pPlay .fgc");
    if (ring) ring.style.strokeDashoffset = (264 * (1 - pct / 100)).toFixed(1);
    $("pCur").textContent = fmt(player.currentTime);
    $("pDur").textContent = fmt(d);
    const mp = document.querySelector("#mini .mp");
    if (mp) mp.style.width = pct.toFixed(1) + "%";
  });
  ["play", "pause", "loadedmetadata", "emptied"].forEach((ev) => player.addEventListener(ev, () => {
    if (ev === "play") showCtl();
    if (ev === "pause") { clearTimeout(ui.ctlT); const pu = $("pui"); if (pu) pu.classList.remove("hidden"); }
    shellSync();
  }));
}
function showCtl() {
  const pu = $("pui");
  if (!pu) return;
  clearTimeout(ui.ctlT);
  pu.classList.remove("hidden");
  if (!player.paused) ui.ctlT = setTimeout(() => pu.classList.add("hidden"), 3600);
}
function toggleCtl() {
  const pu = $("pui");
  if (!pu) return;
  if (pu.classList.contains("hidden")) showCtl();
  else { clearTimeout(ui.ctlT); pu.classList.add("hidden"); }
}
function lockUI() {
  ui.locked = true;
  stage.classList.add("locked");
  toast("Screen locked \u2022 tap to show the unlock button", 1800);
  haptic(12);
}
function unlockUI() {
  ui.locked = false;
  stage.classList.remove("locked", "showlock");
}
function pokeLock() {
  stage.classList.add("showlock");
  clearTimeout(ui.lockT);
  ui.lockT = setTimeout(() => stage.classList.remove("showlock"), 2200);
}
function metaOf(v) {
  if (v.kind === "audio") return (v.artist && v.artist !== "<unknown>" ? v.artist : "Unknown artist") + (v.album && v.album !== "<unknown>" ? " \u2022 " + v.album : "");
  const hgt = current === v && player.videoHeight ? Math.min(player.videoWidth, player.videoHeight) + "p \u2022 " : "";
  return hgt + fmtSize(v.size);
}
/* keeps player controls, the mini player and the tab bar in step with the playback state */
function shellSync() {
  if (!ui.built) return;
  const v = current;
  const pl = $("pPlay");
  if (pl) {
    $("pTitle").textContent = v ? titleOf(v) : "";
    $("pMeta").textContent = v ? metaOf(v) : "";
    const liked = !!v && likes.has(v.path);
    const lk = $("rbLike");
    if (lk) {
      lk.classList.toggle("on", liked);
      lk.querySelector(".c").innerHTML = ico(liked ? "heartFill" : "heart");
      $("rbShuf").classList.toggle("on", settings.random);
      const spd = settings.speed || 1;
      $("rbSpeed").classList.toggle("on", spd !== 1);
      $("rbSpeed").querySelector(".c").textContent = spd + "x";
    }
    pl.classList.toggle("paused", player.paused);
    $("pFs").style.display = settings.mode === "music" ? "none" : "";
    const sp = $("scopepill");
    const lab = scopeLabel();
    if (sp) { sp.classList.toggle("show", !!lab && feedVisible()); if (lab) sp.querySelector("span").textContent = lab; }
  }
  const mini = $("mini");
  const show = !!v && !feedVisible() && !stage.classList.contains("photo-only") && settings.mode !== "photos";
  if (show) {
    if (mini.dataset.path !== v.path) {
      mini.dataset.path = v.path;
      mini.innerHTML = `<div class="tw"></div><div class="txt"><div class="nm"></div><div class="sub"></div></div><button class="ib" id="miniPlay"></button><button class="ib" id="miniNext">${ico("skipFwd")}</button><div class="mp"></div>`;
      const t = tileEl(v, { badge: false });
      mini.replaceChild(t, mini.querySelector(".tw"));
      mini.querySelector(".nm").textContent = titleOf(v);
      mini.querySelector(".sub").textContent = metaOf(v);
      mini.onclick = (e) => { if (e.target.closest(".ib")) return; ui.tab = "home"; ui.stack = []; ui.saved = []; renderPage(); applyLayers(); };
      mini.querySelector("#miniPlay").onclick = (e) => { e.stopPropagation(); haptic(8); togglePlay(); };
      mini.querySelector("#miniNext").onclick = (e) => { e.stopPropagation(); go(1); };
    }
    mini.querySelector("#miniPlay").innerHTML = ico(player.paused ? "play" : "pause");
  }
  mini.classList.toggle("show", show);
  $("view").classList.toggle("mini-on", show);
}
window.__back = () => {
  const sheet = $("plsheet");
  if (sheet && sheet.classList.contains("show")) { closePlaylistSheet(); return true; }
  if (ui.sheet) { closeSheet(); return true; }
  const v = $("viewer");
  if (v && v.classList.contains("show") && !v.classList.contains("closing")) { closeViewer(); return true; }
  if (drawerOpen()) { closeDrawer(); return true; }
  if (fsOn) { setFs(false, true); return true; }
  if (ui.stack.length) { popPage(); return true; }
  if (ui.tab !== "home") { goTab("home"); return true; }
  return false;
};

function buildShell() {
  if (ui.built) return;
  const css = document.createElement("style");
  css.textContent = SHELL_CSS;
  document.head.appendChild(css);
  document.body.appendChild($("toast"));
  document.body.appendChild(h(`<div id="shell"><div id="view"></div><div id="mini"></div></div>`));
  document.body.appendChild(h(`<nav id="nav"></nav>`));
  stage.appendChild(h(`<button id="scopepill" aria-label="Show everything"><span></span>${ico("close")}</button>`));
  $("scopepill").onclick = resetScope;
  document.body.appendChild(h(`<div id="sheets"></div>`));
  const nav = $("nav");
  [["home", "home", "Home"], ["folders", "folder", "Folders"], ["favorites", "heart", "Favorites"], ["settings", "gear", "Settings"]].forEach(([t, i, l]) => {
    const b = h(`<button data-t="${t}">${ico(i)}<span>${l}</span></button>`);
    b.onclick = () => goTab(t);
    nav.append(b);
  });
  // header buttons (event delegation)
  $("view").addEventListener("click", (e) => {
    const a = e.target.closest("[data-a]");
    if (!a) return;
    const k = a.dataset.a;
    if (k === "back") popPage();
    else if (k === "search") pushPage({ type: "search" });
    else if (k === "more") openPageMenu();
    else if (k === "scan") { haptic(10); addFolder(); }
    else if (k === "all") pushPage({ type: "list", title: "All " + NOUN[settings.mode][0], scope: "all" });
    else if (k === "folders") goTab("folders");
  });
  if (!settings._v2) { settings.sort = "new"; settings._v2 = true; saveSettings(); }
  applyAccent();
  buildPlayerUI();
  // top tabs (Videos | Music | Photos) and search live on the feed itself
  $("modebar").querySelectorAll("button").forEach((b) => (b.onclick = () => switchMode(b.dataset.m)));
  $("searchTop").onclick = () => pushPage({ type: "search" });
  ui.built = true;
  renderPage();
  applyLayers();
}

/* ---------- feed effects: true swipe transition, blurred backdrop, preload ---------- */
let bgc = null, bctx = null, ghost = null, preEl = null, preUrl = "", lastBlur = 0;

function isLetterboxed() {
  if (settings.mode !== "video" || settings.fill || !player.videoWidth || !stage.clientHeight) return false;
  return Math.abs(player.videoWidth / player.videoHeight - stage.clientWidth / stage.clientHeight) > 0.06;
}
// A tiny copy of the current frame, scaled up and blurred behind a letterboxed video (instead of black bars).
function paintBlur() {
  if (!bgc) return;
  const on = isLetterboxed() && player.readyState >= 2;
  bgc.style.opacity = on ? "1" : "0";
  if (!on) return;
  const W = 36, H = Math.max(24, Math.round((W * stage.clientHeight) / stage.clientWidth));
  if (bgc.width !== W || bgc.height !== H) { bgc.width = W; bgc.height = H; }
  const sc = Math.max(W / player.videoWidth, H / player.videoHeight);
  const dw = player.videoWidth * sc, dh = player.videoHeight * sc;
  try { bctx.drawImage(player, (W - dw) / 2, (H - dh) / 2, dw, dh); } catch (e) { /* ignore */ }
}
// Draws the frame you are leaving onto a canvas that slides out while the next video slides in.
function swipeGhost(dir) {
  if (!ghost || settings.mode !== "video" || !player.videoWidth || player.readyState < 2) return;
  try {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const W = Math.round(stage.clientWidth * dpr), H = Math.round(stage.clientHeight * dpr);
    ghost.width = W;
    ghost.height = H;
    const c = ghost.getContext("2d");
    c.fillStyle = "#000";
    c.fillRect(0, 0, W, H);
    const vw = player.videoWidth, vh = player.videoHeight;
    const contain = Math.min(W / vw, H / vh), cover = Math.max(W / vw, H / vh);
    const sc = settings.fill ? cover : contain;
    if (!settings.fill && cover - contain > 0.02 * cover) {
      c.save();
      c.filter = "blur(22px) brightness(.65) saturate(1.3)";
      const bw = vw * cover * 1.25, bh = vh * cover * 1.25;
      c.drawImage(player, (W - bw) / 2, (H - bh) / 2, bw, bh);
      c.restore();
    }
    c.drawImage(player, (W - vw * sc) / 2, (H - vh * sc) / 2, vw * sc, vh * sc);
    let off = 0;
    try { off = new DOMMatrix(getComputedStyle($("vwrap")).transform).m42 || 0; } catch (e) { /* ignore */ }
    ghost.style.setProperty("--off", off + "px");
    ghost.style.display = "block";
    ghost.classList.remove("outN", "outP");
    void ghost.offsetWidth;
    ghost.classList.add(dir === "next" ? "outN" : "outP");
    clearTimeout(ghost._t);
    ghost._t = setTimeout(() => { ghost.style.display = "none"; ghost.classList.remove("outN", "outP"); }, 470);
  } catch (e) { console.warn("swipeGhost failed:", e); }
}
// Warm up the next video in the background so it starts quicker.
function releasePreload() {
  if (!preEl) return;
  try { preEl.removeAttribute("src"); preEl.load(); } catch (e) { /* ignore */ }
  preUrl = "";
}
function preloadNext() {
  try {
    if (settings.mode !== "video" || queue.length < 2 || player.paused) return;
    const nx = queue[(idx + 1) % queue.length];
    if (!nx || nx === current) return;
    const src = isAndroid ? (nx.filePath ? convertFileSrc(nx.filePath) : null) : convertFileSrc(nx.filePath || nx.path);
    if (!src || src === preUrl) return;
    if (!preEl) {
      preEl = document.createElement("video");
      preEl.muted = true;
      preEl.preload = "auto";
      preEl.playsInline = true;
      preEl.style.cssText = "position:fixed;left:-10px;top:-10px;width:2px;height:2px;opacity:0;pointer-events:none";
      document.body.appendChild(preEl);
    }
    preUrl = src;
    preEl.src = src;
    preEl.load();
  } catch (e) { /* ignore */ }
}
function injectFeedFx() {
  const css = document.createElement("style");
  css.textContent = `
  #v{background:transparent!important;position:relative;z-index:1}
  #vwrap{background:#000}
  #bgblur{position:absolute;left:0;top:0;width:100%;height:100%;z-index:0;opacity:0;pointer-events:none;transform:scale(1.25);filter:blur(28px) saturate(1.35) brightness(.62);transition:opacity .5s ease}
  #ghost{position:absolute;left:0;top:0;width:100%;height:100%;z-index:4;pointer-events:none;display:none;will-change:transform}
  @keyframes gOutN{from{transform:translateY(var(--off,0px))}to{transform:translateY(-100%)}}
  @keyframes gOutP{from{transform:translateY(var(--off,0px))}to{transform:translateY(100%)}}
  #ghost.outN{animation:gOutN .4s var(--ease) both}
  #ghost.outP{animation:gOutP .4s var(--ease) both}
  @keyframes pushInN{from{transform:translateY(100%)}to{transform:none}}
  @keyframes pushInP{from{transform:translateY(-100%)}to{transform:none}}
  html[data-mode=video] #vwrap.in-next{animation:pushInN .4s var(--ease)}
  html[data-mode=video] #vwrap.in-prev{animation:pushInP .4s var(--ease)}
  `;
  document.head.appendChild(css);
  bgc = document.createElement("canvas");
  bgc.id = "bgblur";
  bctx = bgc.getContext("2d");
  $("vwrap").insertBefore(bgc, player);
  ghost = document.createElement("canvas");
  ghost.id = "ghost";
  stage.appendChild(ghost);
  let t = 0;
  player.addEventListener("timeupdate", () => { const n = performance.now(); if (n - t > 240) { t = n; paintBlur(); } });
  ["loadeddata", "seeked", "playing"].forEach((ev) => player.addEventListener(ev, paintBlur));
  player.addEventListener("playing", () => { clearTimeout(injectFeedFx._p); injectFeedFx._p = setTimeout(preloadNext, 700); });
  addEventListener("resize", paintBlur);
}

/* ---------- init ---------- */
try {
  const lm = window.ReelNative && window.ReelNative.consumeLaunchMode && window.ReelNative.consumeLaunchMode();
  if (lm && MODE_KIND[lm]) { settings.mode = lm; settings.filter = "all"; saveSettings(); }
} catch (e) { /* not on Android */ }
injectMusicUI();
injectFeedFx();
if (MODERN_SHELL) buildShell();
player.addEventListener("pause", () => stage.classList.remove("idle"));
player.volume = settings.volume;
player.muted = settings.muted;
updateUI();
refresh();