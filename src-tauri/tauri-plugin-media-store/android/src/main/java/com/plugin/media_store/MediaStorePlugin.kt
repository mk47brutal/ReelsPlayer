package com.plugin.media_store

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.ContentUris
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.util.Size
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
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

@InvokeArg
class ThumbnailArgs {
    var uri: String = ""
    var size: Int = 320
}

@InvokeArg
class ShareArgs {
    var uri: String = ""
    var mime: String = "*/*"
}

@InvokeArg
class PickFolderArgs {
    var extensions: Array<String> = arrayOf()
}

@InvokeArg
class CopyDocumentArgs {
    var uri: String = ""
}

private const val MAX_DOCUMENT_BYTES = 200L * 1024L * 1024L
private const val MAX_LISTED_DOCUMENTS = 5000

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

                // A copy only counts when it is complete. The copy is written to a ".part" file and renamed
                // at the end, so an interrupted copy (app closed, storage full) is never played as a broken file.
                val expected = querySize(sourceUri)
                val complete = output.exists() && output.length() > 0L &&
                    (expected <= 0L || output.length() == expected)
                if (!complete) {
                    output.delete()
                    // keep at least 300 MB free on the phone; a huge movie is not worth filling the storage
                    if (expected > 0L && expected > cacheDir.usableSpace - 300L * 1024L * 1024L) {
                        throw IllegalStateException("not enough free space to prepare this video")
                    }
                    val part = File(cacheDir, "$id.$extension.part")
                    try {
                        val input = activity.contentResolver.openInputStream(sourceUri)
                            ?: throw IllegalStateException("Android could not open this video")
                        input.use { stream ->
                            FileOutputStream(part).use { target ->
                                stream.copyTo(target, 1024 * 1024)
                            }
                        }
                        if (!part.renameTo(output)) throw IllegalStateException("Could not finish the video copy")
                    } finally {
                        part.delete()
                    }
                }

                invoke.resolveObject(output.absolutePath)
            } catch (e: Exception) {
                invoke.reject("Could not prepare video for playback: ${e.message}")
            }
        }
    }

    // ---- Thumbnails: a small picture of a photo, a video frame, or a song's album art ----
    // Grids and covers use these instead of decoding full-size files, which keeps memory low on cheap phones.
    @Command
    fun thumbnail(invoke: Invoke) {
        val args = invoke.parseArgs(ThumbnailArgs::class.java)
        scope.launch {
            try {
                val uri = Uri.parse(args.uri)
                require(uri.scheme == "content") { "Unsupported URI" }
                val size = args.size.coerceIn(64, 2048)
                val dir = File(activity.cacheDir, "reelplay_thumbs")
                if (!dir.exists() && !dir.mkdirs()) throw IllegalStateException("Could not create thumbnail cache")
                val key = (uri.path ?: args.uri).replace(Regex("[^A-Za-z0-9_-]"), "_").takeLast(100)
                val output = File(dir, "${size}_$key.jpg")
                if (!output.exists() || output.length() == 0L) {
                    val bitmap = loadThumbnail(uri, size) ?: throw IllegalStateException("No picture for this file")
                    val part = File(dir, "${size}_$key.jpg.part")
                    try {
                        FileOutputStream(part).use { out -> bitmap.compress(Bitmap.CompressFormat.JPEG, 82, out) }
                        if (!part.renameTo(output)) throw IllegalStateException("Could not save thumbnail")
                    } finally {
                        part.delete()
                        bitmap.recycle()
                    }
                }
                invoke.resolveObject(output.absolutePath)
            } catch (e: Exception) {
                invoke.reject("No thumbnail: ${e.message}")
            }
        }
    }

    private fun loadThumbnail(uri: Uri, size: Int): Bitmap? {
        val resolver = activity.contentResolver
        if (Build.VERSION.SDK_INT >= 29) {
            return try { resolver.loadThumbnail(uri, Size(size, size), null) } catch (e: Exception) { null }
        }
        val path = uri.path ?: ""
        return when {
            path.contains("/video/") -> {
                val retriever = MediaMetadataRetriever()
                try {
                    retriever.setDataSource(activity, uri)
                    retriever.getFrameAtTime(1_000_000L)?.let { scaleDown(it, size) }
                } catch (e: Exception) {
                    null
                } finally {
                    retriever.release()
                }
            }
            path.contains("/audio/") -> {
                val retriever = MediaMetadataRetriever()
                try {
                    retriever.setDataSource(activity, uri)
                    retriever.embeddedPicture?.let { bytes -> decodeSampled(size) { opts -> BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts) } }
                } catch (e: Exception) {
                    null
                } finally {
                    retriever.release()
                }
            }
            else -> {
                val bitmap = try {
                    decodeSampled(size) { opts -> resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) } }
                } catch (e: Exception) {
                    null
                }
                bitmap?.let { rotateForExif(uri, it) }
            }
        }
    }

    // Decode at a power-of-two reduction so the picture is never much bigger than asked for.
    private fun decodeSampled(size: Int, decode: (BitmapFactory.Options) -> Bitmap?): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        decode(bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= size) sample *= 2
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        return decode(opts)?.let { scaleDown(it, size) }
    }

    private fun scaleDown(bitmap: Bitmap, size: Int): Bitmap {
        val longest = maxOf(bitmap.width, bitmap.height)
        if (longest <= size) return bitmap
        val ratio = size.toFloat() / longest
        val scaled = Bitmap.createScaledBitmap(bitmap, (bitmap.width * ratio).toInt().coerceAtLeast(1), (bitmap.height * ratio).toInt().coerceAtLeast(1), true)
        if (scaled != bitmap) bitmap.recycle()
        return scaled
    }

    // Android 10+ rotates thumbnails itself; older versions need the photo's EXIF orientation applied.
    private fun rotateForExif(uri: Uri, bitmap: Bitmap): Bitmap {
        if (Build.VERSION.SDK_INT < 24) return bitmap
        val degrees = try {
            activity.contentResolver.openInputStream(uri)?.use { stream ->
                when (ExifInterface(stream).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
                    ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                    ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                    ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                    else -> 0f
                }
            } ?: 0f
        } catch (e: Exception) {
            0f
        }
        if (degrees == 0f) return bitmap
        val rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, Matrix().apply { postRotate(degrees) }, true)
        if (rotated != bitmap) bitmap.recycle()
        return rotated
    }

    // ---- Share: hand one phone file to another app through Android's share sheet ----
    @Command
    fun share(invoke: Invoke) {
        val args = invoke.parseArgs(ShareArgs::class.java)
        try {
            val uri = Uri.parse(args.uri)
            require(uri.scheme == "content") { "Only files on the phone can be shared" }
            val send = Intent(Intent.ACTION_SEND).apply {
                type = args.mime.ifBlank { "*/*" }
                putExtra(Intent.EXTRA_STREAM, uri)
                clipData = ClipData.newRawUri(null, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.startActivity(Intent.createChooser(send, null))
            invoke.resolve(JSObject())
        } catch (e: Exception) {
            invoke.reject("Could not share: ${e.message}")
        }
    }

    // ---- Docs: choose one folder and import the supported documents inside it ----
    // Uses Android's folder picker, so ReelPlay only gets the folder the person picks (no all-files access).
    private var wantedExtensions: Set<String> = emptySet()

    @Command
    fun pickDocumentFolder(invoke: Invoke) {
        val args = invoke.parseArgs(PickFolderArgs::class.java)
        wantedExtensions = args.extensions.map { it.lowercase().trim('.') }.filter { it.isNotEmpty() }.toSet()
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
        startActivityForResult(invoke, intent, "pickDocumentFolderResult")
    }

    @ActivityCallback
    fun pickDocumentFolderResult(invoke: Invoke, result: ActivityResult) {
        val treeUri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || treeUri == null) {
            val cancelled = JSObject()
            cancelled.put("cancelled", true)
            cancelled.put("files", JSONArray())
            invoke.resolve(cancelled)
            return
        }
        // Only list the files here. Each one is copied later, only if the app needs it.
        scope.launch {
            try {
                clearDocumentDir()
                scannedDocuments.clear()
                val files = JSONArray()
                val limits = ScanLimits()
                val rootId = DocumentsContract.getTreeDocumentId(treeUri)
                walkFolder(treeUri, rootId, files, limits, 0)

                val response = JSObject()
                response.put("cancelled", false)
                response.put("files", files)
                response.put("limitReached", limits.hitLimit)
                response.put("tooBig", limits.tooBig)
                invoke.resolve(response)
            } catch (e: Exception) {
                invoke.reject("Could not scan the folder: ${e.message}")
            }
        }
    }

    // URI -> file name, for the files found by the latest scan. Nothing else can be copied.
    private val scannedDocuments = java.util.concurrent.ConcurrentHashMap<String, String>()

    private fun documentDir() = File(activity.cacheDir, "reelplay_docs")

    private fun clearDocumentDir() {
        documentDir().deleteRecursively()
    }

    @Command
    fun copyDocument(invoke: Invoke) {
        val uri = invoke.parseArgs(CopyDocumentArgs::class.java).uri
        scope.launch {
            try {
                val name = scannedDocuments[uri] ?: throw IllegalStateException("File was not part of the latest scan")
                val dir = documentDir()
                if (!dir.exists() && !dir.mkdirs()) throw IllegalStateException("Could not create temporary folder")
                val safeName = name.replace(Regex("[^A-Za-z0-9._ -]"), "_").takeLast(120)
                val target = File(dir, safeName)
                try {
                    val input = activity.contentResolver.openInputStream(Uri.parse(uri))
                        ?: throw IllegalStateException("Could not open the file")
                    var total = 0L
                    input.use { stream ->
                        FileOutputStream(target).use { out ->
                            val buffer = ByteArray(256 * 1024)
                            while (true) {
                                val n = stream.read(buffer)
                                if (n < 0) break
                                total += n
                                // some providers report no size, so enforce the limit while copying too
                                if (total > MAX_DOCUMENT_BYTES) throw IllegalStateException("File is too large")
                                out.write(buffer, 0, n)
                            }
                        }
                    }
                } catch (e: Exception) {
                    target.delete()
                    throw e
                }
                val response = JSObject()
                response.put("path", target.absolutePath)
                invoke.resolve(response)
            } catch (e: Exception) {
                invoke.reject("Could not copy the file: ${e.message}")
            }
        }
    }

    @Command
    fun clearDocumentCopies(invoke: Invoke) {
        scope.launch {
            clearDocumentDir()
            invoke.resolve(JSObject())
        }
    }

    private class ScanLimits {
        var count = 0
        var hitLimit = false
        var tooBig = 0
    }

    private fun walkFolder(
        treeUri: Uri,
        parentDocId: String,
        files: JSONArray,
        limits: ScanLimits,
        depth: Int
    ) {
        if (depth > 8 || limits.hitLimit) return
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId)
        val projection = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED
        )
        // Read the whole folder first, then close the cursor before going deeper.
        data class Entry(val id: String, val name: String, val mime: String, val size: Long, val modified: Long)
        val entries = ArrayList<Entry>()
        activity.contentResolver.query(childrenUri, projection, null, null, null)?.use { c ->
            while (c.moveToNext()) {
                entries.add(
                    Entry(
                        c.getString(0) ?: continue,
                        c.getString(1) ?: "file",
                        c.getString(2) ?: "",
                        if (c.isNull(3)) 0L else c.getLong(3),
                        if (c.isNull(4)) 0L else c.getLong(4)
                    )
                )
            }
        }
        for (e in entries) {
            if (limits.hitLimit) return
            if (e.mime == DocumentsContract.Document.MIME_TYPE_DIR) {
                if (!e.name.startsWith(".")) walkFolder(treeUri, e.id, files, limits, depth + 1)
                continue
            }
            val ext = e.name.substringAfterLast('.', "").lowercase()
            if (ext.isEmpty() || !wantedExtensions.contains(ext)) continue
            if (e.size > MAX_DOCUMENT_BYTES) { limits.tooBig++; continue }
            if (limits.count >= MAX_LISTED_DOCUMENTS) { limits.hitLimit = true; return }

            val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, e.id).toString()
            scannedDocuments[docUri] = e.name
            limits.count++
            val item = JSObject()
            item.put("name", e.name)
            item.put("uri", docUri)
            item.put("size", e.size)
            item.put("modified", e.modified)
            files.put(item)
        }
    }

    private fun querySize(uri: Uri): Long {
        return try {
            activity.contentResolver.query(uri, arrayOf(MediaStore.MediaColumns.SIZE), null, null, null)?.use { c ->
                if (c.moveToFirst() && !c.isNull(0)) c.getLong(0) else -1L
            } ?: -1L
        } catch (e: Exception) {
            -1L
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
