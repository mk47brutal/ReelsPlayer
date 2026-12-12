// ReelPlay Lite: Videos, Music, Photos and a Library (Liked, Documents, Settings).
// One <video> and one <audio> element for everything; photos use small native thumbnails.
import "./style.css";
import { $, call, fileUrl, store, toast, fmtTime, fmtSize, baseName, known, hash, share, ico,
  openLayer, closeLayer, closeAllLayers, layersOpen, openSheet } from "./core.js";

const app = $("app");
const VERSION = "0.2.0";

// ---------- state ----------
let all = [];
const lib = { videos: [], songs: [], photos: [] };
const liked = new Set(store.get("likes", []));
const hidden = new Set(store.get("hidden", []));
const settings = Object.assign({ autoNext: true, shuffle: false, muted: false, repeat: false }, store.get("settings", {}));
const saveSettings = () => store.set("settings", settings);
const saveLikes = () => store.set("likes", [...liked]);
const TABS = ["videos", "music", "photos", "docs"];
let tab = TABS.includes(store.get("tab")) ? store.get("tab") : "videos";
let scanState = "scanning"; // scanning | ready | denied

const kindOf = (x) => (x.kind === "audio" ? "song" : x.kind === "image" ? "photo" : "video");
const mimeOf = (x) => ({ song: "audio/*", photo: "image/*", video: "video/*" })[kindOf(x)];
// Songs with no artist tag often carry it in the title ("Haseen - Talwiinder"): split those.
const songParts = (s) => {
  const t = known(s.title) || baseName(s.name) || "Untitled";
  if (!known(s.artist)) { const m = t.split(" - "); if (m.length >= 2 && m[0].trim()) return [m[0].trim(), m.slice(1).join(" - ").trim()]; }
  return [t, ""];
};
const titleOf = (x) => (x.kind === "audio" ? songParts(x)[0] : known(x.title) || baseName(x.name) || "Untitled");
const artistOf = (s) => known(s.artist) || songParts(s)[1] || known(s.album) || "Unknown artist";

// ---------- thumbnails: few at a time, newest request first, skipped if no longer needed ----------
const thumbs = new Map();
const queue = [];
let busy = 0;
function thumb(item, size, stillWanted) {
  const key = item.path + "|" + size;
  if (thumbs.has(key)) return thumbs.get(key);
  const p = new Promise((resolve) => {
    queue.push(async () => {
      if (stillWanted && !stillWanted()) { thumbs.delete(key); return resolve(null); }
      try { resolve(fileUrl(await call("thumbnail", { uri: item.path, size }))); }
      catch { resolve(null); }
    });
    pump();
  });
  thumbs.set(key, p);
  return p;
}
function pump() {
  while (busy < 3 && queue.length) {
    const job = queue.pop();
    busy++;
    job().finally(() => { busy--; pump(); });
  }
}

// ---------- scan ----------
async function scan(quiet) {
  scanState = "scanning";
  if (!quiet) renderEmpties();
  try {
    try { await call("request_video_permissions"); } catch {}
    all = (await call("scan_videos")) || [];
    scanState = "ready";
  } catch {
    all = [];
    scanState = "denied";
  }
  split();
  renderAll();
}
function split() {
  const shown = (x) => !hidden.has(x.dir || "");
  lib.videos = all.filter((x) => kindOf(x) === "video" && shown(x));
  lib.songs = all.filter((x) => kindOf(x) === "song" && shown(x)).sort((a, b) => titleOf(a).localeCompare(titleOf(b)));
  lib.photos = all.filter((x) => kindOf(x) === "photo" && shown(x));
}
function renderAll() {
  renderEmpties();
  // keep what is playing when the list is rebuilt (rescan, folder shown again)
  const vj = curVideo ? lib.videos.findIndex((x) => x.path === curVideo.path) : -1;
  if (vj >= 0) { vi = vj; curVideo = lib.videos[vj]; vUi(); }
  else if (lib.videos.length) playVideo(Math.min(vi, lib.videos.length - 1));
  else { curVideo = null; vUi(); }
  const mj = curSong ? lib.songs.findIndex((x) => x.path === curSong.path) : -1;
  if (mj >= 0) { mi = mj; curSong = lib.songs[mj]; }
  else if (lib.songs.length) restoreSong();
  else { mi = -1; curSong = null; }
  mUi();
  renderGrid();
}
function emptyHtml(el, title, text, btn, act) {
  el.textContent = "";
  const s = document.createElement("strong"); s.textContent = title;
  const t = document.createElement("span"); t.textContent = text;
  el.append(s, t);
  if (btn) { const b = document.createElement("button"); b.textContent = btn; b.onclick = act; el.append(b); }
}
function renderEmpties() {
  app.classList.toggle("novideo", !(scanState === "ready" && lib.videos.length > 0));
  const sets = [["vEmpty", lib.videos, "videos", "Videos you record or download show up here."],
    ["mEmpty", lib.songs, "songs", "Music files on your phone show up here."],
    ["pEmpty", lib.photos, "photos", "Photos on your phone show up here."]];
  for (const [id, list, noun, text] of sets) {
    const el = $(id);
    el.hidden = scanState === "ready" && list.length > 0;
    if (el.hidden) continue;
    if (scanState === "scanning") emptyHtml(el, "Looking for your " + noun + "…", "This takes a moment the first time.");
    else if (scanState === "denied") emptyHtml(el, "ReelPlay Lite needs access to your media", "Allow access to photos, videos and music so they can show here.", "Allow access", () => scan());
    else emptyHtml(el, "No " + noun + " yet", text, "Scan again", () => scan());
  }
}

// ---------- tabs ----------
function setTab(t) {
  tab = t;
  store.set("tab", t);
  app.dataset.tab = t;
  for (const id of TABS) $(id).hidden = id !== t;
  document.querySelectorAll(".tab").forEach((b) => {
    b.classList.toggle("on", b.dataset.tab === t);
    b.setAttribute("aria-current", b.dataset.tab === t ? "page" : "false");
  });
  if (t === "videos") {
    showChrome(true);
    if (curVideo) video.play().catch(() => {});
  } else {
    video.pause();
    app.classList.remove("nochrome");
  }
  if (t === "docs") showDocs();
  if (t === "music" && lib.songs.length > 1 && !store.get("hintMusic", false)) { store.set("hintMusic", true); toast("Swipe up for the next song"); }
}
document.querySelectorAll(".tab").forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));

// ======================= VIDEOS =======================
const video = $("video");
let vi = 0, curVideo = null, vReq = 0, chrome = true, hideT = 0, stallT = 0, brokenRun = 0, pendingStart = false;

function showChrome(on) {
  chrome = on;
  app.classList.toggle("nochrome", tab === "videos" && !on);
  if (on) hideSoon();
}
function hideSoon() {
  clearTimeout(hideT);
  hideT = setTimeout(() => {
    if (tab === "videos" && !video.paused && !layersOpen()) showChrome(false);
  }, 3000);
}
function vUi() {
  const v = curVideo;
  $("vTitle").textContent = v ? titleOf(v) : "";
  const bits = v ? [v.folder, v.duration > 0 ? fmtTime(v.duration / 1000) : "", lib.videos.length > 1 ? `${vi + 1} of ${lib.videos.length}` : ""] : [];
  $("vMeta").textContent = bits.filter(Boolean).join(" · ");
  $("vLike").querySelector(".ico").innerHTML = ico.heart(v && liked.has(v.path), 32);
  $("vLike").setAttribute("aria-pressed", v && liked.has(v.path) ? "true" : "false");
  vPlayIcon();
}
function vPlayIcon() {
  $("vPlay").innerHTML = video.paused ? ico.play(34) : ico.pause(30);
  $("vPlay").setAttribute("aria-label", video.paused ? "Play" : "Pause");
}
async function playVideo(i) {
  const list = lib.videos;
  if (!list.length) return;
  vi = (i + list.length) % list.length;
  const v = (curVideo = list[vi]);
  const id = ++vReq;
  clearTimeout(stallT);
  video.pause();
  video.removeAttribute("src");
  video.load();
  setBar(0);
  vUi();
  try {
    let url = v.filePath ? fileUrl(v.filePath) : null;
    if (!url) {
      toast("Preparing video…");
      v._copied = true;
      const copy = await call("prepare_video", { uri: v.path });
      if (id !== vReq) return;
      url = fileUrl(copy);
    }
    video.src = url;
    video.muted = settings.muted;
    armStall(id);
    if (tab === "videos" && !document.hidden && !layersOpen()) startVideo();
    else pendingStart = layersOpen() > 0;
  } catch {
    if (id === vReq) skipBroken();
  }
}
function startVideo() {
  pendingStart = false;
  video.play().catch(() => {
    if (video.muted) return;
    video.muted = true;
    video.play().then(() => toast("Sound is off. Turn it on in More."), () => {});
  });
}
// A file that never reports its length is wedged (codec the phone can't play, unreadable path):
// try a cached copy once, then move on, so one bad file can't trap the feed.
function armStall(id) {
  clearTimeout(stallT);
  stallT = setTimeout(() => { if (id === vReq && video.readyState < 1) recover(id); }, 12000);
}
async function recover(id) {
  const v = curVideo;
  if (!v || id !== vReq) return;
  if (!v._copied) {
    v._copied = true;
    try {
      const copy = await call("prepare_video", { uri: v.path });
      if (id !== vReq) return;
      video.src = fileUrl(copy);
      armStall(id);
      if (tab === "videos") startVideo();
      return;
    } catch {}
  }
  skipBroken();
}
function skipBroken() {
  toast("Can't play this video. Skipping it.");
  if (lib.videos.length > 1 && brokenRun++ < lib.videos.length) setTimeout(() => nextVideo(1), 800);
}
function nextVideo(d) {
  const n = lib.videos.length;
  if (!n) return;
  if (settings.shuffle && d > 0 && n > 1) {
    let j; do { j = Math.floor(Math.random() * n); } while (j === vi);
    playVideo(j);
  } else playVideo(vi + d);
  if (chrome) hideSoon();
}
video.addEventListener("loadedmetadata", () => clearTimeout(stallT));
video.addEventListener("playing", () => { brokenRun = 0; });
video.addEventListener("play", () => { vPlayIcon(); if (!audio.paused) audio.pause(); hideSoon(); });
video.addEventListener("pause", () => { vPlayIcon(); if (tab === "videos" && !scrubbing) showChrome(true); });
video.addEventListener("timeupdate", () => {
  if (!scrubbing && video.duration > 0) setBar(video.currentTime / video.duration);
});
video.addEventListener("ended", () => { if (settings.autoNext) nextVideo(1); else { video.currentTime = 0; video.play().catch(() => {}); } });
video.addEventListener("error", () => {
  if (!video.getAttribute("src")) return;
  clearTimeout(stallT);
  recover(vReq);
});

// ---- Reels-style seek bar: press, and the video follows your finger; let go and it plays on ----
const seekEl = $("vSeek");
let scrubbing = false, scrubWasPlaying = false, lastSeek = 0, pendingT = null, seekT = 0;
function setBar(f) {
  f = Math.min(1, Math.max(0, f || 0));
  $("vBar").style.width = f * 100 + "%";
  $("vKnob").style.left = f * 100 + "%";
  seekEl.setAttribute("aria-valuenow", String(Math.round(f * 100)));
}
function scrubTo(e) {
  const d = video.duration;
  if (!(d > 0)) return;
  const r = seekEl.getBoundingClientRect();
  const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  const t = f * d;
  setBar(f);
  $("vScrubTime").innerHTML = `${fmtTime(t)} <small>/ ${fmtTime(d)}</small>`;
  // seek a few times a second while dragging, so a slow phone keeps up; when the finger stops,
  // the latest spot still lands a moment later, so the picture always matches where you are
  const now = performance.now();
  clearTimeout(seekT);
  if (now - lastSeek > 90) { video.currentTime = t; lastSeek = now; pendingT = null; }
  else {
    pendingT = t;
    seekT = setTimeout(() => { if (pendingT != null) { video.currentTime = pendingT; lastSeek = performance.now(); pendingT = null; } }, 90 - (now - lastSeek));
  }
}
function endScrub() {
  if (!scrubbing) return;
  scrubbing = false;
  clearTimeout(seekT);
  if (pendingT != null) { video.currentTime = pendingT; pendingT = null; }
  app.classList.remove("scrubbing");
  if (scrubWasPlaying) startVideo(); else showChrome(true);
}
seekEl.addEventListener("pointerdown", (e) => {
  if (!curVideo || !(video.duration > 0)) return;
  e.preventDefault();
  scrubbing = true;
  scrubWasPlaying = !video.paused;
  clearTimeout(hideT);
  app.classList.add("scrubbing");
  try { seekEl.setPointerCapture(e.pointerId); } catch {}
  video.pause();
  scrubTo(e);
});
seekEl.addEventListener("pointermove", (e) => { if (scrubbing) scrubTo(e); });
seekEl.addEventListener("pointerup", endScrub);
seekEl.addEventListener("pointercancel", endScrub);
seekEl.addEventListener("lostpointercapture", endScrub);
// keep the drag from also counting as a swipe to the next video
for (const t of ["touchstart", "touchend"]) seekEl.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
seekEl.addEventListener("keydown", (e) => {
  if (!(video.duration > 0)) return;
  if (e.key === "ArrowRight") { video.currentTime = Math.min(video.duration, video.currentTime + 5); e.preventDefault(); }
  else if (e.key === "ArrowLeft") { video.currentTime = Math.max(0, video.currentTime - 5); e.preventDefault(); }
});

$("vPlay").onclick = () => { if (!curVideo) return; video.paused ? startVideo() : video.pause(); showChrome(true); };
$("vLike").onclick = () => { if (curVideo) { toggleLike(curVideo); vUi(); hideSoon(); } };
$("vShare").onclick = () => { if (curVideo) share(curVideo.path, "video/*"); };
$("vMore").onclick = () => curVideo && openMore(curVideo);
$("vNext").onclick = () => nextVideo(1);

// tap toggles the controls; a quick vertical swipe changes video
let swiped = false;
$("vTap").onclick = () => { if (swiped) { swiped = false; return; } showChrome(!chrome); };
(() => {
  let y0 = 0, x0 = 0, t0 = 0;
  const el = $("videos");
  el.addEventListener("touchstart", (e) => { y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; t0 = Date.now(); }, { passive: true });
  el.addEventListener("touchend", (e) => {
    const dy = e.changedTouches[0].clientY - y0, dx = e.changedTouches[0].clientX - x0;
    if (Math.abs(dy) > 70 && Math.abs(dy) > Math.abs(dx) * 1.3 && Date.now() - t0 < 900) { swiped = true; setTimeout(() => (swiped = false), 400); nextVideo(dy < 0 ? 1 : -1); }
  }, { passive: true });
  let wheelAt = 0;
  el.addEventListener("wheel", (e) => {
    if (Math.abs(e.deltaY) < 30 || Date.now() - wheelAt < 450) return;
    wheelAt = Date.now();
    nextVideo(e.deltaY > 0 ? 1 : -1);
  }, { passive: true });
})();
addEventListener("keydown", (e) => {
  if (layersOpen() || tab !== "videos") return;
  if (e.key === "ArrowDown") nextVideo(1);
  else if (e.key === "ArrowUp") nextVideo(-1);
  else if (e.key === " ") { e.preventDefault(); video.paused ? startVideo() : video.pause(); }
  else if (e.target === seekEl) return;
  else if (e.key === "ArrowRight" && video.duration > 0) video.currentTime = Math.min(video.duration, video.currentTime + 5);
  else if (e.key === "ArrowLeft" && video.duration > 0) video.currentTime = Math.max(0, video.currentTime - 5);
});
let wasPlaying = false;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { wasPlaying = !video.paused; video.pause(); }
  else if (wasPlaying && tab === "videos" && curVideo && !layersOpen()) startVideo();
});

// ======================= MUSIC =======================
const audio = $("audio");
let mi = -1, curSong = null, mReq = 0, sleepT = 0, sleepEnd = false, sleepLabel = "Off", bars = [], barsOn = -1, lastSave = 0;

function restoreSong() {
  const saved = store.get("song", null);
  let i = saved ? lib.songs.findIndex((s) => s.path === saved.path) : -1;
  loadSong(i >= 0 ? i : 0, false, i >= 0 ? saved.t : 0);
}
async function loadSong(i, autoplay, at = 0) {
  const n = lib.songs.length;
  if (!n) return;
  mi = (i + n) % n;
  const s = (curSong = lib.songs[mi]);
  const id = ++mReq;
  audio.pause();
  audio.removeAttribute("src");
  mUi();
  try {
    let url = s.filePath ? fileUrl(s.filePath) : null;
    if (!url) url = fileUrl(await call("prepare_video", { uri: s.path }));
    if (id !== mReq) return;
    audio.src = url;
    if (at > 0) audio.addEventListener("loadedmetadata", () => { if (id === mReq) audio.currentTime = Math.min(at, (audio.duration || at + 1) - 1); }, { once: true });
    store.set("song", { path: s.path, t: at });
    if (autoplay) audio.play().catch(() => toast("Can't play this song"));
  } catch {
    if (id === mReq) toast("Can't play this song");
  }
}
function mUi() {
  const s = curSong;
  $("mTitle").textContent = s ? titleOf(s) : "";
  $("mArtist").textContent = s ? artistOf(s) : "";
  $("mLike").innerHTML = ico.heart(s && liked.has(s.path), 26);
  $("mLike").setAttribute("aria-pressed", s && liked.has(s.path) ? "true" : "false");
  $("mList").innerHTML = ico.list() + `<span>${lib.songs.length ? `Song ${mi + 1} of ${lib.songs.length}` : ""}</span>`;
  mPlayIcon();
  // cover: the song's album art, else a tile in a colour of its own
  const cover = $("mCover");
  const h = s ? hash(titleOf(s) + artistOf(s)) : 0;
  const hue = h % 360;
  cover.style.backgroundImage = `linear-gradient(140deg,hsl(${hue} 55% 46%),hsl(${(hue + 50) % 360} 60% 28%))`;
  cover.textContent = s ? titleOf(s).slice(0, 1).toUpperCase() : "";
  $("mGlow").style.background = `radial-gradient(120% 60% at 50% 0%,hsl(${hue} 50% 30% / .55),transparent 70%)`;
  if (s) {
    const want = s;
    thumb(s, 600).then((url) => {
      if (!url || curSong !== want) return;
      const img = new Image();
      img.onload = () => {
        if (curSong !== want) return;
        cover.style.backgroundImage = `url("${url}")`;
        cover.textContent = "";
        const c = avgColor(img);
        if (c) $("mGlow").style.background = `radial-gradient(120% 60% at 50% 0%,rgb(${c} / .5),transparent 70%)`;
      };
      img.src = url;
    });
  }
  // waveform: a shape of the song's own (from its name), drawn once per song
  const wave = $("mWave");
  wave.textContent = "";
  bars = [];
  if (s) {
    let x = h || 1;
    for (let k = 0; k < 44; k++) {
      x = (Math.imul(x, 1103515245) + 12345) >>> 0;
      const env = 0.45 + 0.55 * Math.sin((k / 43) * Math.PI);
      const b = document.createElement("i");
      b.style.height = Math.round(10 + env * ((x >>> 8) % 50)) + "px";
      wave.append(b); bars.push(b);
    }
  }
  barsOn = -1;
  mProgress();
}
function avgColor(img) {
  try {
    const c = document.createElement("canvas"); c.width = c.height = 8;
    const g = c.getContext("2d"); g.drawImage(img, 0, 0, 8, 8);
    const d = g.getImageData(0, 0, 8, 8).data; let r = 0, gg = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; }
    const n = d.length / 4;
    return `${Math.round(r / n)} ${Math.round(gg / n)} ${Math.round(b / n)}`;
  } catch { return null; }
}
function mPlayIcon() {
  $("mPlay").innerHTML = audio.paused ? ico.play(32, "#15111f") : ico.pause(30, "#15111f");
  $("mPlay").setAttribute("aria-label", audio.paused ? "Play" : "Pause");
}
function mProgress() {
  const dur = audio.duration > 0 ? audio.duration : (curSong?.duration || 0) / 1000;
  const t = audio.currentTime || 0;
  $("mCur").textContent = fmtTime(t);
  $("mDur").textContent = fmtTime(dur);
  const frac = dur > 0 ? Math.min(1, t / dur) : 0;
  const on = Math.round(frac * bars.length);
  if (on !== barsOn) { bars.forEach((b, k) => b.classList.toggle("on", k < on)); barsOn = on; }
  $("mWave").setAttribute("aria-valuenow", String(Math.round(frac * 100)));
  if (curSong && Date.now() - lastSave > 5000) { lastSave = Date.now(); store.set("song", { path: curSong.path, t }); }
}
function nextSong(d) {
  const n = lib.songs.length;
  if (!n) return;
  if (settings.shuffle && d > 0 && n > 1) { let j; do { j = Math.floor(Math.random() * n); } while (j === mi); loadSong(j, true); }
  else loadSong(mi + d, true);
}
audio.addEventListener("play", () => { mPlayIcon(); if (!video.paused) video.pause(); });
audio.addEventListener("pause", mPlayIcon);
audio.addEventListener("timeupdate", mProgress);
audio.addEventListener("loadedmetadata", mProgress);
audio.addEventListener("ended", () => {
  if (sleepEnd) { sleepEnd = false; sleepLabel = "Off"; return; }
  if (settings.repeat) { audio.currentTime = 0; audio.play().catch(() => {}); } else nextSong(1);
});
audio.addEventListener("error", () => { if (audio.getAttribute("src")) toast("Can't play this song"); });

$("mPlay").onclick = () => { if (!curSong) return; audio.paused ? audio.play().catch(() => toast("Can't play this song")) : audio.pause(); };
$("mPrev").onclick = () => { if (audio.currentTime > 4) audio.currentTime = 0; else nextSong(-1); };
$("mNext").onclick = () => nextSong(1);
$("mLike").onclick = () => { if (curSong) { toggleLike(curSong); mUi(); } };
$("mShare").onclick = () => { if (curSong) share(curSong.path, "audio/*"); };
$("mMore").onclick = () => curSong && openMore(curSong);
$("mList").onclick = () => {
  if (!lib.songs.length) return;
  openSheet(`${lib.songs.length} songs`, lib.songs.map((s, k) => ({ label: titleOf(s), val: artistOf(s), cur: k === mi, act: () => loadSong(k, true) })));
};
// seek on the waveform: tap or drag
(() => {
  const w = $("mWave");
  let down = false;
  const seek = (e) => {
    const r = w.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    if (audio.duration > 0) { audio.currentTime = f * audio.duration; mProgress(); }
  };
  w.addEventListener("pointerdown", (e) => { down = true; try { w.setPointerCapture(e.pointerId); } catch {} seek(e); });
  w.addEventListener("pointermove", (e) => { if (down) seek(e); });
  w.addEventListener("pointerup", () => (down = false));
  w.addEventListener("pointercancel", () => (down = false));
  w.addEventListener("keydown", (e) => {
    if (!(audio.duration > 0)) return;
    if (e.key === "ArrowRight") audio.currentTime = Math.min(audio.duration, audio.currentTime + 5);
    else if (e.key === "ArrowLeft") audio.currentTime = Math.max(0, audio.currentTime - 5);
  });
})();
// ---- swipe up / down through songs: the cover and title follow your finger, then the next one slides in ----
function swapSong(d) {
  const stage = $("mStage");
  if (lib.songs.length < 2) { snapBack(); return; }
  stage.style.transition = "transform .17s ease-in, opacity .17s ease-in";
  stage.style.transform = `translateY(${d > 0 ? -45 : 45}%)`;
  stage.style.opacity = "0";
  setTimeout(() => {
    nextSong(d);
    stage.style.transition = "none";
    stage.style.transform = `translateY(${d > 0 ? 45 : -45}%)`;
    void stage.offsetHeight; // start the slide-in from the other side
    stage.style.transition = "transform .26s cubic-bezier(.2,.8,.2,1), opacity .26s ease-out";
    stage.style.transform = "none";
    stage.style.opacity = "1";
  }, 170);
}
function snapBack() {
  const stage = $("mStage");
  stage.style.transition = "transform .22s ease-out, opacity .22s ease-out";
  stage.style.transform = "none";
  stage.style.opacity = "1";
}
(() => {
  const wrap = document.querySelector("#music .mwrap");
  const stage = $("mStage");
  let y0 = 0, x0 = 0, t0 = 0, dy = 0, mode = null;
  const scrollable = () => wrap.scrollHeight > wrap.clientHeight + 4;
  wrap.addEventListener("touchstart", (e) => {
    if (e.target.closest("#mWave, button")) { mode = "off"; return; }
    y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; t0 = Date.now(); dy = 0; mode = null;
    stage.style.transition = "none";
  }, { passive: true });
  wrap.addEventListener("touchmove", (e) => {
    if (mode === "off") return;
    const ddy = e.touches[0].clientY - y0, ddx = e.touches[0].clientX - x0;
    if (mode === null && (Math.abs(ddy) > 10 || Math.abs(ddx) > 10)) mode = Math.abs(ddy) > Math.abs(ddx) * 1.2 && !scrollable() ? "drag" : "off";
    if (mode !== "drag") return;
    dy = ddy;
    stage.style.transform = `translateY(${dy * 0.55}px)`;
    stage.style.opacity = String(1 - Math.min(0.6, Math.abs(dy) / 480));
  }, { passive: true });
  wrap.addEventListener("touchend", () => {
    if (mode !== "drag") { mode = null; return; }
    mode = null;
    const flick = Math.abs(dy) > 40 && Date.now() - t0 < 300;
    if (Math.abs(dy) > 90 || flick) swapSong(dy < 0 ? 1 : -1); else snapBack();
  }, { passive: true });
  let wheelAt = 0;
  wrap.addEventListener("wheel", (e) => {
    if (scrollable() || Math.abs(e.deltaY) < 30 || Date.now() - wheelAt < 500) return;
    wheelAt = Date.now();
    swapSong(e.deltaY > 0 ? 1 : -1);
  }, { passive: true });
})();

function setSleep(label, minutes, endOfSong) {
  clearTimeout(sleepT);
  sleepEnd = !!endOfSong;
  sleepLabel = label;
  if (minutes) sleepT = setTimeout(() => { audio.pause(); sleepLabel = "Off"; toast("Sleep timer: music paused"); }, minutes * 60000);
  toast(label === "Off" ? "Sleep timer off" : "Music will stop " + (endOfSong ? "at the end of this song" : "in " + label));
}

// ======================= PHOTOS =======================
const grid = $("pGrid");
let shownTiles = 0, tileObs = null, moreObs = null, pi = 0, curPhoto = null;
const CHUNK = 90;
function renderGrid() {
  tileObs?.disconnect(); moreObs?.disconnect();
  grid.textContent = "";
  shownTiles = 0;
  $("pCount").textContent = lib.photos.length ? lib.photos.length + (lib.photos.length === 1 ? " photo" : " photos") : "";
  if (!lib.photos.length) return;
  const root = $("pScroll");
  tileObs = new IntersectionObserver((entries) => {
    for (const en of entries) {
      const tile = en.target, img = tile.firstChild;
      tile._near = en.isIntersecting;
      if (en.isIntersecting) {
        if (!img.getAttribute("src")) {
          const p = lib.photos[+tile.dataset.i];
          thumb(p, 256, () => tile._near && tile.isConnected).then((url) => { if (url && tile._near && tile.isConnected) img.src = url; });
        }
      } else if (img.getAttribute("src")) {
        img.removeAttribute("src"); // free memory for tiles far off screen
        img.classList.remove("ok");
      }
    }
  }, { root, rootMargin: "700px 0px" });
  addTiles();
}
function addTiles() {
  const end = Math.min(lib.photos.length, shownTiles + CHUNK);
  const frag = document.createDocumentFragment();
  for (let i = shownTiles; i < end; i++) {
    const b = document.createElement("button");
    b.className = "ptile"; b.dataset.i = i;
    b.setAttribute("aria-label", "Open photo " + (i + 1));
    const img = document.createElement("img");
    img.alt = ""; img.decoding = "async";
    img.onload = () => img.classList.add("ok");
    b.append(img);
    b.onclick = () => openPhoto(i);
    frag.append(b);
    tileObs.observe(b);
  }
  grid.append(frag);
  shownTiles = end;
  moreObs?.disconnect();
  if (shownTiles < lib.photos.length) {
    moreObs = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) addTiles(); }, { root: $("pScroll"), rootMargin: "900px 0px" });
    moreObs.observe(grid.lastChild);
  }
}
function openPhoto(i) {
  if (!lib.photos.length) return;
  showPhoto(i);
  if ($("viewer").hidden) openLayer($("viewer"), () => { $("pBig").removeAttribute("src"); curPhoto = null; });
}
function showPhoto(i) {
  const n = lib.photos.length;
  pi = (i + n) % n;
  const p = (curPhoto = lib.photos[pi]);
  $("pPos").textContent = `${pi + 1} of ${n}`;
  $("pLike").querySelector(".ico").innerHTML = ico.heart(liked.has(p.path), 30);
  const big = $("pBig");
  big.removeAttribute("src");
  thumb(p, 256).then((u) => { if (u && curPhoto === p && !big.getAttribute("src")) big.src = u; });
  // a phone-screen-sized picture is plenty and keeps memory low; the full file only if that fails
  thumb(p, 1600).then((u) => {
    if (curPhoto !== p) return;
    if (u) big.src = u;
    else if (p.filePath) big.src = fileUrl(p.filePath);
  });
}
$("pBack").onclick = closeLayer;
$("pPrev").onclick = () => showPhoto(pi - 1);
$("pNext").onclick = () => showPhoto(pi + 1);
$("pLike").onclick = () => { if (curPhoto) { toggleLike(curPhoto); showLikeIcon(); } };
const showLikeIcon = () => { $("pLike").querySelector(".ico").innerHTML = ico.heart(liked.has(curPhoto.path), 30); };
$("pShare").onclick = () => curPhoto && share(curPhoto.path, "image/*");
$("pMore").onclick = () => curPhoto && openMore(curPhoto);
(() => {
  let x0 = 0, y0 = 0;
  const el = $("viewer");
  el.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  el.addEventListener("touchend", (e) => {
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.3) showPhoto(pi + (dx < 0 ? 1 : -1));
  }, { passive: true });
})();

// ======================= LIKES, MORE, DETAILS =======================
function toggleLike(item) {
  if (liked.has(item.path)) { liked.delete(item.path); toast("Removed from Liked"); }
  else { liked.add(item.path); toast("Added to Liked"); }
  saveLikes();
}
function openMore(item) {
  const k = kindOf(item);
  clearTimeout(hideT);
  const onOff = (b) => (b ? "On" : "Off");
  const rows = [];
  if (k !== "photo") rows.push({ label: "Shuffle", val: onOff(settings.shuffle), on: settings.shuffle, act: () => { settings.shuffle = !settings.shuffle; saveSettings(); toast("Shuffle " + onOff(settings.shuffle).toLowerCase()); } });
  if (k === "video") rows.push({ label: "Sound", val: onOff(!video.muted), on: !video.muted, act: () => { video.muted = !video.muted; settings.muted = video.muted; saveSettings(); toast(video.muted ? "Sound off" : "Sound on"); } });
  if (k === "song") {
    rows.push({ label: "Repeat this song", val: onOff(settings.repeat), on: settings.repeat, act: () => { settings.repeat = !settings.repeat; saveSettings(); toast("Repeat " + onOff(settings.repeat).toLowerCase()); } });
    rows.push({ label: "Back 15 seconds", act: () => { audio.currentTime = Math.max(0, audio.currentTime - 15); } });
    rows.push({ label: "Forward 15 seconds", act: () => { if (audio.duration > 0) audio.currentTime = Math.min(audio.duration - 1, audio.currentTime + 15); } });
    rows.push({ label: "Sleep timer", val: sleepLabel, on: sleepLabel !== "Off", act: () => {
      openSheet("Sleep timer", [
        { label: "Off", cur: sleepLabel === "Off", act: () => setSleep("Off", 0, false) },
        { label: "15 minutes", cur: sleepLabel === "15 minutes", act: () => setSleep("15 minutes", 15, false) },
        { label: "30 minutes", cur: sleepLabel === "30 minutes", act: () => setSleep("30 minutes", 30, false) },
        { label: "1 hour", cur: sleepLabel === "1 hour", act: () => setSleep("1 hour", 60, false) },
        { label: "End of this song", cur: sleepLabel === "End of song", act: () => setSleep("End of song", 0, true) },
      ]);
      return true;
    } });
  }
  rows.push({ label: "Hide this folder", val: item.folder || "", act: () => hideFolder(item) });
  rows.push({ label: "Details", act: () => { openSheet("Details", details(item)); return true; } });
  const title = k === "song" ? `${titleOf(item)}, ${artistOf(item)}` : titleOf(item);
  openSheet(title, rows, () => { if (tab === "videos") { if (pendingStart && !layersOpen()) startVideo(); hideSoon(); } });
}
function details(item) {
  const k = kindOf(item);
  const rows = [{ label: "Name", val: item.name }];
  if (k === "song") { rows.push({ label: "Artist", val: artistOf(item) }); if (known(item.album)) rows.push({ label: "Album", val: item.album }); }
  if (item.duration > 0) rows.push({ label: "Length", val: fmtTime(item.duration / 1000) });
  if (item.size > 0) rows.push({ label: "Size", val: fmtSize(item.size) });
  rows.push({ label: "Folder", val: item.dir || item.folder || "Phone" });
  return rows;
}
function hideFolder(item) {
  const dir = item.dir || "";
  hidden.add(dir);
  store.set("hidden", [...hidden]);
  const wasVideo = curVideo === item || curVideo?.dir === dir;
  const wasSong = curSong?.dir === dir;
  if ($("viewer").hidden === false && kindOf(item) === "photo") closeAllLayers();
  split();
  if (wasVideo) { curVideo = null; video.pause(); video.removeAttribute("src"); vi = Math.min(vi, Math.max(0, lib.videos.length - 1)); }
  if (wasSong) { audio.pause(); audio.removeAttribute("src"); curSong = null; mi = -1; }
  renderAll();
  toast(`"${item.folder || "Folder"}" hidden. Show it again in Library › Settings.`);
}

// ======================= LIBRARY =======================
$("libBtn").innerHTML = ico.library();
$("libClose").innerHTML = ico.close();
document.querySelectorAll(".back").forEach((b) => { b.innerHTML = ico.back(); b.onclick = closeLayer; });
$("libClose").onclick = closeLayer;
$("libBtn").onclick = () => {
  video.pause();
  renderLibrary();
  openLayer($("library"), () => { if (!jumping && tab === "videos" && curVideo) startVideo(); });
};
let jumping = false;
function card(badgeHtml, tint, l1, l2, act) {
  const b = document.createElement("button");
  b.className = "card";
  b.innerHTML = `<span class="badge" style="background:${tint}">${badgeHtml}</span><span class="grow"><span class="l1"></span><span class="l2"></span></span>${ico.fwd()}`;
  b.querySelector(".l1").textContent = l1;
  b.querySelector(".l2").textContent = l2;
  b.onclick = act;
  return b;
}
function renderLibrary() {
  const rows = $("libRows");
  rows.textContent = "";
  const likedCount = all.filter((x) => liked.has(x.path)).length;
  const docCount = (store.get("docs", null)?.files || []).length;
  rows.append(
    card(ico.doc(), "#7c3aed", "Documents", docCount ? `${docCount} files` : "PDFs, Word, slides and books", () => closeAllLayers(() => setTab("docs"))),
    card(ico.heartSm(), "#e11d48", "Liked", likedCount ? `${likedCount} ${likedCount === 1 ? "item" : "items"}` : "Tap the heart on anything you love", openLiked),
    card(ico.gear(), "#475569", "Settings", "Auto-play, hidden folders, rescan", openSettings),
  );
}
// Documents live in their own tab; the reader and pdf.js load only the first time it's opened
async function showDocs() {
  let m, err;
  for (let attempt = 0; attempt < 2 && !m; attempt++) {
    try { m = await import("./docs.js"); } catch (e) { err = e; await new Promise((r) => setTimeout(r, 300)); }
  }
  try {
    if (!m) throw err;
    if (tab === "docs") m.showDocuments();
  } catch (e) {
    // say what went wrong on the screen itself (a toast is gone before anyone can read it)
    const msg = String((e && (e.message || e)) || "Unknown error");
    let probe = "";
    const url = /https?:\/\/\S+?\.js/.exec(msg)?.[0];
    if (url) {
      try {
        const r = await fetch(url, { cache: "no-store" });
        const body = await r.text();
        probe = ` [check: HTTP ${r.status}, ${r.headers.get("content-type") || "no type"}, ${body.length} bytes, starts "${body.slice(0, 24)}"]`;
      } catch (f) { probe = ` [check: fetch failed: ${f && f.message}]`; }
    }
    const list = $("docList");
    list.textContent = "";
    const p = document.createElement("p");
    p.className = "note";
    p.textContent = "Documents couldn't start on this phone. " + msg + probe;
    const b = document.createElement("button");
    b.className = "pill"; b.textContent = "Try again"; b.onclick = showDocs;
    list.append(p, b);
  }
}
function itemRow(item, act) {
  const b = document.createElement("button");
  b.className = "row";
  const k = kindOf(item);
  b.innerHTML = `<span class="thumb"></span><span class="grow"><span class="l1"></span><span class="l2"></span></span>`;
  b.querySelector(".l1").textContent = titleOf(item);
  b.querySelector(".l2").textContent = k === "song" ? artistOf(item) : [item.folder, item.duration > 0 ? fmtTime(item.duration / 1000) : ""].filter(Boolean).join(" · ");
  const t = b.querySelector(".thumb");
  thumb(item, 128).then((u) => { if (u) t.style.backgroundImage = `url("${u}")`; });
  b.onclick = act;
  return b;
}
function openLiked() {
  const list = $("likedList");
  list.textContent = "";
  const groups = [["Videos", lib.videos, (i) => { setTab("videos"); playVideo(i); }],
    ["Songs", lib.songs, (i) => { setTab("music"); loadSong(i, true); }],
    ["Photos", lib.photos, (i) => { setTab("photos"); openPhoto(i); }]];
  let any = false;
  for (const [name, items, go] of groups) {
    const mine = items.map((x, i) => [x, i]).filter(([x]) => liked.has(x.path));
    if (!mine.length) continue;
    any = true;
    const h = document.createElement("div"); h.className = "sub"; h.textContent = name; list.append(h);
    for (const [x, i] of mine) list.append(itemRow(x, () => { jumping = true; closeAllLayers(() => { jumping = false; go(i); }); }));
  }
  if (!any) { const p = document.createElement("p"); p.className = "note"; p.textContent = "Nothing here yet. Tap the heart on a video, song or photo to keep it here."; list.append(p); }
  openLayer($("liked"));
}
function openSettings() {
  const list = $("setList");
  const render = () => {
    list.textContent = "";
    const sw = (label, sub, key, after) => {
      const b = document.createElement("button");
      b.className = "row";
      b.setAttribute("role", "switch");
      b.setAttribute("aria-checked", String(!!settings[key]));
      b.innerHTML = `<span class="grow"><span class="l1"></span><span class="l2"></span></span><span class="sw${settings[key] ? " on" : ""}"></span>`;
      b.querySelector(".l1").textContent = label;
      b.querySelector(".l2").textContent = sub;
      b.onclick = () => { settings[key] = !settings[key]; saveSettings(); after?.(); render(); };
      list.append(b);
    };
    sw("Play the next video", "When a video ends, go on to the next one", "autoNext");
    sw("Shuffle", "Videos and songs in a random order", "shuffle");
    sw("Videos start muted", "Turn sound on any time from More", "muted", () => { video.muted = settings.muted; });
    const h = document.createElement("div"); h.className = "sub"; h.textContent = "Hidden folders"; list.append(h);
    if (!hidden.size) { const p = document.createElement("p"); p.className = "note"; p.textContent = "None. Use More › Hide this folder to keep a folder out of ReelPlay."; list.append(p); }
    for (const dir of hidden) {
      const r = document.createElement("div"); r.className = "row";
      r.innerHTML = `<span class="grow"><span class="l1"></span></span><button class="pill">Show</button>`;
      r.querySelector(".l1").textContent = dir || "Phone storage";
      r.querySelector(".pill").onclick = () => { hidden.delete(dir); store.set("hidden", [...hidden]); split(); renderAll(); render(); toast("Folder shown again"); };
      list.append(r);
    }
    const h2 = document.createElement("div"); h2.className = "sub"; h2.textContent = "Library"; list.append(h2);
    const rs = document.createElement("button"); rs.className = "row";
    rs.innerHTML = `<span class="grow"><span class="l1">Scan for new files</span><span class="l2">Finds videos, songs and photos added since you opened the app</span></span>`;
    rs.onclick = async () => { toast("Scanning…"); await scan(true); toast(`Found ${lib.videos.length} videos, ${lib.songs.length} songs, ${lib.photos.length} photos`); };
    list.append(rs);
    const ab = document.createElement("p"); ab.className = "note";
    ab.textContent = `ReelPlay Lite ${VERSION}. Everything stays on your phone: nothing is uploaded and there is no account.`;
    list.append(ab);
  };
  render();
  openLayer($("settings"));
}

// ======================= START =======================
$("vShare").querySelector(".ico").innerHTML = ico.share(30);
$("vMore").querySelector(".ico").innerHTML = ico.more(30);
$("pShare").querySelector(".ico").innerHTML = ico.share(28);
$("pMore").querySelector(".ico").innerHTML = ico.more(28);
$("vNext").insertAdjacentHTML("afterbegin", ico.up());
$("vNext").querySelector(".ico")?.remove();
$("mShare").innerHTML = ico.share(24);
$("mMore").innerHTML = ico.more(24);
$("mPrev").innerHTML = ico.prev(30);
$("mNext").innerHTML = ico.next(30);
$("pBack").innerHTML = ico.back();
$("pPrev").innerHTML = ico.back();
$("pNext").innerHTML = ico.back();
$("pNext").firstChild.style.transform = "scaleX(-1)";
$("scrim").onclick = closeLayer;
setTab(tab);
vUi();
mUi();
scan();
