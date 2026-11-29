// Visual theme: a warm, hand-finished look for the music player, Library, Photos, Docs and sheets.
//
// This file only adds CSS. It never changes how the app works. The video screen (tabs, side rail,
// title and playback bar) gets colours only: its sizes and positions come from main.js.
//
// Design notes (so later edits keep the feel):
//  - Warm "ink" blacks and cream "paper" text instead of cold greys and pure white.
//  - One accent (ember) used sparingly; honey is its quiet partner.
//  - Headings use the phone's own serif font, so nothing has to be downloaded.
//  - Every tile and badge keeps one tighter corner (bottom-left), a small hand-cut detail.
//  - A faint paper grain on big surfaces. It is a static image, so it costs nothing while scrolling.
//  - No backdrop blur and no big blurred blobs: they made scrolling heavy on phones.

const GRAIN = "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='180' height='180'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 1  0 0 0 0 .9  0 0 0 0 .8  0 0 0 .05 0'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>\")";

const LOOK_CSS = `
:root{
  --serif:ui-serif,"Iowan Old Style","Palatino Linotype",Palatino,Georgia,"Noto Serif",serif;
  --ink:#15100d;--ink2:#1d1612;--ink3:#271e19;
  --paper:#f4e9db;--clay:#a89888;--rule:rgba(255,236,214,.1);
  --ember:#ff6a4d;--honey:#f0b35a;
  --grain:${GRAIN};
}
/* album colours come from each song's name; blend them toward warm tones so they never look neon */
#music{--a1:color-mix(in srgb,var(--c1,#ff6a4d) 52%,#c98a62);--a2:color-mix(in srgb,var(--c2,#f0b35a) 48%,#b9803f)}
/* the palette for the panels and screens */
#music,#drawer,#gallery,#docsApp,#plsheet,#empty,#sheets{
  --accent:var(--ember);--card:var(--ink2);--card2:var(--ink3);--panel:var(--ink);--panel2:var(--ink3);
  --line:var(--rule);--mut:var(--clay);--bg:var(--ink);
}

/* ---------- buttons, toast, inputs ---------- */
body .btn:not(.ghost){background:var(--ember);color:#24130d;font-weight:700;box-shadow:none;border-radius:14px 14px 14px 5px}
body .btn:not(.ghost):hover{background:#ff7d63}
body .btn.ghost{background:rgba(255,236,214,.08);color:var(--paper);border-radius:14px 14px 14px 5px}
body #toast{background:rgba(36,27,22,.94);border:1px solid var(--rule);border-radius:16px 16px 16px 5px;backdrop-filter:none;-webkit-backdrop-filter:none;color:var(--paper);box-shadow:0 12px 30px -10px rgba(0,0,0,.6)}
body #searchIn,body #speedSel,body #sleepSel,body #sortSel{background:var(--ink3);border:1px solid var(--rule);color:var(--paper);border-radius:14px}
body #searchIn:focus,body #speedSel:focus,body #sleepSel:focus,body #sortSel:focus{border-color:rgba(255,106,77,.65)}

/* ---------- video screen: colours and shadows only, nothing that changes size or position ---------- */
body #stage:not(.fs):not(.music),body #stage:not(.fs):not(.music) #vwrap{background:#100b09}
body #stage:not(.fs):not(.music) #v{background:#100b09}
body #stage::before{background:linear-gradient(rgba(16,9,6,.55),transparent)}
body #modebar{width:max-content}
body #modebar.tight{left:10px;transform:none}
body #stage.idle #modebar.tight{transform:translateY(-10px)}
body #modebar button{color:rgba(244,233,219,.56);text-shadow:0 1px 4px rgba(16,9,6,.7)}
body #modebar button.active{color:var(--paper)}
body #mind{background:var(--accent)}
body #searchTop:not(.on){color:var(--paper)}
body #searchTop{filter:drop-shadow(0 1px 4px rgba(16,9,6,.65))}
body #rail .rbtn{filter:drop-shadow(0 1px 4px rgba(16,9,6,.65))}
body #rail .rbtn:not(.on){color:var(--paper)}
body #rail .rbtn.on{color:var(--accent)}
body #rail .rbtn small{text-shadow:0 1px 3px rgba(16,9,6,.75)}
body #heartpop{color:var(--accent)}
body #pausehint{color:var(--paper)}
body #vtitle{color:var(--paper);text-shadow:0 1px 8px rgba(16,9,6,.65)}
body #vsub{color:#cbbba9;opacity:1;text-shadow:0 1px 6px rgba(16,9,6,.65)}
body #info #vav{background:var(--ink3);color:var(--accent);border-color:rgba(244,233,219,.82);box-shadow:0 6px 18px rgba(10,5,2,.45)}
body #stage:not(.music) #bar{background:linear-gradient(transparent,rgba(16,9,6,.8) 58%)}
body #stage:not(.music) #bar #seek::-webkit-slider-runnable-track{background:linear-gradient(to right,var(--accent) var(--p,0%),rgba(244,233,219,.2) var(--p,0%))}
body #stage:not(.music) #bar #seek::-webkit-slider-thumb{background:var(--paper);box-shadow:0 0 0 5px color-mix(in srgb,var(--accent) 26%,transparent),0 3px 12px rgba(10,5,2,.5)}
body #stage:not(.music) #bar #playBtn,body #stage:not(.music) #bar #playBtn:hover{background:rgba(244,233,219,.1);border-color:rgba(244,233,219,.2);color:var(--paper)}
body #stage:not(.music) #bar #muteBtn,body #stage:not(.music) #bar #fsBtn{color:var(--paper)}
body #stage:not(.music) #bar #time{color:#ddcdbb}
body #vol::-webkit-slider-runnable-track{background:rgba(244,233,219,.22)}
body #vol::-webkit-slider-thumb{background:var(--paper)}
body #scopepill{background:rgba(36,27,22,.9);border-color:var(--rule);color:var(--paper)}

/* ---------- music player ---------- */
body #music{
  background:radial-gradient(120% 70% at 50% 0%,color-mix(in srgb,var(--a1) 30%,#1a120e),#120d0a 74%);
  color:var(--paper);
}
body #music::before{
  filter:none;opacity:.55;
  background:radial-gradient(circle,color-mix(in srgb,var(--a2) 30%,transparent),transparent 62%);
}
body #music::after{content:"";position:absolute;inset:0;background-image:var(--grain);pointer-events:none;z-index:0}

/* record sleeve with the vinyl sliding out of it */
body .deck{--s:min(58vw,33vh,290px);position:relative;flex:none;width:calc(var(--s)*1.34);height:var(--s);margin-right:0}
body .sleeve{
  position:absolute;left:0;top:0;width:var(--s);height:var(--s);z-index:2;overflow:hidden;
  border-radius:10px 10px 10px 4px;
  box-shadow:0 34px 50px -24px rgba(0,0,0,.95),0 0 0 1px rgba(255,236,214,.08);
  background:
    var(--grain),
    radial-gradient(circle at var(--sx,68%) var(--sy,28%),color-mix(in srgb,var(--honey) 88%,#fff) 0 16%,transparent 16.6%),
    radial-gradient(circle at var(--sx,68%) var(--sy,28%),rgba(255,236,214,.2) 0 26%,transparent 26.6%),
    radial-gradient(150% 72% at 8% 114%,color-mix(in srgb,var(--a2) 52%,#150d0a) 0 58%,transparent 58.6%),
    radial-gradient(120% 62% at 96% 120%,color-mix(in srgb,var(--a1) 38%,#0f0a08) 0 56%,transparent 56.6%),
    linear-gradient(165deg,var(--a1),color-mix(in srgb,var(--a2) 55%,#2a140c));
}
body .sleeve::before{content:"";position:absolute;inset:9px;border:1px solid rgba(255,236,214,.34);border-radius:5px 5px 5px 2px;pointer-events:none}
body .sleeve::after{
  content:attr(data-i);position:absolute;left:18px;bottom:2px;
  font-family:var(--serif);font-style:italic;font-weight:600;font-size:calc(var(--s)*.34);line-height:1;
  color:rgba(255,244,228,.92);text-shadow:0 3px 0 rgba(0,0,0,.14);
}
body .sl-side{position:absolute;left:19px;top:18px;font:700 9px/1 system-ui,sans-serif;letter-spacing:.22em;color:rgba(255,236,214,.82)}
body .sl-alb{position:absolute;right:19px;top:16px;max-width:52%;text-align:right;font:italic 12px/1.25 var(--serif);color:rgba(255,236,214,.86)}
body .deck .disc{position:absolute;left:calc(var(--s)*.34);top:calc(var(--s)*.03);width:calc(var(--s)*.94);z-index:1;transition:left .9s cubic-bezier(.22,1,.36,1)}
body #music.playing .deck .disc{left:calc(var(--s)*.4)}
body .disc{
  background:repeating-radial-gradient(circle at 50% 50%,#0f0a08 0 2px,#1b1411 3px 4px);
  box-shadow:0 24px 40px -22px rgba(0,0,0,.9),0 0 0 1px rgba(255,236,214,.07);
}
body .disc .lbl{
  inset:33%;font-family:var(--serif);font-style:italic;font-weight:600;color:#1f120c;
  background:radial-gradient(circle at 34% 28%,color-mix(in srgb,var(--a1) 70%,#fff3e2),color-mix(in srgb,var(--a2) 85%,#7a3d22));
  box-shadow:inset 0 0 0 3px rgba(255,244,228,.35),inset 0 0 0 9px rgba(30,14,8,.12),0 0 0 4px #0d0807;
}
body .disc .lbl::after{background:#120c09;box-shadow:0 0 0 2px rgba(255,244,228,.3)}

/* animated waveform replaces the five little bars */
body .eq{display:none}
body .wave{display:flex;align-items:center;justify-content:center;gap:3px;height:36px;margin:30px 0 14px}
body .wave i{width:3px;height:100%;border-radius:2px;background:linear-gradient(var(--honey),var(--ember));transform:scaleY(var(--h,.4));opacity:.92}
body #music.playing .wave i{animation:lookWave var(--d,1s) ease-in-out var(--dl,0s) infinite}
@keyframes lookWave{0%,100%{transform:scaleY(calc(var(--h,.5)*.3))}50%{transform:scaleY(1)}}

body #mTitle{font-family:var(--serif);font-weight:600;font-size:clamp(24px,7vw,32px);letter-spacing:-.01em;line-height:1.15;color:var(--paper)}
body #mArtist{font-size:16px;font-weight:500;color:var(--honey);opacity:1;margin-top:10px}
body #mAlbum{font-family:var(--serif);font-style:italic;font-size:14px;letter-spacing:0;opacity:.62;margin-top:6px}

/* controls: previous / play / next */
body .mnav{display:none;flex:none;width:44px;height:44px;border-radius:50%;align-items:center;justify-content:center;color:var(--paper)}
body #stage.music .mnav{display:flex}
body .mnav svg{width:22px;height:22px;fill:currentColor}
body .mnav:active{background:rgba(255,236,214,.14)}
body #stage.music #ctrl{gap:6px}
body #stage.music #time{margin-left:8px}
body #stage.music #seek::-webkit-slider-runnable-track{height:4px;background:linear-gradient(to right,var(--paper) var(--p,0%),rgba(255,236,214,.2) var(--p,0%))}
body #stage.music #seek::-webkit-slider-thumb{background:var(--paper);box-shadow:0 0 0 4px rgba(255,106,77,.4)}
body #stage.music #playBtn,body #stage.music #playBtn:hover{background:var(--paper);color:#1d110b;border:0;width:52px;height:52px;box-shadow:0 10px 24px -10px rgba(255,106,77,.7)}
body #stage.music #time{color:var(--clay)}

/* ---------- Library drawer ---------- */
body #drawer{background:var(--grain),var(--ink);box-shadow:14px 0 50px rgba(0,0,0,.6)}
body #drawer:not(.open){box-shadow:none} /* closed, its shadow would darken the left edge of the screen */
body .dsec{border-bottom-color:var(--rule)}
body .dhead h3{font-family:var(--serif);font-weight:600;font-size:27px;letter-spacing:-.01em;color:var(--paper)}
body .dhead .mark{background:var(--ember);color:#24130d;box-shadow:none;border-radius:11px 11px 11px 4px}
body #closeDrawer{background:rgba(255,236,214,.08);border:0}
body .tab{background:rgba(255,236,214,.07);color:#d8c9ba}
body .tab.active{background:var(--paper);color:#1d110b}
body .item{border-radius:18px 18px 18px 8px}
body .item .av{
  border-radius:14px 14px 14px 5px;color:#fff3e4;overflow:hidden;box-shadow:inset 0 0 0 1px rgba(255,236,214,.14);
  background:
    radial-gradient(circle at 74% 26%,rgba(255,236,214,.6) 0 13%,transparent 14%),
    radial-gradient(130% 70% at 8% 118%,hsl(calc(var(--h) + 20) 42% 17%) 0 56%,transparent 57%),
    linear-gradient(150deg,hsl(var(--h) 38% 52%),hsl(calc(var(--h) + 24) 42% 31%));
}
body .item .av svg{opacity:.9;filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))}
body .item .nm{color:var(--paper)}
body .item .fd{color:#9d8e80}
body .item.active{background:rgba(255,106,77,.13)}
body .item.active .nm{color:#ffab95}
body .item .hrt,body .gt .hrt{color:var(--ember)}
body .item .pb{background:rgba(255,236,214,.12)}
body .item .pb i{background:var(--ember)}
body .slbl{color:var(--clay)}
body .swrow{border-bottom-color:var(--rule)}
body .swrow small{color:var(--clay)}
body #clearHist{color:var(--clay)}
body .sw{background:#3d322b}
body .sw.on{background:var(--ember)}
body .sw::after{background:var(--paper)}

/* ---------- Photos ---------- */
body #gallery{background:var(--grain),var(--ink)}
body .ghead h2{font-family:var(--serif);font-weight:600;font-size:28px;letter-spacing:-.01em;color:var(--paper)}
body .gbtn{background:var(--ink3);border:1px solid var(--rule);color:var(--paper);border-radius:13px 13px 13px 5px}
body #ggrid{gap:7px;padding:2px 10px calc(24px + var(--bot))}
body .gt{border-radius:14px 14px 14px 5px;background:var(--ink3);box-shadow:0 8px 18px -10px rgba(0,0,0,.7)}
/* a magazine-style mosaic: every ninth photo is shown large */
body #ggrid{grid-auto-flow:dense}
body .gt:nth-child(9n+2){grid-column:span 2;grid-row:span 2;border-radius:18px 18px 18px 6px}
body .gempty{color:var(--clay)}

/* ---------- first-run / empty screen ---------- */
body #empty{background:radial-gradient(90% 55% at 50% 0%,rgba(255,106,77,.16),transparent 70%),var(--grain),var(--ink)!important}
body .elogo{background:var(--ember);color:#24130d;border-radius:30px 30px 30px 10px;box-shadow:0 22px 46px -16px rgba(255,106,77,.5);animation:none}
body .etitle{font-family:var(--serif);font-weight:600;letter-spacing:-.01em;background:none;-webkit-text-fill-color:var(--paper);color:var(--paper)}
body #emptyText{color:var(--clay)}
body .esub{color:#857868}

/* ---------- playlist sheet and settings sheets ---------- */
body #plsheet{background:var(--grain),#1a130f;border-radius:26px 26px 0 0}
body .plnew input{background:var(--ink3);color:var(--paper)}
body .plrow .plchk{color:var(--ember)}
body #sheets .sheet{background:var(--grain),#1a130f;border-top:1px solid var(--rule)}
body .sheet h3{font-family:var(--serif);font-weight:600;letter-spacing:-.01em}
body .sheet .grab{background:#4a3c33}

/* ---------- Docs ---------- */
body #docsApp{background:var(--grain),var(--ink);color:var(--paper)}
#docsApp .dx-h{border-bottom-color:var(--rule)}
#docsApp .dx-h .ttl{font-family:var(--serif);font-weight:600;font-size:24px;letter-spacing:-.01em}
#docsApp .dx-ib{background:var(--ink3)!important;border:1px solid var(--rule);border-radius:13px 13px 13px 5px}
#docsApp .dx-search{background:var(--ink2);color:var(--paper);border-radius:16px 16px 16px 6px}
#docsApp .dx-card,#docsApp .dx-row{background:var(--ink2);border-color:var(--rule)}
#docsApp .dx-row{border-radius:16px 16px 16px 6px}
#docsApp .dx-sec{color:var(--clay)}
#docsApp .dx-empty{display:flex;flex-direction:column;align-items:center;gap:6px;color:var(--clay)}
#docsApp .dx-empty b{font-family:var(--serif);font-weight:600;font-size:22px;color:var(--paper);letter-spacing:-.01em}
#docsApp .dx-btn.ghost{color:var(--paper)!important}
#docsApp .dx-empty .dx-btn{margin-top:14px!important}
#docsApp .dx-btn{background:var(--ember);color:#24130d;font-weight:700;border-radius:14px 14px 14px 5px}
#docsApp .dx-toast,body .dx-toast{background:rgba(36,27,22,.95);color:var(--paper);border:1px solid var(--rule)}
`;


/* ---------- extra elements the CSS above styles ---------- */
const $id = (i) => document.getElementById(i);
const ICON_PREV = "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M6 5h2.2v14H6zM20 5.2v13.6L9.2 12z'/></svg>";
const ICON_NEXT = "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M15.8 5H18v14h-2.2zM4 5.2v13.6L14.8 12z'/></svg>";

function navButton(cls, label, svg, key) {
  const b = document.createElement("button");
  b.className = "cbtn mnav " + cls;
  b.setAttribute("aria-label", label);
  b.innerHTML = svg;
  // the app already moves between songs with the J / K keys, so reuse exactly that
  b.addEventListener("click", () => window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
  return b;
}

function buildMusicExtras() {
  const m = $id("music");
  if (!m || m.querySelector(".deck")) return;
  const disc = m.querySelector(".disc");
  const eq = m.querySelector(".eq");
  if (!disc || !eq) return;

  const deck = document.createElement("div");
  deck.className = "deck";
  const sleeve = document.createElement("div");
  sleeve.className = "sleeve";
  sleeve.innerHTML = "<span class='sl-side'>SIDE A \u00B7 33\u2153</span><span class='sl-alb'></span>";
  m.insertBefore(deck, disc);
  deck.appendChild(sleeve);
  deck.appendChild(disc);

  const wave = document.createElement("div");
  wave.className = "wave";
  for (let i = 0; i < 34; i++) {
    const bar = document.createElement("i");
    const h = 0.28 + 0.72 * Math.abs(Math.sin(i * 0.62) * Math.cos(i * 0.21 + 1));
    bar.style.setProperty("--h", h.toFixed(2));
    bar.style.setProperty("--d", (0.7 + ((i * 37) % 60) / 100).toFixed(2) + "s");
    bar.style.setProperty("--dl", "-" + (((i * 53) % 90) / 100).toFixed(2) + "s");
    wave.appendChild(bar);
  }
  m.insertBefore(wave, eq);

  const play = $id("playBtn");
  if (play && play.parentNode) {
    play.parentNode.insertBefore(navButton("mprev", "Previous song", ICON_PREV, "k"), play);
    play.parentNode.insertBefore(navButton("mnext", "Next song", ICON_NEXT, "j"), play.nextSibling);
  }

  // Keep the sleeve in step with the current song: its colours come from --c1/--c2 (set by the app);
  // here we only vary the composition and copy the album name and first letter onto it.
  const sync = () => {
    const hue = parseInt((/hsl\(\s*(\d+)/.exec(m.style.getPropertyValue("--c1")) || [])[1], 10);
    const initial = ($id("mInit") && $id("mInit").textContent) || "";
    const album = ($id("mAlbum") && $id("mAlbum").textContent) || "";
    const set = (k, v) => { if (sleeve.style.getPropertyValue(k) !== v) sleeve.style.setProperty(k, v); };
    if (!isNaN(hue)) {
      set("--sx", 24 + ((hue * 7) % 46) + "%");
      set("--sy", 18 + ((hue * 3) % 22) + "%");
    }
    if (sleeve.getAttribute("data-i") !== initial) sleeve.setAttribute("data-i", initial);
    const alb = sleeve.querySelector(".sl-alb");
    if (alb.textContent !== album) alb.textContent = album;
  };
  sync();
  new MutationObserver(sync).observe(m, { attributes: true, attributeFilter: ["style"], childList: true, subtree: true, characterData: true });
}

export function applyLook() {
  if (document.getElementById("lookCss")) return;
  const s = document.createElement("style");
  s.id = "lookCss";
  s.textContent = LOOK_CSS;
  document.head.appendChild(s);
  buildMusicExtras();
}
