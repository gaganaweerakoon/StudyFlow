package io.github.gaganaweerakoon.studyflow

import android.app.Activity
import android.app.KeyguardManager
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
internal data class DisplayRun(val id:String, val title:String, val anchor:Long, val target:Long, val auto:Boolean)
internal class FocusDisplay(private val host: MainActivity, private val foreground: () -> Boolean) {
    companion object { @Volatile var run: DisplayRun? = null }
    @JavascriptInterface fun sync(json:String) {
        run = runCatching {
            val v = JSONObject(json)
            DisplayRun(v.getString("id"), v.getString("title").ifBlank { "Focus session" },
                v.getLong("since") - v.getLong("spent"), v.getLong("target"), v.getBoolean("auto"))
        }.getOrNull()
    }
    @JavascriptInterface fun show() {
        host.runOnUiThread {
            if (foreground() && run != null && !host.isFinishing && !host.isDestroyed)
                host.startActivity(Intent(host, FocusSaverActivity::class.java))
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
        face = Face()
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
        val mint=Color.rgb(115,246,186)
        val muted=Color.rgb(164,165,172)
        val timeFormat=DateFormat.getTimeFormat(context)
        fun clock(ms:Long):String {
            val s=ms/1000
            return String.format(Locale.US,"%02d:%02d:%02d",s/3600,s/60%60,s%60)
        }
        override fun onDraw(c:Canvas) {
            c.drawColor(Color.BLACK)
            val session=FocusDisplay.run ?: return
            val now=System.currentTimeMillis()
            val elapsed=(now-session.anchor).coerceAtLeast(0L)
            val left=session.target-elapsed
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
            label(session.title,rowY,unit,Color.rgb(219,227,238))
            text.color=mint
            c.drawCircle(cx-min(text.measureText(session.title),w*.87f)/2-unit*.78f,rowY,unit*.22f,text)
            label("ELAPSED",center-big*.62f-unit*.56f,unit*.66f,muted,true)
            label(clock(elapsed),center,big,Color.WHITE,thin=true)
            if(session.target>0) {
                val y=center+big*.69f
                val half=big*2.05f
                val r=unit*.105f
                text.color=Color.rgb(42,43,46)
                c.drawRoundRect(cx-half,y-r,cx+half,y+r,r,r,text)
                text.color=mint
                c.drawRoundRect(cx-half,y-r,cx-half+2*half*(elapsed.toFloat()/session.target).coerceIn(0f,1f),y+r,r,r,text)
                label(clock(if(left<0) -left else left+999),y+unit*1.85f,unit*1.7f,mint)
                label(if(left<0)"OVERTIME" else "REMAINING",y+unit*3.37f,unit*.66f,muted,true)
            }
        }
    }
}
