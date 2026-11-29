// Visual theme: a warm, hand-finished look for the music player, Library, Photos, Docs and sheets.
//
// This file only adds CSS. It never changes how the app works, and it deliberately leaves the reels
// feed alone: the video player, the Videos/Music/Photos/Docs tabs at the top and the Like/Share rail.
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
/* the new palette, scoped to the screens being restyled so the reels feed keeps its own colours */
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
body .disc{
  background:repeating-radial-gradient(circle at 50% 50%,#0f0a08 0 2px,#1b1411 3px 4px);
  box-shadow:0 34px 60px -26px rgba(0,0,0,.85),0 0 0 7px rgba(255,236,214,.035),0 0 0 8px rgba(255,236,214,.07);
}
body .disc .lbl{
  inset:32%;font-family:var(--serif);font-style:italic;font-weight:600;color:#1f120c;
  background:radial-gradient(circle at 34% 28%,color-mix(in srgb,var(--a1) 70%,#fff3e2),color-mix(in srgb,var(--a2) 85%,#7a3d22));
  box-shadow:inset 0 0 0 3px rgba(255,244,228,.35),inset 0 0 0 10px rgba(30,14,8,.12),0 0 0 4px #0d0807;
}
body .disc .lbl::after{background:#120c09;box-shadow:0 0 0 2px rgba(255,244,228,.3)}
body .eq{gap:4px;height:22px;margin:30px 0 16px}
body .eq i{width:4px;background:linear-gradient(var(--honey),var(--ember))}
body #mTitle{font-family:var(--serif);font-weight:600;font-size:clamp(24px,7vw,32px);letter-spacing:-.01em;line-height:1.15;color:var(--paper)}
body #mArtist{font-size:16px;font-weight:500;color:var(--honey);opacity:1;margin-top:10px}
body #mAlbum{font-family:var(--serif);font-style:italic;font-size:14px;letter-spacing:0;opacity:.62;margin-top:6px}
body #stage.music #seek::-webkit-slider-runnable-track{height:4px;background:linear-gradient(to right,var(--paper) var(--p,0%),rgba(255,236,214,.2) var(--p,0%))}
body #stage.music #seek::-webkit-slider-thumb{background:var(--paper);box-shadow:0 0 0 4px rgba(255,106,77,.4)}
body #stage.music #playBtn,body #stage.music #playBtn:hover{background:var(--paper);color:#1d110b;border:0}
body #stage.music #time{color:var(--clay)}

/* ---------- Library drawer ---------- */
body #drawer{background:var(--grain),var(--ink);box-shadow:14px 0 50px rgba(0,0,0,.6)}
body .dsec{border-bottom-color:var(--rule)}
body .dhead h3{font-family:var(--serif);font-weight:600;font-size:27px;letter-spacing:-.01em;color:var(--paper)}
body .dhead .mark{background:var(--ember);color:#24130d;box-shadow:none;border-radius:11px 11px 11px 4px}
body #closeDrawer{background:rgba(255,236,214,.08);border:0}
body .tab{background:rgba(255,236,214,.07);color:#d8c9ba}
body .tab.active{background:var(--paper);color:#1d110b}
body .item{border-radius:18px 18px 18px 8px}
body .item .av{border-radius:14px 14px 14px 5px;background:linear-gradient(140deg,hsl(var(--h) 34% 47%),hsl(calc(var(--h) + 24) 38% 29%));color:#fff3e4}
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
#docsApp .dx-empty .dx-btn{margin-top:14px!important}
#docsApp .dx-btn{background:var(--ember);color:#24130d;font-weight:700;border-radius:14px 14px 14px 5px}
#docsApp .dx-toast,body .dx-toast{background:rgba(36,27,22,.95);color:var(--paper);border:1px solid var(--rule)}
`;

export function applyLook() {
  if (document.getElementById("lookCss")) return;
  const s = document.createElement("style");
  s.id = "lookCss";
  s.textContent = LOOK_CSS;
  document.head.appendChild(s);
}
