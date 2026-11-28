package com.reelplay.localplayer

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews

// Home-screen quick launcher: jump straight into Videos, Music or Photos.
class LaunchWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    val v = RemoteViews(context.packageName, R.layout.widget_launch)
    fun tap(viewId: Int, mode: String, code: Int) {
      val pi = PendingIntent.getActivity(
        context, 100 + code,
        Intent(context, MainActivity::class.java)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
          .putExtra("mode", mode),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
      )
      v.setOnClickPendingIntent(viewId, pi)
    }
    tap(R.id.w_videos, "video", 1)
    tap(R.id.w_music, "music", 2)
    tap(R.id.w_photos, "photos", 3)
    for (id in appWidgetIds) appWidgetManager.updateAppWidget(id, v)
  }
}
