import { defineConfig } from "vite";

// Low-end Android 7+ phones can have an old system WebView, so compile down for it:
// `inset`, optional chaining and the like are rewritten into forms older Chrome understands.
export default defineConfig({
  clearScreen: false,
  build: {
    target: "chrome70",
    cssTarget: "chrome70",
    chunkSizeWarningLimit: 2500,
    // The Tauri Android WebView serves the statically-linked entry fine but fails every
    // runtime import() of a split chunk ("Failed to fetch dynamically imported module").
    // Fold everything (docs.js, pdf.js, JSZip, the pdf worker) into the one entry bundle so
    // nothing is fetched at runtime. Single entry point, so this is safe.
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
