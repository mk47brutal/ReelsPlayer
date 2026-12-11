import { defineConfig } from "vite";

// Low-end Android 7+ phones can have an old system WebView, so compile down for it:
// `inset`, optional chaining and the like are rewritten into forms older Chrome understands.
export default defineConfig({
  clearScreen: false,
  build: {
    target: "chrome70",
    cssTarget: "chrome70",
    chunkSizeWarningLimit: 1500, // pdf.js is one big chunk, loaded only when a PDF is opened
  },
});
