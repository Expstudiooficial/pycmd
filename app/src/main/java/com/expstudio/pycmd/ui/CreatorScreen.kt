package com.expstudio.pycmd.ui

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import com.expstudio.pycmd.util.DebugLog

/**
 * Creator, built in (4.1): Basic mode is assets/web/creator.html (code out of
 * blocks), Advanced mode is web/studio.html (2D and 3D games, events, the
 * animator). Both reach the engine through `PyCreatorNative`, which goes to
 * pycmd_creator in the workspace. Full screen, like Notes: the scene pans and
 * pinches, so it owns every gesture on it.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun CreatorScreen(
    onCall: (String, String) -> String,
    onOpen: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val theme = LocalPyTheme.current
    val corner = LocalCorner.current
    val reducedMotion = LocalReducedMotion.current
    val textScale = LocalTextScale.current
    val holder = remember { CreatorHolder() }

    // GetMultipleContents: the asset picker lets you choose several pictures at once; a single-file input takes the first
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris: List<Uri> ->
        val chosen = if (holder.multiple) uris else uris.take(1)
        holder.pending?.onReceiveValue(if (chosen.isEmpty()) null else chosen.toTypedArray())
        holder.pending = null
    }
    holder.pick = {
        try {
            picker.launch(holder.accept)
        } catch (error: Exception) {   // no app can pick files: answer the page, do not crash
            holder.pending?.onReceiveValue(null)
            holder.pending = null
        }
    }
    // A killed renderer (a big 3D scene on a small phone) leaves a WebView that cannot be used: make a new one.
    var generation by remember { mutableIntStateOf(0) }
    holder.onCall = onCall
    holder.onOpen = onOpen
    holder.assets = context.assets

    val webView = remember(generation) {
        WebView(context).apply {
            layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            setBackgroundColor(Hex.argb(theme.palette.bg).toInt())
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = true
            settings.allowContentAccess = true
            settings.textZoom = 100
            overScrollMode = WebView.OVER_SCROLL_NEVER
            addJavascriptInterface(CreatorBridge(holder), "PyCreatorNative")
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    view: WebView,
                    callback: ValueCallback<Array<Uri>>,
                    params: FileChooserParams,
                ): Boolean {
                    holder.pending?.onReceiveValue(null)
                    holder.pending = callback
                    holder.multiple = params.mode == FileChooserParams.MODE_OPEN_MULTIPLE
                    holder.accept = params.acceptTypes.firstOrNull { it.isNotBlank() }?.let { t ->
                        when {
                            t.startsWith("image") -> "image/*"
                            t.startsWith("audio") -> "audio/*"
                            else -> "*/*"
                        }
                    } ?: "*/*"
                    holder.pick()
                    return true
                }

                override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                    val text = "${message.message()}  (${message.sourceId().substringAfterLast('/')}:${message.lineNumber()})"
                    if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR) DebugLog.error("creator", text)
                    else DebugLog.debug("creator", text)
                    return true
                }
            }
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView, url: String?) {
                    // The bridge object is visible in every frame, games included; only the
                    // app's own page (the main frame) is told the token that makes it answer.
                    view.evaluateJavascript("window.__pcToken='${holder.token}';", null)
                    holder.theme?.let { view.evaluateJavascript(it, null) }
                }

                /** The bridge reaches the workspace, so only the app's own pages may load here; links go to the browser. */
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val url = request.url
                    return when (url.scheme) {
                        "file" -> !url.toString().startsWith("file:///android_asset/web/")   // any other file stays closed
                        "http", "https" -> {
                            if (request.isForMainFrame) {
                                runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                            }
                            true
                        }
                        else -> false   // about:, blob:, data: - the pages' own frames (the game player)
                    }
                }

                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    DebugLog.error("creator", "the page's renderer stopped (crashed=${detail.didCrash()})")
                    generation++
                    return true
                }
            }
            loadUrl("file:///android_asset/web/creator.html")
        }
    }

    LaunchedEffect(theme.id, theme.palette, corner, reducedMotion, textScale) {
        val script = WebTheme.script(theme, textScale, corner, reducedMotion)
        holder.theme = script
        webView.setBackgroundColor(Hex.argb(theme.palette.bg).toInt())
        webView.evaluateJavascript(script, null)
    }

    DisposableEffect(webView) {
        onDispose {
            // leaving the tab: stop the page (a running game, its sound) and let the WebView go
            webView.stopLoading()
            webView.removeJavascriptInterface("PyCreatorNative")
            (webView.parent as? ViewGroup)?.removeView(webView)
            webView.destroy()
        }
    }

    key(webView) { AndroidView(factory = { webView }, modifier = modifier.fillMaxSize()) }
}

/** What the WebView's callbacks need from the latest composition. */
private class CreatorHolder {
    val token: String = java.util.UUID.randomUUID().toString().replace("-", "")
    @Volatile var onCall: (String, String) -> String = { _, _ -> "{\"ok\":false}" }
    @Volatile var onOpen: (String) -> Unit = {}
    @Volatile var assets: android.content.res.AssetManager? = null
    var accept: String = "image/*"
    var multiple: Boolean = false
    var pending: ValueCallback<Array<Uri>>? = null
    var pick: () -> Unit = {}
    var theme: String? = null
}

/**
 * Called from the WebView's JavaScript thread, not the main one. An exception that escapes a method here
 * ends the app, and a JavaScript null arrives as a null String, hence String? and runCatching throughout.
 */
private class CreatorBridge(private val holder: CreatorHolder) {
    @JavascriptInterface
    fun call(token: String?, name: String?, json: String?): String =
        if (token != holder.token) "{\"ok\":false,\"error\":\"not allowed from here\"}"
        else runCatching { holder.onCall(name.orEmpty(), json ?: "{}") }
            .getOrElse { "{\"ok\":false,\"error\":" + org.json.JSONObject.quote(it.message ?: "Creator call failed") + "}" }

    /** A file shipped with the pages, as text - for a game exported as one .html. */
    @JavascriptInterface
    fun asset(token: String?, path: String?): String {
        if (token != holder.token) return ""
        val clean = path.orEmpty().trimStart('/')
        if (!clean.startsWith("web/") || clean.contains("..") || clean.contains('\\') || clean.contains('\u0000')) return ""
        return runCatching { holder.assets?.open(clean)?.bufferedReader()?.use { it.readText() } ?: "" }.getOrDefault("")
    }

    @JavascriptInterface
    fun open(token: String?, path: String?) {
        if (token != holder.token) return
        val target = path ?: return
        android.os.Handler(android.os.Looper.getMainLooper()).post { runCatching { holder.onOpen(target) } }
    }
}
