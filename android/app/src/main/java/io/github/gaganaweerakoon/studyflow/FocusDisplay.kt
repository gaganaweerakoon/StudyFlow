package io.github.gaganaweerakoon.studyflow

import android.app.Activity
import android.app.KeyguardManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.text.TextPaint
import android.text.TextUtils
import android.text.format.DateFormat
import android.view.*
import android.webkit.JavascriptInterface
import org.json.JSONObject
import java.util.Date
import java.util.Locale
import kotlin.math.min

// The locked activity can paint a single session only. Never show the workspace over keyguard.
internal data class DisplayBreak(val total: Long, val remaining: Long)
internal data class DisplayRun(
    val id: String, val title: String, val since: Long, val spent: Long, val target: Long,
    val auto: Boolean, val paused: Boolean, val rest: DisplayBreak?
)
internal class FocusDisplay(private val host: MainActivity, private val foreground: () -> Boolean) {
    companion object { @Volatile var run: DisplayRun? = null }
    @JavascriptInterface fun sync(json:String) {
        run = runCatching {
            val v = JSONObject(json)
            DisplayRun(v.getString("id"), v.getString("title").ifBlank { "Focus session" },
                v.getLong("since"), v.getLong("spent"), v.getLong("target"),
                v.getBoolean("auto"), v.getBoolean("paused"),
                v.optJSONObject("rest")?.let { DisplayBreak(it.getLong("total"), it.getLong("remaining")) })
        }.getOrNull()
    }
    @JavascriptInterface fun show() {
        host.runOnUiThread {
            if (!foreground() || run == null || host.isFinishing || host.isDestroyed) return@runOnUiThread
            // Leave the host visible for the in-app fallback if Android refuses the launch.
            try {
                host.startActivity(Intent(host, FocusSaverActivity::class.java))
            } catch (_: ActivityNotFoundException) {
                android.util.Log.w("StudyFlowSaver", "Screensaver activity unavailable")
            } catch (_: SecurityException) {
                android.util.Log.w("StudyFlowSaver", "Screensaver launch denied")
            }
        }
    }
}

class FocusSaverActivity : Activity() {
    private var down = 0f
    private var leaving = false
    private val refresh = object : Runnable {
        override fun run() {
            if (FocusDisplay.run == null) { finish(); return }
            face.invalidate()
            window.decorView.postDelayed(this, 250)
        }
    }
    private lateinit var face: View
    @Suppress("DEPRECATION")
    override fun onCreate(state:Bundle?) {
        super.onCreate(state)
        if (FocusDisplay.run == null) { finish(); return }
        if (Build.VERSION.SDK_INT >= 27) setShowWhenLocked(true)
        else window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or WindowManager.LayoutParams.FLAG_SECURE)
        window.attributes = window.attributes.apply { screenBrightness = .18f }
        window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        face = Face().apply { importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES }
        setContentView(face)
    }
    override fun onResume() {
        super.onResume()
        if (::face.isInitialized) refresh.run()
    }
    override fun onPause() {
        window.decorView.removeCallbacks(refresh)
        super.onPause()
    }
    override fun onTouchEvent(e:MotionEvent):Boolean {
        when(e.actionMasked) {
            MotionEvent.ACTION_DOWN -> down = e.y
            MotionEvent.ACTION_UP -> if (!leaving && down-e.y > 55*resources.displayMetrics.density) {
                val guard=requireNotNull(getSystemService(KeyguardManager::class.java))
                if (!guard.isKeyguardLocked) finish()
                else {
                    leaving=true
                    guard.requestDismissKeyguard(this,object:KeyguardManager.KeyguardDismissCallback(){
                        override fun onDismissSucceeded() { finish() }
                        override fun onDismissCancelled() { leaving=false }
                        override fun onDismissError() { finish() }
                    })
                }
            }
        }
        return true
    }
    private inner class Face : View(this@FocusSaverActivity) {
        val text=TextPaint(Paint.ANTI_ALIAS_FLAG).apply { textAlign=Paint.Align.CENTER; fontFeatureSettings="tnum" }
        val light=Typeface.create("sans-serif-light", Typeface.NORMAL)
        val guard=context.getSystemService(KeyguardManager::class.java)
        val muted=Color.rgb(164,165,172)
        val timeFormat=DateFormat.getTimeFormat(context)
        fun clock(ms:Long):String {
            val s=ms/1000
            if (s < 3600) return String.format(Locale.US,"%02d:%02d",s/60,s%60)
            return String.format(Locale.US,"%02d:%02d:%02d",s/3600,s/60%60,s%60)
        }
        override fun onDraw(c:Canvas) {
            c.drawColor(Color.BLACK)
            val session=FocusDisplay.run ?: return
            val now=System.currentTimeMillis()
            // The web clock sleeps behind this activity. Advance only the current phase.
            val rest = session.rest
            val delta = if (session.paused) 0L else (now - session.since).coerceAtLeast(0L)
            val focused = session.spent + if (rest == null) delta else 0L
            val target = rest?.total ?: session.target
            val left = if (rest != null) (rest.remaining - delta).coerceAtLeast(0L) else target - focused
            val remaining = if (left < 0) -left else left + 999L
            val accent = if (rest != null) Color.rgb(130,204,255) else Color.rgb(115,246,186)
            val phase = when {
                rest != null && session.paused -> "BREAK PAUSED"
                rest != null && left == 0L -> "BREAK OVER"
                rest != null -> "BREAK REMAINING"
                session.paused -> "FOCUS PAUSED"
                else -> "ELAPSED"
            }
            val title = when {
                guard?.isKeyguardLocked == false -> session.title
                rest != null -> "Break"
                else -> "Focus session"
            }
            val primary = clock(if (rest != null) remaining else focused)
            val secondary = clock(if (rest != null) focused else remaining)
            val caption = if (rest != null) "FOCUSED" else if (left < 0) "OVERTIME" else "REMAINING"
            val summary = if (target > 0) "$phase $primary, $caption $secondary" else "$phase $primary"
            if (contentDescription != summary) {
                contentDescription = summary
                // Secure windows can be omitted by UiAutomator. The emulator
                // can still verify the two clocks actually rendered by Canvas.
                if (BuildConfig.DEBUG && session.paused && rest != null)
                    android.util.Log.d("StudyFlowSaver", summary)
            }
            val w=width.toFloat()
            val h=height.toFloat()
            val unit=min(w*.05f,h*.06f)
            val big=min(w*.19f,h*.30f)
            val cx=w/2
            // Subtle periodic pixel shifts reduce static wear on OLED screens.
            c.translate(((now/60000%7)-3).toFloat(),((now/120000%7)-3).toFloat())
            fun label(value:String, y:Float, size:Float, color:Int=Color.WHITE, spaced:Boolean=false, thin:Boolean=false) {
                text.color=color
                text.typeface=if(thin) light else Typeface.DEFAULT
                text.letterSpacing=if(spaced) .2f else 0f
                text.textSize=size
                val fit=TextUtils.ellipsize(value,text,w*.87f,TextUtils.TruncateAt.END).toString()
                c.drawText(fit,cx,y-(text.ascent()+text.descent())/2,text)
            }
            val center=h*.49f
            label(timeFormat.format(Date(now)),center-big*.62f-unit*3.8f,unit*1.22f)
            val rowY=center-big*.62f-unit*2.17f
            label(title,rowY,unit,Color.rgb(219,227,238))
            text.color=accent
            c.drawCircle(cx-min(text.measureText(title),w*.87f)/2-unit*.78f,rowY,unit*.22f,text)
            label(phase,center-big*.62f-unit*.56f,unit*.66f,muted,true)
            label(primary,center,big,Color.WHITE,thin=true)
            if(target>0) {
                val y=center+big*.69f
                val half=big*2.05f
                val r=unit*.105f
                text.color=Color.rgb(42,43,46)
                c.drawRoundRect(cx-half,y-r,cx+half,y+r,r,r,text)
                text.color=accent
                c.drawRoundRect(cx-half,y-r,cx-half+2*half*((target-left).toFloat()/target).coerceIn(0f,1f),y+r,r,r,text)
                label(secondary,y+unit*1.85f,unit*1.7f,accent)
                label(caption,y+unit*3.37f,unit*.66f,muted,true)
            }
        }
    }
}
