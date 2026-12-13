package io.github.gaganaweerakoon.studyflow

import android.app.Activity
import android.view.WindowManager
import android.webkit.JavascriptInterface

internal class DisplayBridge(private val activity: Activity) {
    @JavascriptInterface fun keepAwake(active: Boolean) = activity.runOnUiThread {
        val flag = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
        if (active) activity.window.addFlags(flag) else activity.window.clearFlags(flag)
    }
}
