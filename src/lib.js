// Library core: import queue, analysis pipeline, relationships, duplicates, search, reading state, notes.
import * as T from "./text.js";
import { classify, ONTOLOGY_PHRASES } from "./classify.js";
import { extractDocument, SUPPORTED, detectFormat } from "./extract.js";
import { dbAll, dbGet, dbPut, dbDel, dbByDoc, uid, kvGet, kvSet } from "./db.js";

export const lib = { docs: new Map(), collections: [], learned: {}, dismissed: [], queue: [], running: false, ready: false, listeners: new Set(), index: null, notices: [] };
export const on = (fn) => { lib.listeners.add(fn); return () => lib.listeners.delete(fn); };
let emitT = 0;
export function emit() {
  clearTimeout(emitT);
  emitT = setTimeout(() => lib.listeners.forEach((f) => { try { f(); } catch (e) { console.error(e); } }), 60);
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const WORKING = ["queued", "extracting", "analyzing", "organizing"];
export const isWorking = (d) => WORKING.includes(d.state);

export async function init() {
  if (lib.ready) return;
  (await dbAll("docs")).forEach((d) => lib.docs.set(d.id, d));
  lib.collections = await kvGet("collections", []);
  lib.learned = await kvGet("learned", {});
  lib.dismissed = await kvGet("dupDismissed", []);
  for (const d of lib.docs.values()) if (isWorking(d)) { d.state = "queued"; lib.queue.push(d.id); }
  lib.ready = true;
  emit();
  runQueue();
  retitleToolTitles();
}

const sha256 = async (buf) => {
  try {
    const h = await crypto.subtle.digest("SHA-256", buf);
    return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch (e) {
    const u = new Uint8Array(buf.slice(0, 1 << 20));
    let x = 0x811c9dc5;
    for (let i = 0; i < u.length; i++) { x ^= u[i]; x = Math.imul(x, 0x01000193); }
    return "f" + (x >>> 0).toString(16) + "-" + buf.byteLength;
  }
};

// True when this file has exactly the same bytes as a document already in the library.
export async function sameContent(file, doc) {
  const blob = await dbGet("blobs", doc.id);
  if (!blob || blob.size !== file.size) return false;
  const [a, b] = await Promise.all([file.arrayBuffer(), blob.arrayBuffer()]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}
export async function importFiles(files) {
  const skipped = [];
  const added = [];
  for (const f of files) {
    const ext = (f.name.split(".").pop() || "").toLowerCase();
    if (!SUPPORTED.includes(ext)) { skipped.push(f.name); continue; }
    const id = uid();
    const d = { id, name: f.name, size: f.size, mime: f.type, addedAt: Date.now(), fileModified: f.lastModified, state: "queued", format: ext, title: T.cleanFilename(f.name), titleSource: "filename", pages: 0, keywords: [], subjects: [], topics: [], collections: [], terms: [], related: [], reasons: [], suggestions: [], progress: null, readFrac: 0, lastOpened: 0, dupOf: null, type: "Document", category: "Unsorted" };
    await dbPut("blobs", f, id);
    await dbPut("docs", d);
    lib.docs.set(id, d);
    lib.queue.push(id);
    added.push(d);
  }
  emit();
  runQueue();
  return { added, skipped };
}

async function runQueue() {
  if (lib.running) return;
  lib.running = true;
  while (lib.queue.length) {
    const id = lib.queue.shift();
    const d = lib.docs.get(id);
    if (!d) continue;
    try { await processDoc(d); }
    catch (e) {
      console.warn("processing failed", d.name, e);
      d.state = "failed";
      d.error = String((e && e.message) || e);
      await dbPut("docs", d);
      emit();
    }
    await tick();
  }
  lib.running = false;
  relinkSoon();
  emit();
}
export function retry(id) {
  const d = lib.docs.get(id);
  if (!d) return;
  d.state = "queued";
  d.error = "";
  lib.queue.push(id);
  emit();
  runQueue();
}
export async function removeDoc(id) {
  lib.docs.delete(id);
  lib.queue = lib.queue.filter((x) => x !== id);
  await dbDel("docs", id);
  await dbDel("blobs", id);
  await dbDel("texts", id);
  for (const m of await dbByDoc(id)) await dbDel("marks", m.id);
  if (lib.index) lib.index.delete(id);
  lib.collections.forEach((c) => { c.docIds = c.docIds.filter((x) => x !== id); });
  await kvSet("collections", lib.collections);
  relinkSoon();
  emit();
}

function buildCounts(text) {
  const body = text.slice(0, 250000);
  const counts = new Map();
  const toks = T.tokens(body);
  for (const t of toks) counts.set(t, (counts.get(t) || 0) + 1);
  const low = body.toLowerCase();
  for (const p of ONTOLOGY_PHRASES) {
    const n = low.split(p).length - 1;
    if (n) counts.set(p, n);
  }
  return { counts, total: toks.length };
}

const isToolTitle = (t) => /^(pptxgenjs presentation|powerpoint presentation|presentation\s*\d*|python-(docx|pptx)( presentation| document)?|word document|openpyxl)$/i.test(String(t || "").trim());

// Documents added before that rule keep the tool's title until it is chosen again (title only).
async function retitleToolTitles() {
  for (const d of lib.docs.values()) {
    if (isWorking(d) || d.titleSource !== "document properties" || !isToolTitle(d.title)) continue;
    try {
      const blob = await dbGet("blobs", d.id);
      if (!blob) continue;
      const x = await extractDocument(blob, d.name);
      const t = chooseTitle(d, x, { topics: d.topics || [], subject: d.subject }, x.text);
      d.title = t.title;
      d.titleSource = t.source;
      await dbPut("docs", d);
      emit();
    } catch (e) { console.warn("could not retitle", d.name, e); }
    await tick();
  }
}

function chooseTitle(d, x, cls, text) {
  const meta = x.meta || {};
  const bad = (t) => !t || t.length < 4 || t.length > 150 || /^(untitled|microsoft (word|powerpoint)|document\d*|slide \d+|scan|image|\d+)$/i.test(t.trim()) || isToolTitle(t) || T.isGenericName(t);
  const metaTitle = String(meta.title || "").replace(/^microsoft (word|powerpoint) - /i, "").replace(/\.(docx?|pdf|txt|pptx?)$/i, "").trim();
  if (!bad(metaTitle)) return { title: metaTitle, source: "document properties" };
  const hs = (x.headings || []).filter((h) => h.text && h.text.length >= 6 && h.text.length <= 140 && /\p{L}{3}/u.test(h.text) && !/^(page\s*\d+|\d+)$/i.test(h.text));
  if (hs.length) {
    const max = Math.max(...hs.map((h) => h.size));
    const c = hs.filter((h) => h.size >= max * 0.95);
    let t = c[0].text;
    if (c[1] && c[1].page === c[0].page && (t + " " + c[1].text).length <= 110 && !/[.:!?]$/.test(t) && hs.indexOf(c[1]) === hs.indexOf(c[0]) + 1) t += " " + c[1].text;
    if (/^(lecture|week|unit|chapter|module|session)\s*\d+\b/i.test(t) && (cls.topics[0] || cls.subject)) t = `${cls.topics[0] || cls.subject} \u2014 ${t}`;
    return { title: t.replace(/\s+/g, " ").trim(), source: "heading in the document" };
  }
  const first = text.split("\n").map((l) => l.trim()).find((l) => l.length >= 8 && l.length <= 110 && (l.match(/\p{L}/gu) || []).length / l.length > 0.6);
  if (first && T.isGenericName(d.name) && !/^(xml|json|log|csv|xlsx)$/.test(d.format)) return { title: first, source: "first line" };
  return { title: T.cleanFilename(d.name), source: "file name" };
}

async function processDoc(d) {
  d.state = "extracting";
  d.error = "";
  emit();
  const blob = await dbGet("blobs", d.id);
  if (!blob) throw new Error("The stored copy of this file is missing");
  const x = await extractDocument(blob, d.name, (f) => { d.extractProgress = f; emit(); });
  d.format = x.format;
  d.pages = x.pages;
  d.scanned = !!x.scanned;
  d.chars = x.text.length;
  d.hash = await sha256(x.hashSource);
  const twin = [...lib.docs.values()].find((o) => o.id !== d.id && o.hash === d.hash);
  d.dupOf = twin ? twin.id : null;

  d.state = "analyzing";
  emit();
  await tick();
  const text = x.text;
  d.lang = T.detectLanguage(text).name;
  const weights = T.termWeights(text, 80);
  d.keywords = T.topKeywords(weights, 12);
  d.terms = weights.slice(0, 60);
  d.summary = text.trim().length > 60 ? T.summarize(text, weights) : "";
  d.author = (x.meta && x.meta.author) || "";
  d.created = (x.meta && x.meta.created) || null;
  d.modified = (x.meta && x.meta.modified) || null;
  const { counts, total } = buildCounts(text);
  const cls = classify({ text, info: x.info, counts, totalTokens: total, keywords: d.keywords, learned: lib.learned });
  const t = chooseTitle(d, x, cls, text);
  d.title = t.title;
  d.titleSource = t.source;
  Object.assign(d, { type: cls.type, typeConf: cls.typeConf, subject: cls.subject, subjects: cls.subjects, topics: cls.topics, category: cls.category, collections: cls.collections, confidence: cls.confidence, reasons: cls.reasons, suggestions: cls.suggestions, needsReview: cls.needsReview });
  if (d.scanned) {
    d.needsReview = true;
    d.type = "Scanned Document";
    d.category = "Unsorted";
    d.collections = ["Unsorted"];
    d.reasons = ["No selectable text was found \u2014 this looks like a scan or image-only PDF.", "Text recognition (OCR) isn't installed yet, so it can't be read automatically."];
    d.suggestions = [{ category: "Personal Documents", subject: "" }, { category: "Education", subject: "" }, { category: "Books & Reading", subject: "" }];
    d.title = d.titleSource === "file name" ? d.title : d.title;
  } else if (text.trim().length < 80) {
    d.needsReview = true;
    d.reasons.unshift("Very little text was found.");
  }

  d.state = "organizing";
  emit();
  await tick();
  d.sketch = T.sketch(text);
  await dbPut("texts", text.slice(0, 300000), d.id);
  indexText(d.id, text);
  d.state = d.needsReview ? "review" : "completed";
  await dbPut("docs", d);
  emit();
}

// ---------- relationships & duplicates ----------
// Comparing every document with every other one takes a moment on a large library, so wait until
// imports have been quiet for a bit (a folder scan hands files over one at a time).
let relinkT = 0;
function relinkSoon() {
  clearTimeout(relinkT);
  relinkT = setTimeout(() => {
    if (lib.running || lib.queue.length) return; // the queue calls this again when it finishes
    relinkAll();
    emit();
  }, 2500);
}
export function relinkAll() {
  const ds = [...lib.docs.values()].filter((d) => d.terms && d.terms.length);
  const N = ds.length;
  const df = new Map();
  ds.forEach((d) => d.terms.forEach(([t]) => df.set(t, (df.get(t) || 0) + 1)));
  const info = ds.map((d) => {
    const vec = new Map(d.terms.map(([t, w]) => [t, w * Math.log(1 + N / df.get(t))]));
    let n = 0;
    for (const w of vec.values()) n += w * w;
    return { d, vec, norm: Math.sqrt(n), rel: [] };
  });
  // similarity is the same in both directions, so each pair is worked out once
  for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
    const x = info[i], y = info[j], a = x.d, b = y.d;
    if (a.hash && a.hash === b.hash) continue;
    const [small, big] = x.vec.size <= y.vec.size ? [x.vec, y.vec] : [y.vec, x.vec];
    let dot = 0;
    for (const [t, w] of small) { const o = big.get(t); if (o) dot += w * o; }
    const sim = x.norm && y.norm ? dot / (x.norm * y.norm) : 0;
    let st = 0, ss = false;
    for (const t of a.topics) if (b.topics.includes(t)) st++;
    for (const t of a.subjects) if (b.subjects.includes(t)) { ss = true; break; }
    const score = sim + st * 0.12 + (ss ? 0.05 : 0);
    if ((score < 0.22 && !(st && score >= 0.14)) || (!st && !ss && sim < 0.3)) continue;
    const s = +score.toFixed(3);
    x.rel.push({ other: y, score: s });
    y.rel.push({ other: x, score: s });
  }
  const changed = [];
  for (const x of info) {
    const a = x.d;
    x.rel.sort((p, q) => q.score - p.score);
    const related = x.rel.slice(0, 6).map(({ other, score }) => {
      const b = other.d;
      const st = a.topics.filter((t) => b.topics.includes(t));
      const ss = a.subjects.filter((t) => b.subjects.includes(t));
      const shared = [];
      for (const [t] of a.terms) { if (!t.includes(" ") && other.vec.has(t)) shared.push(t); if (shared.length === 3) break; }
      const why = [st.length ? `shared topics: ${st.slice(0, 2).join(", ")}` : ss.length ? `same subject: ${ss[0]}` : "", shared.length ? `overlapping terms: ${shared.join(", ")}` : ""].filter(Boolean).join(" \u2022 ");
      return { id: b.id, score, why };
    });
    if (JSON.stringify(related) !== JSON.stringify(a.related)) { a.related = related; changed.push(a); }
  }
  if (changed.length) persistSoon(changed);
}
let persistT = 0;
const unsaved = new Set();
function persistSoon(docs) {
  docs.forEach((d) => unsaved.add(d.id));
  clearTimeout(persistT);
  persistT = setTimeout(async () => {
    const ids = [...unsaved];
    unsaved.clear();
    for (const id of ids) { const d = lib.docs.get(id); if (d && !isWorking(d)) await dbPut("docs", d); }
  }, 800);
}

let dupKey = "", dupGroups = [];
export function findDuplicates() {
  const all = [...lib.docs.values()].filter((d) => d.state === "completed" || d.state === "review");
  // the screen asks often; only compare again when a document, a title or a dismissal changed
  const key = all.map((d) => `${d.id}|${d.hash}|${d.title}`).join("\n") + "#" + lib.dismissed.join(",");
  if (key !== dupKey) { dupGroups = compareAll(all); dupKey = key; }
  return dupGroups;
}
function compareAll(all) {
  const seenHash = new Set();
  const ds = all.filter((d) => { if (!d.hash) return true; if (seenHash.has(d.hash)) return false; seenHash.add(d.hash); return true; });
  const groups = [];
  const used = new Set();
  const byHash = new Map();
  all.forEach((d) => { if (d.hash) { const a = byHash.get(d.hash) || []; a.push(d); byHash.set(d.hash, a); } });
  for (const [, g] of byHash) if (g.length > 1) { groups.push({ kind: "Identical files", ids: g.map((d) => d.id), score: 1 }); g.forEach((d) => used.add(d.id)); }
  const parent = new Map();
  const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  ds.forEach((d) => parent.set(d.id, d.id));
  const pairScore = new Map();
  for (let i = 0; i < ds.length; i++) for (let j = i + 1; j < ds.length; j++) {
    const a = ds[i], b = ds[j];
    if (a.hash === b.hash) continue;
    const js = T.jaccardSketch(a.sketch || [], b.sketch || []);
    if (js >= 0.7) { parent.set(find(a.id), find(b.id)); pairScore.set(find(a.id), Math.max(js, pairScore.get(find(a.id)) || 0)); }
  }
  const buckets = new Map();
  ds.forEach((d) => { const r = find(d.id); const a = buckets.get(r) || []; a.push(d); buckets.set(r, a); });
  for (const [r, g] of buckets) if (g.length > 1 && !g.every((d) => used.has(d.id))) groups.push({ kind: "Very similar content", ids: g.map((d) => d.id), score: pairScore.get(r) || 0.7 });
  const inGroup = new Set(groups.flatMap((g) => g.ids));
  const words = ds.map((d) => T.titleWords(d.title));
  // matching titles are joined into one group each (10 alike is 1 group, not 45 pairs)
  const dismissed = new Set(lib.dismissed);
  const same = new Map(ds.map((d) => [d.id, d.id]));
  const root = (x) => { while (same.get(x) !== x) { same.set(x, same.get(same.get(x))); x = same.get(x); } return x; };
  for (let i = 0; i < ds.length; i++) for (let j = i + 1; j < ds.length; j++) {
    const a = ds[i], b = ds[j];
    if (inGroup.has(a.id) && inGroup.has(b.id)) continue;
    if (T.wordSetSim(words[i], words[j]) >= 0.85 && a.hash !== b.hash && !dismissed.has([a.id, b.id].sort().join("|"))) same.set(root(a.id), root(b.id));
  }
  const alike = new Map();
  ds.forEach((d) => { const r = root(d.id); const g = alike.get(r) || []; g.push(d.id); alike.set(r, g); });
  for (const ids of alike.values()) if (ids.length > 1) groups.push({ kind: "Similar titles", ids, score: 0.6 });
  return groups.map((g) => ({ ...g, key: g.ids.slice().sort().join("|") })).filter((g) => !lib.dismissed.includes(g.key));
}
export async function dismissDuplicate(key) {
  // remember every pair too, so the answer still holds if the group later gains or loses a file
  const ids = key.split("|"), keys = new Set([...lib.dismissed, key]);
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) keys.add([ids[i], ids[j]].sort().join("|"));
  lib.dismissed = [...keys];
  await kvSet("dupDismissed", lib.dismissed);
  emit();
}

// ---------- user corrections & collections ----------
export async function correctDoc(id, { category, type, subject }) {
  const d = lib.docs.get(id);
  if (!d) return;
  if (category) d.category = category;
  if (type) d.type = type;
  if (subject !== undefined) { d.subject = subject; d.subjects = subject ? [subject, ...d.subjects.filter((s) => s !== subject)] : d.subjects; }
  d.collections = [d.category, ...d.subjects, ...d.topics.slice(0, 4)].filter((v, i, a) => v && a.indexOf(v) === i);
  d.needsReview = false;
  d.userCorrected = true;
  d.state = "completed";
  d.reasons = ["Filed by you"];
  const bucket = (lib.learned[d.category] = lib.learned[d.category] || {});
  for (const k of d.keywords.slice(0, 15)) bucket[k] = (bucket[k] || 0) + 1;
  await kvSet("learned", lib.learned);
  await dbPut("docs", d);
  emit();
}
export function collectionIndex() {
  const m = new Map();
  const add = (name, kind, id) => { const c = m.get(name) || { name, kind, ids: [] }; c.ids.push(id); m.set(name, c); };
  for (const d of lib.docs.values()) {
    if (d.state !== "completed" && d.state !== "review") continue;
    (d.collections || []).forEach((c, i) => add(c, i === 0 ? "category" : d.subjects.includes(c) ? "subject" : d.topics.includes(c) ? "topic" : "tag", d.id));
  }
  return m;
}
export async function createCollection(name) {
  const c = { id: uid(), name: name.trim(), docIds: [] };
  if (!c.name) return null;
  lib.collections.push(c);
  await kvSet("collections", lib.collections);
  emit();
  return c;
}
export async function toggleInCollection(cid, docId) {
  const c = lib.collections.find((x) => x.id === cid);
  if (!c) return;
  c.docIds = c.docIds.includes(docId) ? c.docIds.filter((x) => x !== docId) : [...c.docIds, docId];
  await kvSet("collections", lib.collections);
  emit();
}
export async function deleteCollection(cid) { lib.collections = lib.collections.filter((c) => c.id !== cid); await kvSet("collections", lib.collections); emit(); }
export async function renameCollection(cid, name) { const c = lib.collections.find((x) => x.id === cid); if (c && name.trim()) { c.name = name.trim(); await kvSet("collections", lib.collections); emit(); } }

// ---------- reading state ----------
/* ---------- backup of what you did with your documents (not the files themselves) ---------- */
// Documents are found again by content (hash), or by file name and size, so re-importing the same
// files on another phone brings back their reading position, highlights and collections.
const docKey = (d) => d.name + "|" + d.size;
export async function exportDocsMeta() {
  await init();
  const docs = [...lib.docs.values()];
  const ref = (d) => ({ hash: d.hash || null, key: docKey(d) });
  const byId = new Map(docs.map((d) => [d.id, d]));
  const marks = (await dbAll("marks")).filter((m) => byId.has(m.docId));
  return {
    docs: docs.filter((d) => d.progress || d.readFrac || d.userCorrected).map((d) => ({
      ...ref(d), progress: d.progress, readFrac: d.readFrac || 0, lastOpened: d.lastOpened || 0,
      filed: d.userCorrected ? { category: d.category, type: d.type, subject: d.subject || "" } : null,
    })),
    collections: lib.collections.map((c) => ({ name: c.name, docs: c.docIds.map((id) => byId.get(id)).filter(Boolean).map(ref) })),
    marks: marks.map(({ id, docId, ...m }) => ({ doc: ref(byId.get(docId)), ...m })),
  };
}
export async function importDocsMeta(data) {
  if (!data || typeof data !== "object") return { docs: 0, marks: 0 };
  await init();
  const all = [...lib.docs.values()];
  const byHash = new Map(all.filter((d) => d.hash).map((d) => [d.hash, d]));
  const byKey = new Map(all.map((d) => [docKey(d), d]));
  const find = (r) => (r && ((r.hash && byHash.get(r.hash)) || byKey.get(r.key))) || null;
  let docs = 0, marks = 0;
  for (const e of Array.isArray(data.docs) ? data.docs : []) {
    const d = find(e);
    if (!d) continue;
    if ((e.lastOpened || 0) > (d.lastOpened || 0) && e.progress) { d.progress = e.progress; d.readFrac = e.readFrac || 0; d.lastOpened = e.lastOpened; }
    if (e.filed && !d.userCorrected) await correctDoc(d.id, e.filed);
    await dbPut("docs", d); docs++;
  }
  for (const c of Array.isArray(data.collections) ? data.collections : []) {
    if (!c || typeof c.name !== "string") continue;
    let mine = lib.collections.find((x) => x.name === c.name);
    if (!mine) { await createCollection(c.name); mine = lib.collections.find((x) => x.name === c.name); }
    if (!mine) continue;
    for (const r of c.docs || []) { const d = find(r); if (d && !mine.docIds.includes(d.id)) mine.docIds.push(d.id); }
  }
  await kvSet("collections", lib.collections);
  const markKey = (docId, m) => [docId, m.kind, JSON.stringify(m.at_pos || null), m.text || "", m.label || ""].join("|");
  const have = new Set((await dbAll("marks")).map((m) => markKey(m.docId, m)));
  for (const m of Array.isArray(data.marks) ? data.marks : []) {
    const d = find(m.doc);
    if (!d) continue;
    const { doc, ...rest } = m;
    if (have.has(markKey(d.id, rest))) continue;
    have.add(markKey(d.id, rest));
    await saveMark({ ...rest, docId: d.id }); marks++;
  }
  emit();
  return { docs, marks };
}

export const statusOf = (d) => (!d.progress || (d.readFrac || 0) < 0.01 ? "unread" : d.readFrac >= 0.97 ? "finished" : "reading");
let progT = 0;
export function setProgress(id, p) {
  const d = lib.docs.get(id);
  if (!d) return;
  d.progress = { ...p, at: Date.now() };
  d.readFrac = p.frac;
  clearTimeout(progT);
  progT = setTimeout(() => { dbPut("docs", d); emit(); }, 600);
}
export function touchOpened(id) { const d = lib.docs.get(id); if (d) { d.lastOpened = Date.now(); dbPut("docs", d); emit(); } }
export const marksFor = (id) => dbByDoc(id);
export const saveMark = (m) => { if (!m.id) m.id = uid(); m.at = m.at || Date.now(); return dbPut("marks", m).then(() => m); };
export const deleteMark = (id) => dbDel("marks", id);
export const getBlob = (id) => dbGet("blobs", id);
export const getText = async (id) => (await dbGet("texts", id)) || "";

// ---------- search ----------
function indexText(id, text) {
  if (!lib.index) lib.index = new Map();
  const tf = new Map();
  for (const t of T.tokens(text.slice(0, 200000))) tf.set(t, (tf.get(t) || 0) + 1);
  lib.index.set(id, tf);
}
export async function ensureIndex() {
  if (lib.index && lib.index.size >= [...lib.docs.values()].filter((d) => d.state === "completed" || d.state === "review").length) return;
  if (!lib.index) lib.index = new Map();
  for (const d of lib.docs.values()) {
    if (lib.index.has(d.id) || (d.state !== "completed" && d.state !== "review")) continue;
    indexText(d.id, await getText(d.id));
    await tick();
  }
}
const TYPE_WORDS = { notes: ["Lecture Notes", "Notes"], note: ["Lecture Notes", "Notes"], lecture: ["Lecture Notes"], lectures: ["Lecture Notes"], book: ["Book"], books: ["Book"], manual: ["Manual / Guide"], manuals: ["Manual / Guide"], guide: ["Manual / Guide"], guides: ["Manual / Guide"], paper: ["Research Paper"], papers: ["Research Paper"], research: ["Research Paper"], report: ["Report"], reports: ["Report"], form: ["Form"], forms: ["Form"], letter: ["Letter"], letters: ["Letter"], presentation: ["Presentation"], presentations: ["Presentation"], slides: ["Presentation"], invoice: ["Invoice / Receipt"], invoices: ["Invoice / Receipt"], receipt: ["Invoice / Receipt"], resume: ["Resume / CV"], cv: ["Resume / CV"], assignment: ["Assignment"], assignments: ["Assignment"], exam: ["Exam / Quiz"], exams: ["Exam / Quiz"] };
const FORMAT_WORDS = { pdf: "pdf", pdfs: "pdf", txt: "txt", text: "txt", markdown: "md", md: "md", html: "html", docx: "docx", word: "docx", pptx: "pptx", powerpoint: "pptx", xlsx: "xlsx", excel: "xlsx", epub: "epub", epubs: "epub" };
const FILLER = new Set("documents document files file about containing contains related relating regarding mine that have haven't havent not yet any all show find with the and for from into university i've ive my me on of in to a an is are".split(" "));
export function parseQuery(q) {
  const f = { types: [], formats: [], status: "", terms: [], chips: [] };
  const low = " " + q.toLowerCase().replace(/[“”"]/g, " ") + " ";
  if (/\b(haven'?t|have not|not)\s+(read|opened)\b|\bunread\b|\bnot yet read\b/.test(low)) { f.status = "unread"; f.chips.push("Unread"); }
  else if (/\b(in progress|currently reading|reading now|started)\b/.test(low)) { f.status = "reading"; f.chips.push("In progress"); }
  else if (/\b(finished|completed reading|already read)\b/.test(low)) { f.status = "finished"; f.chips.push("Finished"); }
  const cleaned = low.replace(/\b(haven'?t|have not|not)\s+(read|opened)\b|\bnot yet read\b|\bin progress\b|\bcurrently reading\b|\breading now\b|\bfinished\b|\balready read\b|\bcompleted reading\b/g, " ");
  for (const w of cleaned.match(/[\p{L}\p{N}'-]+/gu) || []) {
    if (TYPE_WORDS[w]) { TYPE_WORDS[w].forEach((t) => !f.types.includes(t) && f.types.push(t)); continue; }
    if (FORMAT_WORDS[w]) { if (!f.formats.includes(FORMAT_WORDS[w])) f.formats.push(FORMAT_WORDS[w]); continue; }
    if (w === "unread" || FILLER.has(w) || w.length < 2) continue;
    f.terms.push(w);
  }
  f.types.length && f.chips.push(f.types.join(" / "));
  f.formats.length && f.chips.push(f.formats.join(", ").toUpperCase());
  return f;
}
export function search(q, extra = {}) {
  const f = parseQuery(q);
  const ds = [...lib.docs.values()].filter((d) => d.state === "completed" || d.state === "review");
  const N = Math.max(1, ds.length);
  const rows = [];
  const idf = (t) => { let n = 0; for (const tf of (lib.index || new Map()).values()) if (tf.has(t)) n++; return Math.log(1 + N / (1 + n)); };
  const termIdf = new Map(f.terms.map((t) => [t, idf(t)]));
  for (const d of ds) {
    if (f.status && statusOf(d) !== f.status) continue;
    if (f.formats.length && !f.formats.includes(d.format)) continue;
    if (f.types.length && !f.types.includes(d.type) && !(d.collections || []).some((c) => f.types.includes(c))) continue;
    if (extra.category && !(d.collections || []).includes(extra.category)) continue;
    let score = 0, matched = 0;
    const why = new Set();
    const tf = lib.index ? lib.index.get(d.id) : null;
    const hay = {
      title: (d.title + " " + d.name).toLowerCase(),
      keys: ((d.keywords || []).join(" ") + " " + (d.subjects || []).join(" ") + " " + (d.topics || []).join(" ") + " " + (d.collections || []).join(" ") + " " + (d.category || "") + " " + (d.type || "") + " " + (d.author || "")).toLowerCase(),
      sum: (d.summary || "").toLowerCase(),
    };
    for (const t of f.terms) {
      const stem = t.length > 4 ? t.replace(/(ing|ers|er|es|s)$/, "") : t;
      let s = 0;
      if (hay.title.includes(stem)) { s += 6; why.add("title"); }
      if (hay.keys.includes(stem)) { s += 4; why.add("topics"); }
      if (hay.sum.includes(stem)) { s += 1.5; }
      if (tf) {
        let c = tf.get(t) || tf.get(stem) || 0;
        if (!c && t.length >= 4) for (const [k, v] of tf) if (k.startsWith(stem)) { c += v; if (c > 20) break; }
        if (c) { s += Math.min(3, 1 + Math.log(1 + c)) * termIdf.get(t); why.add("text"); }
      }
      if (s > 0) matched++;
      score += s;
    }
    if (f.terms.length && matched < f.terms.length) continue;
    if (!f.terms.length) score = 1;
    rows.push({ doc: d, score, why: [...why] });
  }
  rows.sort((a, b) => b.score - a.score);
  return { rows, filters: f };
}
export function snippet(text, terms, len = 150) {
  const low = text.toLowerCase();
  let pos = -1;
  for (const t of terms) { const i = low.indexOf(t); if (i >= 0 && (pos < 0 || i < pos)) pos = i; }
  if (pos < 0) return "";
  const a = Math.max(0, pos - 50);
  return (a > 0 ? "\u2026" : "") + text.slice(a, a + len).replace(/\s+/g, " ").trim() + "\u2026";
}
export { detectFormat };
