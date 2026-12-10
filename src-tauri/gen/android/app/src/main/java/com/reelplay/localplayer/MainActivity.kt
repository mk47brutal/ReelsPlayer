package com.reelplay.localplayer

import android.Manifest
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.BroadcastReceiver
import android.content.Context
import android.content.IntentFilter
import android.graphics.drawable.Icon
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Size
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.Executors
import android.content.res.Configuration
import android.os.Build
import android.util.Rational
import android.os.Bundle
import android.provider.OpenableColumns
import android.view.WindowManager
import android.webkit.MimeTypeMap
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat

class MainActivity : TauriActivity() {
  private var webView: WebView? = null

  @Volatile private var musicPlaying = false
  @Volatile private var videoPlaying = false
  @Volatile private var vidW = 9
  @Volatile private var vidH = 16
  private var lastTitle = ""
  private var pendingMode = ""
  private var askedNotifPermission = false
  // Only these section names are accepted from outside the app (widgets / other apps).
  private val validModes = setOf("video", "music", "photos")
  // Thumbnails: newest request first. After a fast scroll the photos now on screen are made before the
  // ones already scrolled past, and work beyond the last 240 requests is dropped (the page asks again).
  private val thumbQueue = object : java.util.concurrent.LinkedBlockingDeque<Runnable>() {
    override fun offer(e: Runnable): Boolean {
      while (size >= 240) pollLast()?.let { (it as? ThumbJob)?.dropped() }
      return offerFirst(e)
    }
  }
  private val thumbPool = java.util.concurrent.ThreadPoolExecutor(3, 3, 30L, java.util.concurrent.TimeUnit.SECONDS, thumbQueue)
  private inner class ThumbJob(val uri: String) : Runnable {
    override fun run() = makeThumb(uri)
    fun dropped() = thumbFailed(uri)
  }
  // Everything else that runs off the page's thread (backups, opening shared files, covers), so it never
  // waits behind a long row of thumbnails.
  private val workPool = Executors.newFixedThreadPool(2)
  // Widget and notification updates, in order, off the page's thread: a @JavascriptInterface call
  // blocks the page until it returns, so slow work here made every play/pause tap feel late.
  private val mediaWork = Executors.newSingleThreadExecutor()

  // ---------- Backup: the user picks where to save the file ----------
  private var backupText = ""
  private val backupSaver = registerForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri: Uri? ->
    val text = backupText
    backupText = ""
    workPool.execute {
      var saved = false
      if (uri != null && text.isNotEmpty()) {
        try {
          contentResolver.openOutputStream(uri, "wt")?.use { it.write(text.toByteArray(Charsets.UTF_8)); saved = true }
        } catch (e: Exception) {
          saved = false
        }
      }
      runOnUiThread { webView?.evaluateJavascript("window.__backupSaved && window.__backupSaved($saved)", null) }
    }
  }

  // ---------- "Open with": a document sent to ReelPlay by another app ----------
  @Volatile private var pendingDoc = ""
  private val docExtensions = setOf("pdf", "txt", "md", "markdown", "html", "htm", "docx", "pptx", "xlsx", "epub", "csv", "log", "json", "xml", "rtf")
  private val maxDocBytes = 200L * 1024L * 1024L

  private fun isDocumentIntent(i: Intent?): Boolean =
    i != null && i.action == Intent.ACTION_VIEW && i.data != null &&
      (i.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0

  // Copy the shared file into our cache, then hand it to the page (window.__openDoc / consumeOpenDoc).
  private fun receiveDocument(uri: Uri) {
    // Only content:// from another app. A file:// path or one of our own providers could point at private data.
    if (uri.scheme != "content" || (uri.authority ?: "").contains(packageName)) return
    workPool.execute {
      val result = JSONObject()
      try {
        var shown = ""
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
          if (c.moveToFirst()) shown = c.getString(0) ?: ""
        }
        // the name comes from the other app, so keep only a plain, safe file name
        var name = shown.substringAfterLast('/').substringAfterLast('\\').replace(Regex("[\\u0000-\\u001f:*?\"<>|]"), "_").trim().trimStart('.')
        var ext = name.substringAfterLast('.', "").lowercase()
        if (ext !in docExtensions) {
          ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(contentResolver.getType(uri) ?: "") ?: ""
          if (ext !in docExtensions) throw IllegalStateException("unsupported")
          name = (if (name.isEmpty()) "Document" else name) + "." + ext
        }
        if (name.length > 120) name = name.take(100) + "." + ext
        val dir = File(cacheDir, "reelplay_open")
        dir.deleteRecursively()
        if (!dir.mkdirs()) throw IllegalStateException("no space")
        val out = File(dir, name)
        var total = 0L
        val input = contentResolver.openInputStream(uri) ?: throw IllegalStateException("unreadable")
        input.use { src ->
          FileOutputStream(out).use { dst ->
            val buf = ByteArray(64 * 1024)
            while (true) {
              val n = src.read(buf)
              if (n < 0) break
              total += n
              if (total > maxDocBytes) throw IllegalStateException("too-big")
              dst.write(buf, 0, n)
            }
          }
        }
        result.put("path", out.absolutePath).put("name", name)
      } catch (e: Throwable) {
        File(cacheDir, "reelplay_open").deleteRecursively()
        result.put("error", if (e.message == "too-big" || e.message == "unsupported") e.message else "unreadable")
      }
      pendingDoc = result.toString()
      runOnUiThread { webView?.evaluateJavascript("window.__openDoc && window.__openDoc()", null) }
    }
  }

  // Small cached JPEG thumbnail for a MediaStore photo, then tell the page (window.__thumb).
  private fun makeThumb(uriStr: String) {
    try {
      val dir = File(cacheDir, "thumbs")
      dir.mkdirs()
      val f = File(dir, uriStr.substringAfterLast('/') + ".jpg")
      if (!f.exists() || f.length() == 0L) {
        val uri = Uri.parse(uriStr)
        val bmp: Bitmap? =
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) contentResolver.loadThumbnail(uri, Size(320, 320), null)
          else decodeSampled(uri, 320)
        if (bmp == null) { thumbFailed(uriStr); return }
        FileOutputStream(f).use { bmp.compress(Bitmap.CompressFormat.JPEG, 82, it) }
        bmp.recycle()
      }
      val js = "window.__thumb && window.__thumb(" + JSONObject.quote(uriStr) + "," + JSONObject.quote(f.absolutePath) + ")"
      runOnUiThread { webView?.evaluateJavascript(js, null) }
    } catch (e: Throwable) {
      thumbFailed(uriStr) // the page may ask again later
    }
  }

  private fun thumbFailed(uriStr: String) {
    val js = "window.__thumbFail && window.__thumbFail(" + JSONObject.quote(uriStr) + ")"
    runOnUiThread { webView?.evaluateJavascript(js, null) }
  }

  private fun decodeSampled(uri: Uri, target: Int): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
    var sample = 1
    while (bounds.outWidth / (sample * 2) >= target && bounds.outHeight / (sample * 2) >= target) sample *= 2
    val opts = BitmapFactory.Options().apply { inSampleSize = sample }
    return contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    val startMode = intent?.getStringExtra("mode") ?: ""
    pendingMode = if (startMode in validModes) startMode else ""
    if (savedInstanceState == null && isDocumentIntent(intent)) receiveDocument(intent.data!!)
  }

  // Home-screen widget tapped while the app is already running -> switch section
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    if (isDocumentIntent(intent)) {
      webView?.onResume()
      receiveDocument(intent.data!!)
      return
    }
    val m = intent.getStringExtra("mode")
    if (m != null && m in validModes) {
      webView?.onResume()
      webView?.evaluateJavascript("window.__openMode && window.__openMode('$m')", null)
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    this.webView = webView
    // Allow video.play() without a prior tap
    webView.settings.mediaPlaybackRequiresUserGesture = false
    // Lets the page tell us when music is playing (see syncNative() in main.js)
    webView.addJavascriptInterface(NativeBridge(), "ReelNative")
    registerPipReceiver()
    // Notification / lock-screen buttons -> page
    PlaybackService.onAction = { action ->
      runOnUiThread {
        this.webView?.onResume() // the WebView may be paused while the app is in the background
        this.webView?.evaluateJavascript("window.__media && window.__media('$action')", null)
      }
    }
  }

  // Buttons in the floating (PiP) window: previous, play/pause, next. They reach the page the same way
  // as the notification buttons (window.__media).
  private val pipActionName by lazy { "$packageName.PIP_ACTION" }
  private var pipReceiver: BroadcastReceiver? = null

  private fun registerPipReceiver() {
    if (pipReceiver != null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val r = object : BroadcastReceiver() {
      override fun onReceive(context: Context, intent: Intent) {
        val a = intent.getStringExtra("a") ?: return
        if (a !in listOf("prev", "toggle", "next")) return
        webView?.evaluateJavascript("window.__media && window.__media('$a')", null)
      }
    }
    val filter = IntentFilter(pipActionName)
    if (Build.VERSION.SDK_INT >= 33) registerReceiver(r, filter, Context.RECEIVER_NOT_EXPORTED)
    else registerReceiver(r, filter)
    pipReceiver = r
  }

  private fun pipAction(a: String, icon: Int, label: String, code: Int): RemoteAction {
    val intent = Intent(pipActionName).setPackage(packageName).putExtra("a", a)
    val pi = PendingIntent.getBroadcast(this, code, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    return RemoteAction(Icon.createWithResource(this, icon), label, label, pi)
  }

  private fun pipParams(): PictureInPictureParams {
    val ratio = (vidW.toFloat() / vidH.toFloat()).coerceIn(0.42f, 2.39f)
    val b = PictureInPictureParams.Builder().setAspectRatio(Rational((ratio * 1000).toInt(), 1000))
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) b.setAutoEnterEnabled(videoPlaying)
    b.setActions(listOf(
      pipAction("prev", R.drawable.ic_w_prev, "Previous", 41),
      if (videoPlaying) pipAction("toggle", R.drawable.ic_pip_pause, "Pause", 42)
      else pipAction("toggle", R.drawable.ic_pip_play, "Play", 43),
      pipAction("next", R.drawable.ic_w_next, "Next", 44),
    ))
    return b.build()
  }

  // Leaving the app (home button / gesture) while a video plays -> small floating window
  override fun onUserLeaveHint() {
    super.onUserLeaveHint()
    if (videoPlaying && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      try { enterPictureInPictureMode(pipParams()) } catch (e: Exception) { }
    }
  }

  override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
    super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
    webView?.evaluateJavascript("window.__pip && window.__pip($isInPictureInPictureMode)", null)
  }

  // WryActivity pauses the WebView in onPause(), which stops playback when you leave the app.
  // While music/video is playing (or in the PiP window), resume it right away so it keeps going.
  override fun onPause() {
    super.onPause()
    if (musicPlaying || videoPlaying || isInPictureInPictureMode) webView?.onResume()
  }

  override fun onDestroy() {
    super.onDestroy()
    PlaybackService.onAction = null
    pipReceiver?.let { try { unregisterReceiver(it) } catch (e: Exception) { } }
    pipReceiver = null
    // the player is gone: reset the widget so its buttons open the app again
    NowPlayingWidget.save(applicationContext, false, false, "", "")
    NowPlayingWidget.updateAll(applicationContext)
    stopService(Intent(this, PlaybackService::class.java))
  }

  private var lastKey = ""
  @Volatile private var npTitle = ""
  @Volatile private var npArtist = ""
  @Volatile private var npPlaying = false

  // Re-show the music notification with the same song (used when its cover arrives a moment later).
  private fun refreshNotification() {
    val intent = Intent(this, PlaybackService::class.java)
      .putExtra("title", npTitle).putExtra("artist", npArtist).putExtra("playing", npPlaying)
    try { ContextCompat.startForegroundService(this, intent) } catch (e: Exception) { }
  }

  // Android 13+ hides the music notification (and its lock-screen buttons) until the user allows notifications.
  // Ask once, the first time music plays, so it never collides with the media-library permission prompt at startup.
  private fun askNotificationPermission() {
    if (askedNotifPermission || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
    askedNotifPermission = true
    runOnUiThread {
      try {
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
          requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1001)
        }
      } catch (e: Exception) {
        // never crash the app because of a permission prompt
      }
    }
  }

  inner class NativeBridge {
    // Back was pressed with nothing left to close: go to the home screen without ending the app
    @JavascriptInterface
    fun leaveApp() {
      runOnUiThread { moveTaskToBack(true) }
    }

    @JavascriptInterface
    fun saveBackup(name: String, text: String) {
      runOnUiThread {
        try {
          backupText = text
          backupSaver.launch(name)
        } catch (e: Exception) {
          webView?.evaluateJavascript("window.__backupSaved && window.__backupSaved(false)", null)
        }
      }
    }

    // The document another app asked us to open, as {"path","name"} or {"error"}; "" when there is none
    @JavascriptInterface
    fun consumeOpenDoc(): String {
      val d = pendingDoc
      pendingDoc = ""
      return d
    }

    // The page has imported it: remove the temporary copy
    @JavascriptInterface
    fun clearOpenDoc() {
      workPool.execute { File(cacheDir, "reelplay_open").deleteRecursively() }
    }

    @JavascriptInterface
    fun keepScreenOn(on: Boolean) {
      runOnUiThread {
        if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      }
    }

    // A video or song ReelPlay can't play: let another installed player try. Media library items only.
    @JavascriptInterface
    fun openExternal(uri: String, kind: String) {
      runOnUiThread {
        try {
          val u = Uri.parse(uri)
          if (u.scheme != "content" || u.authority != "media") return@runOnUiThread
          val mime = contentResolver.getType(u) ?: if (kind == "audio") "audio/*" else "video/*"
          val view = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(u, mime)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          }
          startActivity(Intent.createChooser(view, "Open in another player"))
        } catch (e: Exception) {
          // no app can open it
        }
      }
    }

    // Page asks for thumbnails of the photos it is about to show
    @JavascriptInterface
    fun requestThumbs(json: String) {
      try {
        val arr = JSONArray(json)
        for (i in 0 until arr.length()) {
          val u = arr.getString(i)
          thumbPool.execute(ThumbJob(u))
        }
      } catch (e: Exception) { }
    }

    // Section requested by a home-screen widget on a cold start ("video" | "music" | "photos" | "")
    @JavascriptInterface
    fun consumeLaunchMode(): String {
      val m = pendingMode
      pendingMode = ""
      return m
    }

    // Android share sheet for a video / song / photo (content:// URI from MediaStore)
    @JavascriptInterface
    fun share(uri: String, kind: String, title: String?) {
      runOnUiThread {
        try {
          val u = Uri.parse(uri)
          val mime = contentResolver.getType(u) ?: when (kind) {
            "audio" -> "audio/*"
            "image" -> "image/*"
            else -> "video/*"
          }
          val send = Intent(Intent.ACTION_SEND).apply {
            type = mime
            putExtra(Intent.EXTRA_STREAM, u)
            putExtra(Intent.EXTRA_TITLE, title ?: "")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          }
          startActivity(Intent.createChooser(send, title ?: "Share"))
        } catch (e: Exception) {
          // nothing to share with
        }
      }
    }

    // The page tells us which song is playing (content:// URI, or "" for none).
    // Its cover is saved as a small JPEG for the home-screen widget, the notification and the lock screen.
    @JavascriptInterface
    fun setArtUri(uri: String) {
      workPool.execute {
        var path = ""
        try {
          val dir = File(cacheDir, "nowplaying")
          dir.mkdirs()
          if (uri.startsWith("content://") && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val f = File(dir, uri.substringAfterLast('/').replace(Regex("[^A-Za-z0-9_-]"), "_") + ".jpg")
            if (!f.exists() || f.length() == 0L) {
              val bmp = contentResolver.loadThumbnail(Uri.parse(uri), Size(320, 320), null)
              FileOutputStream(f).use { bmp.compress(Bitmap.CompressFormat.JPEG, 88, it) }
              bmp.recycle()
            }
            path = f.absolutePath
          }
          // keep only the current cover
          dir.listFiles()?.forEach { if (it.absolutePath != path) it.delete() }
        } catch (e: Throwable) {
          path = "" // the song has no cover
        }
        if (path == NowPlayingWidget.artPath(applicationContext)) return@execute
        NowPlayingWidget.saveArt(applicationContext, path)
        NowPlayingWidget.updateAll(applicationContext)
        if (musicPlaying || lastKey.startsWith("true|")) refreshNotification()
      }
    }

    @JavascriptInterface
    fun setMedia(musicActive: Boolean, playing: Boolean, video: Boolean, title: String?, artist: String?, w: Int, h: Int) {
      videoPlaying = video
      musicPlaying = musicActive && playing
      if (w > 0 && h > 0) { vidW = w; vidH = h }
      // keeps the floating window's play/pause button (and, on Android 12+, auto-enter) in step
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        runOnUiThread { try { setPictureInPictureParams(pipParams()) } catch (e: Exception) { } }
      }
      if (musicActive) askNotificationPermission()
      val t = title ?: ""
      val a = artist ?: ""
      val key = "$musicActive|$playing|$t|$a"
      if (key == lastKey) return
      lastKey = key
      npTitle = t; npArtist = a; npPlaying = playing
      mediaWork.execute {
        // keep the home-screen "Now playing" widget in step with the player
        NowPlayingWidget.save(applicationContext, musicActive, playing, t, a)
        NowPlayingWidget.updateAll(applicationContext)
        val intent = Intent(this@MainActivity, PlaybackService::class.java)
          .putExtra("title", t).putExtra("artist", a).putExtra("playing", playing)
        try {
          if (musicActive) ContextCompat.startForegroundService(this@MainActivity, intent)
          else stopService(intent)
        } catch (e: Exception) {
          // never crash the app because of the notification helper
        }
      }
    }
  }
}
