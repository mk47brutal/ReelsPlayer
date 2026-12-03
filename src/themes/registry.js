// The list of looks. "preview" is a small hand-built mock of each theme (styled in picker.css).
export const STANDARD = {
  id: "default", name: "Default", desc: "The plain ReelPlay look.",
  preview: `<span class="a">Videos&ensp;Music&ensp;Docs</span><i class="b"></i><span class="c">Night Drive</span><span class="d">Camera • 12 / 80</span><i class="e"></i>`,
};

export const EXCLUSIVE = [
  { id: "chrome", name: "CHROME//2000", tone: "light", desc: "Brushed silver, ice-blue light and compact bevelled controls.",
    preview: `<span class="a">CHROME//2000</span><span class="b">▶ TRK 07 &nbsp;02:41</span><i class="c"></i><i class="d"></i><i class="e"></i><i class="f"></i>` },
  { id: "archive", name: "ARCHIVE 09", tone: "dark", desc: "Dark academia: charcoal, antique gold and a cream-serif film archive.",
    preview: `<span class="a">Archive 09</span><span class="b">Reel the Ninth</span><span class="c">Catalogued in the east wing</span><span class="d">PDF</span><i class="e"></i>` },
  { id: "press", name: "PRESS / EDITION", tone: "light", desc: "Swiss editorial layout: off-white stock, heavy type, black and signal red.",
    preview: `<span class="a">PRESS /<br>EDITION</span><i class="b"></i><span class="c"><b>01</b> Videos</span><span class="d"><b>02</b> Music</span>` },
  { id: "terminal", name: "AFTERHOURS TERMINAL", tone: "dark", desc: "Phosphor green and amber on black, monospaced, block progress.",
    preview: `<span class="a">~/reelplay_</span><span class="b">&gt; play night.mp4</span><span class="c">## library [128]</span><i class="d"></i>` },
  { id: "flashback", name: "FLASHBACK CLUB", tone: "dark", desc: "2000s indie nights: flash prints, film grain, black and white.",
    preview: `<i class="a"></i><i class="b"></i><span class="c">flashback<br>club</span><span class="d">SAT. 2AM</span>` },
  { id: "eden", name: "EDEN.exe", tone: "light", desc: "Calm solarpunk: oat cream, forest green and soft organic shapes.",
    preview: `<i class="a"></i><i class="b"></i><span class="c">EDEN.exe</span><span class="d">growing quietly</span><i class="e"></i>` },
  { id: "hardcut", name: "HARD CUT", tone: "dark", desc: "Neo-brutalist cobalt and yellow with thick black edges.",
    preview: `<span class="a">HARD<br>CUT</span><i class="b"></i><span class="c">PLAY ▶</span><i class="d"></i>` },
  { id: "still", name: "STILL", tone: "light", desc: "Japanese minimalism: warm grey, soft black, hairlines and space.",
    preview: `<span class="a">STILL</span><i class="b"></i><i class="c"></i><span class="d">quiet afternoon</span>` },
  { id: "dream", name: "DREAM SIGNAL", tone: "dark", desc: "Muted vaporwave: dusty pink, sea turquoise and old desktop windows.",
    preview: `<i class="a"></i><i class="b"></i><span class="c">□ ×</span><span class="d">DREAM SIGNAL</span>` },
  { id: "noir", name: "NOIR 1926", tone: "dark", desc: "Art Deco black and antique gold with stepped frames and engraved capitals.",
    preview: `<i class="a"></i><span class="b">NOIR</span><span class="c">— 1926 —</span>` },
  { id: "pulse", name: "PULSE", tone: "dark", desc: "A loud night beat: graphite plum, electric lime, violet and meter bars.",
    preview: `<span class="a">PULSE</span><i class="b"></i><span class="c">▶</span><i class="d"></i>` },
  { id: "gallery", name: "GALLERY", tone: "light", desc: "A white-walled exhibition: matted prints, wall labels and serif titles.",
    preview: `<i class="a"></i><i class="b"></i><span class="c">Gallery</span><span class="d">No. 12 • Camera</span>` },
  { id: "blueprint", name: "BLUEPRINT", tone: "dark", desc: "A drafting table: blueprint blue, fine grid, white lines and amber pencil.",
    preview: `<span class="a">BLUEPRINT</span><i class="b"></i><i class="c"></i><span class="d">SHEET 01 — SCALE 1:1</span>` },
  { id: "transit", name: "TRANSIT", tone: "light", desc: "Station signs: navy bands, an orange line and a stop on every title.",
    preview: `<span class="a">TRANSIT</span><i class="b"></i><i class="c"></i><i class="d"></i><span class="e">Videos<br>Music<br>Docs</span>` },
];

export const findTheme = (id) => EXCLUSIVE.find((t) => t.id === id) || STANDARD;
