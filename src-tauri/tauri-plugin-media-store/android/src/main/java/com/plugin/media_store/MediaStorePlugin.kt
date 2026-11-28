package com.plugin.media_store

import android.Manifest
import android.app.Activity
import android.content.ContentUris
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.io.File
import java.io.FileOutputStream
import org.json.JSONArray

@InvokeArg
class PrepareVideoArgs {
    lateinit var uri: String
}

@TauriPlugin(
    permissions = [
        Permission(
            strings = [
                Manifest.permission.READ_EXTERNAL_STORAGE,
                Manifest.permission.READ_MEDIA_VIDEO,
                Manifest.permission.READ_MEDIA_AUDIO,
                Manifest.permission.READ_MEDIA_IMAGES,
                Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED
            ],
            alias = "videos"
        )
    ]
)
class MediaStorePlugin(private val activity: Activity) : Plugin(activity) {

    private val scope = CoroutineScope(Dispatchers.IO + SupervisorJob())

    @Command
    fun scanVideos(invoke: Invoke) {
        scope.launch {
            try {
                val result = JSONArray()
                val projection = arrayOf(
                    MediaStore.Video.Media._ID,
                    MediaStore.Video.Media.DISPLAY_NAME,
                    MediaStore.Video.Media.DURATION,
                    MediaStore.Video.Media.SIZE,
                    MediaStore.Video.Media.RELATIVE_PATH,
                    @Suppress("DEPRECATION") MediaStore.Video.Media.DATA
                )

                activity.contentResolver.query(
                    MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                    projection,
                    null,
                    null,
                    "${MediaStore.Video.Media.DATE_ADDED} DESC"
                )?.use { cursor ->
                    val idColumn = cursor.getColumnIndexOrThrow(MediaStore.Video.Media._ID)
                    val nameColumn = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DISPLAY_NAME)
                    val durationColumn = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DURATION)
                    val sizeColumn = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.SIZE)
                    val folderColumn = cursor.getColumnIndex(MediaStore.Video.Media.RELATIVE_PATH)
                    @Suppress("DEPRECATION")
                    val dataColumn = cursor.getColumnIndex(MediaStore.Video.Media.DATA)

                    while (cursor.moveToNext()) {
                        val id = cursor.getLong(idColumn)
                        val name = cursor.getString(nameColumn) ?: "Video"
                        val duration = cursor.getLong(durationColumn)
                        val size = cursor.getLong(sizeColumn)
                        val relativePath = if (folderColumn >= 0) {
                            cursor.getString(folderColumn) ?: "Videos/"
                        } else {
                            "Videos/"
                        }

                        val contentUri = ContentUris.withAppendedId(
                            MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                            id
                        ).toString()

                        val item = JSObject()
                        item.put("name", name)
                        item.put("path", contentUri)
                        item.put("filePath", if (dataColumn >= 0) cursor.getString(dataColumn) else null)
                        item.put("dir", relativePath.trimEnd('/'))
                        item.put("folder", relativePath.trimEnd('/').substringAfterLast('/'))
                        item.put("duration", duration)
                        item.put("size", size)
                        result.put(item)
                    }
                }

                // ---- Music (separate permission on Android 13+; failure must not break videos) ----
                try {
                    val aproj = arrayOf(
                        MediaStore.Audio.Media._ID,
                        MediaStore.Audio.Media.DISPLAY_NAME,
                        MediaStore.Audio.Media.TITLE,
                        MediaStore.Audio.Media.ARTIST,
                        MediaStore.Audio.Media.ALBUM,
                        MediaStore.Audio.Media.DURATION,
                        MediaStore.Audio.Media.SIZE,
                        MediaStore.Audio.Media.RELATIVE_PATH,
                        @Suppress("DEPRECATION") MediaStore.Audio.Media.DATA
                    )
                    activity.contentResolver.query(
                        MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
                        aproj,
                        "${MediaStore.Audio.Media.IS_MUSIC} != 0 AND ${MediaStore.Audio.Media.DURATION} > 30000",
                        null,
                        "${MediaStore.Audio.Media.DATE_ADDED} DESC"
                    )?.use { c ->
                        val iId = c.getColumnIndexOrThrow(MediaStore.Audio.Media._ID)
                        val iName = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DISPLAY_NAME)
                        val iTitle = c.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE)
                        val iArtist = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST)
                        val iAlbum = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM)
                        val iDur = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION)
                        val iSize = c.getColumnIndexOrThrow(MediaStore.Audio.Media.SIZE)
                        val iRel = c.getColumnIndex(MediaStore.Audio.Media.RELATIVE_PATH)
                        @Suppress("DEPRECATION")
                        val iData = c.getColumnIndex(MediaStore.Audio.Media.DATA)
                        while (c.moveToNext()) {
                            val rel = (if (iRel >= 0) c.getString(iRel) else null) ?: "Music/"
                            val uri = ContentUris.withAppendedId(
                                MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, c.getLong(iId)
                            ).toString()
                            val item = JSObject()
                            item.put("kind", "audio")
                            item.put("name", c.getString(iName) ?: "Song")
                            item.put("title", c.getString(iTitle))
                            item.put("artist", c.getString(iArtist))
                            item.put("album", c.getString(iAlbum))
                            item.put("path", uri)
                            item.put("filePath", if (iData >= 0) c.getString(iData) else null)
                            item.put("dir", rel.trimEnd('/'))
                            item.put("folder", rel.trimEnd('/').substringAfterLast('/'))
                            item.put("duration", c.getLong(iDur))
                            item.put("size", c.getLong(iSize))
                            result.put(item)
                        }
                    }
                } catch (e: Exception) {
                    // no audio permission or no music: ignore, videos still returned
                }

                // ---- Photos (separate permission on Android 13+; failure must not break videos/music) ----
                try {
                    val iproj = arrayOf(
                        MediaStore.Images.Media._ID,
                        MediaStore.Images.Media.DISPLAY_NAME,
                        MediaStore.Images.Media.SIZE,
                        MediaStore.Images.Media.RELATIVE_PATH,
                        @Suppress("DEPRECATION") MediaStore.Images.Media.DATA
                    )
                    activity.contentResolver.query(
                        MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                        iproj,
                        null,
                        null,
                        "${MediaStore.Images.Media.DATE_ADDED} DESC"
                    )?.use { c ->
                        val iId = c.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
                        val iName = c.getColumnIndexOrThrow(MediaStore.Images.Media.DISPLAY_NAME)
                        val iSize = c.getColumnIndexOrThrow(MediaStore.Images.Media.SIZE)
                        val iRel = c.getColumnIndex(MediaStore.Images.Media.RELATIVE_PATH)
                        @Suppress("DEPRECATION")
                        val iData = c.getColumnIndex(MediaStore.Images.Media.DATA)
                        var count = 0
                        while (c.moveToNext() && count < 6000) {
                            count++
                            val rel = (if (iRel >= 0) c.getString(iRel) else null) ?: "Pictures/"
                            val uri = ContentUris.withAppendedId(
                                MediaStore.Images.Media.EXTERNAL_CONTENT_URI, c.getLong(iId)
                            ).toString()
                            val item = JSObject()
                            item.put("kind", "image")
                            item.put("name", c.getString(iName) ?: "Photo")
                            item.put("path", uri)
                            item.put("filePath", if (iData >= 0) c.getString(iData) else null)
                            item.put("dir", rel.trimEnd('/'))
                            item.put("folder", rel.trimEnd('/').substringAfterLast('/'))
                            item.put("duration", 0L)
                            item.put("size", c.getLong(iSize))
                            result.put(item)
                        }
                    }
                } catch (e: Exception) {
                    // no photo permission: ignore
                }

                val response = JSObject()
                response.put("videos", result)
                invoke.resolve(response)
            } catch (e: Exception) {
                invoke.reject("MediaStore scan failed: ${e.message}")
            }
        }
    }

    @Command
    fun prepareVideo(invoke: Invoke) {
        val args = invoke.parseArgs(PrepareVideoArgs::class.java)
        scope.launch {
            try {
                val sourceUri = Uri.parse(args.uri)
                require(sourceUri.scheme == "content") { "Unsupported video URI" }

                val cacheDir = File(activity.cacheDir, "reelplay_media")
                if (!cacheDir.exists() && !cacheDir.mkdirs()) {
                    throw IllegalStateException("Could not create video cache")
                }
                // Keep temporary playback copies bounded; remove cache files older than 3 days.
                val expiry = System.currentTimeMillis() - 3L * 24L * 60L * 60L * 1000L
                cacheDir.listFiles()?.forEach { file ->
                    if (file.lastModified() < expiry) file.delete()
                }

                val id = sourceUri.lastPathSegment?.replace(Regex("[^A-Za-z0-9_-]"), "_")
                    ?: System.currentTimeMillis().toString()
                val name = queryDisplayName(sourceUri) ?: "video_$id.mp4"
                val extension = name.substringAfterLast('.', "mp4")
                    .lowercase()
                    .replace(Regex("[^a-z0-9]"), "")
                    .ifBlank { "mp4" }
                val output = File(cacheDir, "$id.$extension")

                if (!output.exists() || output.length() == 0L) {
                    val input = activity.contentResolver.openInputStream(sourceUri)
                        ?: throw IllegalStateException("Android could not open this video")
                    input.use { stream ->
                        FileOutputStream(output).use { target ->
                            stream.copyTo(target, 1024 * 1024)
                        }
                    }
                }

                invoke.resolveObject(output.absolutePath)
            } catch (e: Exception) {
                invoke.reject("Could not prepare video for playback: ${e.message}")
            }
        }
    }

    private fun queryDisplayName(uri: Uri): String? {
        return activity.contentResolver.query(
            uri,
            arrayOf(MediaStore.Video.Media.DISPLAY_NAME),
            null,
            null,
            null
        )?.use { cursor ->
            if (cursor.moveToFirst()) {
                cursor.getString(0)
            } else {
                null
            }
        }
    }
}
