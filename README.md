# ReelPlay: Offline Video, Music, Photo and Document App

ReelPlay brings your videos, music, photos and documents together in one app. Scroll through your videos in a Reels-style feed, play music, browse photos and read documents stored on your device. Built with Tauri 2, Rust, Vite and vanilla JavaScript.

## Download

Get the files from the [v0.1.0 release](https://github.com/mk47brutal/ReelsPlayer/releases/tag/v0.1.0):

- **Android (64-bit ARM):** [download the APK](https://github.com/mk47brutal/ReelsPlayer/releases/download/v0.1.0/ReelPlay_0.1.0_android-arm64-debug.apk). This is a debug build for testing. Your phone may ask you to allow installation from unknown sources.
- **Windows (x64):** [download the installer](https://github.com/mk47brutal/ReelsPlayer/releases/download/v0.1.0/ReelPlay_0.1.0_x64-setup.exe).

The Android APK was built from newer code than the Windows installer, so some features listed below may not be in the Windows download yet.

## Features

**Videos**
- Vertical feed: swipe up/down, mouse wheel, or Up/Down keys
- Auto-plays the current video, loops it, or moves on automatically (Auto-next)
- Resume where you left off, plus a "Continue" tab
- Shorts tab (videos of 60 seconds or less)
- Gestures: tap to play/pause, double-tap to like, double-tap the left/right edge to skip 10 s, hold for 2x speed
- Playback speed, sleep timer, "Fill screen" mode, fullscreen on desktop

**Music and Photos**
- Music mode with a record-sleeve and vinyl player, previous/next controls, artist/album info; background playback with notification and lock-screen controls on Android
- Photos mode with a thumbnail grid, full-screen viewer, double-tap zoom and slideshow

**Documents (new)**
- Tap **Docs** at the top to open a self-organizing document library: add PDF, Word (.docx), PowerPoint (.pptx, text and pictures), Excel (.xlsx, sheets as tables), EPUB, Markdown, text, HTML, RTF, CSV, JSON and XML files with the **+** button
- Everything is read on your device and nothing is uploaded: each file is read, its language, keywords and a short summary are found, and it is filed automatically into a category (Education, Research, Manuals & Guides, Business, Books & Reading, and so on) and a subject
- **Android:** tap the folder button (📂) in Docs to scan one folder. You choose it once; ReelPlay imports the supported documents inside it and its subfolders (up to 500 new files per scan, each under 200 MB), skips ones already in your library, and never gets access to the rest of your files
- Search by words, topic or plain phrases such as "notes about networking" or "pdfs I haven't read" (it also searches inside the full text)
- A **Needs review** list for files it isn't sure about: pick the right category once and it learns from your choice
- Related documents, duplicate finder, your own collections, notes and bookmarks, and a reader that remembers where you stopped (page view with zoom for PDFs; formatted Word, EPUB, Markdown, web and CSV files with themes, text settings, contents and search; plain text view as an option)

**Library**
- Likes, playlists (separate for videos and music), search, folder tabs
- Sorting: folder, newest, oldest, name, artist, longest, shortest, largest
- Share any item with the Android share sheet
- Picture-in-Picture when you leave the app while a video plays
- Home-screen widgets (now-playing and quick launcher) on Android

## Platform differences

| | Windows | Android |
|---|---|---|
| Finding media | You add folders; they are scanned recursively | Reads the phone's media library automatically (asks for permission) |
| Video / Music / Photos | All three in the latest source code (not yet tested in a new Windows build) | All three |
| Duration, size, "newest" sorting, Shorts | Not available yet (the scanner only returns names and paths) | Available |

## Documents notes

- Scanned or image-only PDFs have no selectable text. They are put in "Needs review" because text recognition (OCR) is not included yet.
- Only the first 150 pages of a PDF are analysed for filing and search; the full file is still readable.
- Documents are stored inside the app's local database. Clearing the app's data removes them.
- On Windows, drag-and-drop into the window may not work. Use the **+** button.

## Keyboard shortcuts (desktop)

| Key | Action |
|---|---|
| Up / K, Down / J | Previous / next |
| Space | Play / pause |
| Left / Right | Seek 5 s |
| L (or double-click) | Like |
| M | Mute |
| R | Random mode |
| F | Fullscreen |
| B | Open / close library |
| S | Share |
| Esc | Close library / leave fullscreen |

## Requirements

- Rust (stable) and Node.js 20 or newer
- Tauri 2 prerequisites for your platform: https://v2.tauri.app/start/prerequisites/
  - Windows: Microsoft C++ Build Tools and WebView2
  - Android: Android Studio with SDK and NDK, `JAVA_HOME`, `ANDROID_HOME`, and the Rust Android targets (see the Tauri mobile guide)

## Run on Windows

```powershell
npm install
npm run dev
```

The first Rust build can take several minutes.

## Build

Windows installer:

```powershell
npm run build
```

The output is in `src-tauri/target/release/bundle/`.

Android:

```powershell
npm run tauri android build
```

You can also build a debug APK on GitHub: open **Actions**, choose **Build Android APK**, then select **Run workflow**.

### Signed Android release

**Actions → Build signed Android release** builds an APK signed with your own key and attaches it to the release for the current version (a new release starts as a draft). Add these repository secrets first, under **Settings → Secrets and variables → Actions**:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | Your keystore file, Base64 encoded |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | Key alias |
| `ANDROID_KEY_PASSWORD` | Key password |

Never commit the keystore or passwords. Keep a private backup: future updates must be signed with the same key.

A GitHub Actions workflow (`.github/workflows/release.yml`) builds a Windows installer and publishes a release whenever you push a tag that starts with `v`, for example `v0.1.1`.

## Project layout

- `index.html`, `src/main.js`: the whole interface (UI, feed, gestures, library, music and photo modes)
- `src-tauri/src/lib.rs`: Rust entry point and the desktop folder scanner
- `src-tauri/tauri-plugin-media-store/`: local plugin that reads the Android media library and prepares files for playback
- `src-tauri/gen/android/`: the Android app shell (activity, background-playback service, widgets)

## Known limitations

- Library data (likes, playlists, watch history, folders) is stored in the webview's localStorage. Moving or deleting a source file breaks its saved entry. A database is planned.
- Playback depends on the codecs of the system webview. MP4 (H.264 video, AAC audio) is the safest format; MKV and AVI may not play.
- The asset protocol is enabled with a wide scope so the webview can load local files. Tighten it before wide distribution.
- On Android, files the webview cannot open directly are copied into the app cache for playback (cleaned after 3 days).

## Roadmap

- Desktop: duration and size metadata
- SQLite database for library, likes and watch progress, with thumbnails
- Subtitle and audio-track selection, drag-and-drop, better empty and error states
- Installer signing, accessibility, performance profiling and a security review
