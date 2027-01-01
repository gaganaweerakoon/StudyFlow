package io.github.gaganaweerakoon.studyflow

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.webkit.JavascriptInterface
import com.google.zxing.integration.android.IntentIntegrator
import org.json.JSONObject
import java.util.concurrent.Executors
import android.os.Bundle
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import java.io.ByteArrayInputStream

class MainActivity : Activity() {
    private val standalone get() = !packageName.endsWith(".connectedpilot")
    private var rendererLost = false
    private val focusDisplay = FocusDisplay(this) { resumed && !rendererLost }
    private var documents: PhoneDocuments? = null

    private fun phoneBack() {
        if (rendererLost) {
            moveTaskToBack(true)
            return
        }
        webView.evaluateJavascript("window.studyFlowBack?.()") { handled ->
            if (handled != "true") moveTaskToBack(true)
        }
    }

    @Deprecated("Legacy Android back button")
    override fun onBackPressed() {
        if (standalone) phoneBack() else super.onBackPressed()
    }

    private val networkListener = object : android.net.ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: android.net.Network) = networkChanged()
        override fun onLost(network: android.net.Network) = networkChanged()
    }
    private fun networkChanged() {
        interruptWorkspaceRequests()
        if (standalone && ::webView.isInitialized) emit("studyflow-lan-network", JSONObject())
    }
    override fun onPause() {
        if (standalone && FocusDisplay.run?.auto == true && getSystemService(android.os.PowerManager::class.java)?.isInteractive == false) focusDisplay.show()
        resumed = false
        if (!syncActive) interruptWorkspaceRequests(foreground = false)
        if (standalone && ::webView.isInitialized) {
            emit("studyflow-app-pause", JSONObject())
            if (!syncActive) emit("studyflow-lan-pause", JSONObject())
        }
        super.onPause()
    }
    override fun onResume() {
        super.onResume()
        val resumeNeeded = !syncActive
        resumed = true
        if (syncRequested) pairedSync(true)
        if (standalone && ::webView.isInitialized) {
            synchronized(workspaceRequests) { workspaceForeground = true }
            emit("studyflow-app-resume", JSONObject())
            if (!syncActive || resumeNeeded) emit("studyflow-lan-reset", JSONObject())
            emit("studyflow-reminders-refresh", JSONObject())
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int, permissions: Array<out String>, grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (standalone && requestCode == AlarmBridge.NOTIFICATION_PERMISSION_REQUEST && ::webView.isInitialized) {
            emit("studyflow-reminders-refresh", JSONObject())
        }
    }

    private var pilot: AutoCloseable? = null
    private lateinit var webView: WebView
    private val pairingWorker = Executors.newSingleThreadExecutor()

    private fun emit(type: String, detail: JSONObject) {
        runOnUiThread {
            if (!isDestroyed && !rendererLost) {
                webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('$type', {detail:$detail}))", null)
            }
        }
    }

    private inner class DeepFocusBridge {
        @JavascriptInterface
        fun enabled(): Boolean {
            val manager = getSystemService(android.view.accessibility.AccessibilityManager::class.java)
            return manager.getEnabledAccessibilityServiceList(android.accessibilityservice.AccessibilityServiceInfo.FEEDBACK_ALL_MASK)
                .any { it.resolveInfo.serviceInfo.packageName == packageName &&
                    it.resolveInfo.serviceInfo.name == DeepFocusService::class.java.name }
        }

        @JavascriptInterface
        fun request() = runOnUiThread {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }
    }

    private inner class AndroidUpdates {
        @JavascriptInterface
        fun installed(): String = JSONObject()
            .put("packageName", packageName)
            .put("versionCode", BuildConfig.VERSION_CODE)
            .put("versionName", BuildConfig.VERSION_NAME)
            .put("channel", if (BuildConfig.DEBUG) "preview" else "production")
            .put("sdk", android.os.Build.VERSION.SDK_INT)
            .put("origin", BuildConfig.ANDROID_UPDATE_ORIGIN)
            .toString()

        @JavascriptInterface
        fun openProject(releases: Boolean) = runOnUiThread {
            val url = "https://github.com/gaganaweerakoon/StudyFlow" + if(releases) "/releases" else ""
            try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
            catch (_: Exception) { android.widget.Toast.makeText(this@MainActivity,"No browser available",android.widget.Toast.LENGTH_SHORT).show() }
        }
        @JavascriptInterface
        fun openStore() = runOnUiThread {
            val listing = Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$packageName"))
                .setPackage("com.android.vending")
            try {
                startActivity(listing)
            } catch (_: Exception) {
                emit("store-unavailable", JSONObject())
            }
        }
    }

    private inner class WidgetBridge {
        @JavascriptInterface
        fun dot(phase:String, title:String, elapsed:Int, left:Int) {
            DotConsent.publish(this@MainActivity, phase, title, elapsed, left)
        }

        @JavascriptInterface
        fun update(snapshot: String) {
            StudyFlowFocusWidget.storeAndUpdate(this@MainActivity, snapshot)
        }
    }

    private fun openFocusFromWidget() {
        if (intent?.getBooleanExtra("studyflow_open_focus", false) == true && ::webView.isInitialized && !rendererLost) {
            intent.removeExtra("studyflow_open_focus")
            webView.evaluateJavascript("window.dispatchEvent(new Event('studyflow-open-focus'))", null)
        }
    }

    override fun onNewIntent(nextIntent: Intent) {
        super.onNewIntent(nextIntent)
        setIntent(nextIntent)
        openFocusFromWidget()
    }

    private inner class UsageBridge {
        @JavascriptInterface
        fun status(): String = CompanionUsage.status(this@MainActivity).toString()

        @JavascriptInterface
        fun snapshot(sessionStartMs: Long): String =
            CompanionUsage.snapshot(this@MainActivity, sessionStartMs).toString()

        @JavascriptInterface
        fun request() = runOnUiThread {
            val intent = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS,
                Uri.parse("package:" + packageName))
            try {
                startActivity(intent)
            } catch (_: Exception) {
                startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
            }
        }
    }

    private val modelWorker = Executors.newSingleThreadExecutor()
    private val modelKey by lazy { ProtectedSettings(this,"pip") }
    private inner class ModelBridge {
        @JavascriptInterface fun openUsage(limits: Boolean) = runOnUiThread {
            val page = if (limits) "rate-limit" else "usage"
            try {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://aistudio.google.com/$page")))
            } catch (_: android.content.ActivityNotFoundException) {
                android.widget.Toast.makeText(this@MainActivity, "No browser available", android.widget.Toast.LENGTH_SHORT).show()
            }
        }
        @JavascriptInterface fun configured(): Boolean = runCatching { modelKey.read() != null }.getOrDefault(false)
        @JavascriptInterface fun configure(raw: String): Boolean = runCatching {
            if(raw.isBlank()) modelKey.clear() else {
                require(raw.length in 16..256 && raw.all { it.isLetterOrDigit() || it == '-' || it == '_' })
                modelKey.save(JSONObject().put("key",raw))
            }
            true
        }.getOrDefault(false)
        @JavascriptInterface fun ask(id: String, model: String, body: String) {
            if(id.length > 64 || !model.matches(Regex("gemini-[a-z0-9.-]{3,60}")) || body.length > 8000000) return
            modelWorker.execute {
                val result = try {
                    val key = requireNotNull(modelKey.read()).getString("key")
                    val conn = java.net.URL("https://generativelanguage.googleapis.com/v1beta/models/$model:generateContent").openConnection() as javax.net.ssl.HttpsURLConnection
                    try {
                        conn.instanceFollowRedirects = false
                        conn.connectTimeout = 10000
                        conn.readTimeout = 45000
                        conn.requestMethod = "POST"
                        conn.setRequestProperty("x-goog-api-key",key)
                        conn.setRequestProperty("Content-Type","application/json")
                        conn.doOutput = true
                        conn.outputStream.use { it.write(body.toByteArray()) }
                        if (conn.responseCode != 200) JSONObject().put("error","Gemini HTTP " + conn.responseCode)
                        else {
                            val data = JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
                            val parts = data.getJSONArray("candidates").getJSONObject(0).getJSONObject("content").getJSONArray("parts")
                            val reply = (0 until parts.length()).map { parts.getJSONObject(it) }.filterNot { it.optBoolean("thought") }.joinToString("\n"){it.optString("text")}
                            require(reply.isNotBlank())
                            val usage = data.optJSONObject("usageMetadata")
                            JSONObject().put("reply",reply).put("tokens",usage?.optInt("totalTokenCount") ?: 0)
                                .put("input",usage?.optInt("promptTokenCount") ?: 0)
                        }
                    } finally { conn.disconnect() }
                } catch (_: Exception) { JSONObject().put("error","No Gemini reply. Check connection, model and key.") }
                emit("pip-online-result",result.put("id",id))
            }
        }
    }
    private val workspaceLink by lazy { WorkspaceLink(this) }
    private val workspaceWorker = Executors.newSingleThreadExecutor()
    private val workspaceRequests = mutableMapOf<String, WorkspaceRequest>()
    private var workspaceForeground = false

    private fun interruptWorkspaceRequests(foreground: Boolean? = null) {
        val requests = synchronized(workspaceRequests) {
            if (foreground != null) workspaceForeground = foreground
            workspaceRequests.toMap().also { workspaceRequests.clear() }
        }
        for ((id, work) in requests) {
            work.cancel()
            if (::webView.isInitialized) {
                emit("studyflow-workspace", JSONObject().put("id", id).put("error", "Workspace exchange interrupted."))
            }
        }
    }

    private var resumed = false
    private var syncRequested = false
    private var syncActive = false
    // Android can decline the paired foreground service. While the native
    // saver is on screen, keep the same paired poller as the main activity.
    private var saverVisible = false
    private val pollingAllowed get() = syncActive || (saverVisible && syncRequested)
    private val saverLifecycle = object : android.app.Application.ActivityLifecycleCallbacks {
        override fun onActivityResumed(activity: Activity) {
            if (activity !is FocusSaverActivity || activity.taskId != taskId || rendererLost) return
            saverVisible = true
            if (syncRequested && !syncActive) {
                synchronized(workspaceRequests) { workspaceForeground = true }
                emit("studyflow-lan-reset", JSONObject())
            }
        }
        override fun onActivityPaused(activity: Activity) {
            if (activity !is FocusSaverActivity || activity.taskId != taskId) return
            saverVisible = false
            if (!resumed && !syncActive) {
                interruptWorkspaceRequests(foreground = false)
                emit("studyflow-lan-pause", JSONObject())
            }
        }
        override fun onActivityCreated(activity: Activity, state: Bundle?) {}
        override fun onActivityStarted(activity: Activity) {}
        override fun onActivityStopped(activity: Activity) {}
        override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) {}
        override fun onActivityDestroyed(activity: Activity) {}
    }
    private val syncHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private val poll = Runnable {
        if (pollingAllowed) emit("studyflow-lan-poll", JSONObject())
    }

    private fun pairedSync(enabled: Boolean) {
        syncRequested = enabled
        val service = Intent(this, PairedSyncService::class.java)
        if (!enabled) {
            syncHandler.removeCallbacks(poll)
            if (syncActive) stopService(service)
            syncActive = false
            if (!resumed) interruptWorkspaceRequests(foreground = false)
        } else if (resumed && !syncActive && !rendererLost && !isDestroyed) {
            // Android may restrict foreground services. Keep foreground
            // polling and ordinary resume recovery available in that case.
            syncActive = try { startForegroundService(service) != null }
            catch (_: RuntimeException) { false }
        }
    }

    private inner class WorkspaceBridge {
        @JavascriptInterface fun keepConnected(enabled: Boolean) = runOnUiThread {
            if (!isDestroyed && !rendererLost) pairedSync(enabled)
        }
        // WebView throttles JS timeouts in hidden activities. One native
        // wake-up per requested delay preserves the same retry/backoff policy.
        @JavascriptInterface fun pollAfter(ms: Int) = runOnUiThread {
            syncHandler.removeCallbacks(poll)
            if (pollingAllowed && ms in 0..15000) syncHandler.postDelayed(poll, ms.toLong())
        }

        @JavascriptInterface fun scan() = PairingBridge().scan()
        @JavascriptInterface fun cancel(id: String) {
            synchronized(workspaceRequests) { workspaceRequests.remove(id) }?.cancel()
        }
        @JavascriptInterface fun request(id: String, raw: String) {
            if (id.length > 64 || raw.length > 270000) return
            synchronized(workspaceRequests) {
                if (!workspaceForeground || workspaceWorker.isShutdown || workspaceRequests.containsKey(id)) {
                    emit("studyflow-workspace", JSONObject().put("id", id).put("error", "Workspace exchange interrupted."))
                    return
                }
                val work = WorkspaceRequest()
                workspaceRequests[id] = work
                workspaceWorker.execute {
                    val result = try { workspaceLink.execute(JSONObject(raw), work) }
                    catch (_: Exception) { JSONObject().put("error", "Check the QR code and Android credential storage.") }
                    val current = synchronized(workspaceRequests) { workspaceRequests.remove(id, work) }
                    if (current) emit("studyflow-workspace", result.put("id", id))
                }
            }
        }
    }
    private inner class PairingBridge {
        @JavascriptInterface
        fun configurePipDelivery() = runOnUiThread { PipDeliverySettings.show(this@MainActivity) }

        @JavascriptInterface
        fun syncFocus(id: String, endpoint: String, token: String, record: String) {
            if (id.length > 64 || endpoint.length > 2048 || token.length != 64 || record.length > 1500) return
            pairingWorker.execute {
                val result = try {
                    LocalCompanion.request(endpoint, token, "offline_sync", null, record)
                } catch (error: Exception) {
                    JSONObject().put("error", error.message ?: "Could not sync offline focus.")
                }
                emit("studyflow-pairing-result", result.put("id", id))
            }
        }
        @JavascriptInterface
        fun scan() = runOnUiThread {
            try {
                IntentIntegrator(this@MainActivity)
                    .setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
                    .setPrompt("Scan the QR code in StudyFlow on your PC")
                    .setBeepEnabled(false)
                    .setOrientationLocked(false)
                    .initiateScan()
            } catch (_: Exception) {
                emit("studyflow-scan", JSONObject().put("error", "Could not open the QR scanner."))
            }
        }

        @JavascriptInterface
        fun request(id: String, endpoint: String, token: String?) {
            if (id.length > 64 || endpoint.length > 2048 || (token?.length ?: 0) > 64) return
            pairingWorker.execute {
                val result = try {
                    LocalCompanion.request(endpoint, token)
                } catch (error: Exception) {
                    JSONObject().put("error", error.message ?: "Could not connect to StudyFlow.")
                }
                emit("studyflow-pairing-result", result.put("id", id))
            }
        }

        @JavascriptInterface
        fun switchFocus(id: String, endpoint: String, token: String, payload: String) {
            if (id.length > 64 || endpoint.length > 2048 || token.length != 64 || payload.length > 1100) return
            pairingWorker.execute {
                val result = try {
                    LocalCompanion.request(endpoint, token, "focus_switch", switchRequest = payload)
                } catch (error: Exception) {
                    JSONObject().put("error", error.message ?: "Could not request the focus switch.")
                }
                emit("studyflow-pairing-result", result.put("id", id))
            }
        }

        @JavascriptInterface
        fun controlScoped(id: String, endpoint: String, token: String, command: String, sessionId: String, scope: String) {
            if (id.length > 64 || endpoint.length > 2048 || token.length != 64 ||
                command !in listOf("start", "pause", "resume", "reset", "complete", "take_break", "end_break") ||
                sessionId.length > 128 || scope.length > 768) return
            pairingWorker.execute {
                val result = try {
                    LocalCompanion.request(endpoint, token, command, sessionId, focusScope = scope)
                } catch (error: Exception) {
                    JSONObject().put("error", error.message ?: "Could not send focus command.")
                }
                emit("studyflow-pairing-result", result.put("id", id))
            }
        }

        @JavascriptInterface
        fun control(id: String, endpoint: String, token: String, command: String, sessionId: String) {
            if (id.length > 64 || endpoint.length > 2048 || token.length != 64 ||
                command !in listOf("start", "pause", "resume", "reset", "complete", "take_break", "end_break") ||
                sessionId.length > 128) return
            pairingWorker.execute {
                val result = try {
                    LocalCompanion.request(endpoint, token, command, sessionId)
                } catch (error: Exception) {
                    JSONObject().put("error", error.message ?: "Could not send focus command.")
                }
                emit("studyflow-pairing-result", result.put("id", id))
            }
        }
    }

    @Deprecated("Scanner activity returns its result here.")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (documents?.result(requestCode, resultCode, data) == true) return
        val result = IntentIntegrator.parseActivityResult(requestCode, resultCode, data)
        if (result == null) {
            super.onActivityResult(requestCode, resultCode, data)
        } else {
            emit("studyflow-scan", JSONObject().put("code", result.contents ?: JSONObject.NULL))
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (standalone) application.registerActivityLifecycleCallbacks(saverLifecycle)
        if (standalone) getSystemService(android.net.ConnectivityManager::class.java)
            .registerDefaultNetworkCallback(networkListener)

        if (standalone) {
            window.setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
            if (android.os.Build.VERSION.SDK_INT >= 33) {
                onBackInvokedDispatcher.registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, ::phoneBack
                )
            }
            documents = PhoneDocuments(this) { message ->
                emit("backup-result", JSONObject().put("message", message))
            }
        }

        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)
        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            if (!standalone) {
                addJavascriptInterface(PairingBridge(), "StudyFlowPairing")
            } else {
                addJavascriptInterface(focusDisplay, "FocusDisplay")
                addJavascriptInterface(ModelBridge(), "PhonePip")
                addJavascriptInterface(WorkspaceBridge(), "StudyFlowLan")
                webChromeClient = documents
                addJavascriptInterface(documents!!, "PhoneFiles")
                addJavascriptInterface(AndroidUpdates(), "AndroidUpdates")
                if (!BuildConfig.DEBUG && packageName.endsWith(".direct")) {
                    addJavascriptInterface(DirectUpdates(this@MainActivity, this@MainActivity::emit), "DirectUpdates")
                }
            }
            addJavascriptInterface(AlarmBridge(this@MainActivity), "StudyFlowAlarms")
            addJavascriptInterface(UsageBridge(), "StudyFlowUsage")
            addJavascriptInterface(DisplayBridge(this@MainActivity), "StudyFlowDisplay")
            if (!BuildConfig.DEBUG) {
                addJavascriptInterface(DeepFocusBridge(), "StudyFlowDeepFocus")
            }
            addJavascriptInterface(WidgetBridge(), "StudyFlowWidget")
            webViewClient = object : WebViewClient() {
                override fun onRenderProcessGone(
                    view: WebView, detail: android.webkit.RenderProcessGoneDetail
                ): Boolean {
                    if (!standalone) return false
                    rendererLost = true
                    FocusDisplay.run = null
                    pairedSync(false)
                    (view.parent as? android.view.ViewGroup)?.removeView(view)
                    view.destroy()
                    val recovery = android.widget.LinearLayout(this@MainActivity).apply {
                        orientation = android.widget.LinearLayout.VERTICAL
                        gravity = android.view.Gravity.CENTER
                        setPadding(48, 48, 48, 48)
                        addView(android.widget.TextView(context).apply {
                            text = "StudyFlow’s Android WebView stopped. Reopen your saved workspace. If this continues, update Android System WebView."
                            textSize = 18f
                        })
                        addView(android.widget.Button(context).apply {
                            text = "Reopen StudyFlow"
                            setOnClickListener { recreate() }
                        })
                    }
                    setContentView(recovery)
                    return true
                }

                override fun onPageFinished(view: WebView, url: String) {
                    super.onPageFinished(view, url)
                    openFocusFromWidget()
                }

                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest,
                ): WebResourceResponse? {
                    val url = request.url
                    if (url.scheme == "https") {
                        if (url.host == WebViewAssetLoader.DEFAULT_DOMAIN) {
                            val response = loader.shouldInterceptRequest(url) ?: return blockedResponse()
                            if (standalone && url.path?.endsWith(".mjs") == true) {
                                response.mimeType = "text/javascript"
                            }
                            return response
                        }
                        if (standalone) {
                            val channel = if (BuildConfig.DEBUG) "preview" else "production"
                            val feed = BuildConfig.ANDROID_UPDATE_ORIGIN + "/android/$channel.json"
                            if (url.toString() != feed || request.method != "GET") return blockedResponse()
                        }
                        // The packaged page restricts HTTPS subresources through its CSP.
                        if (!request.isForMainFrame) return null
                    }
                    return blockedResponse()
                }
            }
        }
        if (BuildConfig.DEBUG && packageName == "io.github.gaganaweerakoon.studyflow.connectedpilot") {
            // The class exists only in the isolated connected debug source set.
            pilot = Class.forName("io.github.gaganaweerakoon.studyflow.PilotBridge")
                .getConstructor(WebView::class.java).newInstance(webView) as AutoCloseable
            webView.addJavascriptInterface(pilot!!, "StudyFlowTestDevice")
        }
        // WebView padding does not consistently resize the compositor surface.
        // Inset the Android parent so the visual viewport excludes bars and IME.
        val frame = android.widget.FrameLayout(this)
        frame.addView(webView, android.widget.FrameLayout.LayoutParams(-1, -1))
        if (android.os.Build.VERSION.SDK_INT >= 35) {
            frame.setOnApplyWindowInsetsListener { view, insets ->
                val bars = insets.getInsets(android.view.WindowInsets.Type.systemBars() or
                    android.view.WindowInsets.Type.displayCutout() or android.view.WindowInsets.Type.ime())
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                android.view.WindowInsets.CONSUMED
            }
            window.insetsController?.setSystemBarsAppearance(
                android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                    android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
                android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                    android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS)
        }
        setContentView(frame)
        frame.requestApplyInsets()
        webView.loadUrl("https://${WebViewAssetLoader.DEFAULT_DOMAIN}/assets/index.html")
    }

    override fun onDestroy() {
        DotConsent.publish(this, "idle", "", 0, 0)
        if (standalone) {
            application.unregisterActivityLifecycleCallbacks(saverLifecycle)
            FocusDisplay.run = null
        }
        interruptWorkspaceRequests(foreground = false)
        pairedSync(false)
        workspaceWorker.shutdownNow()
        if (standalone) getSystemService(android.net.ConnectivityManager::class.java)
            .unregisterNetworkCallback(networkListener)
        if (!rendererLost) (webView.parent as? android.view.ViewGroup)?.removeView(webView)
        documents?.close()
        pilot?.close()
        pairingWorker.shutdownNow()
        modelWorker.shutdownNow()
        if (!rendererLost) webView.destroy()
        super.onDestroy()
    }

    private fun blockedResponse() = WebResourceResponse(
        "text/plain", "UTF-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(byteArrayOf()),
    )
}
