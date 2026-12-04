package com.plugin.docviewer

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import androidx.core.content.FileProvider
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File

@InvokeArg
class OpenDocumentArgs {
    var path: String = ""
    var mime: String = "*/*"
}

/**
 * Hands a file to whichever viewer app the person has installed (WPS, Google Docs, Office, ...)
 * with a standard ACTION_VIEW intent. The file is a copy in the app's cache folder, shared
 * through the app's own FileProvider. Answers { opened: true } when a viewer took it and
 * { opened: false } when no installed app can open that type.
 */
@TauriPlugin
class DocViewerPlugin(private val activity: Activity) : Plugin(activity) {

    @Command
    fun openDocument(invoke: Invoke) {
        val args = invoke.parseArgs(OpenDocumentArgs::class.java)
        val file = File(args.path)
        if (!file.isFile) {
            invoke.reject("The file to open is missing")
            return
        }
        activity.runOnUiThread {
            try {
                val uri = FileProvider.getUriForFile(activity, activity.packageName + ".fileprovider", file)
                val intent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, args.mime)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                val result = JSObject()
                try {
                    activity.startActivity(intent)
                    result.put("opened", true)
                } catch (e: ActivityNotFoundException) {
                    result.put("opened", false)
                }
                invoke.resolve(result)
            } catch (e: Exception) {
                invoke.reject("Couldn't open the document: " + e.message)
            }
        }
    }
}
