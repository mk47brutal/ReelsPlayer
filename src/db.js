// Local persistence (IndexedDB). Falls back to memory if the browser blocks storage.
const NAME = "reelplay-docs", VER = 1;
const STORES = ["docs", "blobs", "texts", "marks", "kv"];
let dbp = null;
const mem = Object.fromEntries(STORES.map((s) => [s, new Map()]));
let useMem = false;
function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    try {
      const rq = indexedDB.open(NAME, VER);
      rq.onupgradeneeded = () => {
        const db = rq.result;
        db.createObjectStore("docs", { keyPath: "id" });
        db.createObjectStore("blobs");
        db.createObjectStore("texts");
        const m = db.createObjectStore("marks", { keyPath: "id" });
        m.createIndex("docId", "docId");
        db.createObjectStore("kv");
      };
      rq.onsuccess = () => {
        // Ask the browser to keep this storage when the phone runs low on space. Without it, the
        // WebView may clear the whole Documents library to free room. Harmless if refused.
        try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) { /* not supported */ }
        res(rq.result);
      };
      rq.onerror = () => rej(rq.error);
    } catch (e) { rej(e); }
  }).catch((e) => { useMem = true; console.warn("IndexedDB unavailable, using memory:", e); return null; });
  return dbp;
}
async function req(store, mode, make) {
  const db = await open();
  if (!db) return null;
  return new Promise((res, rej) => {
    const tx = db.transaction(store, mode);
    const r = make(tx.objectStore(store));
    tx.oncomplete = () => res(r ? r.result : undefined);
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error);
  });
}
export async function dbAll(store) { const r = await req(store, "readonly", (s) => s.getAll()); return useMem ? [...mem[store].values()] : r || []; }
export async function dbGet(store, key) { const r = await req(store, "readonly", (s) => s.get(key)); return useMem ? mem[store].get(key) : r; }
export async function dbPut(store, value, key) {
  if (useMem || !(await open())) { mem[store].set(key !== undefined ? key : value.id, value); return; }
  await req(store, "readwrite", (s) => (key !== undefined ? s.put(value, key) : s.put(value)));
}
export async function dbDel(store, key) {
  if (useMem || !(await open())) { mem[store].delete(key); return; }
  await req(store, "readwrite", (s) => s.delete(key));
}
export async function dbByDoc(docId) {
  if (useMem || !(await open())) return [...mem.marks.values()].filter((m) => m.docId === docId);
  const r = await req("marks", "readonly", (s) => s.index("docId").getAll(docId));
  return r || [];
}
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : "id" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
export const kvGet = async (k, d) => { const v = await dbGet("kv", k); return v === undefined ? d : v; };
export const kvSet = (k, v) => dbPut("kv", v, k);
