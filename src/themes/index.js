// ReelPlay Exclusive Themes.
//
// A theme is only CSS, switched by <html data-theme="...">. Switching never touches the video element
// or any player state, so playback carries on. The choice is kept in the app's existing settings.
//
// To remove the feature: delete this folder, the initThemes() call in main.js and the @fontsource packages.
import fonts from "./fonts.css?inline";
import base from "./base.css?inline";
import picker from "./picker.css?inline";
import chrome from "./styles/chrome.css?inline";
import archive from "./styles/archive.css?inline";
import press from "./styles/press.css?inline";
import terminal from "./styles/terminal.css?inline";
import flashback from "./styles/flashback.css?inline";
import eden from "./styles/eden.css?inline";
import hardcut from "./styles/hardcut.css?inline";
import still from "./styles/still.css?inline";
import dream from "./styles/dream.css?inline";
import noir from "./styles/noir.css?inline";
import { findTheme } from "./registry.js";
import { mountPicker } from "./picker.js";

// Only the theme in use is added to the page: every style rule on the page is checked again whenever
// anything changes, so keeping ten unused themes loaded slowed every tap down.
const SHARED = [fonts, base, picker].join("\n");
const THEME_CSS = { chrome, archive, press, terminal, flashback, eden, hardcut, still, dream, noir };

/**
 * settings / saveSettings: the app's own settings object and its save function.
 * relayout: called when text sizes may have changed, so the top tabs can be fitted again.
 * Must run after every other style has been added.
 */
export function initThemes({ settings, saveSettings, relayout }) {
  if (document.getElementById("themeCss")) return;
  const style = document.createElement("style");
  style.id = "themeCss";
  document.head.appendChild(style);

  const apply = (id) => {
    const theme = findTheme(id);
    const root = document.documentElement;
    style.textContent = SHARED + "\n" + (THEME_CSS[theme.id] || "");
    if (theme.id === "default") { delete root.dataset.theme; delete root.dataset.tone; }
    else { root.dataset.theme = theme.id; root.dataset.tone = theme.tone; }
    relayout(true);
  };

  apply(settings.theme);
  // a theme's font can arrive a moment later and change how wide the tabs are
  if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener("loadingdone", () => relayout(true));

  mountPicker({
    current: () => findTheme(settings.theme).id,
    choose: (id) => {
      settings.theme = findTheme(id).id;
      saveSettings();
      apply(settings.theme);
    },
  });
}
