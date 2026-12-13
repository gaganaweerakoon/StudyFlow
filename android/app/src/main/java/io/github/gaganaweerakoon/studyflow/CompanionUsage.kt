package io.github.gaganaweerakoon.studyflow

import android.content.pm.ApplicationInfo
import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.os.Process
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import kotlin.math.max
import kotlin.math.min

/**
 * Reads real, on-device foreground app usage after the user grants Android Usage Access.
 * No app-usage history is transmitted to the paired Windows PC.
 */
internal object CompanionUsage {
    fun isGranted(context: Context): Boolean {
        val ops = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
        return ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName) ==
            AppOpsManager.MODE_ALLOWED
    }

    fun status(context: Context): JSONObject = JSONObject()
        .put("granted", isGranted(context))

    // Package visibility is restricted on Android 11+. The manifest declares a
    // launcher-intent query; well-known fallbacks cover apps whose labels remain hidden.
    private val knownApps = mapOf(
        "com.facebook.katana" to ("Facebook" to "Social"),
        "com.facebook.lite" to ("Facebook Lite" to "Social"),
        "com.instagram.android" to ("Instagram" to "Social"),
        "com.supercell.clashofclans" to ("Clash of Clans" to "Games"),
        "com.supercell.clashroyale" to ("Clash Royale" to "Games"),
        "com.openai.chatgpt" to ("ChatGPT" to "Productivity"),
        "com.whatsapp" to ("WhatsApp" to "Communication"),
        "com.whatsapp.w4b" to ("WhatsApp Business" to "Communication"),
        "com.google.android.youtube" to ("YouTube" to "Entertainment"),
        "com.google.android.apps.youtube.music" to ("YouTube Music" to "Music & Audio"),
        "com.android.chrome" to ("Google Chrome" to "Browsers"),
        "com.google.android.gm" to ("Gmail" to "Productivity"),
        "com.google.android.apps.docs" to ("Google Drive" to "Productivity"),
        "com.android.vending" to ("Google Play Store" to "Shopping"),
        "com.google.android.googlequicksearchbox" to ("Google" to "Tools"),
        "org.telegram.messenger" to ("Telegram" to "Communication"),
        "com.ss.android.ugc.trill" to ("TikTok" to "Social"),
        "com.zhiliaoapp.musically" to ("TikTok" to "Social"),
        "com.hihonor.android.launcher" to ("HONOR Home" to "System"),
        "com.huawei.android.launcher" to ("Home screen" to "System"),
        "com.android.launcher3" to ("Home screen" to "System")
    )
    private fun category(info: ApplicationInfo): String = when (info.category) {
        ApplicationInfo.CATEGORY_GAME -> "Games"
        ApplicationInfo.CATEGORY_AUDIO -> "Music & Audio"
        ApplicationInfo.CATEGORY_VIDEO -> "Video"
        ApplicationInfo.CATEGORY_IMAGE -> "Photography"
        ApplicationInfo.CATEGORY_SOCIAL -> "Social"
        ApplicationInfo.CATEGORY_NEWS -> "News"
        ApplicationInfo.CATEGORY_MAPS -> "Maps & Navigation"
        ApplicationInfo.CATEGORY_PRODUCTIVITY -> "Productivity"
        ApplicationInfo.CATEGORY_ACCESSIBILITY -> "Accessibility"
        else -> if ((info.flags and ApplicationInfo.FLAG_SYSTEM) != 0) "System" else "Other"
    }
    private fun appInfo(context: Context, pkg: String): Pair<String, String> {
        val fallback = knownApps[pkg]
        val application = runCatching { context.packageManager.getApplicationInfo(pkg, 0) }.getOrNull()
        val label = application?.let { runCatching {
            context.packageManager.getApplicationLabel(it).toString().trim()
        }.getOrNull() }
        val name = when {
            fallback != null -> fallback.first
            !label.isNullOrBlank() && label != pkg -> label
            else -> pkg.split('.').lastOrNull()?.replace('_', ' ')?.replaceFirstChar { it.uppercase() } ?: "Unknown app"
        }
        val kind = fallback?.second ?: application?.let(::category) ?: "Other"
        return name to kind
    }

    fun snapshot(context: Context, sessionStart: Long): JSONObject {
        if (!isGranted(context)) {
            return JSONObject().put("granted", false)
                .put("today", JSONArray()).put("session", JSONArray())
        }
        val now = System.currentTimeMillis()
        val todayStart = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }.timeInMillis
        val sessionSince = if (sessionStart > 0 && sessionStart <= now) sessionStart else now
        val usage = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
        val records = mutableListOf<Triple<String, Long, Long>>()
        val active = mutableMapOf<String, Long>()
        val events = usage.queryEvents(todayStart, now)
        val event = UsageEvents.Event()
        while (events.hasNextEvent()) {
            events.getNextEvent(event)
            val pkg = event.packageName ?: continue
            if (pkg == context.packageName) continue
            when (event.eventType) {
                UsageEvents.Event.ACTIVITY_RESUMED -> active[pkg] = event.timeStamp
                UsageEvents.Event.ACTIVITY_PAUSED,
                UsageEvents.Event.ACTIVITY_STOPPED -> {
                    val start = active.remove(pkg) ?: continue
                    if (event.timeStamp > start) records.add(Triple(pkg, start, event.timeStamp))
                }
            }
        }
        active.forEach { (pkg, start) ->
            if (now > start) records.add(Triple(pkg, start, now))
        }

        val home = context.packageManager.resolveActivity(android.content.Intent(android.content.Intent.ACTION_MAIN).addCategory(android.content.Intent.CATEGORY_HOME), android.content.pm.PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName
        fun aggregate(since: Long): JSONArray {
            val totals = mutableMapOf<String, Long>()
            for ((pkg, start, end) in records) {
                val duration = max(0, min(end, now) - max(start, since))
                if (duration > 0) totals[pkg] = (totals[pkg] ?: 0L) + duration
            }
            val result = JSONArray()
            totals.toList().sortedByDescending { it.second }.forEach { (pkg, ms) ->
                val (name, category) = appInfo(context, pkg)
                result.put(JSONObject()
                    .put("id", pkg)
                    .put("name", name)
                    .put("category", if (pkg == home) "System" else category)
                    .put("minutes", (ms / 6000.0).toInt() / 10.0))
            }
            return result
        }
        return JSONObject()
            .put("granted", true)
            .put("today", aggregate(todayStart))
            .put("session", aggregate(sessionSince))
    }
}
