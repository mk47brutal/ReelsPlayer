# ReelPlay Lite

A lighter ReelPlay for low-memory Android phones (built for 1 GB of RAM).

- **Videos**: a full-screen feed. Swipe up for the next one; the controls fade after 3 seconds, tap to bring them back.
- **Music**: album art, a waveform you tap to jump, previous / play / next, and the full song list.
- **Photos**: a grid of small thumbnails made by Android, so scrolling stays fast; tap for full screen.
- **Library**: Documents (PDF, Word, slides, spreadsheets, EPUB, Markdown and text), Liked, and Settings.
- **Like, Share, More** on every video, song and photo. Shuffle, sound, repeat, 15-second skips, the sleep timer, hiding a folder and file details live in More.

How it stays light:

- One video element and one audio element, reused for everything; no preloading.
- Photo tiles load only near the screen and are dropped again when far away.
- The document reader, pdf.js and JSZip load only when you open a document; PDF pages are drawn near the screen only.
- The phone's own font, no blur effects, and code compiled for older Android WebViews.

Everything stays on the phone: nothing is uploaded and there is no account.

- Android 7.0+ (API 24), ARM64. The main ReelPlay app is separate and unchanged.

## Build

From this folder: `npm ci`, `npx tauri android init`, then `npx tauri android build --apk --target aarch64`.

The **Build ReelPlay Lite Android release** workflow builds a signed APK with the same signing secrets as the main app, and attaches it to a draft release tagged `lite-v<version>` (version from `src-tauri/tauri.conf.json`). It refuses to overwrite a release that is already published.

`src/extract.js` is a copy of the main app's `src/extract.js` (document text extraction).
