# ReelPlay Legacy Android 6

A separate, native Android build for older phones with Android 6.0 (API 23) and around 1 GB RAM.

## Scope
- Reels/video feed only
- One native `VideoView` at a time
- Reads local videos through `MediaStore`
- Swipe up/down to move between videos
- Tap to pause/play
- No Tauri runtime, WebView, database, themes, background scanner, or extra media sections

Package: `com.reelplay.reelslegacy`
Minimum Android: 6.0 / API 23

This is intentionally separate from the main ReelsPlayer app and the Android 7+ Reels Lite build.
