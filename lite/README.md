# ReelPlay Reels Lite

Separate Android release containing only the Reels/video feed.

- Android 7.0+ (API 24), the lowest version supported by Tauri 2.
- Optimized for 1 GB RAM.
- ARM64 release.
- One active video element.
- No music, photos, documents, themes, font packs, thumbnails, database, or background scanning.
- No video preloading.

The main ReelPlay build is untouched.

Build from this directory with npm install, npx tauri android init, and npx tauri android build --apk --target aarch64.

The dedicated workflow creates a separate GitHub Release named ReelPlay Reels Lite v0.1.0 with tag reels-lite-v0.1.0.

Android 5/6 are not claimed because current Tauri 2 officially supports Android 7.0/API 24+.