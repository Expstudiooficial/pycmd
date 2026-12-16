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
