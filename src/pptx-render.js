// PowerPoint slide renderer (original code, written against the public Office Open XML format).
//
// loadDeck(buffer) reads a .pptx and gives back its slides. Each slide can draw itself as real DOM at
// its true size: background, text boxes with their fonts / sizes / colours / bullets, pictures (with
// crop), shapes, lines, tables and groups, inheriting position and text style from the slide layout and
// master the way PowerPoint does. Speaker notes and the text of every slide are returned for search.
//
// Everything is built with DOM calls and textContent (never innerHTML from a file); scripts and remote
// content are never loaded, and nothing leaves the phone.

const EMU = 9525; // EMU per CSS pixel at 96 dpi
const PT = 96 / 72; // CSS pixels per point
const R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

const kids = (e, name) => (e ? [...e.children].filter((c) => !name || c.localName === name) : []);
const kid = (e, name) => (e ? [...e.children].find((c) => c.localName === name) || null : null);
const dig = (e, ...names) => { let c = e; for (const n of names) { c = kid(c, n); if (!c) return null; } return c; };
const deep = (e, name) => (e ? [...e.getElementsByTagNameNS("*", name)] : []);
const num = (v, d = 0) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };
const flag = (v) => v === "1" || v === "true";
const relId = (e, name = "embed") => (e ? e.getAttributeNS(R_NS, name) : null);
const tick = () => new Promise((r) => setTimeout(r, 0));
const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const SVG = "http://www.w3.org/2000/svg";
const svgEl = (tag, attrs) => { const e = document.createElementNS(SVG, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };

const IMAGE_TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", svg: "image/svg+xml" };
const mimeOf = (p) => IMAGE_TYPES[(p.split(".").pop() || "").toLowerCase()] || "";

/* ---------------------------------------------------------------- package access */

async function openPackage(buf) {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(buf);
  const keep = new Map();
  const resolve = (base, target) => {
    const parts = (target.startsWith("/") ? target.slice(1) : base + target).split("/"), out = [];
    for (const p of parts) { if (p === "..") out.pop(); else if (p && p !== ".") out.push(p); }
    return out.join("/");
  };
  const parse = async (path) => {
    const f = zip.file(path);
    if (!f) return null;
    const d = new DOMParser().parseFromString(await f.async("string"), "application/xml");
    return d.getElementsByTagName("parsererror").length ? null : d;
  };
  return {
    zip,
    resolve,
    xml: async (path, cache = true) => {
      if (cache && keep.has(path)) return keep.get(path);
      const d = await parse(path);
      if (cache) keep.set(path, d);
      return d;
    },
    // id -> { target (full path in the package), type, external }
    rels: async (path) => {
      const m = new Map();
      const d = await parse(path.replace(/([^/]+)$/, "_rels/$1.rels"));
      const dir = path.slice(0, path.lastIndexOf("/") + 1);
      for (const r of deep(d && d.documentElement, "Relationship")) {
        const external = r.getAttribute("TargetMode") === "External";
        const t = r.getAttribute("Target") || "";
        m.set(r.getAttribute("Id"), { target: external ? t : resolve(dir, t), type: (r.getAttribute("Type") || "").split("/").pop(), external });
      }
      return m;
    },
    bytes: async (path) => { const f = zip.file(path); return f ? f.async("uint8array") : null; },
  };
}

/* ---------------------------------------------------------------- colours */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  let h = 0, s = 0;
  if (mx !== mn) {
    const d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  return [h, s, l];
}
function hslToRgb([h, s, l]) {
  if (s === 0) { const v = Math.round(l * 255); return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t) => { if (t < 0) t += 1; if (t > 1) t -= 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)].map((v) => Math.round(v * 255));
}
const hexToRgb = (h) => { h = String(h || "000000").replace("#", ""); if (h.length === 3) h = h.replace(/./g, "$&$&"); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) || 0); };
const PRESET = { black: "000000", white: "FFFFFF", red: "FF0000", green: "008000", blue: "0000FF", yellow: "FFFF00", gray: "808080", grey: "808080", orange: "FFA500", purple: "800080", cyan: "00FFFF", magenta: "FF00FF" };

// Colour of the first colour child of `node` (srgbClr, schemeClr, sysClr ...) with its modifiers applied.
function colorFrom(node, theme, clrMap, phClr) {
  const c = kids(node).find((k) => /Clr$/.test(k.localName));
  if (!c) return null;
  let rgb;
  const val = c.getAttribute("val");
  if (c.localName === "srgbClr") rgb = hexToRgb(val);
  else if (c.localName === "sysClr") rgb = hexToRgb(c.getAttribute("lastClr") || (val === "window" ? "FFFFFF" : "000000"));
  else if (c.localName === "prstClr") rgb = hexToRgb(PRESET[(val || "").toLowerCase()] || "000000");
  else if (c.localName === "schemeClr") {
    if (val === "phClr") rgb = phClr ? hexToRgb(phClr) : [0, 0, 0];
    else { const name = clrMap[val] || val; rgb = hexToRgb(theme.colors[name] || theme.colors[val] || "000000"); }
  } else rgb = [0, 0, 0];
  let alpha = 1;
  for (const m of kids(c)) {
    const v = num(m.getAttribute("val")) / 100000;
    switch (m.localName) {
      case "lumMod": { const h = rgbToHsl(rgb); h[2] = clamp(h[2] * v, 0, 1); rgb = hslToRgb(h); break; }
      case "lumOff": { const h = rgbToHsl(rgb); h[2] = clamp(h[2] + v, 0, 1); rgb = hslToRgb(h); break; }
      case "satMod": { const h = rgbToHsl(rgb); h[1] = clamp(h[1] * v, 0, 1); rgb = hslToRgb(h); break; }
      case "tint": rgb = rgb.map((x) => Math.round(x * v + 255 * (1 - v))); break;
      case "shade": rgb = rgb.map((x) => Math.round(x * v)); break;
      case "alpha": alpha = clamp(v, 0, 1); break;
      default: break;
    }
  }
  const hex = "#" + rgb.map((x) => clamp(x, 0, 255).toString(16).padStart(2, "0")).join("");
  return alpha < 1 ? `rgba(${rgb.join(",")},${alpha})` : hex;
}

/* ---------------------------------------------------------------- text styles */

function readRPr(e, cx) {
  const o = {};
  if (!e) return o;
  if (e.hasAttribute("sz")) o.sz = num(e.getAttribute("sz"), 1800);
  if (e.hasAttribute("b")) o.b = flag(e.getAttribute("b"));
  if (e.hasAttribute("i")) o.i = flag(e.getAttribute("i"));
  if (e.hasAttribute("u")) o.u = e.getAttribute("u") !== "none";
  if (e.hasAttribute("strike")) o.strike = e.getAttribute("strike") !== "noStrike";
  if (e.hasAttribute("baseline")) o.baseline = num(e.getAttribute("baseline"));
  if (e.hasAttribute("cap")) o.cap = e.getAttribute("cap");
  if (e.hasAttribute("spc")) o.spc = num(e.getAttribute("spc"));
  const fill = kid(e, "solidFill");
  if (fill) { const c = colorFrom(fill, cx.theme, cx.clrMap); if (c) o.color = c; }
  const latin = kid(e, "latin");
  if (latin && latin.getAttribute("typeface")) o.font = latin.getAttribute("typeface");
  return o;
}

function readPPr(e, cx) {
  const o = { run: {} };
  if (!e) return o;
  if (e.hasAttribute("algn")) o.algn = e.getAttribute("algn");
  if (e.hasAttribute("marL")) o.marL = num(e.getAttribute("marL"));
  if (e.hasAttribute("indent")) o.indent = num(e.getAttribute("indent"));
  const ls = kid(e, "lnSpc");
  if (ls) { const p = kid(ls, "spcPct"), pt = kid(ls, "spcPts"); if (p) o.lnSpc = { pct: num(p.getAttribute("val")) / 100000 }; else if (pt) o.lnSpc = { px: num(pt.getAttribute("val")) / 100 * PT }; }
  for (const [k, n] of [["spcBef", "spcBef"], ["spcAft", "spcAft"]]) {
    const s = kid(e, n);
    if (!s) continue;
    const p = kid(s, "spcPct"), pt = kid(s, "spcPts");
    if (pt) o[k] = { px: num(pt.getAttribute("val")) / 100 * PT };
    else if (p) o[k] = { pct: num(p.getAttribute("val")) / 100000 };
  }
  if (kid(e, "buNone")) o.bu = { type: "none" };
  const bc = kid(e, "buChar"), ba = kid(e, "buAutoNum");
  if (bc) o.bu = { type: "char", char: bc.getAttribute("char") || "•" };
  else if (ba) o.bu = { type: "auto", auto: ba.getAttribute("type") || "arabicPeriod", start: num(ba.getAttribute("startAt"), 1) };
  const buFont = kid(e, "buFont");
  if (buFont && o.bu) o.buFont = buFont.getAttribute("typeface");
  const buClr = kid(e, "buClr");
  if (buClr) { const c = colorFrom(buClr, cx.theme, cx.clrMap); if (c) o.buColor = c; }
  const bs = kid(e, "buSzPct");
  if (bs) o.buSize = num(bs.getAttribute("val")) / 100000;
  o.run = readRPr(kid(e, "defRPr"), cx);
  return o;
}

// Older Office bullet glyphs live in symbol fonts; map the common ones to characters every phone has.
const SYMBOL_BULLETS = { "§": "▪", "Ø": "➢", "ü": "✓", "v": "❖", "q": "❑", "l": "●", "n": "■", "•": "•", "o": "○", "-": "–", "¨": "▫" };
function bulletChar(bu, font) {
  const ch = bu.char || "•";
  if (/wingdings|symbol/i.test(font || "")) return SYMBOL_BULLETS[ch] || "•";
  return ch;
}
function autoNumber(type, n) {
  const alpha = (k) => { let s = ""; while (k > 0) { k--; s = String.fromCharCode(97 + (k % 26)) + s; k = Math.floor(k / 26); } return s; };
  const roman = (k) => { const m = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]]; let s = ""; for (const [v, r] of m) while (k >= v) { s += r; k -= v; } return s; };
  switch (type) {
    case "arabicParenR": return n + ")";
    case "arabicParenBoth": return "(" + n + ")";
    case "arabicPlain": return String(n);
    case "alphaLcPeriod": return alpha(n) + ".";
    case "alphaUcPeriod": return alpha(n).toUpperCase() + ".";
    case "alphaLcParenR": return alpha(n) + ")";
    case "alphaUcParenR": return alpha(n).toUpperCase() + ")";
    case "romanLcPeriod": return roman(n) + ".";
    case "romanUcPeriod": return roman(n).toUpperCase() + ".";
    default: return n + ".";
  }
}

const merge = (a, b) => { const o = { ...a }; for (const k in b) if (b[k] !== undefined) o[k] = k === "run" ? { ...(a.run || {}), ...b.run } : b[k]; return o; };

// Metric-compatible open fonts are bundled so text wraps exactly like it does in PowerPoint
// (Carlito = Calibri, Caladea = Cambria, Arimo = Arial, Tinos = Times New Roman, Cousine = Courier New).
const FAMILIES = {
  Carlito: { lh: 1.22, load: () => Promise.all([import("@fontsource/carlito/latin-400.css"), import("@fontsource/carlito/latin-700.css")]) },
  Caladea: { lh: 1.17, load: () => Promise.all([import("@fontsource/caladea/latin-400.css"), import("@fontsource/caladea/latin-700.css")]) },
  Arimo: { lh: 1.149, load: () => Promise.all([import("@fontsource/arimo/latin-400.css"), import("@fontsource/arimo/latin-700.css")]) },
  Tinos: { lh: 1.149, load: () => Promise.all([import("@fontsource/tinos/latin-400.css"), import("@fontsource/tinos/latin-700.css")]) },
  Cousine: { lh: 1.133, load: () => Promise.all([import("@fontsource/cousine/latin-400.css"), import("@fontsource/cousine/latin-700.css")]) },
};
const FONT_MAP = [
  [/calibri|carlito|candara|corbel/i, "Carlito", "sans-serif"],
  [/cambria|caladea/i, "Caladea", "serif"],
  [/courier|consolas|mono|lucida console|cousine/i, "Cousine", "monospace"],
  [/times|georgia|garamond|palatino|book antiqua|constantia|tinos|serif/i, "Tinos", "serif"],
];
const usedFams = new Set();
const famLoads = new Map();
function famReady(fam) {
  if (!famLoads.has(fam)) {
    famLoads.set(fam, (async () => {
      try {
        await FAMILIES[fam].load();
        await Promise.all([`400 16px "${fam}"`, `700 16px "${fam}"`].map((f) => document.fonts.load(f)));
      } catch (e) { console.warn("font", fam, e); }
    })());
  }
  return famLoads.get(fam);
}
function famOf(css) { const m = /^"([^"]+)"/.exec(css || ""); return m && FAMILIES[m[1]] ? m[1] : "Carlito"; }
function lhFactor(css) { return FAMILIES[famOf(css)].lh; }
function fontFamily(face, theme) {
  if (!face) return "";
  if (face === "+mj-lt") face = theme.major || "";
  else if (face === "+mn-lt") face = theme.minor || "";
  if (!face || face.startsWith("+")) return "";
  const hit = FONT_MAP.find(([re]) => re.test(face));
  const fam = hit ? hit[1] : "Arimo";
  usedFams.add(fam);
  return `"${fam}",${hit ? hit[2] : "sans-serif"}`;
}

// Shrink / grow text boxes the way PowerPoint's autofit does. Runs on a laid-out (off-screen) slide.
function fitBodies(root) {
  for (const body of root.querySelectorAll(".sl-tx[data-fit]")) {
    const inner = body.firstElementChild;
    if (!inner) continue;
    const cs = getComputedStyle(body);
    const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const avail = () => body.clientHeight - pad;
    const over = () => inner.offsetHeight > avail() + 1;
    const set = (f, l) => { body.style.setProperty("--fsc", f); body.style.setProperty("--lnr", l); };
    if (body.dataset.fit === "sp") {
      const wrap = body.parentElement;
      wrap.style.height = Math.ceil(inner.offsetHeight + pad) + "px";
    } else if (over()) {
      let f = +body.style.getPropertyValue("--fsc") || 1, l = +body.style.getPropertyValue("--lnr") || 0;
      for (const lr of [0.1, 0.2]) { if (lr <= l) continue; l = lr; set(f, l); if (!over()) break; }
      for (let i = 0; i < 8 && over() && f > 0.25; i++) {
        f = Math.max(0.25, Math.floor(f * Math.sqrt(avail() / inner.offsetHeight) * 0.985 * 200) / 200);
        set(f, l);
      }
    }
  }
}

/* ---------------------------------------------------------------- geometry */

// Preset shapes drawn as polygons (points are percentages of the shape's box).
const POLY = {
  triangle: [[50, 0], [100, 100], [0, 100]],
  rtTriangle: [[0, 0], [0, 100], [100, 100]],
  diamond: [[50, 0], [100, 50], [50, 100], [0, 50]],
  flowChartDecision: [[50, 0], [100, 50], [50, 100], [0, 50]],
  parallelogram: [[25, 0], [100, 0], [75, 100], [0, 100]],
  trapezoid: [[20, 0], [80, 0], [100, 100], [0, 100]],
  pentagon: [[50, 0], [100, 38], [82, 100], [18, 100], [0, 38]],
  hexagon: [[25, 0], [75, 0], [100, 50], [75, 100], [25, 100], [0, 50]],
  octagon: [[30, 0], [70, 0], [100, 30], [100, 70], [70, 100], [30, 100], [0, 70], [0, 30]],
  homePlate: [[0, 0], [75, 0], [100, 50], [75, 100], [0, 100]],
  chevron: [[0, 0], [75, 0], [100, 50], [75, 100], [0, 100], [25, 50]],
  rightArrow: [[0, 30], [60, 30], [60, 0], [100, 50], [60, 100], [60, 70], [0, 70]],
  leftArrow: [[100, 30], [40, 30], [40, 0], [0, 50], [40, 100], [40, 70], [100, 70]],
  upArrow: [[30, 100], [30, 40], [0, 40], [50, 0], [100, 40], [70, 40], [70, 100]],
  downArrow: [[30, 0], [70, 0], [70, 60], [100, 60], [50, 100], [0, 60], [30, 60]],
  plus: [[33, 0], [67, 0], [67, 33], [100, 33], [100, 67], [67, 67], [67, 100], [33, 100], [33, 67], [0, 67], [0, 33], [33, 33]],
  mathPlus: [[33, 0], [67, 0], [67, 33], [100, 33], [100, 67], [67, 67], [67, 100], [33, 100], [33, 67], [0, 67], [0, 33], [33, 33]],
  star5: [[50, 0], [61, 35], [98, 35], [68, 57], [79, 91], [50, 70], [21, 91], [32, 57], [2, 35], [39, 35]],
};
const ROUND = new Set(["roundRect", "round1Rect", "round2SameRect", "round2DiagRect", "snipRoundRect", "flowChartTerminator", "wedgeRoundRectCallout", "flowChartAlternateProcess"]);
// More preset shapes, drawn in a 100x100 box. `open` shapes are strokes only (braces / brackets).
const STAR_INNER = { star4: 0.25, star6: 0.577, star7: 0.69, star8: 0.75, star10: 0.85, star12: 0.75, star16: 0.75, star24: 0.75, star32: 0.75 };
function starPoints(n, inner) {
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 ? 50 * inner : 50, a = -Math.PI / 2 + i * Math.PI / n;
    pts.push([+(50 + r * Math.cos(a)).toFixed(2), +(50 + r * Math.sin(a)).toFixed(2)]);
  }
  return pts;
}
const PATHS = {
  rightBrace: { d: "M0 0 Q40 0 40 20 L40 40 Q40 50 100 50 Q40 50 40 60 L40 80 Q40 100 0 100", open: true },
  leftBrace: { d: "M100 0 Q60 0 60 20 L60 40 Q60 50 0 50 Q60 50 60 60 L60 80 Q60 100 100 100", open: true },
  rightBracket: { d: "M0 0 L70 0 Q100 0 100 15 L100 85 Q100 100 70 100 L0 100", open: true },
  leftBracket: { d: "M100 0 L30 0 Q0 0 0 15 L0 85 Q0 100 30 100 L100 100", open: true },
  flowChartMerge: { d: "M0 0 L100 0 L50 100 Z" },
  flowChartExtract: { d: "M50 0 L100 100 L0 100 Z" },
  flowChartDelay: { d: "M0 0 L50 0 A50 50 0 0 1 50 100 L0 100 Z" },
  flowChartTerminator: { d: "M20 0 L80 0 A20 50 0 0 1 80 100 L20 100 A20 50 0 0 1 20 0 Z" },
  flowChartConnector: { d: "M50 0 A50 50 0 1 1 49.99 0 Z" },
  stripedRightArrow: { d: "M0 30 L12 30 L12 70 L0 70 Z M18 30 L30 30 L30 70 L18 70 Z M36 30 L70 30 L70 10 L100 50 L70 90 L70 70 L36 70 Z" },
  bentUpArrow: { d: "M0 60 L60 60 L60 25 L40 25 L75 0 L100 25 L80 25 L80 80 L0 80 Z" },
  uturnArrow: { d: "M0 100 L0 30 Q0 0 30 0 Q60 0 60 30 L60 45 L80 45 L50 80 L20 45 L40 45 L40 30 Q40 20 30 20 Q20 20 20 30 L20 100 Z" },
  curvedRightArrow: { d: "M0 10 Q60 10 60 50 Q60 85 28 94 L34 100 L8 96 L20 76 L24 88 Q42 80 42 50 Q42 30 0 30 Z" },
  curvedLeftArrow: { d: "M100 10 Q40 10 40 50 Q40 85 72 94 L66 100 L92 96 L80 76 L76 88 Q58 80 58 50 Q58 30 100 30 Z" },
  curvedDownArrow: { d: "M10 0 Q10 60 50 60 Q85 60 94 28 L100 34 L96 8 L76 20 L88 24 Q80 42 50 42 Q30 42 30 0 Z" },
  curvedUpArrow: { d: "M10 100 Q10 40 50 40 Q85 40 94 72 L100 66 L96 92 L76 80 L88 76 Q80 58 50 58 Q30 58 30 100 Z" },
  circularArrow: { d: "M10 55 A40 40 0 0 1 80 25 L72 15 L100 18 L92 45 L85 36 A52 52 0 0 0 28 56 Z" },
  heart: { d: "M50 95 L10 55 A22 22 0 0 1 50 22 A22 22 0 0 1 90 55 Z" },
  smileyFace: { d: "M50 0 A50 50 0 1 1 49.99 0 Z M30 35 A5 7 0 1 0 30.01 35 Z M70 35 A5 7 0 1 0 70.01 35 Z M22 62 Q50 92 78 62 Q50 80 22 62 Z", rule: "evenodd" },
  sun: { d: "M50 25 A25 25 0 1 1 49.99 25 Z M50 0 L56 14 L44 14 Z M50 100 L56 86 L44 86 Z M0 50 L14 44 L14 56 Z M100 50 L86 44 L86 56 Z" },
  moon: { d: "M70 0 A50 50 0 1 0 70 100 A38 50 0 1 1 70 0 Z" },
  lightningBolt: { d: "M30 0 L70 0 L52 36 L80 36 L24 100 L40 52 L12 52 Z" },
  can: { d: "M0 12 A50 12 0 0 1 100 12 L100 88 A50 12 0 0 1 0 88 Z M0 12 A50 12 0 0 0 100 12" },
  cube: { d: "M0 25 L75 25 L75 100 L0 100 Z M0 25 L25 0 L100 0 L75 25 M75 100 L100 75 L100 0" },
  donut: { d: "M50 0 A50 50 0 1 1 49.99 0 Z M50 25 A25 25 0 1 0 50.01 25 Z", rule: "evenodd" },
  cloud: { d: "M25 80 A20 20 0 0 1 20 42 A25 25 0 0 1 62 25 A22 22 0 0 1 90 45 A18 18 0 0 1 80 80 Z" },
  pie: { d: "M50 50 L100 50 A50 50 0 1 1 50 0 Z" },
};
const CALLOUT = { wedgeRectCallout: "rect", wedgeRoundRectCallout: "round", wedgeEllipseCallout: "ellipse", borderCallout1: "rect", callout1: "rect" };
const ELLIPSE = new Set(["ellipse", "flowChartConnector", "donut", "flowChartOr", "flowChartSummingJunction"]);
const LINES = new Set(["line", "straightConnector1", "bentConnector2", "bentConnector3", "bentConnector4", "bentConnector5", "curvedConnector2", "curvedConnector3", "curvedConnector4", "curvedConnector5"]);

function customPath(geom) {
  const paths = deep(geom, "path");
  if (!paths.length) return null;
  let d = "", W = 0, H = 0;
  for (const p of paths) {
    const w = num(p.getAttribute("w")), h = num(p.getAttribute("h"));
    W = Math.max(W, w); H = Math.max(H, h);
    for (const c of kids(p)) {
      const pts = kids(c, "pt").map((pt) => `${num(pt.getAttribute("x"))} ${num(pt.getAttribute("y"))}`);
      if (c.localName === "moveTo" && pts[0]) d += `M${pts[0]} `;
      else if (c.localName === "lnTo" && pts[0]) d += `L${pts[0]} `;
      else if (c.localName === "cubicBezTo" && pts.length === 3) d += `C${pts.join(" ")} `;
      else if (c.localName === "quadBezTo" && pts.length === 2) d += `Q${pts.join(" ")} `;
      else if (c.localName === "close") d += "Z ";
    }
  }
  return d ? { d, W: W || 100, H: H || 100 } : null;
}

/* ---------------------------------------------------------------- the deck */

export async function loadDeck(buf, onProgress = () => {}) {
  const pkg = await openPackage(buf);
  const pres = await pkg.xml("ppt/presentation.xml");
  if (!pres) throw new Error("This PowerPoint file has no readable slides");
  const sz = deep(pres, "sldSz")[0];
  const W = Math.round(num(sz && sz.getAttribute("cx"), 9144000) / EMU);
  const H = Math.round(num(sz && sz.getAttribute("cy"), 6858000) / EMU);
  const presRels = await pkg.rels("ppt/presentation.xml");
  const defaultText = dig(pres.documentElement, "defaultTextStyle");

  const urls = new Map(); // image path -> blob URL (shared by every slide)
  const imageUrl = async (path) => {
    if (urls.has(path)) return urls.get(path);
    const type = mimeOf(path), data = type ? await pkg.bytes(path) : null;
    const url = data ? URL.createObjectURL(new Blob([data], { type })) : "";
    urls.set(path, url);
    return url;
  };

  /* masters, layouts, themes: parsed once, shared */
  const masters = new Map(), layouts = new Map();
  const phList = (root) => {
    const list = [];
    for (const sp of deep(root, "sp")) {
      const ph = dig(sp, "nvSpPr", "nvPr", "ph");
      if (!ph) continue;
      list.push({ sp, type: normType(ph.getAttribute("type")), idx: ph.getAttribute("idx"), xfrm: dig(sp, "spPr", "xfrm"), lst: dig(sp, "txBody", "lstStyle"), body: dig(sp, "txBody", "bodyPr") });
    }
    return list;
  };
  function normType(t) { return t === "ctrTitle" ? "title" : !t || t === "obj" ? "body" : t; }
  async function getMaster(path) {
    if (!path) return null;
    if (masters.has(path)) return masters.get(path);
    const doc = await pkg.xml(path);
    const rels = await pkg.rels(path);
    let themePath = "";
    for (const r of rels.values()) if (r.type === "theme") themePath = r.target;
    const th = themePath ? await pkg.xml(themePath) : null;
    const theme = { colors: {}, major: "", minor: "" };
    for (const c of kids(dig(th && th.documentElement, "themeElements", "clrScheme"))) {
      const s = kid(c, "srgbClr") || kid(c, "sysClr");
      if (s) theme.colors[c.localName] = s.getAttribute("val") && s.localName === "srgbClr" ? s.getAttribute("val") : s.getAttribute("lastClr") || "000000";
    }
    const fonts = dig(th && th.documentElement, "themeElements", "fontScheme");
    theme.major = (dig(fonts, "majorFont", "latin") || { getAttribute: () => "" }).getAttribute("typeface");
    theme.minor = (dig(fonts, "minorFont", "latin") || { getAttribute: () => "" }).getAttribute("typeface");
    const clrMap = {};
    const cm = dig(doc && doc.documentElement, "clrMap");
    if (cm) for (const a of cm.attributes) clrMap[a.name] = a.value;
    const m = { doc, rels, theme, clrMap, phs: doc ? phList(doc.documentElement) : [], tx: dig(doc && doc.documentElement, "txStyles"), root: doc && doc.documentElement };
    masters.set(path, m);
    return m;
  }
  async function getLayout(path) {
    if (!path) return null;
    if (layouts.has(path)) return layouts.get(path);
    const doc = await pkg.xml(path);
    const rels = await pkg.rels(path);
    let masterPath = "";
    for (const r of rels.values()) if (r.type === "slideMaster") masterPath = r.target;
    const l = { doc, rels, masterPath, phs: doc ? phList(doc.documentElement) : [], root: doc && doc.documentElement };
    layouts.set(path, l);
    return l;
  }

  /* slide list: titles, searchable text, notes (small; the slide XML itself is parsed again when drawn) */
  const slides = [];
  const ids = deep(pres, "sldId");
  for (let i = 0; i < ids.length; i++) {
    const rel = presRels.get(relId(ids[i], "id"));
    if (!rel) continue;
    const path = rel.target;
    const doc = await pkg.xml(path, false);
    if (!doc) continue;
    const rels = await pkg.rels(path);
    let layoutPath = "", notesPath = "";
    for (const r of rels.values()) { if (r.type === "slideLayout") layoutPath = r.target; else if (r.type === "notesSlide") notesPath = r.target; }
    const paraText = (p) => deep(p, "t").map((t) => t.textContent).join("");
    const titleSp = deep(doc, "sp").find((sp) => { const ph = dig(sp, "nvSpPr", "nvPr", "ph"); return ph && /^(title|ctrTitle)$/.test(ph.getAttribute("type") || ""); });
    const title = titleSp ? deep(titleSp, "p").map(paraText).filter(Boolean).join(" ") : "";
    const lines = deep(doc, "p").map(paraText).filter((t) => t.trim());
    let notes = "";
    if (notesPath) {
      const nd = await pkg.xml(notesPath, false);
      const body = nd && deep(nd, "sp").find((sp) => { const ph = dig(sp, "nvSpPr", "nvPr", "ph"); return ph && ph.getAttribute("type") === "body"; });
      if (body) notes = deep(body, "p").map(paraText).join("\n").trim();
    }
    const slide = {
      index: slides.length, path, title: title || lines[0] || "", text: lines.join("\n"), notes,
      hidden: doc.documentElement.getAttribute("show") === "0",
      render: () => renderSlide(slide, layoutPath),
      motion: parseMotion(doc),
    };
    slides.push(slide);
    if (i % 4 === 3) { onProgress((i + 1) / ids.length); await tick(); }
  }
  if (!slides.length) throw new Error("This PowerPoint file has no readable slides");

  /* ---- drawing ---- */
  async function renderSlide(slide, layoutPath) {
    const doc = await pkg.xml(slide.path, false);
    const rels = await pkg.rels(slide.path);
    const layout = await getLayout(layoutPath);
    const master = await getMaster(layout && layout.masterPath);
    const theme = master ? master.theme : { colors: {}, major: "", minor: "" };
    const clrMap = master ? master.clrMap : {};
    const cx = { theme, clrMap, rels, master, layout, defaultText };
    const root = mk("div", "sl-slide");
    root.style.cssText = `position:relative;width:${W}px;height:${H}px;overflow:hidden;background:#fff;`;

    // background: the slide's own, else the layout's, else the master's
    const bgOf = (r) => dig(r, "cSld", "bg");
    const bg = bgOf(doc.documentElement) || (layout && bgOf(layout.root)) || (master && bgOf(master.root));
    const bgOwner = bgOf(doc.documentElement) ? { rels, theme } : bgOf(layout && layout.root) ? { rels: layout.rels, theme } : { rels: master ? master.rels : rels, theme };
    if (bg) await paintBackground(root, bg, { ...cx, rels: bgOwner.rels });
    else root.style.background = "#" + (theme.colors[clrMap.bg1 || "lt1"] || "FFFFFF");

    const hideAll = doc.documentElement.getAttribute("showMasterSp") === "0";
    const hideMaster = hideAll || (layout && layout.root && layout.root.getAttribute("showMasterSp") === "0");
    const base = { a: 1 / EMU, c: 0, b: 1 / EMU, d: 0 };
    if (master && !hideMaster) await drawTree(root, dig(master.root, "cSld", "spTree"), { ...cx, rels: master.rels }, base, false);
    if (layout && !hideAll) await drawTree(root, dig(layout.root, "cSld", "spTree"), { ...cx, rels: layout.rels }, base, false);
    await drawTree(root, dig(doc.documentElement, "cSld", "spTree"), cx, base, true);
    await Promise.all([...usedFams].map(famReady));
    const stage = document.createElement("div");
    stage.style.cssText = "position:fixed;left:-20000px;top:0;visibility:hidden;pointer-events:none;";
    stage.appendChild(root);
    document.body.appendChild(stage);
    try { fitBodies(root); } catch (e) { console.warn("autofit", e); }
    root.remove(); stage.remove();
    return root;
  }

  async function paintBackground(root, bg, cx) {
    const pr = kid(bg, "bgPr"), ref = kid(bg, "bgRef");
    if (pr) {
      const f = await fillOf(pr, cx);
      if (f) { root.style.background = f.css; if (f.size) root.style.backgroundSize = f.size; }
    } else if (ref) {
      const c = colorFrom(ref, cx.theme, cx.clrMap);
      if (c) root.style.background = c;
    }
  }

  // CSS background for a shape-properties element (solid, gradient, picture); null when it has no fill.
  async function fillOf(spPr, cx, phClr) {
    if (!spPr) return null;
    if (kid(spPr, "noFill")) return { css: "transparent" };
    const solid = kid(spPr, "solidFill");
    if (solid) { const c = colorFrom(solid, cx.theme, cx.clrMap, phClr); return c ? { css: c } : null; }
    const grad = kid(spPr, "gradFill");
    if (grad) {
      const stops = kids(dig(grad, "gsLst"), "gs").map((gs) => `${colorFrom(gs, cx.theme, cx.clrMap, phClr) || "#888"} ${Math.round(num(gs.getAttribute("pos")) / 1000)}%`);
      if (!stops.length) return null;
      const lin = kid(grad, "lin");
      const ang = lin ? (num(lin.getAttribute("ang")) / 60000 + 90) % 360 : 180;
      return { css: kid(grad, "path") ? `radial-gradient(circle,${stops.join(",")})` : `linear-gradient(${ang}deg,${stops.join(",")})` };
    }
    const blip = dig(spPr, "blipFill", "blip");
    if (blip) {
      const rel = cx.rels.get(relId(blip));
      const url = rel && !rel.external ? await imageUrl(rel.target) : "";
      if (url) return { css: `center / cover no-repeat url("${url}")` };
    }
    return null;
  }

  function lineOf(spPr, style, cx) {
    const ln = kid(spPr, "ln");
    let color = null, width = 0, dash = "";
    if (ln) {
      width = ln.hasAttribute("w") ? num(ln.getAttribute("w")) / EMU : 0;
      if (kid(ln, "noFill")) return null;
      const sf = kid(ln, "solidFill");
      if (sf) color = colorFrom(sf, cx.theme, cx.clrMap);
      const pd = kid(ln, "prstDash");
      if (pd) { const v = pd.getAttribute("val"); dash = /sys?dot|dot/i.test(v) ? "2 3" : /dash/i.test(v) ? "6 4" : ""; }
    }
    if (!color && style) {
      const ref = kid(style, "lnRef");
      if (ref && num(ref.getAttribute("idx")) > 0) { color = colorFrom(ref, cx.theme, cx.clrMap); if (!width) width = num(ref.getAttribute("idx")) * 0.8 + 0.4; }
    }
    if (!color) return null;
    return { color, width: Math.max(0.75, width || 1), dash, head: dig(ln, "headEnd") && dig(ln, "headEnd").getAttribute("type") !== "none" && dig(ln, "headEnd").getAttribute("type"), tail: dig(ln, "tailEnd") && dig(ln, "tailEnd").getAttribute("type") !== "none" && dig(ln, "tailEnd").getAttribute("type") };
  }

  // Position of a shape in pixels (through any group transform), with its rotation and flips.
  function place(xf, g) {
    if (!xf) return null;
    const off = kid(xf, "off"), ext = kid(xf, "ext");
    if (!off || !ext) return null;
    const x = num(off.getAttribute("x")), y = num(off.getAttribute("y")), w = num(ext.getAttribute("cx")), h = num(ext.getAttribute("cy"));
    return { x: g.a * x + g.c, y: g.b * y + g.d, w: g.a * w, h: g.b * h, rot: num(xf.getAttribute("rot")) / 60000, flipH: flag(xf.getAttribute("flipH")), flipV: flag(xf.getAttribute("flipV")) };
  }
  const css = (el, p) => {
    el.style.position = "absolute";
    el.style.left = p.x + "px"; el.style.top = p.y + "px";
    el.style.width = Math.max(0, p.w) + "px"; el.style.height = Math.max(0, p.h) + "px";
    if (p.rot) el.style.transform = `rotate(${p.rot}deg)`;
  };

  async function drawTree(parent, tree, cx, g, isSlide) {
    if (!tree) return;
    for (const node of kids(tree)) {
      const before = parent.lastElementChild;
      try {
        const n = node.localName;
        if (n === "sp") await drawSp(parent, node, cx, g, isSlide);
        else if (n === "pic") await drawPic(parent, node, cx, g);
        else if (n === "cxnSp") await drawSp(parent, node, cx, g, isSlide);
        else if (n === "grpSp") await drawGroup(parent, node, cx, g, isSlide);
        else if (n === "graphicFrame") await drawFrame(parent, node, cx, g);
      } catch (e) { console.warn("slide shape skipped", e); }
      if (isSlide && parent.lastElementChild && parent.lastElementChild !== before) {
        const id = dig(node, node.localName === "grpSp" ? "nvGrpSpPr" : "nv" + node.localName.charAt(0).toUpperCase() + node.localName.slice(1) + "Pr", "cNvPr");
        if (id) parent.lastElementChild.dataset.spid = id.getAttribute("id");
      }
    }
  }

  async function drawGroup(parent, grp, cx, g, isSlide) {
    const xf = dig(grp, "grpSpPr", "xfrm");
    const off = kid(xf, "off"), ext = kid(xf, "ext"), cho = kid(xf, "chOff"), che = kid(xf, "chExt");
    if (!off || !ext || !cho || !che) { await drawTree(parent, grp, cx, g, isSlide); return; }
    const holder = mk("div", "sl-grp");
    holder.style.cssText = "position:absolute;left:0;top:0;width:0;height:0;overflow:visible;";
    parent.appendChild(holder);
    parent = holder;
    const sx = num(ext.getAttribute("cx")) / (num(che.getAttribute("cx")) || 1), sy = num(ext.getAttribute("cy")) / (num(che.getAttribute("cy")) || 1);
    const gx = num(off.getAttribute("x")) - num(cho.getAttribute("x")) * sx, gy = num(off.getAttribute("y")) - num(cho.getAttribute("y")) * sy;
    const inner = { a: g.a * sx, c: g.a * gx + g.c, b: g.b * sy, d: g.b * gy + g.d };
    await drawTree(parent, grp, cx, inner, isSlide);
  }

  // Where a placeholder sits and how its text is styled, found through the layout and master.
  function inherit(ph, cx) {
    const type = normType(ph.getAttribute("type")), idx = ph.getAttribute("idx");
    const find = (list, byIdx) => (list || []).find((p) => (byIdx && idx != null && p.idx === idx)) || (list || []).find((p) => p.type === type && (!byIdx || true)) || null;
    const lay = cx.layout ? find(cx.layout.phs, true) : null;
    const mas = cx.master ? (cx.master.phs.find((p) => p.type === type) || null) : null;
    return { type, lay, mas };
  }

  async function drawSp(parent, sp, cx, g, isSlide) {
    const isCxn = sp.localName === "cxnSp";
    const spPr = kid(sp, "spPr"), style = kid(sp, "style");
    const ph = dig(sp, "nvSpPr", "nvPr", "ph");
    if (ph && !isSlide) return; // layout / master placeholders only provide inheritance
    let xf = kid(spPr, "xfrm"), inh = null;
    if (ph) inh = inherit(ph, cx);
    let p = place(xf, g);
    if (!p && inh) { const x = (inh.lay && inh.lay.xfrm) || (inh.mas && inh.mas.xfrm); p = place(x, g); }
    if (!p) return;
    const wrap = mk("div", "sl-sp");
    css(wrap, p);

    const geom = kid(spPr, "prstGeom"), cust = kid(spPr, "custGeom");
    const prst = geom ? geom.getAttribute("prst") : cust ? "cust" : "rect";
    const fillRef = style && kid(style, "fillRef");
    const phClr = fillRef ? colorFrom(fillRef, cx.theme, cx.clrMap) : null;
    let fill = await fillOf(spPr, cx, phClr);
    if (!fill && !isCxn && fillRef && num(fillRef.getAttribute("idx")) > 0 && !(spPr && (kid(spPr, "noFill")))) fill = phClr ? { css: phClr } : null;
    const line = lineOf(spPr, style, cx);

    if (isCxn || LINES.has(prst)) {
      if (line) {
        const sw = Math.max(1, p.w), sh = Math.max(1, p.h); // a straight horizontal / vertical line has a zero side
        const svg = svgEl("svg", { width: sw, height: sh, viewBox: `0 0 ${sw} ${sh}`, overflow: "visible" });
        svg.style.cssText = `position:absolute;left:0;top:0;overflow:visible;transform:scale(${p.flipH ? -1 : 1},${p.flipV ? -1 : 1})`;
        const id = "m" + Math.random().toString(36).slice(2, 8);
        const defs = svgEl("defs", {});
        for (const which of ["head", "tail"]) {
          if (!line[which]) continue;
          const mk2 = svgEl("marker", { id: id + which, markerWidth: 6, markerHeight: 6, refX: which === "tail" ? 5 : 1, refY: 3, orient: "auto-start-reverse", markerUnits: "strokeWidth" });
          mk2.appendChild(svgEl("path", { d: "M0 0L6 3L0 6z", fill: line.color }));
          defs.appendChild(mk2);
        }
        svg.appendChild(defs);
        const l = svgEl("line", { x1: 0, y1: 0, x2: sw === 1 && p.w === 0 ? 0 : p.w, y2: sh === 1 && p.h === 0 ? 0 : p.h, stroke: line.color, "stroke-width": line.width });
        if (line.dash) l.setAttribute("stroke-dasharray", line.dash);
        if (line.head) l.setAttribute("marker-start", `url(#${id}head)`);
        if (line.tail) l.setAttribute("marker-end", `url(#${id}tail)`);
        svg.appendChild(l);
        wrap.appendChild(svg);
      }
      parent.appendChild(wrap);
      return;
    }

    const box = mk("div", "sl-box");
    box.style.cssText = "position:absolute;inset:0;";
    const flip = `scale(${p.flipH ? -1 : 1},${p.flipV ? -1 : 1})`;
    const star = /^star(\d+)$/.exec(prst);
    const known = POLY[prst] || PATHS[prst] || star || CALLOUT[prst] || prst === "cust" || ELLIPSE.has(prst) || ROUND.has(prst) || /rect|frame|text|bevel|process|predefined|internalStorage|snip|document|data|input|plaque|line/i.test(prst);
    if (CALLOUT[prst]) {
      const svg = svgEl("svg", { width: "100%", height: "100%", viewBox: "0 0 100 100", preserveAspectRatio: "none", overflow: "visible" });
      svg.style.cssText = `position:absolute;left:0;top:0;transform:${flip}`;
      const kind = CALLOUT[prst];
      const body = kind === "ellipse" ? svgEl("ellipse", { cx: 50, cy: 46, rx: 50, ry: 46 }) : svgEl("rect", { x: 0, y: 0, width: 100, height: 92, rx: kind === "round" ? 10 : 0 });
      const tail = svgEl("polygon", { points: "22,86 14,108 44,90" });
      for (const sh of [body, tail]) {
        sh.setAttribute("fill", fill && fill.css !== "transparent" ? fill.css : "none");
        if (line) { sh.setAttribute("stroke", line.color); sh.setAttribute("stroke-width", line.width); sh.setAttribute("vector-effect", "non-scaling-stroke"); } else sh.setAttribute("stroke", "none");
        svg.appendChild(sh);
      }
      box.appendChild(svg);
    } else if (!known) {
      if (fill && fill.css !== "transparent") box.style.background = fill.css; // unknown outline-only shapes are skipped, not boxed
    } else if (POLY[prst] || PATHS[prst] || star || prst === "cust") {
      const svg = svgEl("svg", { width: "100%", height: "100%", preserveAspectRatio: "none", overflow: "visible" });
      svg.style.cssText = `position:absolute;left:0;top:0;transform:${flip}`;
      let shape;
      if (prst === "cust") {
        const cp = customPath(cust);
        if (cp) { svg.setAttribute("viewBox", `0 0 ${cp.W} ${cp.H}`); shape = svgEl("path", { d: cp.d }); }
      } else {
        svg.setAttribute("viewBox", "0 0 100 100");
        if (PATHS[prst]) { shape = svgEl("path", { d: PATHS[prst].d }); if (PATHS[prst].rule) shape.setAttribute("fill-rule", PATHS[prst].rule); }
        else {
          const pts = star ? starPoints(+star[1], STAR_INNER[prst] || 0.5) : POLY[prst];
          shape = svgEl("polygon", { points: pts.map((q) => q.join(",")).join(" ") });
        }
      }
      if (shape) {
        shape.setAttribute("fill", PATHS[prst] && PATHS[prst].open ? "none" : fill && fill.css.startsWith("#") || fill && fill.css.startsWith("rgb") ? fill.css : fill && fill.css !== "transparent" ? "#8883" : "none");
        if (line) { shape.setAttribute("stroke", line.color); shape.setAttribute("stroke-width", line.width); shape.setAttribute("vector-effect", "non-scaling-stroke"); if (line.dash) shape.setAttribute("stroke-dasharray", line.dash); } else shape.setAttribute("stroke", "none");
        svg.appendChild(shape);
        box.appendChild(svg);
      }
    } else {
      if (fill) box.style.background = fill.css;
      if (line) box.style.border = `${line.width}px ${line.dash ? "dashed" : "solid"} ${line.color}`;
      box.style.boxSizing = "border-box";
      if (ELLIPSE.has(prst)) box.style.borderRadius = "50%";
      else if (ROUND.has(prst)) {
        const adj = deep(geom, "gd").find((gd) => gd.getAttribute("name") === "adj");
        const f = adj ? num((adj.getAttribute("fmla") || "").replace(/[^0-9.-]/g, "")) / 100000 : 0.16667;
        box.style.borderRadius = Math.min(p.w, p.h) * clamp(f, 0, 0.5) + "px";
      }
      if (p.flipH || p.flipV) box.style.transform = flip;
    }
    wrap.appendChild(box);

    const tx = kid(sp, "txBody");
    if (tx && deep(tx, "p").some((q) => deep(q, "t").length || deep(q, "fld").length)) {
      const chain = textChain(cx, inh, tx);
      wrap.appendChild(drawText(tx, chain, cx, p, ph, inh));
    }
    parent.appendChild(wrap);
  }

  // Style layers, lowest priority first: presentation default, master text style, master / layout / shape lists.
  function textChain(cx, inh, tx) {
    const chain = [];
    if (cx.defaultText) chain.push(cx.defaultText);
    if (inh && cx.master && cx.master.tx) {
      const key = inh.type === "title" ? "titleStyle" : inh.type === "body" || inh.type === "subTitle" ? "bodyStyle" : "otherStyle";
      const s = kid(cx.master.tx, key);
      if (s) chain.push(s);
    } // plain text boxes use the presentation default only, like PowerPoint
    if (inh && inh.mas && inh.mas.lst) chain.push(inh.mas.lst);
    if (inh && inh.lay && inh.lay.lst) chain.push(inh.lay.lst);
    const own = kid(tx, "lstStyle");
    if (own) chain.push(own);
    return chain;
  }

  function drawText(tx, chain, cx, p, ph, inh) {
    // bodyPr is inherited slide -> layout -> master
    const bps = [kid(tx, "bodyPr"), inh && inh.lay && inh.lay.body, inh && inh.mas && inh.mas.body].filter(Boolean);
    const bAttr = (n) => { const b = bps.find((x) => x.hasAttribute(n)); return b ? b.getAttribute(n) : null; };
    const inset = (n, d) => (bAttr(n) != null ? num(bAttr(n)) : d) / EMU;
    const body = mk("div", "sl-tx");
    const anchor = bAttr("anchor");
    body.style.cssText = `position:absolute;inset:0;box-sizing:border-box;display:flex;flex-direction:column;justify-content:${anchor === "ctr" ? "center" : anchor === "b" ? "flex-end" : "flex-start"};padding:${inset("tIns", 45720)}px ${inset("rIns", 91440)}px ${inset("bIns", 45720)}px ${inset("lIns", 91440)}px;overflow:visible;`;
    if (bAttr("wrap") === "none") body.style.whiteSpace = "pre";
    const fitOwner = bps.find((x) => kid(x, "normAutofit") || kid(x, "spAutoFit") || kid(x, "noAutofit"));
    const fit = fitOwner && kid(fitOwner, "normAutofit");
    // the file's own scale is only trusted on the shape that carries it
    const own = bps[0] && kid(bps[0], "normAutofit");
    const fontScale = own && own.hasAttribute("fontScale") ? num(own.getAttribute("fontScale")) / 100000 : 1;
    const lnRed = own && own.hasAttribute("lnSpcReduction") ? num(own.getAttribute("lnSpcReduction")) / 100000 : 0;
    const vert = bAttr("vert");
    if (vert && /vert/.test(vert)) { body.style.writingMode = "vertical-rl"; }
    else if (fit) body.dataset.fit = "norm";
    else if (fitOwner && kid(fitOwner, "spAutoFit")) body.dataset.fit = "sp";
    body.style.setProperty("--fsc", fontScale);
    body.style.setProperty("--lnr", lnRed);
    const holder = mk("div", "sl-ti");
    holder.style.cssText = "display:flex;flex-direction:column;flex:none;";
    body.appendChild(holder);
    const fs = (px) => `calc(${px}px * var(--fsc))`;
    const defFf = fontFamily(ph && normType(ph.getAttribute("type")) === "title" ? "+mj-lt" : "+mn-lt", cx.theme) || '"Carlito",sans-serif';
    usedFams.add(famOf(defFf));

    const defColor = "#" + (cx.theme.colors[cx.clrMap.tx1 || "dk1"] || "000000");
    const counters = [];
    let pi = -1;
    for (const para of kids(tx, "p")) {
      pi++;
      const pPr = kid(para, "pPr");
      const lvl = Math.min(8, Math.max(0, num(pPr && pPr.getAttribute("lvl"))));
      let props = { run: {} };
      for (const lst of chain) props = merge(props, readPPr(kid(lst, "lvl" + (lvl + 1) + "pPr"), cx));
      props = merge(props, readPPr(pPr, cx));
      props.run = { ...props.run, ...readRPr(kid(pPr, "defRPr"), cx) };

      const row = mk("div", "sl-p");
      row.dataset.pi = pi;
      const sizePx = (props.run.sz || 1800) / 100 * PT;
      const marL = (props.marL || 0) / EMU, indent = (props.indent || 0) / EMU;
      row.style.marginLeft = marL + "px";
      row.style.textIndent = indent + "px";
      row.style.textAlign = ({ ctr: "center", r: "right", just: "justify", dist: "justify" })[props.algn] || "left";
      const ls = props.lnSpc;
      const lh = (ff) => ls && ls.px ? ls.px + "px" : `calc(${lhFactor(ff)} * max(0.6, ${ls ? ls.pct : 1} - var(--lnr)))`;
      row.style.lineHeight = lh(defFf);
      row.style.fontFamily = defFf;
      const sp = (v) => (v ? (v.px != null ? v.px : v.pct * sizePx * lhFactor(defFf)) : 0);
      if (props.spcBef) row.style.marginTop = `calc(${sp(props.spcBef)}px * (1 - var(--lnr)))`;
      if (props.spcAft) row.style.marginBottom = `calc(${sp(props.spcAft)}px * (1 - var(--lnr)))`;
      row.style.fontSize = fs(sizePx);
      row.style.overflowWrap = "break-word";

      // bullets
      const bu = props.bu;
      if (bu && bu.type !== "none" && para.children.length && (deep(para, "t").some((t) => t.textContent) || false)) {
        let label;
        if (bu.type === "auto") {
          counters.length = Math.min(counters.length, lvl + 1);
          counters[lvl] = counters[lvl] == null ? (bu.start || 1) : counters[lvl] + 1;
          label = autoNumber(bu.auto, counters[lvl]);
        } else { counters.length = Math.min(counters.length, lvl); label = bulletChar(bu, props.buFont); }
        const b = mk("span", "sl-bu", label);
        const hang = indent < 0 ? -indent : sizePx;
        b.style.cssText = `display:inline-block;width:calc(${hang}px * var(--fsc));text-indent:0;white-space:nowrap;${props.buColor ? "color:" + props.buColor + ";" : ""}${props.buSize ? "font-size:" + props.buSize * 100 + "%;" : ""}`;
        if (!props.buColor && props.run.color) b.style.color = props.run.color;
        row.appendChild(b);
      } else if (!bu || bu.type === "none") counters.length = Math.min(counters.length, lvl);

      let any = false, firstRp = null, maxSz = 0;
      for (const r of kids(para)) {
        const n = r.localName;
        if (n === "br") { row.appendChild(document.createElement("br")); continue; }
        if (n !== "r" && n !== "fld") continue;
        const t = kid(r, "t");
        const text = t ? t.textContent : "";
        if (!text) continue;
        const rp = { ...props.run, ...readRPr(kid(r, "rPr"), cx) };
        const link = dig(r, "rPr", "hlinkClick");
        const span = mk(link ? "a" : "span", "sl-r", text);
        const lrel = link && cx.rels.get(relId(link, "id"));
        if (lrel && lrel.external && /^(https?:|mailto:)/i.test(lrel.target)) { span.dataset.href = lrel.target; span.style.cursor = "pointer"; }
        span.style.color = rp.color || defColor;
        if (link) { span.style.color = "#" + (cx.theme.colors.hlink || "0563C1"); span.style.textDecoration = "underline"; }
        if (rp.sz) span.style.fontSize = fs(rp.sz / 100 * PT);
        if (rp.b) span.style.fontWeight = "700";
        if (rp.i) span.style.fontStyle = "italic";
        const deco = [];
        if (rp.u) deco.push("underline");
        if (rp.strike) deco.push("line-through");
        if (deco.length) span.style.textDecoration = deco.join(" ");
        if (rp.baseline) { span.style.verticalAlign = rp.baseline > 0 ? "super" : "sub"; span.style.fontSize = fs((rp.sz || 1800) / 100 * PT * 0.65); }
        if (rp.cap === "all") span.style.textTransform = "uppercase";
        if (rp.spc) span.style.letterSpacing = rp.spc / 100 * PT + "px";
        const ff = fontFamily(rp.font, cx.theme) || fontFamily(ph && normType(ph.getAttribute("type")) === "title" ? "+mj-lt" : "+mn-lt", cx.theme);
        if (ff) { span.style.fontFamily = ff; if (!(ls && ls.px)) span.style.lineHeight = lh(ff); }
        row.appendChild(span);
        if (!firstRp) firstRp = { rp, ff };
        maxSz = Math.max(maxSz, rp.sz || props.run.sz || 1800);
        any = true;
      }
      if (maxSz) row.style.fontSize = fs(maxSz / 100 * PT); // the line box follows the runs, not the paragraph default
      const bul = row.querySelector(".sl-bu");
      if (bul && firstRp) { // a bullet follows the size and font of the text it leads
        if (firstRp.rp.sz && !props.buSize) bul.style.fontSize = fs(firstRp.rp.sz / 100 * PT);
        if (firstRp.ff && props.bu && props.bu.type === "auto") bul.style.fontFamily = firstRp.ff;
      }
      if (!any && !row.querySelector(".sl-bu")) { const e = mk("span", "", "​"); const ep = kid(para, "endParaRPr"); if (ep && ep.hasAttribute("sz")) row.style.fontSize = fs(num(ep.getAttribute("sz")) / 100 * PT); row.appendChild(e); }
      else if (!any) row.appendChild(mk("span", "", "​"));
      holder.appendChild(row);
    }
    // space before the first paragraph and after the last one is not applied (PowerPoint / LibreOffice behaviour)
    if (holder.firstElementChild) holder.firstElementChild.style.marginTop = "0";
    if (holder.lastElementChild) holder.lastElementChild.style.marginBottom = "0";
    return body;
  }

  async function drawPic(parent, pic, cx, g) {
    const p = place(dig(pic, "spPr", "xfrm"), g);
    const blip = dig(pic, "blipFill", "blip");
    if (!p || !blip) return;
    const rel = cx.rels.get(relId(blip));
    const url = rel && !rel.external ? await imageUrl(rel.target) : "";
    if (!url) return;
    const wrap = mk("div", "sl-pic");
    css(wrap, p);
    wrap.style.overflow = "hidden";
    const src = dig(pic, "blipFill", "srcRect");
    const cl = src ? num(src.getAttribute("l")) / 100000 : 0, ct = src ? num(src.getAttribute("t")) / 100000 : 0;
    const cr = src ? num(src.getAttribute("r")) / 100000 : 0, cb = src ? num(src.getAttribute("b")) / 100000 : 0;
    const vw = Math.max(0.05, 1 - cl - cr), vh = Math.max(0.05, 1 - ct - cb);
    const img = mk("img");
    img.src = url;
    img.alt = "";
    img.draggable = false;
    img.style.cssText = `position:absolute;width:${100 / vw}%;height:${100 / vh}%;left:${-cl / vw * 100}%;top:${-ct / vh * 100}%;max-width:none;user-select:none;pointer-events:none;transform:scale(${p.flipH ? -1 : 1},${p.flipV ? -1 : 1})`;
    img.onerror = () => img.remove();
    wrap.appendChild(img);
    const geom = dig(pic, "spPr", "prstGeom");
    if (geom && ELLIPSE.has(geom.getAttribute("prst"))) wrap.style.borderRadius = "50%";
    else if (geom && ROUND.has(geom.getAttribute("prst"))) wrap.style.borderRadius = Math.min(p.w, p.h) * 0.16 + "px";
    const line = lineOf(kid(pic, "spPr"), null, cx);
    if (line) wrap.style.outline = `${line.width}px solid ${line.color}`;
    parent.appendChild(wrap);
  }

  async function drawFrame(parent, frame, cx, g) {
    const xf = kid(frame, "xfrm");
    const p = place(xf, g);
    if (!p) return;
    const data = dig(frame, "graphic", "graphicData");
    const tbl = data && kid(data, "tbl");
    if (tbl) { parent.appendChild(drawTable(tbl, cx, p)); return; }
    const uri = (data && data.getAttribute("uri")) || "";
    const label = /chart/i.test(uri) ? "Chart" : /diagram/i.test(uri) ? "Diagram" : "Object";
    const box = mk("div", "sl-obj", label);
    css(box, p);
    box.style.cssText += ";display:flex;align-items:center;justify-content:center;background:rgba(128,128,128,.12);border:1px dashed rgba(128,128,128,.5);color:#777;font:600 " + Math.min(28, Math.max(12, p.h / 8)) + "px sans-serif;box-sizing:border-box;";
    parent.appendChild(box);
  }

  function drawTable(tbl, cx, p) {
    const wrap = mk("div", "sl-tbl");
    css(wrap, p);
    const table = mk("table");
    table.style.cssText = `border-collapse:collapse;table-layout:fixed;width:${p.w}px;`;
    const cols = kids(dig(tbl, "tblGrid"), "gridCol").map((c) => num(c.getAttribute("w")) / EMU);
    const colgroup = mk("colgroup");
    for (const w of cols) { const c = mk("col"); c.style.width = w + "px"; colgroup.appendChild(c); }
    table.appendChild(colgroup);
    const pr = kid(tbl, "tblPr");
    const firstRow = pr && flag(pr.getAttribute("firstRow")), band = pr && flag(pr.getAttribute("bandRow"));
    const accent = "#" + (cx.theme.colors.accent1 || "4472C4");
    const rows = kids(tbl, "tr");
    rows.forEach((tr, ri) => {
      const row = mk("tr");
      row.style.height = num(tr.getAttribute("h")) / EMU + "px";
      for (const tc of kids(tr, "tc")) {
        if (flag(tc.getAttribute("hMerge")) || flag(tc.getAttribute("vMerge"))) continue;
        const cell = mk("td");
        if (tc.hasAttribute("gridSpan")) cell.colSpan = num(tc.getAttribute("gridSpan"), 1);
        if (tc.hasAttribute("rowSpan")) cell.rowSpan = num(tc.getAttribute("rowSpan"), 1);
        const tcPr = kid(tc, "tcPr");
        const pad = (n, d) => (tcPr && tcPr.hasAttribute(n) ? num(tcPr.getAttribute(n)) : d) / EMU;
        let bg = "";
        const sf = tcPr && kid(tcPr, "solidFill");
        if (sf) bg = colorFrom(sf, cx.theme, cx.clrMap) || "";
        else if (!(tcPr && kid(tcPr, "noFill"))) {
          if (firstRow && ri === 0) bg = accent;
          else if (band) bg = ri % 2 ? "rgba(128,128,128,.10)" : "rgba(128,128,128,.20)";
        }
        cell.style.cssText = `background:${bg};padding:${pad("marT", 45720)}px ${pad("marR", 91440)}px ${pad("marB", 45720)}px ${pad("marL", 91440)}px;vertical-align:${tcPr && tcPr.getAttribute("anchor") === "ctr" ? "middle" : "top"};border:1px solid ${firstRow ? "rgba(255,255,255,.6)" : "rgba(128,128,128,.45)"};overflow:hidden;`;
        const tx = kid(tc, "txBody");
        if (tx) {
          const inner = drawText(tx, [defaultText].filter(Boolean), cx, p, null);
          inner.style.cssText = "position:static;display:block;padding:0;";
          if (firstRow && ri === 0 && !sf) inner.querySelectorAll(".sl-r").forEach((s) => { if (!s.style.color || s.style.color === "rgb(0, 0, 0)" || s.style.color === "#000") s.style.color = "#fff"; s.style.fontWeight = "700"; });
          cell.appendChild(inner);
        }
        row.appendChild(cell);
      }
      table.appendChild(row);
    });
    wrap.appendChild(table);
    return wrap;
  }

  return {
    width: W, height: H, slides,
    dispose() { for (const u of urls.values()) if (u) URL.revokeObjectURL(u); urls.clear(); },
  };
}

/* ---------------------------------------------------------------- transitions + animations (read from the file) */

function parseMotion(doc) {
  const out = { transition: null, groups: [] };
  try {
    const tr = deep(doc, "transition")[0];
    if (tr) {
      const speed = { fast: 500, med: 750, slow: 1000 }[tr.getAttribute("spd") || "med"] || 750;
      let dur = speed;
      for (const a of Array.from(tr.attributes)) if (a.localName === "dur" && num(a.value)) dur = num(a.value);
      const child = Array.from(tr.children).find((c) => c.localName !== "sndAc");
      out.transition = {
        type: child ? child.localName : "fade", dir: child ? (child.getAttribute("dir") || child.getAttribute("orient") || "") : "",
        thruBlk: !!(child && child.getAttribute("thruBlk") === "1"),
        dur, advClick: tr.getAttribute("advClick") !== "0",
        advTm: tr.hasAttribute("advTm") ? num(tr.getAttribute("advTm")) : null,
      };
    }
    const seq = deep(doc, "cTn").find((c) => c.getAttribute("nodeType") === "mainSeq");
    const list = seq && kid(seq, "childTnLst");
    for (const grp of list ? kids(list, "par") : []) {
      const gc = kid(grp, "cTn");
      const cond = dig(gc, "stCondLst", "cond");
      const auto = !!cond && cond.getAttribute("delay") !== "indefinite";
      const effects = [];
      for (const c of deep(grp, "cTn")) {
        if (!c.hasAttribute("presetClass")) continue;
        const tgt = deep(c, "spTgt")[0];
        if (!tgt) continue;
        let delay = 0;
        for (let n = c; n && n !== gc; n = n.parentElement) {
          if (n.localName !== "cTn") continue;
          const d = dig(n, "stCondLst", "cond");
          if (d && /^\d+$/.test(d.getAttribute("delay") || "")) delay += num(d.getAttribute("delay"));
        }
        let dur = 0;
        for (const q of deep(c, "cTn")) { const v = q.getAttribute("dur"); if (v && /^\d+$/.test(v)) dur = Math.max(dur, num(v)); }
        const flt = (deep(c, "animEffect")[0] || { getAttribute: () => "" }).getAttribute("filter") || "";
        const px = deep(tgt, "pRg")[0];
        effects.push({
          spid: tgt.getAttribute("spid"), para: px ? num(px.getAttribute("st")) : null,
          cls: c.getAttribute("presetClass"), id: num(c.getAttribute("presetID")), sub: num(c.getAttribute("presetSubtype")),
          delay, dur: dur || 500, filter: flt,
        });
      }
      if (effects.length) out.groups.push({ auto, effects });
    }
  } catch (e) { console.warn("motion", e); }
  return out;
}
