// Text utilities: language detection, tokenising, keywords, summaries, similarity sketches.
const W = (s) => new Set(s.split(/\s+/).filter(Boolean));
export const STOP = {
  en: W("the of and to in a is that for it as with was on be by this are or at from an which but not have has had were been their they his her its you we our can will would there what about when who whom how all any each other some such than then them these those also into more most over only out up so no if do does did may might must should could just very one two three see use used using shall per via within between among after before under again further once here why where while both few own same too being having doing because until against during through above below off down now"),
  es: W("el la los las un una unos unas de del y o en que es por con para su sus al se lo como más pero sus le ya este esta estos estas son fue ser está han también entre sobre todo muy sin hay donde cuando porque desde hasta cada otro otra"),
  fr: W("le la les un une des de du et ou en que qui est pour dans par sur avec son sa ses au aux ce cette ces sont été être plus mais comme aussi entre tout très sans il elle ils elles nous vous ont fait peut leur leurs dont où quand parce depuis chaque autre"),
  de: W("der die das ein eine einen und oder in zu von mit für auf ist sind war wird werden wurde nicht auch als bei nach aus dem den des im am es sich wie nur noch aber wenn dass dieser diese dieses über unter zwischen durch bis sehr kann können"),
  pt: W("o a os as um uma uns umas de do da dos das e ou em que é por com para seu sua seus suas ao se como mais mas já este esta estes estas são foi ser está também entre sobre todo muito sem há onde quando porque desde até cada outro outra"),
  it: W("il lo la i gli le un una uno di del della dei delle e o in che è per con su suo sua suoi sue al si come più ma già questo questa questi queste sono fu essere anche tra sopra tutto molto senza dove quando perché da fino ogni altro altra"),
};
const ALL_STOP = new Set([...Object.values(STOP)].flatMap((s) => [...s]));
const SCRIPTS = [
  ["Arabic", /[\u0600-\u06FF]/g], ["Devanagari", /[\u0900-\u097F]/g], ["Chinese/Japanese", /[\u3040-\u30FF\u4E00-\u9FFF]/g],
  ["Korean", /[\uAC00-\uD7AF]/g], ["Cyrillic", /[\u0400-\u04FF]/g], ["Hebrew", /[\u0590-\u05FF]/g], ["Greek", /[\u0370-\u03FF]/g], ["Thai", /[\u0E00-\u0E7F]/g],
];
const LANG_NAMES = { en: "English", es: "Spanish", fr: "French", de: "German", pt: "Portuguese", it: "Italian" };

export function detectLanguage(text) {
  const sample = String(text || "").slice(0, 20000);
  const letters = (sample.match(/\p{L}/gu) || []).length;
  if (letters < 30) return { code: "und", name: "Unknown", confidence: 0 };
  for (const [name, re] of SCRIPTS) {
    const n = (sample.match(re) || []).length;
    if (n / letters > 0.3) return { code: name.slice(0, 2).toLowerCase(), name, confidence: Math.min(1, n / letters) };
  }
  const words = sample.toLowerCase().match(/\p{L}+/gu) || [];
  if (words.length < 15) return { code: "und", name: "Unknown", confidence: 0 };
  let best = null;
  for (const [code, set] of Object.entries(STOP)) {
    let hit = 0;
    for (const w of words) if (set.has(w)) hit++;
    const r = hit / words.length;
    if (!best || r > best.r) best = { code, r };
  }
  if (!best || best.r < 0.05) return { code: "und", name: "Unknown", confidence: best ? best.r : 0 };
  return { code: best.code, name: LANG_NAMES[best.code], confidence: Math.min(1, best.r * 4) };
}
export function tokens(text, { keepStop = false } = {}) {
  const out = (String(text).toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'\u2019-]*/gu) || []);
  return keepStop ? out : out.filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !ALL_STOP.has(w));
}
export function termWeights(text, limit = 80) {
  const sentencesArr = String(text).slice(0, 400000).split(/(?<=[.!?\n])\s+/);
  const tf = new Map();
  let total = 0;
  for (const s of sentencesArr) {
    const raw = s.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'\u2019-]*/gu) || [];
    let prev = null;
    for (const w of raw) {
      const ok = w.length >= 3 && !/^\d+$/.test(w) && !ALL_STOP.has(w);
      if (!ok) { prev = null; continue; }
      tf.set(w, (tf.get(w) || 0) + 1);
      total++;
      if (prev) { const bi = prev + " " + w; tf.set(bi, (tf.get(bi) || 0) + 1.4); }
      prev = w;
    }
  }
  if (!total) return [];
  const entries = [...tf.entries()].filter(([t, c]) => c >= (t.includes(" ") ? 2.8 : 2) || total < 60);
  entries.sort((a, b) => b[1] - a[1]);
  const top = entries.slice(0, limit);
  const max = top.length ? top[0][1] : 1;
  return top.map(([t, c]) => [t, c / max]);
}
export function topKeywords(weights, n = 12) {
  const out = [];
  const used = new Set();
  for (const [t] of weights) {
    if (!t.includes(" ")) continue;
    out.push(t);
    t.split(" ").forEach((p) => used.add(p));
    if (out.length >= Math.ceil(n / 2)) break;
  }
  for (const [t] of weights) {
    if (t.includes(" ") || used.has(t)) continue;
    out.push(t);
    if (out.length >= n) break;
  }
  return out;
}
export function sentences(text) {
  return String(text).replace(/\s+/g, " ").split(/(?<=[.!?])\s+(?=[A-Z0-9\u201C"(])/).map((s) => s.trim()).filter((s) => s.length > 25 && s.length < 400);
}
export function summarize(text, weights, maxSentences = 3) {
  const body = String(text).slice(0, 30000);
  const sents = sentences(body).filter((s) => !/^(page \d+|figure \d+|table \d+)/i.test(s) && (s.match(/\p{L}/gu) || []).length / s.length > 0.6);
  if (!sents.length) return String(text).replace(/\s+/g, " ").trim().slice(0, 280);
  const wmap = new Map(weights);
  const scored = sents.slice(0, 120).map((s, i) => {
    const toks = tokens(s);
    let sc = 0;
    for (const t of toks) sc += wmap.get(t) || 0;
    for (let k = 0; k < toks.length - 1; k++) sc += (wmap.get(toks[k] + " " + toks[k + 1]) || 0) * 1.5;
    return { s, i, score: sc / Math.sqrt(Math.max(8, toks.length)) + (i < 6 ? 0.25 : 0) };
  });
  scored.sort((a, b) => b.score - a.score);
  const pick = scored.slice(0, maxSentences).sort((a, b) => a.i - b.i).map((x) => x.s);
  let out = pick.join(" ");
  if (out.length > 520) out = out.slice(0, 517).replace(/\s+\S*$/, "") + "\u2026";
  return out;
}
export function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (const [, w] of a) na += w * w;
  for (const [, w] of b) nb += w * w;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  for (const [t, w] of small) { const o = big.get(t); if (o) dot += w * o; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
function fnv(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
export function sketch(text, k = 128) {
  const w = tokens(text, { keepStop: true }).slice(0, 60000);
  if (w.length < 8) return [];
  const hashes = new Set();
  for (let i = 0; i + 5 <= w.length; i++) hashes.add(fnv(w[i] + " " + w[i + 1] + " " + w[i + 2] + " " + w[i + 3] + " " + w[i + 4]));
  return [...hashes].sort((a, b) => a - b).slice(0, k);
}
// Both sketches are sorted and have no repeats, so one merge pass is enough. This runs for every
// pair of documents, so it must not allocate.
export function jaccardSketch(a, b) {
  if (!a.length || !b.length) return 0;
  const k = Math.min(128, Math.max(a.length, b.length));
  let i = 0, j = 0, seen = 0, both = 0;
  while (seen < k && (i < a.length || j < b.length)) {
    if (j >= b.length || a[i] < b[j]) i++;
    else if (i >= a.length || b[j] < a[i]) j++;
    else { both++; i++; j++; }
    seen++;
  }
  return seen ? both / seen : 0;
}
export function normTitle(t) { return String(t || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(); }
export const titleWords = (t) => new Set(normTitle(t).split(" ").filter(Boolean));
export function wordSetSim(x, y) {
  if (!x.size || !y.size) return 0;
  let n = 0;
  for (const t of x) if (y.has(t)) n++;
  return n / (x.size + y.size - n);
}
export const titleSim = (a, b) => wordSetSim(titleWords(a), titleWords(b));
export function cleanFilename(name) {
  let n = String(name || "").replace(/\.[a-z0-9]{1,5}$/i, "");
  n = n.replace(/[_.]+/g, " ").replace(/\s*-\s*/g, " - ");
  n = n.replace(/\b(19|20)\d{2}[-_ ]?\d{2}[-_ ]?\d{2}\b/g, "").replace(/\b\d{6,}\b/g, "").replace(/\s{2,}/g, " ").trim();
  return n ? n.replace(/\b([a-z])/g, (m) => m.toUpperCase()) : String(name || "Untitled");
}
export const isGenericName = (name) => /^(scan|img|image|doc|document|file|untitled|new|download|export|print|capture|photo|pdf|page|copy|cam|screenshot)[\s_\-.]*[\d_\- ]*$/i.test(String(name || "").replace(/\.[a-z0-9]{1,5}$/i, "").trim()) || /^[\d_\-\s.]+$/.test(String(name || "").replace(/\.[a-z0-9]{1,5}$/i, ""));
