# ReelPlay

**Your videos, music, photos and documents, in one offline app.** Swipe through the videos on your phone like Reels, play your music on a record player, browse your photos and read your documents. Nothing is uploaded: everything stays on your device.

Built with Tauri 2, Rust, Vite and plain JavaScript, for Android and Windows.

**Website:** https://mk47brutal.github.io/ReelsPlayer/

## Download

Get the newest version from the **[latest release](https://github.com/mk47brutal/ReelsPlayer/releases/latest)**:

| File | For |
|---|---|
| `ReelPlay_<version>_android-arm64.apk` | Android 7.0 or newer, 64-bit phones. Signed; installs over earlier versions and keeps your likes, playlists and history |
| `ReelPlay_<version>_x64-setup.exe` | Windows 10 and 11 (64-bit) |

For older or low-memory phones there are two lighter builds:

- **Reels Lite** (`lite/`): the video feed only, for Android 7+ phones with about 1 GB of RAM. Build it with the **Build Reels Lite Android release** workflow; it isn't published as a release yet.
- **Legacy Android 6** (`legacy-android6/`): a native video-feed app for Android 6.0. See the [Legacy Android 6 releases](https://github.com/mk47brutal/ReelsPlayer/releases?q=legacy).

Android may ask you to allow installing apps from your browser or file manager the first time.

## Features

**Videos**
- A vertical feed: swipe up and down, use the mouse wheel, or press Up/Down.
- Auto-next or loop, resume where you stopped, and a "Continue" tab.
- A Shorts tab for videos of 60 seconds or less.
- Tap to pause. Double-tap to like, or double-tap an edge to skip 10 s. Hold for 2× speed.
- Playback speed, a sleep timer, subtitles (`.srt` / `.vtt`) and "Fill screen".
- Picture-in-Picture with previous, play/pause and next buttons when you leave the app.

**Music**
- The song's cover as a record sleeve, with the record sliding out while it plays.
- A waveform you can tap or drag to seek.
- Previous/next and ±15 s buttons, Repeat, Random and a sleep timer.
- Background playback, plus the song's cover on the notification, the lock screen and the home-screen widget.

**Photos**
- A thumbnail grid, a full-screen viewer, double-tap zoom and a slideshow.

**Documents**
- Add PDF, Word, PowerPoint, Excel, EPUB, Markdown, text, HTML, RTF, CSV, JSON and XML files, or scan a whole folder (📂).
- Each file is read on your phone: its language, keywords and a short summary are found, and it is filed into a category and subject automatically. A **Needs review** list catches the ones it isn't sure about and learns from your choices.
- Search by words, topic or phrases such as "pdfs I haven't read".
- Related documents, a duplicate finder, collections, notes, highlights and bookmarks.
- A reader that remembers where you stopped, with contents, in-document search, text size and spacing, and a slideshow for presentations.
- **Five reading themes:** Clean Light, Dark, Midnight, Paper and Terminal (tap **Aa**).

**Library**
- Likes, playlists for videos and for music, search, folder tabs and hidden folders.
- Sort by folder, newest, oldest, name, artist, length or size.
- **Backups** of likes, playlists, watch history, hidden folders, and your reading progress, highlights, notes and collections in Documents (not the files themselves). Restoring adds to what is there, and matches files by name and size, so it works on a new phone.
- If Android renumbers its media (after a reset, reinstall or rescan), likes, playlists and history find their files again by name and size.
- Ten app themes, and an animations switch.
- Home-screen widgets on Android: Now Playing and a quick launcher.

## Platform differences

| | Windows | Android |
|---|---|---|
| Finding media | You add folders; they are scanned with their subfolders | Reads the phone's media library (asks for permission) |
| Duration, size, "newest" sorting, Shorts | Not yet (the folder scanner returns names and paths) | Yes |
| Covers, notification, widgets, Picture-in-Picture | No | Yes |

## Privacy and security

- No network access is needed and nothing leaves your device.
- The app can only show files from the phone's shared media storage, its own cache, and (on Windows) the folders you add. A content security policy blocks scripts that aren't part of the app.
- Documents are kept in the app's own database, which asks Android not to clear it when space runs low. Clearing the app's data in Android settings still removes them, so keep a backup.

## Keyboard shortcuts (desktop)

| Key | Action |
|---|---|
| Up / K, Down / J | Previous / next |
| Space | Play / pause |
| Left / Right | Seek 5 s |
| L (or double-click) | Like |
| M | Mute |
| R | Random |
| F | Fullscreen |
| B | Open / close the library |
| S | Share |
| Esc | Close panels / leave fullscreen |

## Build it yourself

You need Rust (stable), Node.js 20 or newer, and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform: on Windows, the Microsoft C++ Build Tools and WebView2; on Android, Android Studio with the SDK and NDK, `JAVA_HOME`, `ANDROID_HOME` and the Rust Android targets.

```powershell
npm install
npm run dev                      # run on Windows
npm run build                    # Windows installer, in src-tauri/target/release/bundle/
npm run tauri android build      # Android
```

The first Rust build takes several minutes.

### Releases from GitHub Actions

- **Build signed Android release** builds a signed APK and attaches it to a draft release for the version in `src-tauri/tauri.conf.json`, with release notes written from the commits since the last published release. It can be re-run while the release is a draft. It stops if that version is already published, so bump the version first.
- **Build Android APK** builds a debug APK.
- Pushing a tag that starts with `v` (for example `v0.2.0`) builds the Windows installer (`release.yml`).
- **Build Reels Lite Android release** and **Reels Legacy Android 6 Build** build the two lighter apps.

The signed Android build needs four repository secrets, under **Settings → Secrets and variables → Actions**:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | Your keystore file, Base64 encoded |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | Key alias |
| `ANDROID_KEY_PASSWORD` | Key password |

Never commit the keystore or passwords, and keep a private backup of the keystore: every update must be signed with the same key.

## Project layout

| Path | What's there |
|---|---|
| `index.html`, `src/main.js` | The player, library, music and photo screens |
| `src/ui/` | The app's styles, in cascade order: `player.css`, `music.css`, `look.css`, and `docs.css` (Documents, built on one set of theme tokens) |
| `src/docs-ui.js`, `src/reader.js`, `src/pdf-view.js`, `src/slides.js`, `src/lib.js` | Documents: library, reader, PDF and slides viewers, filing and search |
| `src/themes/` | The ten app themes |
| `src/library-tools.js` | Hidden folders, backup and restore |
| `src-tauri/src/lib.rs` | Rust entry point and the Windows folder scanner |
| `src-tauri/tauri-plugin-media-store/` | Reads the Android media library and prepares files for playback |
| `src-tauri/gen/android/` | The Android shell: activity, background playback, widgets, Picture-in-Picture |
| `lite/`, `legacy-android6/` | The two lighter apps |
| `site/` | The website, published to GitHub Pages |

## Known limitations

- Playback depends on the codecs of the system WebView. MP4 (H.264 video, AAC audio) is the safest; MKV and AVI may not play. Keep **Android System WebView** updated from the Play Store.
- Scanned (image-only) PDFs have no text, so they can't be searched yet and land in Needs review. Only the first 150 pages of a PDF are analysed for filing and search; the whole file is still readable.
- Imported documents are stored as a copy inside the app.
- On Android, files the WebView can't open directly are copied into the app's cache for playback and cleaned up after 3 days.

## Roadmap

- Read aloud and text recognition (OCR) for scanned PDFs
- Documents opened in place instead of copied
- Duration and size on Windows
- Audio-track selection
