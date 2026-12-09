package com.reelplay.localplayer

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.BitmapFactory
import android.graphics.drawable.Icon
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.IBinder

// Media notification with Previous / Play-Pause / Next / Close buttons (also shown on the lock screen).
// Keeps the app alive while music plays in the background.
class PlaybackService : Service() {
  companion object {
    // MainActivity sets this; it forwards button presses to the page (window.__media).
    @Volatile var onAction: ((String) -> Unit)? = null
    const val CHANNEL = "reelplay_playback"
    const val A_PREV = "reelplay.PREV"
    const val A_TOGGLE = "reelplay.TOGGLE"
    const val A_NEXT = "reelplay.NEXT"
    const val A_CLOSE = "reelplay.CLOSE"
  }

  private var session: MediaSession? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    session = MediaSession(this, "ReelPlay").apply {
      setCallback(object : MediaSession.Callback() {
        override fun onPlay() { onAction?.invoke("play") }
        override fun onPause() { onAction?.invoke("pause") }
        override fun onSkipToNext() { onAction?.invoke("next") }
        override fun onSkipToPrevious() { onAction?.invoke("prev") }
      })
      isActive = true
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      A_PREV -> { onAction?.invoke("prev"); return START_NOT_STICKY }
      A_TOGGLE -> { onAction?.invoke("toggle"); return START_NOT_STICKY }
      A_NEXT -> { onAction?.invoke("next"); return START_NOT_STICKY }
      A_CLOSE -> {
        onAction?.invoke("close")
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
        return START_NOT_STICKY
      }
    }

    val title = intent?.getStringExtra("title")?.takeIf { it.isNotBlank() } ?: "ReelPlay"
    val artist = intent?.getStringExtra("artist") ?: ""
    val playing = intent?.getBooleanExtra("playing", true) ?: true

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val ch = NotificationChannel(CHANNEL, "Music playback", NotificationManager.IMPORTANCE_LOW)
      ch.setShowBadge(false)
      (getSystemService(NOTIFICATION_SERVICE) as NotificationManager).createNotificationChannel(ch)
    }

    // the song's cover for the notification and the lock screen (saved by MainActivity.setArtUri)
    val artPath = NowPlayingWidget.artPath(this)
    val art = if (artPath.isNotEmpty()) try { BitmapFactory.decodeFile(artPath) } catch (e: Throwable) { null } else null
    val meta = MediaMetadata.Builder()
      .putString(MediaMetadata.METADATA_KEY_TITLE, title)
      .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
    if (art != null) meta.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art)
    session?.setMetadata(meta.build())
    session?.setPlaybackState(
      PlaybackState.Builder()
        .setActions(
          PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
            PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS
        )
        .setState(
          if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED,
          PlaybackState.PLAYBACK_POSITION_UNKNOWN, 1f
        )
        .build()
    )

    val open = PendingIntent.getActivity(
      this, 0,
      Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )

    fun action(icon: Int, label: String, act: String): Notification.Action {
      val pi = PendingIntent.getService(
        this, act.hashCode(),
        Intent(this, PlaybackService::class.java).setAction(act),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
      )
      return Notification.Action.Builder(Icon.createWithResource(this, icon), label, pi).build()
    }

    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, CHANNEL)
    else Notification.Builder(this)

    builder
      .setSmallIcon(android.R.drawable.ic_media_play)
      .setContentTitle(title)
      .setContentText(if (artist.isBlank() || artist == "<unknown>") "ReelPlay" else artist)
      .setContentIntent(open)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setOnlyAlertOnce(true)
      .also { b -> if (art != null) b.setLargeIcon(art) }
      .setOngoing(playing)
      .addAction(action(android.R.drawable.ic_media_previous, "Previous", A_PREV))
      .addAction(
        if (playing) action(android.R.drawable.ic_media_pause, "Pause", A_TOGGLE)
        else action(android.R.drawable.ic_media_play, "Play", A_TOGGLE)
      )
      .addAction(action(android.R.drawable.ic_media_next, "Next", A_NEXT))
      .addAction(action(android.R.drawable.ic_menu_close_clear_cancel, "Close", A_CLOSE))
      .setStyle(
        Notification.MediaStyle()
          .setMediaSession(session!!.sessionToken)
          .setShowActionsInCompactView(0, 1, 2)
      )

    val n = builder.build()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
    } else {
      startForeground(1, n)
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    session?.release()
    session = null
    super.onDestroy()
  }
}
