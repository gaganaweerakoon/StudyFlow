package io.github.gaganaweerakoon.studyflow

import android.app.Activity
import android.app.Notification
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.view.WindowManager
import android.webkit.JavascriptInterface
import org.json.JSONArray
import org.json.JSONObject

private const val QUIET = "focus_quiet"
private val defaults = setOf("com.whatsapp", "com.whatsapp.w4b")
private fun Context.preferences() = getSharedPreferences(QUIET, Context.MODE_PRIVATE)

class FocusQuiet : NotificationListenerService() {
    override fun onNotificationPosted(item: StatusBarNotification) {
        val settings = preferences()
        if (!settings.getBoolean("enabled", false) || item.packageName == packageName ||
            !item.isClearable || item.isOngoing || item.packageName in setOf("android", "com.android.systemui") ||
            item.packageName in settings.getStringSet("allowed", defaults).orEmpty()) return
        val notification = item.notification
        if (notification.fullScreenIntent != null || notification.category in
            setOf("call", "missed_call", "alarm", "emergency", "system", "transport", "navigation", "service")) return
        // Reuse the timer snapshot. Never collect notification text or queue notifications ourselves.
        val raw = getSharedPreferences("studyflow_widget", Context.MODE_PRIVATE)
            .getString("presentation_v2", null) ?: return
        val snapshot = runCatching { JSONObject(raw) }.getOrNull() ?: return
        val focus = snapshot.optJSONObject("focus") ?: return
        if (focus.optString("phase") != "focus" || !focus.optBoolean("running") || focus.optBoolean("stopwatch")) return
        val age = System.currentTimeMillis() - snapshot.optLong("updatedAt")
        if (age < 0 || (focus.optBoolean("pc") && age > 30000L)) return
        val remaining = focus.optLong("seconds").coerceIn(0L, 36000L) * 1000L - age
        if (remaining > 0) runCatching { snoozeNotification(item.key, remaining) }
    }
}

internal class QuietBridge(private val activity: Activity) {
    private val prefs = activity.preferences()

    @JavascriptInterface fun state(): String = JSONObject()
        .put("enabled", prefs.getBoolean("enabled", false))
        .put("granted", activity.getSystemService(NotificationManager::class.java)
            ?.isNotificationListenerAccessGranted(ComponentName(activity, FocusQuiet::class.java)) == true)
        .put("allowed", JSONArray(prefs.getStringSet("allowed", defaults).orEmpty().toList())).toString()

    @JavascriptInterface fun request() = activity.runOnUiThread {
        runCatching { activity.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) }
    }

    @JavascriptInterface fun enable(value: Boolean) {
        prefs.edit().putBoolean("enabled", value).apply()
    }

    @JavascriptInterface fun exception(pkg: String, value: Boolean) {
        val allowed = prefs.getStringSet("allowed", defaults).orEmpty().toMutableSet()
        if (value) allowed.add(pkg) else allowed.remove(pkg)
        prefs.edit().putStringSet("allowed", allowed).apply()
    }

    @JavascriptInterface fun apps(): String {
        val pm = activity.packageManager
        val rows = JSONArray()
        val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        pm.queryIntentActivities(launcher, 0).distinctBy { it.activityInfo.packageName }
            .filter { it.activityInfo.packageName != activity.packageName }
            .forEach { app ->
                rows.put(JSONObject().put("id", app.activityInfo.packageName)
                    .put("name", app.loadLabel(pm).toString()))
            }
        return rows.toString()
    }

    @JavascriptInterface fun keepAwake(active: Boolean) = activity.runOnUiThread {
        val flag = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
        if (active) activity.window.addFlags(flag) else activity.window.clearFlags(flag)
    }
}
