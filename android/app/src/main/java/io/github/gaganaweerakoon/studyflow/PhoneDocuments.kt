package io.github.gaganaweerakoon.studyflow

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import java.util.concurrent.Executors

/** Only user-selected documents. The web page never receives filesystem paths. */
internal class PhoneDocuments(
    private val host: Activity,
    private val report: (String) -> Unit,
) : WebChromeClient(), AutoCloseable {
    private var picker: ValueCallback<Array<Uri>>? = null
    private var export: String? = null
    private val io = Executors.newSingleThreadExecutor()

    override fun onShowFileChooser(
        view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams
    ): Boolean {
        picker?.onReceiveValue(null)
        picker = callback
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(Intent.EXTRA_LOCAL_ONLY, true)
        }
        try {
            host.startActivityForResult(intent, OPEN)
        } catch (_: Exception) {
            picker = null
            callback.onReceiveValue(null)
            report("No document picker available.")
        }
        return true
    }

    @JavascriptInterface
    fun exportBackup(json: String) = host.runOnUiThread {
        if (export == null) {
            export = json
            val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "application/json"
                putExtra(Intent.EXTRA_TITLE, "StudyFlow.json")
                putExtra(Intent.EXTRA_LOCAL_ONLY, true)
            }
            try {
                host.startActivityForResult(intent, SAVE)
            } catch (_: Exception) {
                export = null
                report("No document picker available.")
            }
        }
    }

    fun result(code: Int, result: Int, data: Intent?): Boolean {
        val uri = data?.data?.takeIf { result == Activity.RESULT_OK && it.scheme == "content" }
        when (code) {
            OPEN -> {
                picker?.onReceiveValue(uri?.let { arrayOf(it) })
                picker = null
            }
            SAVE -> {
                val raw = export
                export = null
                if (uri == null || raw == null) report("Backup cancelled.")
                else io.execute {
                    try {
                        val stream = checkNotNull(host.contentResolver.openOutputStream(uri, "wt"))
                        stream.bufferedWriter().use { it.write(raw) }
                        report("Backup saved.")
                    } catch (_: Exception) {
                        report("Backup failed. Check storage and file permissions.")
                    }
                }
            }
            else -> return false
        }
        return true
    }

    override fun close() {
        picker?.onReceiveValue(null)
        io.shutdown()
    }

    private companion object {
        const val OPEN = 801
        const val SAVE = 802
    }
}
