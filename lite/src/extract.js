// Format detection + text / metadata extraction. PDF via pdf.js; DOCX and EPUB via JSZip (both loaded on demand).
let pdfP = null;
export function loadPdfJs() {
  if (!pdfP) {
    pdfP = (async () => {
      const lib = await import("pdfjs-dist/legacy/build/pdf.mjs");
      // Run pdf.js on the main thread: no real Worker is spawned and workerSrc is never
      // fetched (the WebView can't fetch a chunk at runtime, and chrome70 has no module
      // workers). pdf.js uses globalThis.pdfjsWorker.WorkerMessageHandler when it's set.
      const { WorkerMessageHandler } = await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs");
      globalThis.pdfjsWorker = { WorkerMessageHandler };
      return lib;
    })();
  }
  return pdfP;
}
const tick = () => new Promise((r) => setTimeout(r, 0));
export const SUPPORTED = ["pdf", "txt", "md", "markdown", "html", "htm", "docx", "pptx", "xlsx", "epub", "csv", "log", "json", "xml", "rtf"];
export function detectFormat(name, bytes) {
  const ext = (String(name).split(".").pop() || "").toLowerCase();
  const b = bytes || new Uint8Array();
  const s = (n) => String.fromCharCode(...b.slice(0, n));
  if (s(5) === "%PDF-") return "pdf";
  if (s(2) === "PK") return ext === "epub" ? "epub" : ext === "docx" ? "docx" : ext === "pptx" ? "pptx" : ext === "xlsx" ? "xlsx" : "zip";
  return SUPPORTED.includes(ext) ? (ext === "markdown" ? "md" : ext === "htm" ? "html" : ext) : "unknown";
}
const parsePdfDate = (d) => {
  const m = /D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(d || "");
  if (!m) return null;
  const t = Date.UTC(+m[1], (+m[2] || 1) - 1, +m[3] || 1, +m[4] || 0, +m[5] || 0, +m[6] || 0);
  return isFinite(t) ? t : null;
};
function decodeText(buf) {
  let s = new TextDecoder("utf-8", { fatal: false }).decode(buf);
  if ((s.match(/\uFFFD/g) || []).length > s.length * 0.01) s = new TextDecoder("windows-1252").decode(buf);
  return s.replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "");
}
const pagesFor = (chars) => Math.max(1, Math.ceil(chars / 3000));

async function extractPdf(buf, progress) {
  const lib = await loadPdfJs();
  const pdf = await lib.getDocument({ data: new Uint8Array(buf.slice(0)), isEvalSupported: false, useSystemFonts: false }).promise;
  let meta = {};
  try {
    const m = await pdf.getMetadata();
    const i = m.info || {};
    meta = { title: i.Title, author: i.Author, created: parsePdfDate(i.CreationDate), modified: parsePdfDate(i.ModDate), producer: i.Producer, subject: i.Subject, keywords: i.Keywords };
  } catch (e) { /* no metadata */ }
  const n = pdf.numPages, limit = Math.min(n, 150);
  const pageTexts = [];
  const headings = [];
  let chars = 0;
  for (let p = 1; p <= limit; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    const rows = new Map();
    for (const it of tc.items) {
      if (!it.str || !it.str.trim()) continue;
      const y = Math.round(it.transform[5] / 3);
      const size = it.height || Math.hypot(it.transform[0], it.transform[1]) || 10;
      const row = rows.get(y) || { y: it.transform[5], parts: [], size: 0 };
      row.parts.push({ x: it.transform[4], s: it.str });
      row.size = Math.max(row.size, size);
      rows.set(y, row);
    }
    const lines = [...rows.values()].sort((a, b) => b.y - a.y).map((r) => ({ text: r.parts.sort((a, b) => a.x - b.x).map((x) => x.s).join(" ").replace(/\s+/g, " ").trim(), size: r.size }));
    if (p <= 2 && lines.length) {
      const sizes = lines.map((l) => l.size).sort((a, b) => a - b);
      const med = sizes[Math.floor(sizes.length / 2)] || 10;
      lines.slice(0, 14).forEach((l) => { if (l.text.length > 3 && l.size >= med * 1.18) headings.push({ text: l.text, size: l.size, page: p }); });
    }
    const t = lines.map((l) => l.text).join("\n");
    pageTexts.push(t);
    chars += t.length;
    page.cleanup();
    if (p % 4 === 0) { progress && progress(p / limit); await tick(); }
  }
  const info = { pages: n, chars, charsPerPage: chars / Math.max(1, limit) };
  const text = pageTexts.join("\n\n").slice(0, 600000);
  try { pdf.destroy(); } catch (e) { /* ignore */ }
  return { text, pages: n, meta, headings, scanned: info.charsPerPage < 25, info };
}
function extractHtml(buf) {
  const html = decodeText(buf);
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script,style,noscript").forEach((n) => n.remove());
  doc.querySelectorAll("br").forEach((n) => n.replaceWith("\n"));
  doc.querySelectorAll("h1,h2,h3,h4,h5,h6,p,div,li,tr,section,article,blockquote,pre").forEach((n) => n.append("\n\n"));
  const headings = [...doc.querySelectorAll("h1,h2,h3")].slice(0, 40).map((h) => ({ text: h.textContent.trim(), size: 30 - Number(h.tagName[1]) * 4 })).filter((h) => h.text);
  const text = (doc.body ? doc.body.textContent : "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const au = doc.querySelector('meta[name="author"]');
  return { text, meta: { title: (doc.title || "").trim(), author: au ? au.content : "" }, headings, pages: pagesFor(text.length) };
}
function extractPlain(buf, format) {
  let text = decodeText(buf);
  if (format === "rtf") text = text.replace(/\\par[d]?/g, "\n").replace(/\{\\[^{}]*\}/g, "").replace(/\\[a-z]+-?\d* ?/gi, "").replace(/[{}]/g, "");
  const headings = [];
  if (format === "md") text.split("\n").forEach((l) => { const m = /^(#{1,3})\s+(.+)/.exec(l); if (m) headings.push({ text: m[2].trim(), size: 30 - m[1].length * 4 }); });
  else if (!/^(xml|json|log|csv)$/.test(format)) {
    const first = text.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 3);
    if (first[0] && first[0].length < 120) headings.push({ text: first[0], size: 20 });
  }
  return { text, meta: {}, headings, pages: pagesFor(text.length) };
}
async function extractDocx(buf) {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(buf);
  const xml = await zip.file("word/document.xml").async("string");
  const headings = [];
  const paras = xml.split("</w:p>").map((p) => {
    const t = (p.match(/<w:t[^>]*>([^<]*)<\/w:t>/g) || []).map((x) => x.replace(/<[^>]+>/g, "")).join("");
    if (/w:pStyle w:val="(Heading|Title)/i.test(p) && t.trim()) headings.push({ text: t.trim(), size: 24 });
    return t;
  }).filter((t) => t.trim());
  const core = zip.file("docProps/core.xml") ? await zip.file("docProps/core.xml").async("string") : "";
  const g = (tag) => { const m = new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`).exec(core); return m ? m[1] : ""; };
  const text = paras.join("\n\n").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'");
  const cd = Date.parse(g("dcterms:created")), md = Date.parse(g("dcterms:modified"));
  return { text, meta: { title: g("dc:title"), author: g("dc:creator"), created: isFinite(cd) ? cd : null, modified: isFinite(md) ? md : null }, headings, pages: pagesFor(text.length) };
}
// PowerPoint: the text and pictures of each slide, in presentation order (not the slide layout).
export async function readPptx(buf) {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(buf);
  const parse = async (path) => { const f = zip.file(path); return f ? new DOMParser().parseFromString(await f.async("string"), "application/xml") : null; };
  const all = (node, name) => (node ? [...node.getElementsByTagNameNS("*", name)] : []);
  const relAttr = (el, name) => el.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", name);
  const resolve = (base, target) => {
    const parts = (target.startsWith("/") ? target.slice(1) : base + target).split("/"), out = [];
    for (const p of parts) { if (p === "..") out.pop(); else if (p && p !== ".") out.push(p); }
    return out.join("/");
  };
  const rels = async (path) => {
    const m = new Map();
    for (const r of all(await parse(path), "Relationship")) if (r.getAttribute("TargetMode") !== "External") m.set(r.getAttribute("Id"), r.getAttribute("Target"));
    return m;
  };
  const pres = await parse("ppt/presentation.xml");
  if (!pres) throw new Error("This PowerPoint file has no readable slides");
  const presRels = await rels("ppt/_rels/presentation.xml.rels");
  const slides = [];
  for (const id of all(pres, "sldId")) {
    const target = presRels.get(relAttr(id, "id"));
    if (!target) continue;
    const path = resolve("ppt/", target);
    const doc = await parse(path);
    if (!doc) continue;
    const slideRels = await rels(path.replace(/([^/]+)$/, "_rels/$1.rels"));
    const dir = path.slice(0, path.lastIndexOf("/") + 1);
    let title = "";
    const lines = [];
    const textOf = (p) => all(p, "t").map((t) => t.textContent).join("").trim();
    const titleShape = all(doc, "sp").find((sp) => all(sp, "ph").some((ph) => /^(title|ctrTitle)$/.test(ph.getAttribute("type") || "")));
    if (titleShape) title = all(titleShape, "p").map(textOf).filter(Boolean).join(" ");
    for (const p of all(doc, "p")) {
      if (titleShape && titleShape.contains(p)) continue;
      const t = textOf(p);
      if (t) lines.push(t);
    }
    const images = all(doc, "blip").map((b) => slideRels.get(relAttr(b, "embed"))).filter(Boolean).map((t) => resolve(dir, t));
    slides.push({ title, lines, images });
    if (slides.length % 5 === 0) await tick();
  }
  return { zip, slides, core: await parse("docProps/core.xml") };
}
async function extractPptx(buf) {
  const { slides, core } = await readPptx(buf);
  const g = (name) => { const e = core && core.getElementsByTagNameNS("*", name)[0]; return e ? e.textContent : ""; };
  const text = slides.map((s) => [s.title, ...s.lines].filter(Boolean).join("\n")).join("\n\n");
  const headings = slides.filter((s) => s.title).slice(0, 40).map((s) => ({ text: s.title, size: 24 }));
  return { text, meta: { title: g("title"), author: g("creator") }, headings, pages: Math.max(1, slides.length) };
}
// Excel: each sheet as rows of the values Excel last saved (formulas are not recalculated).
const XLSX_MAX_ROWS = 2000, XLSX_MAX_COLS = 100;
function excelDate(serial, date1904) {
  const ms = Math.round((serial + (date1904 ? 1462 : 0) - 25569) * 86400000);
  if (!isFinite(ms) || Math.abs(ms) > 8.6e15) return String(serial);
  const iso = new Date(ms).toISOString();
  if (serial >= 0 && serial < 1 && !date1904) return iso.slice(11, 16);
  return Number.isInteger(serial) ? iso.slice(0, 10) : iso.slice(0, 10) + " " + iso.slice(11, 16);
}
// which kind of number a cell style shows: "date", "percent" or neither
function numberKind(id, code) {
  if (code != null) {
    const bare = code.replace(/"[^"]*"|\\.|\[[^\]]*\]|_.|\*./g, "");
    if (bare.includes("%")) return "percent";
    return /[ymdhs]/i.test(bare) && !/general/i.test(bare) ? "date" : "";
  }
  if (id === 9 || id === 10) return "percent";
  return (id >= 14 && id <= 22) || (id >= 45 && id <= 47) ? "date" : "";
}
const columnIndex = (ref) => { let n = 0; for (const ch of /^[A-Z]*/.exec(ref)[0]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
export async function readXlsx(buf) {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(buf);
  const parse = async (path) => { const f = zip.file(path); return f ? new DOMParser().parseFromString(await f.async("string"), "application/xml") : null; };
  const all = (node, name) => (node ? [...node.getElementsByTagNameNS("*", name)] : []);
  const book = await parse("xl/workbook.xml");
  if (!book) throw new Error("This Excel file has no readable sheets");
  const rels = new Map(all(await parse("xl/_rels/workbook.xml.rels"), "Relationship").map((r) => [r.getAttribute("Id"), r.getAttribute("Target")]));
  // rich text is split into runs; phonetic guides (rPh) are not part of the cell's text
  const richText = (node) => all(node, "t").filter((t) => t.parentNode.localName !== "rPh").map((t) => t.textContent).join("");
  const shared = all(await parse("xl/sharedStrings.xml"), "si").map(richText);
  const styles = await parse("xl/styles.xml");
  const codes = new Map(all(styles, "numFmt").map((f) => [+f.getAttribute("numFmtId"), f.getAttribute("formatCode")]));
  const xfList = all(styles, "cellXfs")[0];
  const kinds = all(xfList, "xf").map((x) => { const id = +x.getAttribute("numFmtId"); return numberKind(id, codes.has(id) ? codes.get(id) : null); });
  const pr = all(book, "workbookPr")[0];
  const date1904 = !!pr && /^(1|true)$/.test(pr.getAttribute("date1904") || "");
  const sheets = [];
  for (const s of all(book, "sheet")) {
    if (/hidden/i.test(s.getAttribute("state") || "")) continue;
    const target = rels.get(s.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id"));
    if (!target) continue;
    const doc = await parse(target.startsWith("/") ? target.slice(1) : "xl/" + target);
    if (!doc) continue;
    const rows = [];
    let cut = false;
    for (const row of all(doc, "row")) {
      if (rows.length >= XLSX_MAX_ROWS) { cut = true; break; }
      const cells = [];
      let next = 0;
      for (const c of all(row, "c")) {
        const ref = c.getAttribute("r");
        const col = ref ? columnIndex(ref) : next;
        next = col + 1;
        if (col >= XLSX_MAX_COLS) { cut = true; continue; }
        const type = c.getAttribute("t") || "n";
        const v = all(c, "v")[0];
        let value = v ? v.textContent : "";
        if (type === "s") value = shared[+value] || "";
        else if (type === "inlineStr") value = richText(c);
        else if (type === "b" && v) value = value === "1" ? "TRUE" : "FALSE";
        else if (type === "n" && value !== "" && isFinite(+value)) {
          const kind = kinds[+(c.getAttribute("s") || 0)];
          if (kind === "date") value = excelDate(+value, date1904);
          else if (kind === "percent") value = String(+(+value * 100).toFixed(2)) + "%";
          else value = String(+(+value).toPrecision(12)); // hides rounding noise such as 0.30000000000000004
        }
        if (value !== "") cells[col] = value;
      }
      if (cells.length) rows.push(Array.from(cells, (x) => x || ""));
    }
    sheets.push({ name: s.getAttribute("name") || `Sheet ${sheets.length + 1}`, rows, cut });
    await tick();
  }
  return { sheets, core: await parse("docProps/core.xml") };
}
async function extractXlsx(buf) {
  const { sheets, core } = await readXlsx(buf);
  const g = (name) => { const e = core && core.getElementsByTagNameNS("*", name)[0]; return e ? e.textContent : ""; };
  const text = sheets.map((s) => [s.name, ...s.rows.map((r) => r.filter(Boolean).join("  "))].join("\n")).join("\n\n").slice(0, 600000);
  return { text, meta: { title: g("title"), author: g("creator") }, headings: [], pages: Math.max(1, sheets.length) };
}
async function extractEpub(buf) {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(buf);
  const container = await zip.file("META-INF/container.xml").async("string");
  const opfPath = (/full-path="([^"]+)"/.exec(container) || [])[1];
  const opf = await zip.file(opfPath).async("string");
  const base = opfPath.includes("/") ? opfPath.replace(/[^/]+$/, "") : "";
  const manifest = {};
  for (const m of opf.matchAll(/<item\s+[^>]*>/g)) {
    const id = /id="([^"]+)"/.exec(m[0]), href = /href="([^"]+)"/.exec(m[0]);
    if (id && href) manifest[id[1]] = href[1];
  }
  const spine = [...opf.matchAll(/<itemref\s+[^>]*idref="([^"]+)"/g)].map((m) => manifest[m[1]]).filter(Boolean);
  const parts = [], headings = [];
  for (const href of spine.slice(0, 80)) {
    const f = zip.file(decodeURIComponent(base + href));
    if (!f) continue;
    const html = await f.async("string");
    const doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll("script,style").forEach((n) => n.remove());
    doc.querySelectorAll("h1,h2").forEach((h) => { const t = h.textContent.trim(); if (t) headings.push({ text: t, size: 24 }); });
    doc.querySelectorAll("br").forEach((n) => n.replaceWith("\n"));
    doc.querySelectorAll("h1,h2,h3,h4,h5,h6,p,div,li,tr,section,article,blockquote,pre").forEach((n) => n.append("\n\n")); // keep headings and paragraphs apart
    parts.push((doc.body ? doc.body.textContent : "").replace(/\s+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim());
    await tick();
  }
  const dc = (tag) => { const m = new RegExp(`<dc:${tag}[^>]*>([^<]*)</dc:${tag}>`).exec(opf); return m ? m[1] : ""; };
  const text = parts.join("\n\n");
  return { text, meta: { title: dc("title"), author: dc("creator") }, headings, pages: Math.max(spine.length, pagesFor(text.length)) };
}
export async function extractDocument(blob, name, progress) {
  const buf = await blob.arrayBuffer();
  const format = detectFormat(name, new Uint8Array(buf.slice(0, 8)));
  let r;
  if (format === "pdf") r = await extractPdf(buf, progress);
  else if (format === "html") r = extractHtml(buf);
  else if (format === "docx") r = await extractDocx(buf);
  else if (format === "pptx") r = await extractPptx(buf);
  else if (format === "xlsx") r = await extractXlsx(buf);
  else if (format === "epub") r = await extractEpub(buf);
  else if (["txt", "md", "csv", "log", "json", "xml", "rtf"].includes(format)) r = extractPlain(buf, format);
  else throw new Error("This file type isn't supported yet");
  r.format = format;
  r.hashSource = buf;
  r.info = r.info || { pages: r.pages, chars: r.text.length, charsPerPage: r.text.length / Math.max(1, r.pages) };
  r.info.format = format;
  r.info.chars = r.text.length;
  r.info.pages = r.pages;
  return r;
}
