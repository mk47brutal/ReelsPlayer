package com.reelplay.localplayer

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews

// Home-screen "Now playing" widget: title, artist, previous / play-pause / next.
class NowPlayingWidget : AppWidgetProvider() {
  companion object {
    const val ACT_PREV = "reelplay.widget.PREV"
    const val ACT_TOGGLE = "reelplay.widget.TOGGLE"
    const val ACT_NEXT = "reelplay.widget.NEXT"
    private const val PREFS = "reelplay_widget"

    fun save(ctx: Context, active: Boolean, playing: Boolean, title: String, artist: String) {
      ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
        .putBoolean("active", active).putBoolean("playing", playing)
        .putString("title", title).putString("artist", artist).apply()
    }

    fun updateAll(ctx: Context) {
      val mgr = AppWidgetManager.getInstance(ctx)
      val ids = mgr.getAppWidgetIds(ComponentName(ctx, NowPlayingWidget::class.java))
      for (id in ids) mgr.updateAppWidget(id, build(ctx))
    }

    private fun openApp(ctx: Context, code: Int): PendingIntent = PendingIntent.getActivity(
      ctx, code,
      Intent(ctx, MainActivity::class.java)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        .putExtra("mode", "music"),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )

    // Buttons talk to the running app; if the app isn't running, they open it instead.
    private fun control(ctx: Context, act: String, code: Int): PendingIntent =
      if (PlaybackService.onAction != null) PendingIntent.getBroadcast(
        ctx, code, Intent(ctx, NowPlayingWidget::class.java).setAction(act),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
      ) else openApp(ctx, code)

    fun build(ctx: Context): RemoteViews {
      val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      val active = p.getBoolean("active", false)
      val playing = active && p.getBoolean("playing", false)
      val title = if (active) p.getString("title", "ReelPlay") ?: "ReelPlay" else "ReelPlay"
      val artistRaw = if (active) p.getString("artist", "") ?: "" else ""
      val artist = when {
        !active -> "Tap to play music"
        artistRaw.isBlank() || artistRaw == "<unknown>" -> "Now playing"
        else -> artistRaw
      }
      val v = RemoteViews(ctx.packageName, R.layout.widget_player)
      v.setTextViewText(R.id.w_title, title)
      v.setTextViewText(R.id.w_artist, artist)
      v.setImageViewResource(R.id.w_toggle, if (playing) R.drawable.ic_w_pause else R.drawable.ic_w_play)
      v.setOnClickPendingIntent(R.id.w_root, openApp(ctx, 1))
      v.setOnClickPendingIntent(R.id.w_prev, control(ctx, ACT_PREV, 2))
      v.setOnClickPendingIntent(R.id.w_toggle, control(ctx, ACT_TOGGLE, 3))
      v.setOnClickPendingIntent(R.id.w_next, control(ctx, ACT_NEXT, 4))
      return v
    }
  }

  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    for (id in appWidgetIds) appWidgetManager.updateAppWidget(id, build(context))
  }

  override fun onReceive(context: Context, intent: Intent) {
    super.onReceive(context, intent)
    val action = when (intent.action) {
      ACT_PREV -> "prev"
      ACT_TOGGLE -> "toggle"
      ACT_NEXT -> "next"
      else -> return
    }
    val cb = PlaybackService.onAction
    if (cb != null) cb(action)
    else try {
      context.startActivity(
        Intent(context, MainActivity::class.java)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
          .putExtra("mode", "music")
      )
    } catch (e: Exception) { }
  }
}
