package com.expstudio.pycmd.ui

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.graphics.Color
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

/**
 * 4.2: the four tool tabs - Calculator, Timers, Paint, Journal - are pages in
 * assets/web/tools, shared with the PC. They keep their data in the page's own
 * storage and save files into the workspace through `PyToolNative.save`.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun WebToolScreen(
    page: String,
    onSave: (String, String, Boolean) -> String,
    onAgent: (String, String) -> String = { _, _ -> "{\"ok\":false}" },
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val theme = LocalPyTheme.current
    val corner = LocalCorner.current
    val reducedMotion = LocalReducedMotion.current
    val textScale = LocalTextScale.current
    val holder = remember { ToolHolder() }
    holder.onSave = onSave
    holder.onAgent = onAgent
    val chrome = remember(page) { FullScreenChrome(context) }
    val webView = remember(page) {
        WebView(context).apply {
            layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            setBackgroundColor(Hex.argb(theme.palette.bg).toInt())
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.textZoom = 100
            addJavascriptInterface(ToolBridge(holder, page, context.applicationContext), "PyToolNative")
            webChromeClient = chrome
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView, url: String?) { holder.theme?.let { view.evaluateJavascript(it, null) } }
                override fun shouldOverrideUrlLoading(view: WebView, request: android.webkit.WebResourceRequest): Boolean {
                    val url = request.url.toString()
                    if (url.startsWith("file:///android_asset/web/tools/")) return false
                    if (request.hasGesture()) openInBrowser(view.context, url)   // a tapped web link: the browser, not this page
                    return true
                }
            }
            loadUrl("file:///android_asset/web/tools/$page.html")
        }
    }
    LaunchedEffect(theme.id, theme.palette, corner, reducedMotion, textScale) {
        val script = WebTheme.script(theme, textScale, corner, reducedMotion)
        holder.theme = script
        webView.evaluateJavascript(script, null)
    }
    // The back gesture leaves full screen first (it ends an Office slide show).
    BackHandler(enabled = chrome.active) { chrome.exit() }
    DisposableEffect(webView) { onDispose { chrome.release(); webView.destroy() } }
    AndroidView(factory = { webView }, modifier = modifier.fillMaxSize())
}

private class ToolHolder {
    @Volatile var onSave: (String, String, Boolean) -> String = { _, _, _ -> "{\"ok\":false}" }
    @Volatile var onAgent: (String, String) -> String = { _, _ -> "{\"ok\":false}" }
    var theme: String? = null
}

/** A web address from a tool page, in the phone's browser. Only http(s): never file:, intent: or javascript:. */
private fun openInBrowser(context: Context, url: String) {
    if (!url.startsWith("https://") && !url.startsWith("http://")) return
    runCatching {
        context.startActivity(
            android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url))
                .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }
}

private class ToolBridge(private val holder: ToolHolder, private val page: String, private val context: Context) {
    /** Opens a web page (e.g. where to get an API key) in the browser. */
    @JavascriptInterface
    fun open(url: String?): String {
        val u = url.orEmpty()
        if (!u.startsWith("https://") && !u.startsWith("http://")) return "{\"ok\":false}"
        android.os.Handler(android.os.Looper.getMainLooper()).post { openInBrowser(context, u) }
        return "{\"ok\":true}"
    }

    /** Each tool page may only make the calls it needs: only the agent page can run tools. */
    private fun allowed(name: String): Boolean = when (page) {
        "agent" -> true
        "optimize" -> name in setOf("store_get", "store_put", "optimize", "job_start", "job_poll")
        "terminal" -> name in setOf("store_get", "store_put", "term")
        "steps" -> name in setOf("store_get", "store_put", "steps")
        "data" -> name in setOf("store_get", "store_put", "data")
        "check" -> name in setOf("store_get", "store_put", "check", "open")
        "tests" -> name in setOf("store_get", "store_put", "tests", "open")
        "explain" -> name in setOf("store_get", "store_put", "explain", "check", "open")
        "find" -> name in setOf("store_get", "store_put", "find", "open")
        "history" -> name in setOf("store_get", "store_put", "history")
        "pet" -> name in setOf("store_get", "store_put", "pet_setup", "tool", "pet", "pet_screen", "pet_caption")
        else -> name == "store_get" || name == "store_put"
    }

    @JavascriptInterface
    fun save(name: String?, data: String?, base64: Boolean): String =
        runCatching { holder.onSave(name.orEmpty(), data.orEmpty(), base64) }
            .getOrElse { "{\"ok\":false,\"error\":" + org.json.JSONObject.quote(it.message ?: "could not save") + "}" }

    /** The AI agent page: one step of its loop (chat, tool, tools, usage). */
    @JavascriptInterface
    fun agent(name: String?, json: String?): String =
        if (!allowed(name.orEmpty())) "{\"ok\":false,\"error\":\"not allowed from this page\"}"
        else runCatching { holder.onAgent(name.orEmpty(), json ?: "{}") }
            .getOrElse { "{\"ok\":false,\"error\":" + org.json.JSONObject.quote(it.message ?: "agent failed") + "}" }
}

/**
 * Lets a tool page really go full screen (an Office slide show, the ⛶ button): the WebView
 * hands over its full-screen view, which is laid over the whole window with the system bars
 * hidden. Without this, requestFullscreen() does nothing in a WebView.
 */
private class FullScreenChrome(private val context: Context) : WebChromeClient() {
    private var shown: View? = null
    private var callback: CustomViewCallback? = null
    var active by mutableStateOf(false)
        private set

    override fun onShowCustomView(view: View, callback: CustomViewCallback) {
        val activity = context.findActivity()
        val decor = activity?.window?.decorView as? ViewGroup
        if (activity == null || decor == null || shown != null) {
            callback.onCustomViewHidden()
            return
        }
        shown = view
        this.callback = callback
        view.setBackgroundColor(Color.BLACK)
        decor.addView(view, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        WindowCompat.getInsetsController(activity.window, decor).apply {
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            hide(WindowInsetsCompat.Type.systemBars())
        }
        active = true
    }

    /** The page left full screen (Esc, exitFullscreen, or [exit]). */
    override fun onHideCustomView() {
        val view = shown ?: return
        shown = null
        callback = null
        (view.parent as? ViewGroup)?.removeView(view)
        context.findActivity()?.let { activity ->
            WindowCompat.getInsetsController(activity.window, activity.window.decorView).show(WindowInsetsCompat.Type.systemBars())
        }
        active = false
    }

    /** Leaves full screen: tells the page (its fullscreenchange ends a slide show) and tidies up
     *  here too, in case this WebView does not call [onHideCustomView] back. Safe to call twice. */
    fun exit() {
        runCatching { callback?.onCustomViewHidden() }
        onHideCustomView()
    }

    /** The tab is closing: never leave a full-screen view or hidden bars behind. */
    fun release() = exit()
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}


/**
 * 11.1: the voice pet. A small WebView (web/tools/pet.html) floating over every tab while a voice model is
 * picked in the AI agent. It holds the live session (Gemini Live or OpenAI Realtime), the microphone and the
 * speaker; what it says shows in a bubble next to it (drawn here, so touches pass through it).
 * Tap the pet: mute or unmute. Hold it: end.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun PetOverlay(cfg: MainViewModel.PetConfig, viewModel: MainViewModel, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val activity = remember(context) { generateSequence(context) { (it as? ContextWrapper)?.baseContext }.filterIsInstance<Activity>().firstOrNull() }
    val holder = remember { ToolHolder() }
    holder.onAgent = { name, json ->
        if (name == "pet_screen") petScreenshot(activity) else viewModel.agentCall(name, json)
    }
    val caption by viewModel.petCaption.collectAsState()
    var reloadAfterGrant by remember { mutableStateOf(0) }
    val askMic = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions(),
    ) { reloadAfterGrant++ }
    fun missing(): Array<String> = buildList {
        add(android.Manifest.permission.RECORD_AUDIO)
        // without this the WebView does not see a Bluetooth headset and records from the phone instead
        if (android.os.Build.VERSION.SDK_INT >= 31) add(android.Manifest.permission.BLUETOOTH_CONNECT)
    }.filter {
        androidx.core.content.ContextCompat.checkSelfPermission(context, it) != android.content.pm.PackageManager.PERMISSION_GRANTED
    }.toTypedArray()
    val webView = remember(cfg) {
        WebView(context).apply {
            setBackgroundColor(Color.TRANSPARENT)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            addJavascriptInterface(ToolBridge(holder, "pet", context.applicationContext), "PyToolNative")
            webChromeClient = object : WebChromeClient() {
                override fun onPermissionRequest(request: android.webkit.PermissionRequest) {
                    val mic = android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE
                    if (mic !in request.resources) { request.deny(); return }
                    if (androidx.core.content.ContextCompat.checkSelfPermission(context, android.Manifest.permission.RECORD_AUDIO)
                        == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                        request.grant(arrayOf(mic))
                    } else {
                        request.deny()   // asked for below; the page tries again once it is answered
                    }
                }
            }
            loadUrl("file:///android_asset/web/tools/pet.html#compact=1&provider=" + android.net.Uri.encode(cfg.provider) +
                "&model=" + android.net.Uri.encode(cfg.model))
        }
    }
    LaunchedEffect(webView) { missing().let { if (it.isNotEmpty()) runCatching { askMic.launch(it) } } }
    LaunchedEffect(reloadAfterGrant) {
        if (reloadAfterGrant > 0) {
            headsetMic(context, true)
            webView.evaluateJavascript("window.PET&&PET.restart()", null)
        }
    }
    // A headset (Bluetooth, cable, USB) is where the pet listens and talks, also one connected later.
    DisposableEffect(webView) {
        headsetMic(context, true)
        val audio = context.getSystemService(Context.AUDIO_SERVICE) as android.media.AudioManager
        val watcher = object : android.media.AudioDeviceCallback() {
            private var first = true   // it is called once at once with what is already there
            private fun changed(devices: Array<out android.media.AudioDeviceInfo>) {
                if (devices.none { it.type in HEADSETS }) return
                headsetMic(context, true)
                webView.postDelayed({ webView.evaluateJavascript("window.PET&&PET.micAgain()", null) }, 600)
            }
            override fun onAudioDevicesAdded(added: Array<out android.media.AudioDeviceInfo>) {
                if (first) { first = false; return }
                changed(added)
            }
            override fun onAudioDevicesRemoved(removed: Array<out android.media.AudioDeviceInfo>) = changed(removed)
        }
        audio.registerAudioDeviceCallback(watcher, android.os.Handler(android.os.Looper.getMainLooper()))
        onDispose {
            audio.unregisterAudioDeviceCallback(watcher)
            headsetMic(context, false)
        }
    }
    LaunchedEffect(webView) {
        viewModel.petSay.collect { text -> webView.evaluateJavascript("window.PET&&PET.say(" + org.json.JSONObject.quote(text) + ")", null) }
    }
    DisposableEffect(webView) { onDispose { webView.evaluateJavascript("window.PET&&PET.stop&&PET.stop()", null); webView.destroy() } }
    androidx.compose.foundation.layout.Row(
        modifier.padding(end = 6.dp, bottom = 84.dp),
        verticalAlignment = androidx.compose.ui.Alignment.Bottom,
    ) {
        if (caption.isNotBlank()) {
            androidx.compose.material3.Surface(
                shape = androidx.compose.foundation.shape.RoundedCornerShape(14.dp, 14.dp, 4.dp, 14.dp),
                color = androidx.compose.ui.graphics.Color(0xEE141A16),
                modifier = Modifier.padding(end = 4.dp, bottom = 46.dp).widthIn(max = 230.dp),
            ) {
                androidx.compose.material3.Text(caption, color = androidx.compose.ui.graphics.Color(0xFFEEF5F0), maxLines = 4,
                    fontSize = 12.5.sp, modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp))
            }
        }
        AndroidView(factory = { webView }, modifier = Modifier.size(96.dp))
    }
}

private val HEADSETS = setOf(
    android.media.AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
    android.media.AudioDeviceInfo.TYPE_WIRED_HEADSET,
    22,   // TYPE_USB_HEADSET (API 26)
    26,   // TYPE_BLE_HEADSET (API 31)
)

/**
 * Sends the pet's microphone and voice through a connected headset. Bluetooth headphones have two modes: music,
 * with no microphone, and calls. Android stays in music mode until an app asks for the other one.
 */
private fun headsetMic(context: Context, on: Boolean) {
    runCatching {
        val audio = context.getSystemService(Context.AUDIO_SERVICE) as android.media.AudioManager
        if (android.os.Build.VERSION.SDK_INT >= 31) {
            val headset = if (on) {
                val there = audio.availableCommunicationDevices.filter { it.type in HEADSETS }
                there.firstOrNull { it.type == 26 || it.type == android.media.AudioDeviceInfo.TYPE_BLUETOOTH_SCO } ?: there.firstOrNull()
            } else null
            if (headset != null) {
                audio.mode = android.media.AudioManager.MODE_IN_COMMUNICATION
                audio.setCommunicationDevice(headset)
            } else {
                audio.clearCommunicationDevice()
                if (!on) audio.mode = android.media.AudioManager.MODE_NORMAL
            }
        } else {
            val bluetooth = audio.getDevices(android.media.AudioManager.GET_DEVICES_INPUTS)
                .any { it.type == android.media.AudioDeviceInfo.TYPE_BLUETOOTH_SCO }
            @Suppress("DEPRECATION")
            if (on && bluetooth) {
                audio.mode = android.media.AudioManager.MODE_IN_COMMUNICATION
                audio.startBluetoothSco()
                audio.isBluetoothScoOn = true
            } else {
                audio.isBluetoothScoOn = false
                audio.stopBluetoothSco()
                if (!on) audio.mode = android.media.AudioManager.MODE_NORMAL
            }
        }
    }
}

/** The PyCmd window as a small JPEG - what the voice pet sees. Only this app's window: PixelCopy cannot read others. */
private fun petScreenshot(activity: Activity?): String = runCatching {
    val act = activity ?: error("no window")
    val view = act.window.decorView
    val w = view.width
    val h = view.height
    require(w > 0 && h > 0) { "the window is not shown" }
    val full = android.graphics.Bitmap.createBitmap(w, h, android.graphics.Bitmap.Config.ARGB_8888)
    val latch = java.util.concurrent.CountDownLatch(1)
    var ok = false
    val main = android.os.Handler(android.os.Looper.getMainLooper())
    if (android.os.Build.VERSION.SDK_INT >= 26) {
        android.view.PixelCopy.request(act.window, full, { r -> ok = r == android.view.PixelCopy.SUCCESS; latch.countDown() }, main)
    } else {
        main.post { runCatching { view.draw(android.graphics.Canvas(full)); ok = true }; latch.countDown() }
    }
    latch.await(4, java.util.concurrent.TimeUnit.SECONDS)
    require(ok) { "the screen could not be read" }
    val k = minOf(1f, 900f / maxOf(w, h))
    val small = android.graphics.Bitmap.createScaledBitmap(full, maxOf(1, (w * k).toInt()), maxOf(1, (h * k).toInt()), true)
    val out = java.io.ByteArrayOutputStream()
    small.compress(android.graphics.Bitmap.CompressFormat.JPEG, 62, out)
    "{\"ok\":true,\"mime\":\"image/jpeg\",\"data\":\"" + android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP) + "\"}"
}.getOrElse { "{\"ok\":false,\"error\":" + org.json.JSONObject.quote(it.message ?: "no screenshot") + "}" }
