// ReelPlay visual system.
// A restrained product UI inspired by Linear, Stripe, and Notion:
// strong type hierarchy, deliberate spacing, quiet surfaces, and clear controls.
// This layer is visual only; playback and library behavior stay untouched.

import LOOK_CSS from "./ui/look.css?raw";

const $id = (i) => document.getElementById(i);
const ICON_PREV = "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M6 5h2.2v14H6zM20 5.2v13.6L9.2 12z'/></svg>";
const ICON_NEXT = "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M15.8 5H18v14h-2.2zM4 5.2v13.6L14.8 12z'/></svg>";

function navButton(cls, label, svg, key) {
  const b = document.createElement("button");
  b.className = "cbtn mnav " + cls;
  b.setAttribute("aria-label", label);
  b.innerHTML = svg;
  b.addEventListener("click", () => window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
  return b;
}

function buildMusicExtras() {
  const play = $id("playBtn");
  if (!$id("music") || !play || !play.parentNode || play.parentNode.querySelector(".mnav")) return;
  play.parentNode.insertBefore(navButton("mprev", "Previous song", ICON_PREV, "k"), play);
  play.parentNode.insertBefore(navButton("mnext", "Next song", ICON_NEXT, "j"), play.nextSibling);
}

export function applyLook() {
  if (document.getElementById("lookCss")) return;
  const s = document.createElement("style");
  s.id = "lookCss";
  s.textContent = LOOK_CSS;
  document.head.appendChild(s);
  buildMusicExtras();

  // Themes are loaded by main.js after this module. Re-append once after startup so
  // the product system always wins over decorative theme CSS without changing behavior.
  const reinforce = () => {
    if (s.parentNode) document.head.appendChild(s);
  };
  if (typeof queueMicrotask === "function") queueMicrotask(reinforce);
  setTimeout(reinforce, 0);
}
