package io.github.gaganaweerakoon.studyflow

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import android.webkit.JavascriptInterface
import androidx.core.content.FileProvider
import java.io.File
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.HttpsURLConnection
import org.json.JSONArray
import org.json.JSONObject

/** Direct-distribution builds only. Never accept a download address from JavaScript. */
class DirectUpdates(private val app: Activity, private val emit: (String, JSONObject) -> Unit) {
    private val busy = AtomicBoolean()
    private val repo = "gaganaweerakoon/StudyFlow"
    private val asset = "StudyFlow-Android-Recovery.apk"
    private val tagPrefix = BuildConfig.DIRECT_UPDATE_TAG_PREFIX
    private data class Candidate(val code: Int, val hash: String, val size: Long)
    @Volatile private var offered: Candidate? = null

    private fun request(url: URL, limit: Long, file: File? = null, hops: Int = 0): String {
        require(url.protocol == "https" && url.host in setOf("api.github.com", "github.com",
            "release-assets.githubusercontent.com", "objects.githubusercontent.com") && hops <= 3)
        val connection = url.openConnection() as HttpsURLConnection
        try {
            connection.connectTimeout = 12000
            connection.readTimeout = 25000
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.setRequestProperty("User-Agent", "StudyFlow-Android")
            if (connection.responseCode in listOf(301,302,303,307,308)) {
                require(file != null)
                return request(URL(url,connection.getHeaderField("Location")),limit,file,hops+1)
            }
            require(connection.responseCode == 200)
            val buffer = java.io.ByteArrayOutputStream()
            val hash = MessageDigest.getInstance("SHA-256")
            var total = 0L
            (file?.outputStream() ?: buffer).use { output ->
                connection.inputStream.use { input ->
                    val bytes = ByteArray(65536)
                    while (true) {
                        val count = input.read(bytes)
                        if (count < 0) break
                        total += count
                        require(total <= limit)
                        output.write(bytes,0,count)
                        hash.update(bytes,0,count)
                    }
                }
            }
            if (file == null) return buffer.toString("UTF-8")
            require(total == limit)
            return hash.digest().joinToString("") { "%02x".format(it) }
        } finally { connection.disconnect() }
    }

    private fun run(action: () -> JSONObject) {
        if (!busy.compareAndSet(false,true)) {
            emit("direct-update",JSONObject().put("state","busy"))
            return
        }
        Thread {
            val reply = try { action() } catch (_: Exception) { JSONObject().put("state","error") }
            busy.set(false)
            emit("direct-update",reply)
        }.start()
    }

    @JavascriptInterface fun check() = run {
        val releases = JSONArray(request(URL("https://api.github.com/repos/$repo/releases?per_page=40"), 2097152))
        var best: Candidate? = null
        for (i in 0 until releases.length()) {
            val entry = releases.getJSONObject(i)
            if (entry.optBoolean("draft") || !entry.optBoolean("prerelease")) continue
            val tag = entry.getString("tag_name")
            if (!tag.matches(Regex(Regex.escape(tagPrefix) + "[1-9][0-9]{0,8}"))) continue
            val code = tag.removePrefix(tagPrefix).toInt()
            if (code <= (best?.code ?: BuildConfig.VERSION_CODE)) continue
            val assets = entry.getJSONArray("assets")
            for (j in 0 until assets.length()) {
                val item = assets.getJSONObject(j)
                if (item.getString("name") != asset) continue
                val hash = item.getString("digest").removePrefix("sha256:")
                val size = item.getLong("size")
                require(hash.matches(Regex("[a-f0-9]{64}")) && size in 1L..104857600L)
                best = Candidate(code, hash, size)
            }
        }
        offered = best
        if (best == null) JSONObject().put("state","current")
        else JSONObject().put("state","available").put("version","Build "+best.code)
            .put("notes","Android will ask before installing the verified package.")
    }

    @Suppress("DEPRECATION")
    @JavascriptInterface fun install() = run {
        val update = requireNotNull(offered)
        val manager = app.packageManager
        if (!manager.canRequestPackageInstalls()) {
            app.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:"+app.packageName)))
            return@run JSONObject().put("state","permission")
        }
        val dir = File(app.cacheDir,"updates").apply { mkdirs() }
        val file = File(dir,"candidate.apk")
        val url = URL("https://github.com/$repo/releases/download/${tagPrefix}${update.code}/$asset")
        require(request(url,update.size,file) == update.hash)
        val next = requireNotNull(manager.getPackageArchiveInfo(file.path,PackageManager.GET_SIGNATURES))
        val current = manager.getPackageInfo(app.packageName,PackageManager.GET_SIGNATURES)
        require(next.packageName == app.packageName && next.versionCode == update.code &&
            next.versionCode > current.versionCode && !current.signatures.isNullOrEmpty() &&
            current.signatures!!.contentEquals(next.signatures))
        val uri = FileProvider.getUriForFile(app,app.packageName+".updates",file)
        app.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
        JSONObject().put("state","installer")
    }
}
