// Two library extras: hiding folders, and backing up / restoring what you made in ReelPlay
// (likes, playlists, watch history, hidden folders, and reading progress, highlights and collections in Documents).

const CSS = `
#ltSheet{position:fixed;inset:0;z-index:70;display:flex;flex-direction:column;justify-content:flex-end;background:rgba(0,0,0,.55)}
#ltSheet[hidden]{display:none}
#ltSheet .lt-pn{display:flex;flex-direction:column;max-height:80%;background:#1c1c1f;color:#fff;border-radius:16px 16px 0 0;padding:16px 16px calc(env(safe-area-inset-bottom,0px) + 16px)}
#ltSheet h3{margin:0 0 4px;font-size:18px}
#ltSheet p{margin:0 0 10px;font-size:13px;opacity:.7}
#ltSheet .lt-list{overflow:auto;min-height:0}
#ltSheet label{display:flex;align-items:center;gap:12px;min-height:48px;border-bottom:1px solid rgba(255,255,255,.08);font-size:15px}
#ltSheet label span{flex:1;min-width:0;overflow-wrap:anywhere}
#ltSheet label small{opacity:.6;font-size:12px}
#ltSheet input{width:22px;height:22px;accent-color:var(--accent,#4c8dff)}
#ltSheet .lt-done{margin-top:12px;min-height:46px;width:100%}
.lt-row{display:flex;gap:8px;margin:8px 0}
.lt-row .btn,.lt-hide{flex:1;min-height:44px;margin:0}
.lt-hide{width:100%;margin-top:8px}
html[data-motion="on"] #ltSheet:not([hidden]) .lt-pn{animation:moSheet .26s cubic-bezier(.2,.8,.2,1)}
`;

const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const keyOf = (name, size) => `${name}|${size}`;

export function makeBackup({ library, likes, playlists, history = {}, hidden = [] }) {
  const byPath = new Map(library.map((v) => [v.path, v]));
  // file name and size travel with each entry, so it can be found again if the phone renumbers its files
  const ref = (path) => { const v = byPath.get(path); return v ? { path, name: v.name, size: v.size } : { path }; };
  return {
    app: "ReelPlay",
    type: "likes-and-playlists",
    version: 2,
    saved: new Date().toISOString(),
    likes: [...likes].map(ref),
    playlists: playlists.map((p) => ({ id: p.id, name: p.name, mode: p.mode, items: p.items.map(ref) })),
    history: Object.entries(history).map(([path, h]) => ({ ...ref(path), pos: h.pos, dur: h.dur, ts: h.ts })),
    hidden: [...hidden],
  };
}

// Adds what is in the backup to what is already here. Nothing is removed.
export function mergeBackup(data, { library, likes, playlists, history = {}, hidden = [] }) {
  if (!data || data.app !== "ReelPlay" || data.type !== "likes-and-playlists" || !Array.isArray(data.likes) || !Array.isArray(data.playlists)) throw new Error("not a ReelPlay backup");
  const byPath = new Map(library.map((v) => [v.path, v]));
  const byKey = new Map(library.map((v) => [keyOf(v.name, v.size), v]));
  const find = (r) => {
    if (!r || typeof r.path !== "string") return null;
    const same = byPath.get(r.path);
    if (same && (r.name == null || (same.name === r.name && same.size === r.size))) return r.path;
    const moved = r.name != null && byKey.get(keyOf(r.name, r.size));
    if (moved) return moved.path;
    return same ? null : r.path; // not on this phone right now: keep it, unless that address is now a different file
  };
  let newLikes = 0, newLists = 0;
  for (const r of data.likes) {
    const p = find(r);
    if (p && !likes.has(p)) { likes.add(p); newLikes++; }
  }
  for (const list of data.playlists) {
    if (!list || typeof list.name !== "string" || !["video", "music"].includes(list.mode) || !Array.isArray(list.items)) continue;
    const name = list.name.slice(0, 40);
    let mine = playlists.find((p) => p.mode === list.mode && p.name === name);
    if (!mine) {
      mine = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, mode: list.mode, items: [] };
      playlists.push(mine);
      newLists++;
    }
    for (const r of list.items) {
      const p = find(r);
      if (p && !mine.items.includes(p)) mine.items.push(p);
    }
  }
  // watch history: keep whichever position is newer
  let newPlaces = 0;
  for (const r of Array.isArray(data.history) ? data.history : []) {
    const p = find(r);
    if (!p || typeof r.pos !== "number") continue;
    if (!history[p] || (history[p].ts || 0) < (r.ts || 0)) { history[p] = { pos: r.pos, dur: r.dur, ts: r.ts || 0 }; newPlaces++; }
  }
  for (const d of Array.isArray(data.hidden) ? data.hidden : []) if (typeof d === "string" && !hidden.includes(d)) hidden.push(d);
  return { newLikes, newLists, newPlaces };
}

export function initLibraryTools({ getLibrary, getKind, likes, playlists, saveLikes, savePlaylists, getHistory, saveHistory, settings, saveSettings, onChange, toast, isAndroid }) {
  const style = mk("style", "", CSS);
  document.head.appendChild(style);
  const body = document.getElementById("toolsBody") || document.getElementById("drawer");

  /* ---- hide folders ---- */
  const hideBtn = mk("button", "btn ghost lt-hide", "Hide folders");
  hideBtn.id = "hideBtn";
  const sheet = mk("div");
  sheet.id = "ltSheet";
  sheet.hidden = true;
  const pn = mk("div", "lt-pn");
  pn.setAttribute("role", "dialog");
  pn.setAttribute("aria-label", "Hide folders");
  const list = mk("div", "lt-list");
  const done = mk("button", "btn lt-done", "Done");
  pn.append(mk("h3", "", "Hide folders"), mk("p", "", "Ticked folders are hidden in ReelPlay. Your files are not moved or deleted."), list, done);
  sheet.appendChild(pn);
  document.body.appendChild(sheet);

  let changed = false;
  const close = () => {
    if (sheet.hidden) return;
    sheet.hidden = true;
    if (changed) { changed = false; onChange(); }
  };
  done.onclick = close;
  sheet.onclick = (e) => { if (e.target === sheet) close(); };
  hideBtn.onclick = () => {
    const hidden = new Set(settings.hidden || []);
    const dirs = new Map();
    const kind = getKind();
    getLibrary().filter((v) => v.kind === kind).forEach((v) => {
      const d = dirs.get(v.dir) || { name: v.folder || v.dir, n: 0 };
      d.n++;
      dirs.set(v.dir, d);
    });
    list.innerHTML = "";
    if (!dirs.size) list.appendChild(mk("p", "", "No folders here yet."));
    [...dirs.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name)).forEach(([dir, info]) => {
      const row = mk("label");
      const box = mk("input");
      box.type = "checkbox";
      box.checked = hidden.has(dir);
      box.dataset.dir = dir;
      box.onchange = () => {
        const now = new Set(settings.hidden || []);
        if (box.checked) now.add(dir); else now.delete(dir);
        settings.hidden = [...now];
        saveSettings();
        changed = true;
      };
      row.append(box, mk("span", "", info.name), mk("small", "", String(info.n)));
      list.appendChild(row);
    });
    sheet.hidden = false;
  };

  /* ---- backup and restore ---- */
  const row = mk("div", "lt-row");
  const out = mk("button", "btn ghost", "Back up");
  out.id = "backupBtn";
  const into = mk("button", "btn ghost", "Restore backup");
  into.id = "restoreBtn";
  out.setAttribute("aria-label", "Back up likes, playlists, history and documents");
  const file = mk("input");
  file.type = "file";
  file.id = "restoreIn";
  file.accept = ".json,application/json";
  file.hidden = true;
  row.append(out, into, file);
  body.append(hideBtn, row);

  window.__backupSaved = (ok) => toast(ok ? "Backup saved" : "Backup wasn’t saved", 3000);
  out.onclick = async () => {
    const data = makeBackup({ library: getLibrary(), likes, playlists, history: getHistory ? getHistory() : {}, hidden: settings.hidden || [] });
    // what you did in Documents (not the files): loaded only now, so startup stays light
    try { data.documents = await (await import("./lib.js")).exportDocsMeta(); } catch (e) { console.warn("documents not in backup", e); }
    const text = JSON.stringify(data, null, 1);
    const name = `ReelPlay-backup-${new Date().toISOString().slice(0, 10)}.json`;
    if (window.ReelNative && window.ReelNative.saveBackup) { window.ReelNative.saveBackup(name, text); return; }
    if (isAndroid) { toast("Backup isn’t available in this version"); return; }
    const a = mk("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast("Backup saved to Downloads", 3000);
  };
  into.onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files[0];
    file.value = "";
    if (!f) return;
    try {
      if (f.size > 5 * 1024 * 1024) throw new Error("too big for a backup");
      const data = JSON.parse(await f.text());
      if (!Array.isArray(settings.hidden)) settings.hidden = [];
      const r = mergeBackup(data, { library: getLibrary(), likes, playlists, history: getHistory ? getHistory() : {}, hidden: settings.hidden });
      saveLikes();
      savePlaylists();
      if (saveHistory) saveHistory();
      saveSettings();
      let docs = null;
      if (data.documents) { try { docs = await (await import("./lib.js")).importDocsMeta(data.documents); } catch (e) { console.warn("documents not restored", e); } }
      onChange();
      const parts = [`${r.newLikes} likes`, `${r.newLists} playlists`, `${r.newPlaces} watch positions`];
      if (docs) parts.push(`${docs.docs} documents, ${docs.marks} highlights and notes`);
      toast("Restored " + parts.join(", "), 5000);
    } catch (e) {
      console.warn("restore failed", e);
      toast("That isn’t a ReelPlay backup file", 4000);
    }
  };

  // the phone's Back button closes this panel first
  const back = window.__back;
  window.__back = () => {
    if (!sheet.hidden) { close(); return true; }
    return back ? back() : false;
  };
}
