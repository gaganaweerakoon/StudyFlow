package io.github.gaganaweerakoon.studyflow

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.SystemClock
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject
import android.text.format.DateFormat
import java.util.Date
import kotlin.math.max

class StudyFlowFocusWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        refresh(context)
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == REFRESH) refresh(context)
    }

    companion object {
        private const val PREFS = "studyflow_widget"
        private const val KEY = "presentation_v2"
        private const val REFRESH = "io.github.gaganaweerakoon.studyflow.REFRESH_STATUS"
        private const val CHANNEL = "studyflow_current_status"
        private const val STATUS_ID = 7301

        private data class Event(val title: String, val start: Long, val end: Long)
        private data class Palette(val background: Int, val primary: Int, val muted: Int)
        private fun palette(theme: String): Palette = when (theme) {
            "dark" -> Palette(R.drawable.widget_focus_background, 0xfff5f5f8.toInt(), 0xffc3c3cf.toInt())
            "midnight" -> Palette(R.drawable.widget_midnight, 0xfff5f5ff.toInt(), 0xffbdbed5.toInt())
            "ocean" -> Palette(R.drawable.widget_ocean, 0xffeaf9ff.toInt(), 0xffb4d5e4.toInt())
            "forest" -> Palette(R.drawable.widget_forest, 0xffeffff3.toInt(), 0xffc4ddc8.toInt())
            "warm" -> Palette(R.drawable.widget_warm, 0xff39291e.toInt(), 0xff715b49.toInt())
            else -> Palette(R.drawable.widget_light, 0xff202332.toInt(), 0xff5b6071.toInt())
        }

        fun storeAndUpdate(context: Context, raw: String) {
            if (raw.length > 16384) return
            val payload = runCatching { JSONObject(raw) }.getOrNull() ?: return
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, payload.toString()).apply()
            refresh(context)
        }

        private fun open(context: Context, id: Int, focus: Boolean): PendingIntent {
            val intent = Intent(context, MainActivity::class.java)
                .putExtra("studyflow_open_focus", focus)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            return PendingIntent.getActivity(context, id, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        }

        private fun time(context: Context, value: Long): String = DateFormat.getTimeFormat(context).format(Date(value))

        fun refresh(context: Context) {
            val json = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null)
                ?.let { runCatching { JSONObject(it) }.getOrNull() } ?: JSONObject()
            val now = System.currentTimeMillis()
            val focus = json.optJSONObject("focus") ?: JSONObject()
            val running = focus.optBoolean("running")
            val stopwatchMode = focus.optBoolean("stopwatch")
            val overtimeEnabled = focus.optBoolean("overtimeEnabled")
            val phase = focus.optString("phase")
            val total = max(1L, focus.optLong("total", 1500))
            val updatedAt = json.optLong("updatedAt", now)
            val advance = if (running) max(0L, (now - updatedAt) / 1000) else 0L
            val signedSeconds = focus.optLong("seconds", total) + if (stopwatchMode) advance else -advance
            val overtime = overtimeEnabled && signedSeconds <= 0
            val stopwatch = stopwatchMode || overtime
            val seconds = if (overtime) -signedSeconds else max(0L, signedSeconds)
            val active = phase in listOf("focus", "break", "paused", "break_paused") && (stopwatch || seconds > 0)
            val events = json.optJSONArray("events")
            val rows = (0 until (events?.length() ?: 0)).mapNotNull { i ->
                events?.optJSONObject(i)?.let { Event(it.optString("title"), it.optLong("start"), it.optLong("end")) }
            }.filter { it.end > now }.sortedBy { it.start }
            val current = rows.firstOrNull { it.start <= now }
            val upcoming = rows.filter { it.start > now }.take(2)
            val title = when {
                active -> focus.optString("title").ifBlank { "Focus session" }
                current != null -> current.title
                else -> "Ready to study"
            }
            val status = when {
                active && phase == "break" -> "Break"
                active && overtime -> if (running) "Overtime +" else "Overtime paused +"
                active && !running -> "Paused · " + "%02d:%02d:%02d".format(seconds / 3600, seconds / 60 % 60, seconds % 60)
                active -> "Focusing"
                current != null -> "In progress"
                else -> "StudyFlow"
            }
            val colors = palette(json.optString("theme"))
            val accent = runCatching { Color.parseColor(json.optString("accent", "#4F46E5")) }.getOrDefault(0xff4f46e5.toInt())
            val sync = json.optString("syncLabel")
            val syncText = if (sync.isBlank() || sync == "Not synced") "↻ —" else "↻ " + sync
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, StudyFlowFocusWidget::class.java))
            ids.forEach { id ->
                val view = RemoteViews(context.packageName, R.layout.widget_focus)
                view.setInt(R.id.widget_root, "setBackgroundResource", colors.background)
                for (res in listOf(R.id.widget_title, R.id.widget_session, R.id.widget_timer, R.id.widget_next, R.id.widget_next2)) view.setTextColor(res, colors.primary)
                for (res in listOf(R.id.widget_sync, R.id.widget_upcoming_label)) view.setTextColor(res, colors.muted)
                view.setTextColor(R.id.widget_phase, accent)
                view.setTextViewText(R.id.widget_title, "StudyFlow")
                view.setTextViewText(R.id.widget_phase, status)
                view.setTextViewText(R.id.widget_session, title)
                view.setTextViewText(R.id.widget_sync, syncText)
                view.setViewVisibility(R.id.widget_timer, if (active) View.VISIBLE else View.GONE)
                view.setViewVisibility(R.id.widget_progress, if (active) View.VISIBLE else View.GONE)
                val base = SystemClock.elapsedRealtime() + if (stopwatch) -seconds * 1000 else seconds * 1000
                view.setChronometer(R.id.widget_timer, base, if (overtime) "+%s" else null, running && active)
                view.setChronometerCountDown(R.id.widget_timer, !stopwatch)
                val fraction = if (overtime) 1.0 else (if (stopwatch) seconds else total - seconds).toDouble() / total
                view.setProgressBar(R.id.widget_progress, 1000, (fraction.coerceIn(0.0, 1.0) * 1000).toInt(), false)
                view.setTextViewText(R.id.widget_next, upcoming.getOrNull(0)?.let { time(context, it.start) + "   " + it.title } ?: "No upcoming study sessions")
                view.setTextViewText(R.id.widget_next2, upcoming.getOrNull(1)?.let { time(context, it.start) + "   " + it.title }.orEmpty())
                view.setViewVisibility(R.id.widget_next2, if (upcoming.size > 1) View.VISIBLE else View.GONE)
                view.setOnClickPendingIntent(R.id.widget_root, open(context, id, active))
                manager.updateAppWidget(id, view)
            }
            if (json.optBoolean("live",true)) updateNotification(context, active, running, stopwatch, seconds, title, status, current, upcoming.firstOrNull(),focus)
            else context.getSystemService(NotificationManager::class.java)?.cancel(STATUS_ID)
            val boundaries = mutableListOf<Long>()
            if (running && active && !stopwatch) boundaries.add(updatedAt + focus.optLong("seconds",total) * 1000)
            current?.let { boundaries.add(it.end) }
            upcoming.firstOrNull()?.let { boundaries.add(it.start) }
            val alarm = context.getSystemService(AlarmManager::class.java)
            val refresh = PendingIntent.getBroadcast(context, STATUS_ID, Intent(context, StudyFlowFocusWidget::class.java).setAction(REFRESH),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            alarm.cancel(refresh)
            boundaries.filter { it > now }.minOrNull()?.let {
                try {
                    if(CompanionAlarms(context).canScheduleExact()) alarm.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,it,refresh)
                    else alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,it,refresh)
                } catch (_:SecurityException) { alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,it,refresh) }
            }
        }

        private fun updateNotification(context: Context, active: Boolean, running: Boolean, stopwatch: Boolean,
            seconds: Long, title: String, status: String, current: Event?, next: Event?, focus:JSONObject) {
            val manager = context.getSystemService(NotificationManager::class.java) ?: return
            if (!active && current == null && next == null) { manager.cancel(STATUS_ID); return }
            if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
            manager.createNotificationChannel(NotificationChannel(CHANNEL, "StudyFlow live status", NotificationManager.IMPORTANCE_LOW))
            val heading = if (active) title else current?.title ?: next!!.title
            val detail = when {
                active -> status
                current != null -> "Current session · until " + time(context, current.end)
                else -> "Upcoming · " + time(context, next!!.start)
            }
            val builder = Notification.Builder(context, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setContentTitle(heading).setContentText(detail)
                .setContentIntent(open(context, STATUS_ID, active))
                .setOnlyAlertOnce(true).setOngoing(active || current != null)
                .setVisibility(Notification.VISIBILITY_PRIVATE).setShowWhen(false)
                .setPublicVersion(Notification.Builder(context, CHANNEL)
                    .setSmallIcon(android.R.drawable.ic_lock_idle_alarm).setContentTitle("StudyFlow")
                    .setContentText(detail).setOnlyAlertOnce(true).setOngoing(active)
                    .setShowWhen(active && running).setUsesChronometer(active && running)
                    .setChronometerCountDown(!stopwatch)
                    .setWhen(System.currentTimeMillis() + if(stopwatch) -seconds*1000 else seconds*1000)
                    .setContentIntent(open(context, STATUS_ID, active)).build())
            if (active && running) {
                builder.setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(!stopwatch)
                    .setWhen(System.currentTimeMillis() + if (stopwatch) -seconds * 1000 else seconds * 1000)
            }
            if(active) {
                val phase=focus.optString("phase")
                fun action(request:Int, label:String, mode:String) {
                    val command="timer-action:$mode:" + focus.optString("stamp")
                    val intent=Intent(context,MainActivity::class.java)
                        .putExtra("focusAuth",WakeAlarm.key(context)).putExtra("focusCommand",command)
                        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                    val tap=PendingIntent.getActivity(context,request,intent,PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
                    builder.addAction(Notification.Action.Builder(null as android.graphics.drawable.Icon?,label,tap).build())
                }
                if(phase=="focus") {
                    action(7361,"Pause","paused")
                    action(7362,"Break","break")
                } else action(7363,"Resume","focus")
                if(!stopwatch) {
                    val total=focus.optLong("total",1L).coerceAtLeast(1L)
                    builder.setProgress(1000,((total-seconds)*1000/total).toInt().coerceIn(0,1000),false)
                }
            }
            manager.notify(STATUS_ID, builder.build())
        }
    }
}
