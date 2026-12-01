// Formatted document reader.
//
// Turns Word, EPUB, Markdown, web pages, CSV and text files into real, formatted pages
// (headings, bold / italic, lists, tables, images) and wraps them in a reading interface:
// themes, text size and font, contents list, search inside the document, progress slider,
// tap-to-hide controls and pinch-to-zoom text.
//
// Everything is built with DOM calls (never innerHTML from a file), scripts and remote images
// are never loaded, and nothing leaves the phone.

export const RICH_FORMATS = new Set(["xlsx", "pptx", "docx", "epub", "html", "md", "txt", "csv", "json", "xml", "log", "rtf"]);

import { readPptx, readXlsx } from "./extract.js";
const tick = () => new Promise((r) => setTimeout(r, 0));
const mk = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

function decode(buf) {
  let s = new TextDecoder("utf-8", { fatal: false }).decode(buf);
  if ((s.match(/�/g) || []).length > s.length * 0.01) s = new TextDecoder("windows-1252").decode(buf);
  return s.replace(/\r\n?/g, "\n").replace(/^﻿/, "");
}
const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", bmp: "image/bmp" };
const mimeOf = (p) => MIME[(String(p).split(".").pop() || "").toLowerCase()] || "";
const safeHref = (h) => /^(https?:|mailto:|tel:)/i.test(String(h || "").trim());

/* ====================================================================== */
/*  Word (.docx)                                                          */
/* ====================================================================== */
const kids = (el, name) => { const o = []; if (el) for (const c of el.children) if (c.localName === name) o.push(c); return o; };
const kid = (el, name) => { if (el) for (const c of el.children) if (c.localName === name) return c; return null; };
const wattr = (el, name) => {
  if (!el) return null;
  const v = el.getAttributeNS("http://schemas.openxmlformats.org/wordprocessingml/2006/main", name);
  return v != null ? v : el.getAttribute("w:" + name);
};
const rattr = (el, name) => {
  if (!el) return null;
  const v = el.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", name);
  return v != null ? v : el.getAttribute("r:" + name);
};
const onoff = (e) => { if (!e) return undefined; const v = wattr(e, "val"); return !(v === "0" || v === "false" || v === "off"); };

function readRpr(r) {
  const o = {};
  if (!r) return o;
  let e;
  if ((e = kid(r, "b"))) o.b = onoff(e);
  if ((e = kid(r, "i"))) o.i = onoff(e);
  if ((e = kid(r, "strike"))) o.strike = onoff(e);
  if ((e = kid(r, "caps"))) o.caps = onoff(e);
  if ((e = kid(r, "smallCaps"))) o.sc = onoff(e);
  if ((e = kid(r, "u"))) { const v = wattr(e, "val"); o.u = !!v && v !== "none"; }
  if ((e = kid(r, "color"))) { const v = wattr(e, "val"); if (v && /^[0-9a-f]{6}$/i.test(v)) o.color = v; }
  if ((e = kid(r, "sz"))) { const v = parseInt(wattr(e, "val"), 10); if (v) o.sz = v; }
  if ((e = kid(r, "highlight"))) o.hl = wattr(e, "val");
  if ((e = kid(r, "vertAlign"))) o.va = wattr(e, "val");
  return o;
}
function parseStyles(x) {
  const map = new Map();
  let baseSz = 22;
  if (x) {
    const dd = x.getElementsByTagNameNS("*", "rPrDefault")[0];
    const ddr = dd && readRpr(kid(dd, "rPr"));
    if (ddr && ddr.sz) baseSz = ddr.sz;
    for (const s of x.getElementsByTagNameNS("*", "style")) {
      const id = wattr(s, "styleId");
      if (!id) continue;
      map.set(id, {
        name: (wattr(kid(s, "name"), "val") || "").toLowerCase(),
        based: wattr(kid(s, "basedOn"), "val"),
        rpr: readRpr(kid(s, "rPr")),
        ppr: kid(s, "pPr"),
      });
    }
    const normal = map.get("Normal");
    if (normal && normal.rpr.sz) baseSz = normal.rpr.sz;
  }
  return { map, baseSz };
}
function styleRpr(st, id, d = 0) {
  const s = st.map.get(id);
  if (!s || d > 6) return {};
  return { ...(s.based ? styleRpr(st, s.based, d + 1) : {}), ...s.rpr };
}
function headingLevel(st, id, d = 0) {
  const s = st.map.get(id);
  if (!s || d > 6) return 0;
  const m = /^heading\s*(\d)/.exec(s.name);
  if (m) return +m[1];
  if (s.name === "title") return 1;
  if (s.name === "subtitle") return -1;
  return s.based ? headingLevel(st, s.based, d + 1) : 0;
}
function styleNumPr(st, id, d = 0) {
  const s = st.map.get(id);
  if (!s || d > 6) return null;
  const np = s.ppr && kid(s.ppr, "numPr");
  if (np) return np;
  return s.based ? styleNumPr(st, s.based, d + 1) : null;
}
function parseNumbering(x) {
  const abs = new Map(), nums = new Map();
  if (!x) return { abs, nums };
  for (const a of x.getElementsByTagNameNS("*", "abstractNum")) {
    const id = wattr(a, "abstractNumId");
    const lv = {};
    for (const l of kids(a, "lvl")) {
      const il = parseInt(wattr(l, "ilvl"), 10) || 0;
      lv[il] = { fmt: wattr(kid(l, "numFmt"), "val") || "decimal", text: wattr(kid(l, "lvlText"), "val") || "", start: parseInt(wattr(kid(l, "start"), "val"), 10) };
    }
    abs.set(id, lv);
  }
  for (const n of x.getElementsByTagNameNS("*", "num")) nums.set(wattr(n, "numId"), wattr(kid(n, "abstractNumId"), "val"));
  return { abs, nums };
}
const roman = (n) => { const t = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]]; let s = ""; for (const [v, r] of t) while (n >= v) { s += r; n -= v; } return s; };
const alpha = (n) => { let s = ""; while (n > 0) { n--; s = String.fromCharCode(97 + (n % 26)) + s; n = Math.floor(n / 26); } return s; };
function fmtNum(n, fmt) {
  switch (fmt) {
    case "lowerLetter": return alpha(n);
    case "upperLetter": return alpha(n).toUpperCase();
    case "lowerRoman": return roman(n);
    case "upperRoman": return roman(n).toUpperCase();
    case "decimalZero": return (n < 10 ? "0" : "") + n;
    default: return String(n);
  }
}
const BULLETS = ["•", "◦", "▪"];
function listMarker(c, numId, il) {
  const absId = c.numb.nums.get(numId);
  const lv = (c.numb.abs.get(absId) || {})[il] || {};
  const cnt = c.counters.get(numId) || [];
  c.counters.set(numId, cnt);
  if (lv.fmt === "bullet" || lv.fmt === "none" && !lv.text) { cnt[il] = 0; cnt.length = il + 1; return BULLETS[il % 3]; }
  cnt[il] = cnt[il] == null ? (Number.isFinite(lv.start) ? lv.start : 1) : cnt[il] + 1;
  cnt.length = il + 1;
  const levels = c.numb.abs.get(absId) || {};
  let text = lv.text || `%${il + 1}.`;
  text = text.replace(/%(\d)/g, (m, d) => { const k = +d - 1; const f = (levels[k] || {}).fmt; return fmtNum(cnt[k] == null ? 1 : cnt[k], f); });
  return text;
}
const HL = { yellow: "#fff176", green: "#a5f3a5", cyan: "#9ff0f7", magenta: "#f5a3f0", blue: "#a9c4ff", red: "#ff9b9b", darkYellow: "#d9c24a", lightGray: "#d8d8d8", darkGray: "#9a9a9a" };

function styledSpan(rpr, baseSz) {
  const s = document.createElement("span");
  const st = s.style;
  if (rpr.b) st.fontWeight = "700";
  if (rpr.i) st.fontStyle = "italic";
  const dec = [];
  if (rpr.u) dec.push("underline");
  if (rpr.strike) dec.push("line-through");
  if (dec.length) st.textDecoration = dec.join(" ");
  if (rpr.caps) st.textTransform = "uppercase";
  if (rpr.sc) st.fontVariant = "small-caps";
  if (rpr.va === "superscript") { st.verticalAlign = "super"; st.fontSize = "75%"; }
  else if (rpr.va === "subscript") { st.verticalAlign = "sub"; st.fontSize = "75%"; }
  else if (rpr.sz) {
    const r = rpr.sz / baseSz;
    if (Math.abs(r - 1) > 0.14) st.fontSize = Math.min(3, Math.max(0.6, r)).toFixed(2) + "em";
  }
  if (rpr.hl && HL[rpr.hl]) { st.background = HL[rpr.hl]; st.color = "#1a1a1a"; }
  else if (rpr.color) s.dataset.rc = rpr.color;
  return (s.getAttribute("style") || s.dataset.rc) ? s : null;
}

async function docxImage(n, c) {
  let blip = null;
  const walk = (e) => { if (blip) return; if (e.localName === "blip") { blip = e; return; } for (const ch of e.children) walk(ch); };
  walk(n);
  let rid = blip && rattr(blip, "embed");
  if (!rid) { const im = n.getElementsByTagNameNS("*", "imagedata")[0]; rid = im && rattr(im, "id"); }
  const rel = rid && c.rels.get(rid);
  if (!rel || rel.mode === "External") return null;
  const path = "word/" + rel.target.replace(/^\/?(word\/)?/, "");
  const f = c.zip.file(path) || c.zip.file(rel.target.replace(/^\//, ""));
  const type = mimeOf(path);
  if (!f || !type) return null;
  const blob = new Blob([await f.async("uint8array")], { type });
  const url = URL.createObjectURL(blob);
  c.urls.push(url);
  const img = document.createElement("img");
  img.src = url;
  img.alt = "";
  img.loading = "lazy";
  const ext = n.getElementsByTagNameNS("*", "extent")[0];
  const cx = ext && parseInt(ext.getAttribute("cx"), 10);
  if (cx) img.style.width = Math.round(cx / 9525) + "px";
  img.onerror = () => img.remove();
  return img;
}

async function docxRun(r, parent, base, c) {
  const rpr = { ...base, ...styleRpr(c.styles, wattr(kid(kid(r, "rPr"), "rStyle"), "val")), ...readRpr(kid(r, "rPr")) };
  let host = parent;
  const sp = styledSpan(rpr, c.styles.baseSz);
  if (sp) { parent.appendChild(sp); host = sp; }
  let buf = "";
  const flush = () => { if (buf) { host.appendChild(document.createTextNode(buf)); buf = ""; } };
  for (const n of r.children) {
    switch (n.localName) {
      case "t": buf += n.textContent; break;
      case "tab": buf += " "; break;
      case "noBreakHyphen": buf += "‑"; break;
      case "br": case "cr":
        flush();
        if (wattr(n, "type") === "page") host.appendChild(mk("span", "pb")); else host.appendChild(document.createElement("br"));
        break;
      case "drawing": case "pict": case "object": {
        flush();
        const img = await docxImage(n, c);
        if (img) host.appendChild(img);
        break;
      }
      case "AlternateContent": {
        flush();
        const img = await docxImage(n, c);
        if (img) host.appendChild(img);
        break;
      }
      default: break;
    }
  }
  flush();
}

async function docxInline(el, parent, base, c) {
  for (const n of el.children) {
    switch (n.localName) {
      case "r": await docxRun(n, parent, base, c); break;
      case "hyperlink": {
        const a = document.createElement("a");
        const rid = rattr(n, "id");
        const rel = rid && c.rels.get(rid);
        if (rel && rel.mode === "External" && safeHref(rel.target)) a.setAttribute("href", rel.target);
        else if (wattr(n, "anchor")) a.dataset.anchor = wattr(n, "anchor");
        await docxInline(n, a, base, c);
        parent.appendChild(a);
        break;
      }
      case "bookmarkStart": {
        const nm = wattr(n, "name");
        if (nm && !nm.startsWith("_GoBack")) { const s = mk("span"); s.id = "bm-" + nm; parent.appendChild(s); }
        break;
      }
      case "sdt": { const sc = kid(n, "sdtContent"); if (sc) await docxInline(sc, parent, base, c); break; }
      case "sdtContent": case "fldSimple": case "smartTag": case "ins": case "moveTo":
        await docxInline(n, parent, base, c); break;
      default: break; // del, moveFrom, proofErr, ...
    }
  }
}

async function docxPara(p, parent, c) {
  const ppr = kid(p, "pPr");
  const sid = ppr && wattr(kid(ppr, "pStyle"), "val");
  let lvl = sid ? headingLevel(c.styles, sid) : 0;
  const ol = ppr && kid(ppr, "outlineLvl");
  if (!lvl && ol) { const v = parseInt(wattr(ol, "val"), 10); if (v >= 0 && v < 6) lvl = v + 1; }
  let numPr = ppr && kid(ppr, "numPr");
  if (!numPr && sid) numPr = styleNumPr(c.styles, sid);
  let marker = null, il = 0;
  if (numPr) {
    const nid = wattr(kid(numPr, "numId"), "val");
    il = parseInt(wattr(kid(numPr, "ilvl"), "val") || "0", 10) || 0;
    if (nid && nid !== "0" && c.numb.nums.has(nid)) marker = listMarker(c, nid, il);
  }
  const el = document.createElement(lvl > 0 ? "h" + Math.min(lvl, 6) : "p");
  const sname = sid && c.styles.map.get(sid) ? c.styles.map.get(sid).name : "";
  if (lvl === 1 && sname === "title") el.className = "ttl";
  if (lvl === -1) el.className = "sub";
  const jc = ppr && wattr(kid(ppr, "jc"), "val");
  if (jc === "center") el.style.textAlign = "center";
  else if (jc === "right" || jc === "end") el.style.textAlign = "right";
  if (marker) {
    el.classList.add("li");
    el.style.marginLeft = (il * 1.5) + "em";
    el.appendChild(mk("span", "mk", marker));
  } else if (ppr && !lvl) {
    const ind = kid(ppr, "ind");
    const left = ind && parseInt(wattr(ind, "left") || wattr(ind, "start"), 10);
    if (left > 200) el.style.marginLeft = Math.min(12, left / 240).toFixed(2) + "em";
  }
  let base = sid ? styleRpr(c.styles, sid) : {};
  if (lvl) { base = { ...base }; delete base.sz; delete base.b; delete base.color; }
  await docxInline(p, el, base, c);
  const empty = !el.textContent.trim() && !el.querySelector("img,.pb");
  if (empty) {
    if (c.lastEmpty || marker) return;
    el.classList.add("empty");
    c.lastEmpty = true;
  } else c.lastEmpty = false;
  if (el.querySelector("img") && !el.textContent.trim()) el.classList.add("figure");
  parent.appendChild(el);
  if (++c.n % 120 === 0) await tick();
}

async function docxTable(t, parent, c) {
  const wrap = mk("div", "tblwrap");
  const table = mk("table", "tbl");
  const open = [];
  let first = true;
  for (const tr of kids(t, "tr")) {
    const trEl = document.createElement("tr");
    let col = 0;
    for (const tc of kids(tr, "tc")) {
      const tcPr = kid(tc, "tcPr");
      const gs = parseInt(wattr(kid(tcPr, "gridSpan"), "val") || "1", 10) || 1;
      const vm = kid(tcPr, "vMerge");
      const vv = vm && wattr(vm, "val");
      if (vm && vv !== "restart") {
        const o = open[col];
        if (o) o.rowSpan = (o.rowSpan || 1) + 1;
        col += gs;
        continue;
      }
      const td = document.createElement(first ? "th" : "td");
      if (gs > 1) td.colSpan = gs;
      await docxBlocks(tc, td, c);
      if (vm) open[col] = td;
      trEl.appendChild(td);
      col += gs;
    }
    first = false;
    table.appendChild(trEl);
  }
  wrap.appendChild(table);
  parent.appendChild(wrap);
  c.lastEmpty = false;
}

async function docxBlocks(el, parent, c) {
  for (const n of el.children) {
    if (n.localName === "p") await docxPara(n, parent, c);
    else if (n.localName === "tbl") await docxTable(n, parent, c);
    else if (n.localName === "sdt") { const sc = kid(n, "sdtContent"); if (sc) await docxBlocks(sc, parent, c); }
  }
}

async function buildDocx(buf, out) {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(buf);
  const read = async (p) => { const f = zip.file(p); return f ? f.async("string") : null; };
  const parse = (x) => (x ? new DOMParser().parseFromString(x, "application/xml") : null);
  const body = parse(await read("word/document.xml"));
  const bodyEl = body && body.getElementsByTagNameNS("*", "body")[0];
  if (!bodyEl) throw new Error("This Word file has no readable body");
  const rels = new Map();
  const relsXml = parse(await read("word/_rels/document.xml.rels"));
  if (relsXml) for (const r of relsXml.getElementsByTagNameNS("*", "Relationship")) rels.set(r.getAttribute("Id"), { target: r.getAttribute("Target") || "", mode: r.getAttribute("TargetMode") });
  const c = {
    zip, rels, urls: out.urls, n: 0, lastEmpty: false, counters: new Map(),
    styles: parseStyles(parse(await read("word/styles.xml"))),
    numb: parseNumbering(parse(await read("word/numbering.xml"))),
  };
  await docxBlocks(bodyEl, out.root, c);
  const core = parse(await read("docProps/core.xml"));
  const t = core && core.getElementsByTagNameNS("*", "title")[0];
  out.title = t && t.textContent.trim();
}

/* ====================================================================== */
/*  Markdown, HTML / EPUB (sanitised), text, CSV                          */
/* ====================================================================== */
function mdInline(s, parent) {
  const re = /(`[^`]+`)|(!?\[[^\]]*\]\([^)\s]+(?:\s+"[^"]*")?\))|(\*\*[^*]+\*\*|__[^_]+__)|(~~[^~]+~~)|(\*[^*\s][^*]*\*|(?<![A-Za-z0-9])_[^_\s][^_]*_(?![A-Za-z0-9]))|(https?:\/\/[^\s<)]+)/g;
  let last = 0, m;
  while ((m = re.exec(s))) {
    if (m.index > last) parent.appendChild(document.createTextNode(s.slice(last, m.index)));
    const t = m[0];
    if (m[1]) parent.appendChild(mk("code", "", t.slice(1, -1)));
    else if (m[2]) {
      const mm = /^(!?)\[([^\]]*)\]\(([^)\s]+)/.exec(t);
      if (mm[1]) parent.appendChild(mk("em", "alt", mm[2] ? `[image: ${mm[2]}]` : ""));
      else { const a = mk("a"); if (safeHref(mm[3])) a.setAttribute("href", mm[3]); mdInline(mm[2], a); parent.appendChild(a); }
    } else if (m[3]) { const e = mk("strong"); mdInline(t.slice(2, -2), e); parent.appendChild(e); }
    else if (m[4]) { const e = mk("del"); mdInline(t.slice(2, -2), e); parent.appendChild(e); }
    else if (m[5]) { const e = mk("em"); mdInline(t.slice(1, -1), e); parent.appendChild(e); }
    else if (m[6]) { const a = mk("a", "", t); a.setAttribute("href", t); parent.appendChild(a); }
    last = m.index + t.length;
  }
  if (last < s.length) parent.appendChild(document.createTextNode(s.slice(last)));
}
function mdBlocks(lines, parent) {
  const n = lines.length;
  let i = 0;
  const isBlockStart = (l) => /^(#{1,6})\s/.test(l) || /^\s*(```|~~~)/.test(l) || /^\s*>/.test(l) || /^\s*([-*+]|\d+[.)])\s+/.test(l) || /^\s*([-*_])(\s*\1){2,}\s*$/.test(l);
  const cells = (l) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((x) => x.trim());
  while (i < n) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m;
    if ((m = /^\s*(```|~~~)/.exec(line))) {
      const fence = m[1];
      const buf = [];
      i++;
      while (i < n && !lines[i].trim().startsWith(fence)) buf.push(lines[i++]);
      i++;
      const pre = mk("pre");
      pre.appendChild(mk("code", "", buf.join("\n")));
      parent.appendChild(pre);
      continue;
    }
    if ((m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line))) {
      const h = mk("h" + m[1].length);
      mdInline(m[2], h);
      parent.appendChild(h);
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { parent.appendChild(mk("hr")); i++; continue; }
    if (/^\s*>/.test(line)) {
      const buf = [];
      while (i < n && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ""));
      const bq = mk("blockquote");
      mdBlocks(buf, bq);
      parent.appendChild(bq);
      continue;
    }
    if (line.includes("|") && i + 1 < n && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const wrap = mk("div", "tblwrap");
      const table = mk("table", "tbl");
      const head = cells(line);
      const tr = mk("tr");
      head.forEach((h) => { const th = mk("th"); mdInline(h, th); tr.appendChild(th); });
      table.appendChild(tr);
      i += 2;
      while (i < n && lines[i].includes("|") && lines[i].trim()) {
        const r = mk("tr");
        cells(lines[i++]).forEach((x) => { const td = mk("td"); mdInline(x, td); r.appendChild(td); });
        table.appendChild(r);
      }
      wrap.appendChild(table);
      parent.appendChild(wrap);
      continue;
    }
    if ((m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line))) {
      const stack = []; // {indent, el}
      while (i < n && (m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]))) {
        const indent = m[1].replace(/\t/g, "    ").length;
        const ordered = /\d/.test(m[2]);
        while (stack.length && indent < stack[stack.length - 1].indent) stack.pop();
        let top = stack[stack.length - 1];
        if (top && indent === top.indent && top.el.tagName !== (ordered ? "OL" : "UL")) { stack.pop(); top = stack[stack.length - 1]; if (!top || indent > top.indent) top = null; }
        if (!top || indent > top.indent) {
          const list = mk(ordered ? "ol" : "ul");
          if (top && top.li) top.li.appendChild(list); else parent.appendChild(list);
          top = { indent, el: list, li: null };
          stack.push(top);
        }
        const li = mk("li");
        const task = /^\[( |x|X)\]\s+/.exec(m[3]);
        if (task) { li.className = "task"; li.appendChild(mk("span", "box", task[1] === " " ? "☐ " : "☑ ")); }
        mdInline(task ? m[3].slice(task[0].length) : m[3], li);
        top.el.appendChild(li);
        top.li = li;
        i++;
        while (i < n && lines[i].trim() && !/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]) && /^\s{2,}\S/.test(lines[i])) { li.appendChild(document.createTextNode(" " + lines[i++].trim())); }
        if (i < n && !lines[i].trim() && i + 1 < n && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i + 1])) i++;
      }
      continue;
    }
    const buf = [line.trim()];
    i++;
    while (i < n && lines[i].trim() && !isBlockStart(lines[i])) buf.push(lines[i++].trim());
    const p = mk("p");
    mdInline(buf.join(" "), p);
    parent.appendChild(p);
  }
}

const KEEP = new Set("p div section article main header footer aside figure figcaption h1 h2 h3 h4 h5 h6 ul ol li blockquote pre code em strong b i u s del ins sub sup br hr a img table thead tbody tfoot tr td th caption dl dt dd small mark cite q abbr span center nav".split(" "));
const MAP = { center: "div", nav: "div", main: "div", article: "div", section: "div", header: "div", footer: "div", aside: "div", figure: "figure", b: "strong", i: "em" };
const DROP = new Set("script style iframe object embed form input button select textarea link meta head title noscript audio video canvas math template".split(" "));

function cleanInto(src, dest, o) {
  for (const n of src.childNodes) {
    if (n.nodeType === 3) { dest.appendChild(document.createTextNode(n.nodeValue)); continue; }
    if (n.nodeType !== 1) continue;
    const t = n.localName.toLowerCase();
    if (DROP.has(t)) continue;
    if (t === "img" || t === "image") {
      const href = n.getAttribute("src") || n.getAttribute("xlink:href") || n.getAttribute("href") || "";
      const alt = n.getAttribute("alt") || "";
      if (/^data:image\//i.test(href)) { const im = mk("img"); im.src = href; im.alt = alt; dest.appendChild(im); }
      else if (o.resolveImg && href && !/^[a-z]+:/i.test(href)) {
        const p = o.resolveImg(href);
        if (p) { const im = mk("img"); im.dataset.zip = p; im.alt = alt; dest.appendChild(im); }
      } else if (alt) dest.appendChild(mk("em", "alt", `[image: ${alt}]`));
      continue;
    }
    if (!KEEP.has(t)) { cleanInto(n, dest, o); continue; }
    const out = document.createElement(MAP[t] || t);
    const id = n.getAttribute("id");
    if (id && o.prefix != null) out.id = o.prefix + id;
    if (t === "a") {
      const href = (n.getAttribute("href") || "").trim();
      if (href.startsWith("#")) { if (o.prefix != null) out.setAttribute("href", "#" + o.prefix + href.slice(1)); }
      else if (safeHref(href)) out.setAttribute("href", href);
      else if (o.mapHref) { const h = o.mapHref(href); if (h) out.setAttribute("href", h); }
    }
    if (t === "td" || t === "th") {
      const cs = parseInt(n.getAttribute("colspan"), 10), rs = parseInt(n.getAttribute("rowspan"), 10);
      if (cs > 1 && cs < 50) out.colSpan = cs;
      if (rs > 1 && rs < 200) out.rowSpan = rs;
    }
    if (t === "center") out.style.textAlign = "center";
    cleanInto(n, out, o);
    dest.appendChild(out);
  }
}

function buildHtml(text, out) {
  const doc = new DOMParser().parseFromString(text, "text/html");
  out.title = (doc.title || "").trim();
  cleanInto(doc.body, out.root, { prefix: "u-" });
}

const posix = (p) => { const o = []; for (const s of p.split("/")) { if (s === "..") o.pop(); else if (s && s !== ".") o.push(s); } return o.join("/"); };
async function buildEpub(buf, out) {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(buf);
  const read = async (p) => { const f = zip.file(p); return f ? f.async("string") : null; };
  const parseX = (x) => new DOMParser().parseFromString(x, "application/xml");
  const cont = await read("META-INF/container.xml");
  const rf = cont && parseX(cont).getElementsByTagNameNS("*", "rootfile")[0];
  if (!rf) throw new Error("This EPUB has no readable contents");
  const opfPath = rf.getAttribute("full-path");
  const opf = parseX(await read(opfPath));
  const base = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
  const man = new Map();
  for (const it of opf.getElementsByTagNameNS("*", "item")) man.set(it.getAttribute("id"), it.getAttribute("href"));
  const spine = [...opf.getElementsByTagNameNS("*", "itemref")].map((r) => r.getAttribute("idref")).filter((id) => man.has(id));
  const t = opf.getElementsByTagNameNS("*", "title")[0];
  out.title = t && t.textContent.trim();
  const paths = spine.map((id) => posix(base + decodeURIComponent(man.get(id).split("#")[0])));
  for (let k = 0; k < paths.length; k++) {
    const xml = await read(paths[k]);
    if (!xml) continue;
    let doc = new DOMParser().parseFromString(xml, "application/xhtml+xml");
    if (doc.getElementsByTagName("parsererror").length) doc = new DOMParser().parseFromString(xml, "text/html");
    const bodyEl = doc.body || doc.getElementsByTagName("body")[0];
    if (!bodyEl) continue;
    const dir = paths[k].includes("/") ? paths[k].slice(0, paths[k].lastIndexOf("/") + 1) : "";
    const sec = mk("section", "ep-ch");
    sec.id = "ch" + k;
    cleanInto(bodyEl, sec, {
      prefix: "c" + k + "-",
      resolveImg: (h) => posix(dir + decodeURIComponent(h.split("#")[0])),
      mapHref: (h) => {
        const [file, frag] = h.split("#");
        const idx = paths.indexOf(posix(dir + decodeURIComponent(file)));
        return idx < 0 ? null : frag ? `#c${idx}-${frag}` : `#ch${idx}`;
      },
    });
    if (sec.textContent.trim() || sec.querySelector("img")) out.root.appendChild(sec);
    if (k % 3 === 2) await tick();
  }
  const imgs = [...out.root.querySelectorAll("img[data-zip]")].slice(0, 400);
  for (const im of imgs) {
    const f = zip.file(im.dataset.zip);
    const type = mimeOf(im.dataset.zip);
    if (!f || !type) { im.remove(); continue; }
    const url = URL.createObjectURL(new Blob([await f.async("uint8array")], { type }));
    out.urls.push(url);
    im.src = url;
    im.loading = "lazy";
    im.onerror = () => im.remove();
  }
  out.root.querySelectorAll("img[data-zip]:not([src])").forEach((im) => im.remove());
}

async function buildPptx(buf, out) {
  const { zip, slides } = await readPptx(buf);
  let pictures = 0;
  for (let i = 0; i < slides.length; i++) {
    const s = slides[i];
    const sec = mk("section", "ep-ch");
    sec.appendChild(mk("h2", "", s.title ? `${i + 1}. ${s.title}` : `Slide ${i + 1}`));
    for (const line of s.lines) sec.appendChild(mk("p", "keep", line));
    for (const path of s.images) {
      const f = zip.file(path), type = mimeOf(path);
      if (!f || !type || pictures >= 400) continue;
      const url = URL.createObjectURL(new Blob([await f.async("uint8array")], { type }));
      out.urls.push(url);
      const im = mk("img");
      im.src = url;
      im.loading = "lazy";
      im.onerror = () => im.remove();
      sec.appendChild(im);
      pictures++;
    }
    out.root.appendChild(sec);
  }
}

// XML as an indented outline. The file's own tabs and spacing are replaced by small even steps, and
// long lines wrap under their own indent, so nothing runs off the side of the screen.
function buildXml(text, out) {
  if (text.length > 600000) return false; // very large files are shown as they are (still wrapped)
  const parts = text.match(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<!DOCTYPE[^>\[]*(\[[\s\S]*?\])?\s*>|<(?:"[^"]*"|'[^']*'|[^'">])*>|[^<]+|</g);
  if (!parts) return false;
  const box = mk("div", "xml");
  let depth = 0, lines = 0;
  const line = (level, items) => {
    const row = mk("div", "xl");
    row.style.setProperty("--d", String(Math.min(level, 8)));
    items.forEach(([s, isTag]) => row.appendChild(mk("span", isTag ? "xt" : "", s)));
    box.appendChild(row);
    lines++;
  };
  const isOpen = (s) => /^<[^!?\/]/.test(s) && !/\/>$/.test(s);
  for (let i = 0; i < parts.length; i++) {
    const s = parts[i].trim();
    if (!s) continue;
    if (lines > 12000) return false;
    if (/^<\//.test(s)) { depth = Math.max(0, depth - 1); line(depth, [[s, true]]); continue; }
    if (isOpen(s)) {
      // keep short "<name>value</name>" and "<name></name>" together on one line
      const a = (parts[i + 1] || "").trim(), b = (parts[i + 2] || "").trim();
      if (/^<\//.test(a)) { line(depth, [[s, true], [a, true]]); i += 1; continue; }
      if (a && a[0] !== "<" && /^<\//.test(b)) { line(depth, [[s, true], [a, false], [b, true]]); i += 2; continue; }
      line(depth, [[s, true]]);
      depth++;
      continue;
    }
    line(depth, [[s, s[0] === "<" && !s.startsWith("<![CDATA[")]]);
  }
  out.root.appendChild(box);
  return true;
}

// A spreadsheet-style table: each column is as wide as its content (up to a limit, then it wraps)
// and the table scrolls sideways instead of squeezing or stretching the columns.
function sheetTable(rows) {
  const wrap = mk("div", "tblwrap sheet"), table = mk("table", "tbl");
  const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
  rows.forEach((r, ri) => {
    const tr = mk("tr");
    for (let i = 0; i < width; i++) {
      const cell = mk(ri ? "td" : "th");
      cell.appendChild(mk("div", "cv", r[i] || ""));
      tr.appendChild(cell);
    }
    table.appendChild(tr);
  });
  wrap.appendChild(table);
  return wrap;
}

async function buildXlsx(buf, out) {
  const { sheets } = await readXlsx(buf);
  for (const s of sheets) {
    const sec = mk("section", "ep-ch");
    sec.appendChild(mk("h2", "", s.name));
    if (s.rows.length) sec.appendChild(sheetTable(s.rows));
    else sec.appendChild(mk("p", "note", "This sheet is empty."));
    if (s.cut) sec.appendChild(mk("p", "note", "Large sheet: showing up to 2000 rows and 100 columns."));
    out.root.appendChild(sec);
    await tick();
  }
}

function buildText(text, out, kind) {
  if (kind === "json") { try { text = JSON.stringify(JSON.parse(text), null, 2); } catch (e) { /* show as is */ } }
  if (kind === "xml" && buildXml(text, out)) return;
  if (kind === "json" || kind === "xml" || kind === "log") { const pre = mk("pre", "raw"); pre.textContent = text; out.root.appendChild(pre); return; }
  if (kind === "csv") {
    const rows = [];
    let row = [], cur = "", q = false;
    for (let i = 0; i < text.length && rows.length < 2001; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === "," || ch === ";" || ch === "\t") { row.push(cur); cur = ""; }
      else if (ch === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; }
      else cur += ch;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    out.root.appendChild(sheetTable(rows.slice(0, 2000)));
    if (rows.length > 2000) out.root.appendChild(mk("p", "note", "Showing the first 2000 rows."));
    return;
  }
  // plain text: blank lines separate paragraphs; hard-wrapped prose is joined into flowing paragraphs
  for (const block of text.split(/\n{2,}/)) {
    const ls = block.split("\n").filter((l) => l.trim());
    if (!ls.length) continue;
    const avg = ls.reduce((a, l) => a + l.length, 0) / ls.length;
    const prose = ls.length >= 3 && avg > 50 && avg < 100 && !ls.some((l) => /^\s|^([-*•]|\d+[.)])\s/.test(l));
    const p = mk("p", prose ? "" : "keep");
    p.textContent = prose ? ls.map((l) => l.trim()).join(" ") : block.replace(/^\n+|\n+$/g, "");
    out.root.appendChild(p);
  }
}

async function buildContent(d, L) {
  const out = { root: mk("div", "rr-doc"), urls: [], title: "" };
  const blob = await L.getBlob(d.id);
  const f = d.format;
  try {
    if (f === "xlsx") await buildXlsx(await blob.arrayBuffer(), out);
    else if (f === "pptx") await buildPptx(await blob.arrayBuffer(), out);
    else if (f === "docx") await buildDocx(await blob.arrayBuffer(), out);
    else if (f === "epub") await buildEpub(await blob.arrayBuffer(), out);
    else if (f === "html") buildHtml(decode(await blob.arrayBuffer()), out);
    else if (f === "md") mdBlocks(decode(await blob.arrayBuffer()).split("\n"), out.root);
    else if (f === "rtf") buildText((await L.getText(d.id)) || "", out, "txt");
    else buildText(decode(await blob.arrayBuffer()), out, f);
  } catch (e) {
    out.urls.forEach((u) => URL.revokeObjectURL(u));
    throw e;
  }
  if (!out.root.textContent.trim() && !out.root.querySelector("img")) {
    const t = (await L.getText(d.id)) || "";
    if (t.trim()) buildText(t, out, "txt");
    else throw new Error("No readable text was found in this file");
  }
  return out;
}

/* ====================================================================== */
/*  Reader interface                                                      */
/* ====================================================================== */
const DEFAULTS = { theme: "dusk", size: 17, font: "sans", lh: 1.6, margin: "normal", justify: false, awake: true, flow: "scroll" };
const KEY = "reelplay.reader";
// "look: 2" marks settings saved since the plain redesign. Older ones had the serif font saved
// automatically, so they move to the new default once; choosing Serif afterwards is kept.
function loadSettings() {
  try {
    const s = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
    if (s.look !== 2) { s.font = DEFAULTS.font; s.look = 2; }
    return s;
  } catch (e) { return { ...DEFAULTS, look: 2 }; }
}
function saveSettings(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* ignore */ } }

const THEMES = [
  { id: "paper", name: "Paper", bg: "#fbf8f2", fg: "#2a2520" },
  { id: "sepia", name: "Sepia", bg: "#f0e2c4", fg: "#3b2d1b" },
  { id: "dusk", name: "Dark", bg: "#121212", fg: "#e0e0e0" },
  { id: "black", name: "Black", bg: "#000000", fg: "#c9c4bb" },
];
const FONTS = {
  serif: 'ui-serif,"Iowan Old Style","Palatino Linotype",Palatino,Georgia,"Noto Serif",serif',
  sans: 'system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif',
  mono: 'ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace',
};
const PADS = { narrow: 12, normal: 22, wide: 40 };
// formats that read well as turned pages (sheets, slides and raw data stay scrolling)
const PAGED_FORMATS = new Set(["docx", "epub", "md", "txt", "html", "rtf"]);
export const readerSettings = () => loadSettings();
export const saveReaderSetting = (k, val) => { const s = loadSettings(); s[k] = val; saveSettings(s); };
// Keep the screen on while a document is open (Android app only; does nothing elsewhere).
export function keepAwake(on) {
  try { if (window.ReelNative && window.ReelNative.keepScreenOn) window.ReelNative.keepScreenOn(!!on); } catch (e) { /* ignore */ }
}

export const ICO = {
  list: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h10" /></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l5 5" /></svg>',
  mark: '<svg viewBox="0 0 24 24"><path d="M7 4h10v16l-5-4-5 4z" /></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6" /></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6" /></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg>',
};

const RR_CSS = `
.rr{--bg:#121212;--fg:#e0e0e0;--mut:#9aa0a6;--link:#8ab4f8;--rule:rgba(255,255,255,.12);--mark:rgba(138,180,248,.35);--cur:#8ab4f8;--chrome:#1e1e1e;--cfg:#e8eaed;--btn:rgba(255,255,255,.07);
  position:absolute;inset:0;background:var(--bg);color:var(--fg);overflow:hidden;-webkit-tap-highlight-color:transparent}
.rr.t-paper{--bg:#fbf8f2;--fg:#2a2520;--mut:#7a7066;--link:#b4491f;--rule:rgba(40,30,20,.16);--mark:rgba(255,205,60,.55);--cur:#ff8a3d;--chrome:rgba(255,251,242,.95);--cfg:#2a2520;--btn:rgba(40,30,20,.07)}
.rr.t-sepia{--bg:#f0e2c4;--fg:#3b2d1b;--mut:#7d6a4f;--link:#9a4a1c;--rule:rgba(59,45,27,.18);--mark:rgba(255,190,50,.55);--cur:#ff8a3d;--chrome:rgba(246,235,211,.95);--cfg:#3b2d1b;--btn:rgba(59,45,27,.08)}
.rr.t-black{--bg:#000;--fg:#c9c4bb;--mut:#827b72;--link:#e6a94f;--rule:rgba(255,255,255,.15);--chrome:rgba(14,14,14,.95);--cfg:#e8e2d8}
.rr-scroll{position:absolute;inset:0;overflow:auto;-webkit-overflow-scrolling:touch;touch-action:pan-x pan-y;scroll-behavior:auto}
.rr-page{max-width:var(--w,720px);margin:0 auto;padding:70px var(--pad,22px) 120px;font-family:var(--ff);font-size:var(--fs,18px);line-height:var(--lh,1.7);color:var(--fg);word-wrap:break-word;overflow-wrap:anywhere;hyphens:auto;-webkit-hyphens:auto}
.rr.j .rr-page p{text-align:justify}
.rr-page h1,.rr-page h2,.rr-page h3,.rr-page h4,.rr-page h5,.rr-page h6{line-height:1.25;margin:1.5em 0 .5em;font-weight:700;letter-spacing:-.01em}
.rr-page h1{font-size:1.75em;margin-top:.8em}.rr-page h2{font-size:1.4em}.rr-page h3{font-size:1.2em}.rr-page h4,.rr-page h5,.rr-page h6{font-size:1.05em}
.rr-page .ttl{font-size:2.1em;text-align:center;margin:.4em 0 .3em}
.rr-page .sub{color:var(--mut);font-style:italic;text-align:center;margin:0 0 1.4em;font-size:1.1em;font-weight:400}
.rr-page p{margin:0 0 .85em}.rr-page p.empty{margin:0;height:.7em}.rr-page p.keep{white-space:pre-wrap}
.rr-page p.li{padding-left:1.5em;text-indent:-1.5em;margin-bottom:.35em}
.rr-page .mk{display:inline-block;width:1.5em;text-indent:0;color:var(--mut)}
.rr-page ul,.rr-page ol{margin:0 0 .9em;padding-left:1.5em}.rr-page li{margin:.2em 0}
.rr-page li.task{list-style:none;margin-left:-1.3em}.rr-page li.task .box{color:var(--mut)}
.rr-page a:not([href]){color:inherit;text-decoration:none}
.rr-page a{color:var(--link);text-decoration:underline;text-underline-offset:2px;text-decoration-thickness:1px}
.rr-page blockquote{margin:1em 0;padding:.1em 0 .1em 1em;border-left:3px solid var(--rule);color:var(--mut)}
.rr-page hr{border:0;border-top:1px solid var(--rule);margin:1.6em 0}
.rr-page .pb{display:block;border-top:1px dashed var(--rule);margin:1.4em 0}
.rr-page code{font-family:${FONTS.mono};font-size:.88em;background:var(--btn);padding:.1em .35em;border-radius:5px}
.rr-page pre{background:var(--btn);padding:12px 14px;border-radius:10px;overflow:auto;font-size:.85em;line-height:1.5;margin:1em 0}
.rr-page pre code{background:none;padding:0}
.rr-page pre.raw{white-space:pre-wrap;overflow-wrap:anywhere;hyphens:none;-webkit-hyphens:none;tab-size:2;font-family:${FONTS.mono}}
.rr-page .xml{font-family:${FONTS.mono};font-size:.74em;line-height:1.55;text-align:left;hyphens:none;-webkit-hyphens:none}
.rr-page .xl{padding:1px 0 1px calc(var(--d) * 1.2em + 1.2em);text-indent:-1.2em;white-space:pre-wrap;overflow-wrap:anywhere}
.rr-page .xl .xt{color:var(--link)}
.rr-page img{max-width:100%;height:auto;display:block;margin:.8em auto;border-radius:6px}
.rr-page p.figure{text-align:center}
.rr-page .alt,.rr-page .note{color:var(--mut)}
.rr-page .tblwrap{overflow-x:auto;margin:1em 0;border:1px solid var(--rule);border-radius:10px}
.rr-page table{border-collapse:collapse;font-size:.9em;min-width:100%}
.rr-page th,.rr-page td{border:1px solid var(--rule);padding:.45em .7em;vertical-align:top;text-align:left}
.rr-page th{background:var(--btn);font-weight:700}
.rr-page td p,.rr-page th p{margin:0}
.rr-page .sheet{font-family:system-ui,-apple-system,Roboto,sans-serif;font-size:.76em;line-height:1.4;hyphens:none;-webkit-hyphens:none}
.rr-page .sheet table{min-width:0;width:max-content}
.rr-page .sheet .cv{width:max-content;max-width:15em;white-space:pre-wrap;overflow-wrap:anywhere;text-align:left}
.rr-page .ep-ch{padding-top:1.6em;margin-top:2em;border-top:1px solid var(--rule)}.rr-page .ep-ch:first-child{border-top:0;margin-top:0}
.rr-page .ep-ch p{margin:0 0 .85em}
.rr-page mark.f{background:var(--mark);color:inherit;border-radius:3px}
.rr-page mark.f.cur{background:var(--cur);color:#1a0f08}
.rr-top,.rr-find,.rr-bot{position:absolute;left:0;right:0;z-index:5;background:var(--chrome);color:var(--cfg);transition:transform .22s ease,opacity .22s ease}
.rr-top{top:0;display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid var(--rule)}
.rr-find{top:55px;display:none;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid var(--rule)}
.rr-find.on{display:flex}
.rr-find input{flex:1;min-width:0;height:38px;border-radius:12px;border:1px solid var(--rule);background:var(--btn);color:var(--cfg);padding:0 12px;font-size:15px;outline:none}
.rr-find .cnt{font-size:12px;color:var(--mut);min-width:48px;text-align:center}
.rr-bot{bottom:0;padding:8px 14px calc(env(safe-area-inset-bottom,0px) + 10px);border-top:1px solid var(--rule)}
.rr.hide .rr-top,.rr.hide .rr-find{transform:translateY(-130%);opacity:0;pointer-events:none}
.rr.hide .rr-bot{transform:translateY(110%);opacity:0;pointer-events:none}
.rr-b{flex:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;height:38px;min-width:38px;padding:0 10px;border:0;border-radius:8px;background:transparent;color:var(--cfg);font:600 15px system-ui,sans-serif;cursor:pointer}
.rr-b svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.rr-b:active{opacity:.7}.rr-sp{flex:1}
.rr-ttl{flex:1;min-width:0;font:600 14px system-ui,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;opacity:.75;padding:0 4px}
.rr-prog{display:flex;align-items:center;gap:10px;font-size:12px;color:var(--mut)}
.rr-prog input{flex:1;height:26px;margin:0;-webkit-appearance:none;appearance:none;background:transparent}
.rr-prog input::-webkit-slider-runnable-track{height:4px;border-radius:2px;background:var(--rule)}
.rr-prog input::-webkit-slider-thumb{-webkit-appearance:none;width:18px;height:18px;margin-top:-7px;border-radius:50%;background:var(--cur);border:2px solid var(--bg);box-shadow:0 1px 4px rgba(0,0,0,.4)}
.rr-prog input::-moz-range-track{height:4px;border-radius:2px;background:var(--rule)}
.rr-prog input::-moz-range-thumb{width:14px;height:14px;border-radius:50%;background:var(--cur);border:2px solid var(--bg)}
.rr-prog span{min-width:44px}.rr-prog span:last-child{text-align:right;min-width:62px}
.rr-sheet{position:absolute;inset:0;z-index:8;display:none}
.rr-sheet.on{display:block}
.rr-sheet .bd{position:absolute;inset:0;background:rgba(0,0,0,.45)}
.rr-sheet .pn{position:absolute;left:0;right:0;bottom:0;max-height:78%;overflow:auto;background:var(--bg);color:var(--fg);border-radius:24px 24px 0 0;border:1px solid var(--rule);border-bottom:0;padding:16px 18px calc(env(safe-area-inset-bottom,0px) + 22px);box-shadow:0 -20px 50px -20px rgba(0,0,0,.6)}
.rr-sheet h3{margin:0 0 14px;font:600 20px ${FONTS.serif}}
.rr-row{display:flex;align-items:center;gap:10px;margin:14px 0}
.rr-row>label{flex:none;width:76px;font-size:13px;color:var(--mut)}
.rr-seg{display:flex;flex:1;gap:6px}
.rr-seg button{flex:1;height:38px;border:1px solid var(--rule);border-radius:11px;background:transparent;color:var(--fg);font:600 14px system-ui,sans-serif}
.rr-seg button.on{background:var(--fg);color:var(--bg);border-color:var(--fg)}
.rr-sw{width:100%;height:46px;border-radius:12px;border:2px solid var(--rule);font:700 15px ${FONTS.serif};display:flex;align-items:center;justify-content:center}
.rr-sw.on{border-color:var(--cur)}
.rr-toc a{display:block;padding:11px 4px;border-bottom:1px solid var(--rule);color:var(--fg);font-size:15px;line-height:1.35;text-decoration:none}
.rr-toc a:active{background:var(--btn)}
.rr-page,.rr-page *{-webkit-user-select:text;user-select:text}
.rr-page mark.hl{background:rgba(255,213,74,.42);color:inherit;border-radius:2px}
.rr-hlbtn{position:absolute;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 84px);transform:translateX(-50%);z-index:7;display:none;height:46px;padding:0 22px;border:1px solid var(--rule);border-radius:999px;background:var(--cfg);color:var(--bg);font:700 15px system-ui,sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.35)}
.rr-hlbtn.on{display:block}
.rr-quote{margin:0 0 14px;padding-left:12px;border-left:3px solid #ffd54a;font:15px/1.5 system-ui,sans-serif;max-height:30vh;overflow:auto}
/* turned pages: the text flows into screen-wide columns */
.rr.paged .rr-scroll{overflow:hidden;touch-action:none}
.rr.paged .rr-page{max-width:none;margin:0;height:100%;box-sizing:border-box;padding-top:70px;padding-bottom:62px;column-width:var(--cw);column-gap:calc(var(--pad,22px) * 2);column-fill:auto}
.rr.paged .rr-page img{max-height:60vh;object-fit:contain;break-inside:avoid}
.rr.paged .rr-page .tblwrap,.rr.paged .rr-page pre{overflow:visible;white-space:pre-wrap}
.rr.paged .rr-page table{table-layout:fixed;width:100%;min-width:0;overflow-wrap:anywhere}
.rr.paged .rr-page h1,.rr.paged .rr-page h2,.rr.paged .rr-page h3{break-after:avoid}
.rr-empty{padding:90px 24px;text-align:center;color:var(--mut);font:15px/1.5 system-ui,sans-serif}
`;

export function injectReaderCss() { injectCss(); }
function injectCss() {
  if (document.getElementById("rrCss")) return;
  const s = document.createElement("style");
  s.id = "rrCss";
  s.textContent = RR_CSS;
  document.head.appendChild(s);
}

const lum = (hex) => {
  const c = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

export function mountRichReader({ host, doc, v, L, toast, onPlain, onBack }) {
  injectCss();
  let dead = false;
  let content = null;
  const cleanups = [];
  const stop = () => {
    dead = true;
    cleanups.forEach((f) => { try { f(); } catch (e) { /* ignore */ } });
    if (content) content.urls.forEach((u) => URL.revokeObjectURL(u));
  };
  const S = loadSettings();

  host.innerHTML = "";
  const root = mk("div", "rr");
  const scroll = mk("div", "rr-scroll");
  const page = mk("div", "rr-page");
  scroll.appendChild(page);

  const top = mk("div", "rr-top");
  const bTocBtn = mk("button", "rr-b"); bTocBtn.innerHTML = ICO.list; bTocBtn.setAttribute("aria-label", "Contents");
  const bFind = mk("button", "rr-b"); bFind.innerHTML = ICO.search; bFind.setAttribute("aria-label", "Search in document");
  const ttl = mk("div", "rr-ttl", "");
  const bMark = mk("button", "rr-b"); bMark.innerHTML = ICO.mark; bMark.setAttribute("aria-label", "Bookmark this spot");
  const bAa = mk("button", "rr-b", "Aa"); bAa.setAttribute("aria-label", "Reading settings");
  top.append(bTocBtn, bFind, ttl, bMark, bAa);
  if (onBack) {
    const bBack = mk("button", "rr-b", "\u2190"); bBack.setAttribute("aria-label", "Back");
    bBack.onclick = onBack;
    top.prepend(bBack);
  }

  const find = mk("div", "rr-find");
  const fIn = mk("input"); fIn.type = "text"; fIn.setAttribute("enterkeyhint", "search"); fIn.placeholder = "Find in document"; fIn.setAttribute("autocomplete", "off");
  const fCnt = mk("span", "cnt", "");
  const fUp = mk("button", "rr-b"); fUp.innerHTML = ICO.up; fUp.setAttribute("aria-label", "Previous match");
  const fDn = mk("button", "rr-b"); fDn.innerHTML = ICO.down; fDn.setAttribute("aria-label", "Next match");
  const fX = mk("button", "rr-b"); fX.innerHTML = ICO.close; fX.setAttribute("aria-label", "Close search");
  find.append(fIn, fCnt, fUp, fDn, fX);

  const bot = mk("div", "rr-bot");
  const prog = mk("div", "rr-prog");
  const pPct = mk("span", "", "0%");
  const slider = mk("input"); slider.type = "range"; slider.min = "0"; slider.max = "1000"; slider.value = "0"; slider.setAttribute("aria-label", "Position in document");
  const pLeft = mk("span", "", "");
  prog.append(pPct, slider, pLeft);
  bot.appendChild(prog);

  const sheet = mk("div", "rr-sheet");
  const bd = mk("div", "bd");
  const pn = mk("div", "pn");
  sheet.append(bd, pn);
  root.append(scroll, top, find, bot, sheet);
  host.appendChild(root);

  /* ---- appearance ---- */
  const canPage = PAGED_FORMATS.has(doc.format);
  const isPaged = () => canPage && S.flow === "pages";
  let pages = 1;
  const pageW = () => scroll.clientWidth || 360;
  const pageNo = () => Math.round(scroll.scrollLeft / pageW());
  const goPage = (n, smooth) => {
    const left = Math.max(0, Math.min(pages - 1, n)) * pageW();
    scroll.scrollTo({ left, behavior: smooth && document.documentElement.dataset.motion !== "off" ? "smooth" : "auto" });
  };
  const frac = () => {
    if (root.classList.contains("paged")) return pages > 1 ? Math.min(1, pageNo() / (pages - 1)) : 0;
    const m = scroll.scrollHeight - scroll.clientHeight; return m > 0 ? scroll.scrollTop / m : 0;
  };
  const setFrac = (f) => {
    if (root.classList.contains("paged")) { goPage(Math.round(Math.max(0, f) * (pages - 1)), false); return; }
    const m = scroll.scrollHeight - scroll.clientHeight; scroll.scrollTop = Math.max(0, f) * m;
  };
  const layout = () => {
    const on = isPaged();
    root.classList.toggle("paged", on);
    page.style.width = "";
    if (!on) { scroll.scrollLeft = 0; return; }
    const w = pageW(), pad = PADS[S.margin];
    page.style.setProperty("--cw", w - pad * 2 + "px");
    page.style.width = w + "px";
    pages = Math.max(1, Math.ceil((scroll.scrollWidth - 2) / w));
    page.style.width = pages * w + "px";
    scroll.scrollTop = 0;
  };
  // bring a heading, link target or search hit into view
  const reveal = (el, block) => {
    if (!root.classList.contains("paged")) { el.scrollIntoView({ block }); return; }
    const x = el.getBoundingClientRect().left - page.getBoundingClientRect().left;
    goPage(Math.floor((x + 1) / pageW()), false);
    update();
  };
  const fixColors = () => {
    const th = THEMES.find((t) => t.id === S.theme) || THEMES[2];
    page.querySelectorAll("[data-rc]").forEach((e) => { e.style.color = contrast(e.dataset.rc, th.bg.slice(1)) >= 3.2 ? "#" + e.dataset.rc : ""; });
  };
  const applyLook = (keepPos) => {
    const f = keepPos ? frac() : null;
    root.className = "rr t-" + S.theme + (S.justify ? " j" : "") + (root.classList.contains("hide") ? " hide" : "") + (root.classList.contains("paged") ? " paged" : "");
    page.style.setProperty("--fs", S.size + "px");
    page.style.setProperty("--ff", FONTS[S.font] || FONTS.serif);
    page.style.setProperty("--lh", String(S.lh));
    page.style.setProperty("--pad", PADS[S.margin] + "px");
    fixColors();
    layout();
    if (f != null) setFrac(f);
    saveSettings(S);
  };
  applyLook(false);

  /* ---- progress ---- */
  let words = 0, saveT = 0;
  const update = () => {
    const f = frac();
    pPct.textContent = Math.round(f * 100) + "%";
    slider.value = String(Math.round(f * 1000));
    const left = Math.max(0, Math.round((words * (1 - f)) / 230));
    if (root.classList.contains("paged")) { pPct.textContent = `${pageNo() + 1} / ${pages}`; pLeft.textContent = ""; }
    else pLeft.textContent = left > 59 ? `${Math.floor(left / 60)} h ${left % 60} min left` : left > 0 ? `${left} min left` : "";
    clearTimeout(saveT);
    saveT = setTimeout(() => { if (!dead) L.setProgress(doc.id, { frac: f, page: 1, mode: "rich" }); }, 300);
  };
  scroll.addEventListener("scroll", update, { passive: true });
  let scrubbing = false;
  slider.addEventListener("input", () => { scrubbing = true; setFrac(slider.value / 1000); pPct.textContent = Math.round(slider.value / 10) + "%"; });
  slider.addEventListener("change", () => { scrubbing = false; update(); });
  cleanups.push(() => clearTimeout(saveT));

  /* ---- tap to show / hide the controls ---- */
  let down = null;
  scroll.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, t: Date.now() }; });
  scroll.addEventListener("pointerup", (e) => {
    if (!down) return;
    if (root.classList.contains("paged") && !(window.getSelection && String(window.getSelection())) && !e.target.closest("a,mark.hl")) {
      const dx = e.clientX - down.x, dy = e.clientY - down.y;
      const swipe = Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy);
      const tap = Math.hypot(dx, dy) <= 8 && Date.now() - down.t <= 450;
      const box = scroll.getBoundingClientRect(), at = (e.clientX - box.left) / box.width;
      const step = swipe ? (dx < 0 ? 1 : -1) : tap && at > 0.7 ? 1 : tap && at < 0.3 ? -1 : 0;
      if (step) { down = null; goPage(pageNo() + step, true); return; }
    }
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8 || Date.now() - down.t > 450;
    down = null;
    if (moved || e.target.closest("a,mark.hl")) return;
    const sel = window.getSelection && String(window.getSelection());
    if (sel) return;
    root.classList.toggle("hide");
  });

  /* ---- links inside the document ---- */
  page.addEventListener("click", (e) => {
    const a = e.target.closest("a");
    if (!a) return;
    e.preventDefault();
    const h = a.getAttribute("href");
    let target = null;
    if (a.dataset.anchor) target = page.querySelector(`[id="bm-${a.dataset.anchor.replace(/"/g, "")}"]`);
    else if (h && h.startsWith("#")) target = page.querySelector(`[id="${h.slice(1).replace(/"/g, "")}"]`);
    if (target) { reveal(target, "start"); return; }
    if (h && safeHref(h)) {
      try { window.open(h, "_blank", "noopener"); } catch (err) { /* ignore */ }
      toast("Link: " + h, 3200);
    }
  });

  /* ---- pinch to change the text size ---- */
  let pinch = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  scroll.addEventListener("touchstart", (e) => { if (e.touches.length === 2) pinch = { d: dist(e.touches), s: S.size, f: frac() }; }, { passive: true });
  scroll.addEventListener("touchmove", (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    const ns = Math.max(12, Math.min(34, Math.round(pinch.s * (dist(e.touches) / pinch.d))));
    if (ns !== S.size) { S.size = ns; page.style.setProperty("--fs", ns + "px"); layout(); setFrac(pinch.f); }
  }, { passive: false });
  scroll.addEventListener("touchend", () => { if (pinch) { pinch = null; saveSettings(S); } });

  /* ---- sheets ---- */
  const openSheet = (build) => { pn.innerHTML = ""; build(pn); sheet.classList.add("on"); };
  const closeSheet = () => sheet.classList.remove("on");
  bd.addEventListener("click", closeSheet);
  const seg = (label, opts, cur, set) => {
    const row = mk("div", "rr-row");
    row.appendChild(mk("label", "", label));
    const sg = mk("div", "rr-seg");
    opts.forEach(([val, txt]) => {
      const b = mk("button", val === cur ? "on" : "", txt);
      b.onclick = () => { set(val); sg.querySelectorAll("button").forEach((x) => x.classList.remove("on")); b.classList.add("on"); };
      sg.appendChild(b);
    });
    row.appendChild(sg);
    return row;
  };
  bAa.onclick = () => openSheet((p) => {
    p.appendChild(mk("h3", "", "Reading"));
    const tr = mk("div", "rr-row");
    tr.appendChild(mk("label", "", "Theme"));
    const sg = mk("div", "rr-seg");
    THEMES.forEach((t) => {
      const b = mk("button", "rr-sw" + (t.id === S.theme ? " on" : ""), "Aa");
      b.style.background = t.bg; b.style.color = t.fg; b.title = t.name; b.setAttribute("aria-label", t.name);
      b.onclick = () => { S.theme = t.id; sg.querySelectorAll("button").forEach((x) => x.classList.remove("on")); b.classList.add("on"); applyLook(false); };
      sg.appendChild(b);
    });
    tr.appendChild(sg);
    p.appendChild(tr);
    const sr = mk("div", "rr-row");
    sr.appendChild(mk("label", "", "Text size"));
    const dec = mk("button", "rr-b", "A−"), inc = mk("button", "rr-b", "A+");
    const val = mk("span", "", S.size + "");
    val.style.cssText = "flex:1;text-align:center;font-weight:600";
    const bump = (d) => { S.size = Math.max(12, Math.min(34, S.size + d)); val.textContent = S.size; applyLook(true); };
    dec.onclick = () => bump(-1); inc.onclick = () => bump(1);
    sr.append(dec, val, inc);
    p.appendChild(sr);
    p.appendChild(seg("Font", [["serif", "Serif"], ["sans", "Sans"], ["mono", "Mono"]], S.font, (x) => { S.font = x; applyLook(true); }));
    p.appendChild(seg("Spacing", [[1.45, "Tight"], [1.7, "Normal"], [2.0, "Roomy"]], S.lh, (x) => { S.lh = Number(x); applyLook(true); }));
    p.appendChild(seg("Margins", [["narrow", "Narrow"], ["normal", "Normal"], ["wide", "Wide"]], S.margin, (x) => { S.margin = x; applyLook(true); }));
    p.appendChild(seg("Align", [[false, "Left"], [true, "Justified"]], S.justify, (x) => { S.justify = x === true || x === "true"; applyLook(true); }));
    if (canPage) p.appendChild(seg("Reading", [["scroll", "Scroll"], ["pages", "Turn pages"]], S.flow, (x) => { const f = frac(); S.flow = x; layout(); setFrac(f); update(); saveSettings(S); }));
    p.appendChild(seg("Screen", [[true, "Stay on"], [false, "Normal"]], S.awake, (x) => { S.awake = x === true || x === "true"; keepAwake(S.awake); saveSettings(S); }));
    const plain = mk("button", "rr-b", "Show as plain text");
    plain.style.cssText = "width:100%;margin-top:10px";
    plain.onclick = () => { closeSheet(); onPlain(); };
    p.appendChild(plain);
  });

  let heads = [];
  bTocBtn.onclick = () => openSheet((p) => {
    p.appendChild(mk("h3", "", "Contents"));
    if (!heads.length) { p.appendChild(mk("div", "rr-empty", "This document has no headings.")); return; }
    const toc = mk("div", "rr-toc");
    heads.forEach((h) => {
      const a = mk("a", "", h.text);
      a.href = "#";
      a.style.paddingLeft = (4 + (h.level - 1) * 16) + "px";
      if (h.level === 1) a.style.fontWeight = "600";
      a.onclick = (e) => { e.preventDefault(); closeSheet(); reveal(h.el, "start"); };
      toc.appendChild(a);
    });
    p.appendChild(toc);
  });

  bMark.onclick = async () => {
    const f = frac();
    const label = `${Math.round(f * 100)}% through`;
    await L.saveMark({ docId: doc.id, kind: "bookmark", label, mode: "rich", at_pos: { frac: f } });
    toast("Bookmarked: " + label);
  };

  /* ---- search inside the document ---- */
  let hits = [], cur = -1;
  const clearHits = () => {
    page.querySelectorAll("mark.f").forEach((m) => { const t = document.createTextNode(m.textContent); m.replaceWith(t); });
    page.normalize();
    hits = []; cur = -1;
  };
  const showCur = () => {
    hits.forEach((m) => m.classList.remove("cur"));
    if (cur < 0 || !hits[cur]) { fCnt.textContent = hits.length ? "" : fIn.value ? "0" : ""; return; }
    hits[cur].classList.add("cur");
    reveal(hits[cur], "center");
    fCnt.textContent = `${cur + 1}/${hits.length}`;
  };
  const runFind = () => {
    clearHits();
    const q = fIn.value.trim();
    if (q.length < 2) { fCnt.textContent = ""; return; }
    const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) if (re.test(walker.currentNode.nodeValue)) nodes.push(walker.currentNode), (re.lastIndex = 0);
    for (const tn of nodes) {
      if (hits.length >= 600) break;
      const txt = tn.nodeValue;
      const frag = document.createDocumentFragment();
      let last = 0, m;
      re.lastIndex = 0;
      while ((m = re.exec(txt)) && hits.length < 600) {
        if (m.index > last) frag.appendChild(document.createTextNode(txt.slice(last, m.index)));
        const mark = mk("mark", "f", m[0]);
        frag.appendChild(mark);
        hits.push(mark);
        last = m.index + m[0].length;
        if (m[0].length === 0) re.lastIndex++;
      }
      if (last < txt.length) frag.appendChild(document.createTextNode(txt.slice(last)));
      tn.replaceWith(frag);
    }
    cur = hits.length ? 0 : -1;
    showCur();
  };
  let ft = 0;
  fIn.addEventListener("input", () => { clearTimeout(ft); ft = setTimeout(runFind, 220); });
  fIn.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); if (hits.length) { cur = (cur + (e.shiftKey ? -1 : 1) + hits.length) % hits.length; showCur(); } } });
  fDn.onclick = () => { if (hits.length) { cur = (cur + 1) % hits.length; showCur(); } };
  fUp.onclick = () => { if (hits.length) { cur = (cur - 1 + hits.length) % hits.length; showCur(); } };
  const closeFind = () => { find.classList.remove("on"); clearHits(); fIn.value = ""; fCnt.textContent = ""; };
  fX.onclick = closeFind;
  bFind.onclick = () => { if (find.classList.contains("on")) closeFind(); else { find.classList.add("on"); fIn.focus(); } };

  /* ---- highlights: saved as character positions in the document's text ---- */
  const hlBtn = mk("button", "rr-hlbtn", "Highlight");
  root.appendChild(hlBtn);
  let picked = null, marks = new Map();
  const offsetOf = (node, off) => { const r = document.createRange(); r.selectNodeContents(page); r.setEnd(node, off); return r.toString().length; };
  const onSelect = () => {
    const sel = window.getSelection();
    picked = null;
    if (sel && sel.rangeCount && !sel.isCollapsed) {
      const rg = sel.getRangeAt(0);
      if (page.contains(rg.startContainer) && page.contains(rg.endContainer)) {
        const start = offsetOf(rg.startContainer, rg.startOffset), end = offsetOf(rg.endContainer, rg.endOffset);
        const text = page.textContent.slice(start, end);
        if (text.trim() && end - start <= 3000) picked = { start, end, text };
      }
    }
    hlBtn.classList.toggle("on", !!picked);
  };
  document.addEventListener("selectionchange", onSelect);
  cleanups.push(() => document.removeEventListener("selectionchange", onSelect));
  const paint = (m) => {
    let { start, end } = m.at_pos || {};
    const all = page.textContent;
    if (all.slice(start, end) !== m.text) { // the text moved: look for the same words instead
      start = all.indexOf(m.text);
      if (start < 0) return;
      end = start + m.text.length;
    }
    const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
    const parts = [];
    let pos = 0;
    while (walker.nextNode() && pos < end) {
      const n = walker.currentNode, len = n.nodeValue.length;
      if (pos + len > start) parts.push([n, Math.max(0, start - pos), Math.min(len, end - pos)]);
      pos += len;
    }
    for (const [n, a, b] of parts) {
      if (!n.nodeValue.slice(a, b).trim()) continue;
      if (b < n.nodeValue.length) n.splitText(b);
      const piece = a > 0 ? n.splitText(a) : n;
      const el = mk("mark", "hl");
      el.dataset.id = m.id;
      piece.replaceWith(el);
      el.appendChild(piece);
    }
  };
  const unpaint = (id) => {
    page.querySelectorAll("mark.hl").forEach((e) => { if (e.dataset.id === id) e.replaceWith(...e.childNodes); });
    page.normalize();
  };
  hlBtn.addEventListener("pointerdown", (e) => e.preventDefault()); // keep the selection while tapping
  hlBtn.onclick = async () => {
    if (!picked) return;
    const { start, end, text } = picked;
    const m = { docId: doc.id, kind: "highlight", text, mode: "rich", at_pos: { start, end, frac: frac() } };
    window.getSelection().removeAllRanges();
    hlBtn.classList.remove("on");
    await L.saveMark(m);
    if (dead) return;
    marks.set(m.id, m);
    paint(m);
    toast("Highlighted");
  };
  page.addEventListener("click", (e) => {
    const el = e.target.closest("mark.hl");
    if (!el || (window.getSelection && String(window.getSelection()))) return;
    const m = marks.get(el.dataset.id);
    if (!m) return;
    openSheet((p) => {
      p.appendChild(mk("h3", "", "Highlight"));
      p.appendChild(mk("div", "rr-quote", m.text));
      const rm = mk("button", "rr-b", "Remove highlight");
      rm.style.width = "100%";
      rm.onclick = async () => { await L.deleteMark(m.id); marks.delete(m.id); unpaint(m.id); closeSheet(); toast("Highlight removed"); };
      p.appendChild(rm);
    });
  });

  /* ---- keep the screen on, and re-flow pages when the screen turns ---- */
  keepAwake(S.awake);
  cleanups.push(() => keepAwake(false));
  const onResize = () => { if (!root.classList.contains("paged")) return; const f = frac(); layout(); setFrac(f); update(); };
  window.addEventListener("resize", onResize);
  cleanups.push(() => window.removeEventListener("resize", onResize));

  /* ---- build and show the content ---- */
  const ready = (async () => {
    page.appendChild(mk("div", "rr-empty", "Opening…"));
    try {
      content = await buildContent(doc, L);
    } catch (e) {
      if (dead) return;
      console.warn("formatted reader failed", e);
      page.innerHTML = "";
      const box = mk("div", "rr-empty");
      box.append(mk("div", "", "Couldn’t open this document with formatting."), mk("div", "", "You can read it as plain text."));
      const b = mk("button", "rr-b", "Show as plain text");
      b.style.marginTop = "16px";
      b.onclick = onPlain;
      box.appendChild(b);
      page.appendChild(box);
      return;
    }
    if (dead) { content.urls.forEach((u) => URL.revokeObjectURL(u)); return; }
    page.innerHTML = "";
    page.appendChild(content.root);
    words = (page.textContent.match(/\S+/g) || []).length;
    heads = [...page.querySelectorAll("h1,h2,h3,h4")].map((el) => ({ el, level: +el.tagName[1], text: el.textContent.trim().replace(/\s+/g, " ") })).filter((h) => h.text && h.text.length < 160).slice(0, 500);
    fixColors();
    try {
      const saved = (await L.marksFor(doc.id)).filter((m) => m.kind === "highlight").sort((a, b) => a.at - b.at);
      if (dead) return;
      saved.forEach((m) => { marks.set(m.id, m); paint(m); });
    } catch (e) { console.warn("highlights not loaded", e); }
    layout();
    const start = v.at && v.at.frac != null ? v.at.frac : doc.progress && doc.progress.mode === "rich" ? doc.progress.frac : 0;
    requestAnimationFrame(() => { setFrac(start || 0); update(); });
    // the controls fade away on their own after a few seconds; tap the page to bring them back
    setTimeout(() => { if (!dead) root.classList.add("hide"); }, 3200);
  })();

  return { stop, ready };
}
