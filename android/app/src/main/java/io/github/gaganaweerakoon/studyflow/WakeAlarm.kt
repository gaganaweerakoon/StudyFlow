package io.github.gaganaweerakoon.studyflow

import android.app.*
import android.content.*
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.webkit.JavascriptInterface
import org.json.JSONObject
import java.util.Calendar

// Independent of the reminder queue: editing a task cannot cancel tomorrow's alarm.
class WakeAlarm : BroadcastReceiver() {
    companion object {
        const val CHANNEL = "studyflow.wake.v1"
        const val ID = 7350
        private const val RING = "studyflow.wake.RING"
        private const val STOP = "studyflow.wake.STOP"
        private const val SNOOZE = "studyflow.wake.SNOOZE"
        private const val TIMEOUT = "studyflow.wake.TIMEOUT"
        private const val LATER = "studyflow.wake.LATER"
        private fun prefs(c: Context) = c.getSharedPreferences("wake.v1", Context.MODE_PRIVATE)
        private fun pending(c:Context, action:String) = PendingIntent.getBroadcast(c,ID,
            Intent(c,WakeAlarm::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        private fun manager(c:Context) = requireNotNull(c.getSystemService(AlarmManager::class.java))
        private fun notifications(c:Context) = requireNotNull(c.getSystemService(NotificationManager::class.java))
        @Synchronized internal fun key(c:Context):String = prefs(c).getString("nonce",null)
            ?: java.util.UUID.randomUUID().toString().also { prefs(c).edit().putString("nonce",it).apply() }
        fun accepts(c:Context,i:Intent?)=i?.getStringExtra("wakePlan")==key(c)
        private fun open(c:Context) = PendingIntent.getActivity(c, ID, Intent(c,MainActivity::class.java)
            .putExtra("wakePlan",key(c)).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        fun available(c:Context): Boolean {
            val vibrate=JSONObject(prefs(c).getString("config","{}")!!).optBoolean("vibrate",true)
            val channel=notifications(c).getNotificationChannel(if(vibrate) CHANNEL else "$CHANNEL.silentVibration")
            return channel==null || (channel.importance>=NotificationManager.IMPORTANCE_DEFAULT && channel.sound!=null)
        }
        private fun schedule(c:Context, action:String, time:Long):Boolean {
            if (!CompanionAlarms(c).canScheduleExact()) return false
            return try {
                manager(c).setAlarmClock(AlarmManager.AlarmClockInfo(time,open(c)),pending(c,action))
                true
            } catch (_:SecurityException) { false }
        }
        @Synchronized fun configure(c:Context,raw:String,restore:Boolean=false):Long {
            val p=prefs(c)
            val changed=p.getString("config","")!=raw
            val config=JSONObject(raw)
            val now=System.currentTimeMillis()
            val whenLocal=config.getString("time").split(':')
            val hour=whenLocal[0].toInt()
            val minute=whenLocal[1].toInt()
            require(hour in 0..23 && minute in 0..59)
            val days=config.getInt("days")
            require(days in 1..127)
            if(changed) {
                stop(c)
                manager(c).cancel(pending(c,LATER))
                p.edit().putLong(LATER,0).putString("config",raw).apply()
            }
            val existing=p.getLong(RING,0)
            if(!changed && !restore && existing>0 && CompanionAlarms(c).canScheduleExact() && existing>=now-300000L) return existing
            manager(c).cancel(pending(c,RING))
            p.edit().putLong(RING,0).apply()
            if(!config.getBoolean("enabled")) return 0
            val calendar=Calendar.getInstance()
            for(d in 0..14) {
                calendar.timeInMillis=now
                calendar.add(Calendar.DATE,d)
                calendar.set(Calendar.HOUR_OF_DAY,hour)
                calendar.set(Calendar.MINUTE,minute)
                calendar.set(Calendar.SECOND,0)
                calendar.set(Calendar.MILLISECOND,0)
                val stamp=calendar.timeInMillis
                if (stamp<=now || stamp==config.optLong("skip") || days and (1 shl (calendar.get(Calendar.DAY_OF_WEEK)-1))==0) continue
                if(!schedule(c,RING,stamp)) return -1
                p.edit().putLong(RING,stamp).apply()
                return stamp
            }
            return -1
        }
        private fun stop(c:Context){
            notifications(c).cancel(ID)
            manager(c).cancel(pending(c,TIMEOUT))
            prefs(c).edit().remove("ringing").apply()
        }
        private fun missed(c:Context,at:Long){
            val nm=notifications(c)
            prefs(c).edit().putLong("missed",at).apply()
            nm.createNotificationChannel(NotificationChannel("wake.history","Missed alarms",NotificationManager.IMPORTANCE_LOW))
            if(CompanionAlarms(c).canNotify()) nm.notify(ID+1,Notification.Builder(c,"wake.history")
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm).setContentTitle("Missed wake-up alarm")
                .setWhen(at).setContentIntent(open(c)).setAutoCancel(true).build())
        }
        fun lastMissed(c:Context)=prefs(c).getLong("missed",0)
        private fun ring(c:Context,at:Long,config:JSONObject){
            val nm=notifications(c)
            if(!CompanionAlarms(c).canNotify() || !available(c)) { missed(c,at); return }
            val vibrate=config.optBoolean("vibrate",true)
            val channelId=if(vibrate) CHANNEL else "$CHANNEL.silentVibration"
            val channel=NotificationChannel(channelId,if(vibrate)"Wake-up alarm" else "Wake-up alarm without vibration",NotificationManager.IMPORTANCE_HIGH)
            channel.enableVibration(vibrate)
            channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),
                AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build())
            nm.createNotificationChannel(channel)
            val snooze=config.optInt("snooze",5).coerceIn(5,15)
            val n=Notification.Builder(c,channelId).setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setCategory(Notification.CATEGORY_ALARM).setContentTitle("Time to wake up")
                .setContentText("StudyFlow · Open today’s plan").setContentIntent(open(c))
                .setDeleteIntent(pending(c,STOP)).setOngoing(true).setVisibility(Notification.VISIBILITY_PUBLIC)
                .addAction(Notification.Action.Builder(null as android.graphics.drawable.Icon?,"Snooze $snooze min",pending(c,SNOOZE)).build())
                .addAction(Notification.Action.Builder(null as android.graphics.drawable.Icon?,"Stop",pending(c,STOP)).build())
                .setTimeoutAfter(301000L).build()
            n.flags=n.flags or Notification.FLAG_INSISTENT
            prefs(c).edit().putLong("ringing",at).apply()
            nm.notify(ID,n)
            try { manager(c).setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,System.currentTimeMillis()+300000,pending(c,TIMEOUT)) }
            catch (_:SecurityException) { manager(c).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,System.currentTimeMillis()+300000,pending(c,TIMEOUT)) }
        }
        fun acknowledge(c:Context) { stop(c); notifications(c).cancel(ID+1) }
    }

    override fun onReceive(c:Context,intent:Intent){
        val p=prefs(c)
        val raw=p.getString("config",null) ?: return
        val config=JSONObject(raw)
        if(!config.getBoolean("enabled"))return
        val now=System.currentTimeMillis()
        when(val action=intent.action) {
            STOP -> stop(c)
            SNOOZE -> {
                if(p.getLong("ringing",0)==0L)return
                stop(c)
                val at=now+config.optInt("snooze",5).coerceIn(5,15)*60000L
                if(schedule(c,LATER,at))p.edit().putLong(LATER,at).apply() else missed(c,now)
            }
            TIMEOUT -> {
                val at=p.getLong("ringing",0)
                stop(c)
                if(at>0)missed(c,at)
            }
            RING,LATER -> {
                val at=p.getLong(action,0)
                if(at==0L || at>now)return
                p.edit().putLong(action,0).apply()
                if(action==RING)configure(c,raw)
                if(now-at>300000L)missed(c,at) else ring(c,at,config)
            }
            else -> {
                for(name in listOf(RING,LATER)){
                    val at=p.getLong(name,0)
                    if(at>0 && at<now) {missed(c,at);p.edit().putLong(name,0).apply()}
                    if(name==LATER && at>now)schedule(c,LATER,at)
                }
                configure(c,raw,true)
            }
        }
    }
}

internal class WakeBridge(private val activity:MainActivity){
    @JavascriptInterface fun save(raw:String):Long = runCatching { WakeAlarm.configure(activity,raw) }.getOrDefault(-1L)
    @JavascriptInterface fun deliver(raw:String) {
        if(raw.length>4096)return
        runCatching {
            val row=JSONObject(raw)
            require(row.getString("id").length<=256 && row.getString("title").length<=300)
            row.put("exact",false)
            CompanionAlarms(activity).post(row)
        }
    }
    @JavascriptInterface fun take():String = activity.consumeReminder()
    @JavascriptInterface fun missed()=WakeAlarm.lastMissed(activity)
    @JavascriptInterface fun audible()=WakeAlarm.available(activity)
}
