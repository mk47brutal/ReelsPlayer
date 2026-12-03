package com.plugin.docviewer

import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import app.tauri.plugin.Invoke

/**
 * DocViewerPlugin — fires a standard Android ACTION_VIEW intent so the user's
 * installed document viewer (any app — WPS, Google Docs, Microsoft Office, etc.)
 * opens the file. No rendering code, no bundled viewer, zero copied assets.
 *
 * Returns { "value": true }  when a viewer handled the file.
 * Returns { "value": false } when no compatible viewer is installed.
 */
@TauriPlugin
class DocViewerPlugin(private val activity: android.app.Activity) : Plugin(activity) {

    @Command
    fun openDocument(invoke: Invoke) {
        val args   = invoke.parseArgs(OpenDocumentArgs::class.java)
        val uri    = args.uri   ?: return invoke.reject("uri is required")
        val mime   = args.mime  ?: "*/*"

        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(Uri.parse(uri), mime)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }

        // Check if any app can handle this before firing, so we can return false cleanly.
        val canHandle = activity.packageManager
            .queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)
            .isNotEmpty()

        if (!canHandle) {
            val ret = JSObject()
            ret.put("value", false)
            invoke.resolve(ret)
            return
        }

        try {
            activity.startActivity(intent)
            val ret = JSObject()
            ret.put("value", true)
            invoke.resolve(ret)
        } catch (e: ActivityNotFoundException) {
            val ret = JSObject()
            ret.put("value", false)
            invoke.resolve(ret)
        } catch (e: Exception) {
            invoke.reject("Failed to open document: ${e.message}")
        }
    }
}

/** Arguments parsed from the JS invoke call. */
data class OpenDocumentArgs(val uri: String? = null, val mime: String? = null)
