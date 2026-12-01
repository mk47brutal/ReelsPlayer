// Animations for the whole app, with one on/off switch in the Library.
// Only transform, opacity and scale are animated, which the phone can draw without re-laying out the page.
const CSS = `
html[data-motion="off"] *,html[data-motion="off"] *::before,html[data-motion="off"] *::after{
  animation-duration:.01ms!important;animation-delay:0s!important;animation-iteration-count:1!important;
  transition-duration:.01ms!important;transition-delay:0s!important;scroll-behavior:auto!important}
@media (prefers-reduced-motion:no-preference){
  /* Documents: moving forward and back between screens */
  html[data-motion="on"] .mo-fwd{animation:moFwd .24s cubic-bezier(.2,.8,.2,1)}
  html[data-motion="on"] .mo-back{animation:moBack .24s cubic-bezier(.2,.8,.2,1)}
  html[data-motion="on"] #docsApp.open{animation:moUp .26s cubic-bezier(.2,.8,.2,1)}
  /* opening a document: the page settles into place */
  html[data-motion="on"] .rr{animation:moOpen .28s cubic-bezier(.2,.8,.2,1)}
  /* panels that slide up from the bottom */
  html[data-motion="on"] .rr-sheet.on .pn{animation:moSheet .26s cubic-bezier(.2,.8,.2,1)}
  html[data-motion="on"] .rr-sheet.on .bd{animation:moFade .2s ease}
  html[data-motion="on"] #cantplay{animation:moSheet .26s cubic-bezier(.2,.8,.2,1)}
  html[data-motion="on"] .rr-hlbtn.on{animation:moPop .18s ease}
  /* list rows arrive one after another */
  html[data-motion="on"] .mo-fwd .dx-row{animation:moRow .26s ease backwards}
  html[data-motion="on"] .mo-fwd .dx-row:nth-of-type(2){animation-delay:30ms}
  html[data-motion="on"] .mo-fwd .dx-row:nth-of-type(3){animation-delay:60ms}
  html[data-motion="on"] .mo-fwd .dx-row:nth-of-type(4){animation-delay:90ms}
  html[data-motion="on"] .mo-fwd .dx-row:nth-of-type(n+5){animation-delay:110ms}
  /* buttons answer the finger. "scale" leaves each button's own transform alone */
  html[data-motion="on"] :is(button,.dx-row){transition-property:scale,background-color,color,border-color,opacity,transform;transition-duration:.14s}
  html[data-motion="on"] :is(button,.dx-row):active:not(:disabled){scale:.95}
  html[data-motion="on"] .dx-row:active{scale:.98}
}
@keyframes moFwd{from{opacity:0;transform:translateX(26px)}}
@keyframes moBack{from{opacity:0;transform:translateX(-26px)}}
@keyframes moUp{from{opacity:0;transform:translateY(24px)}}
@keyframes moOpen{from{opacity:0;transform:translateY(18px) scale(.97)}}
@keyframes moSheet{from{transform:translateY(100%)}}
@keyframes moFade{from{opacity:0}}
@keyframes moPop{from{opacity:0;scale:.9}}
@keyframes moRow{from{opacity:0;transform:translateY(10px)}}

#motionBtn{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;min-height:46px;margin:6px 0;padding:0 14px;border:1px solid var(--line,rgba(255,255,255,.12));border-radius:12px;background:transparent;color:inherit;font:600 14px system-ui,sans-serif}
#motionBtn i{flex:none;position:relative;width:40px;height:22px;border-radius:11px;background:rgba(128,128,128,.45)}
#motionBtn i::after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .16s ease}
#motionBtn[aria-checked="true"] i{background:var(--accent,#4c8dff)}
#motionBtn[aria-checked="true"] i::after{transform:translateX(18px)}
`;

export function initMotion({ settings, saveSettings }) {
  const style = document.createElement("style");
  style.id = "motionCss";
  style.textContent = CSS;
  document.head.appendChild(style);
  const on = () => settings.motion !== false;
  const apply = () => { document.documentElement.dataset.motion = on() ? "on" : "off"; };
  apply();

  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = "motionBtn";
  btn.setAttribute("role", "switch");
  btn.innerHTML = "<span>Animations</span><i aria-hidden=\"true\"></i>";
  const show = () => btn.setAttribute("aria-checked", String(on()));
  show();
  btn.onclick = () => { settings.motion = !on(); saveSettings(); apply(); show(); };
  const theme = document.getElementById("themeBtn");
  if (theme) theme.after(btn);
  else document.getElementById("drawer").appendChild(btn);
}
