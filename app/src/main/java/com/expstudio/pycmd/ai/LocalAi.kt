package com.expstudio.pycmd.ai

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.os.StatFs
import com.google.ai.edge.litertlm.Backend
import com.google.ai.edge.litertlm.Content
import com.google.ai.edge.litertlm.Contents
import com.google.ai.edge.litertlm.ConversationConfig
import com.google.ai.edge.litertlm.Engine
import com.google.ai.edge.litertlm.EngineConfig
import com.google.ai.edge.litertlm.Message
import com.google.ai.edge.litertlm.SamplerConfig
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Local AI on the phone: open models (.litertlm) run on the device with Google's LiteRT-LM engine.
 * Python (pycmd_localai_android) downloads models and calls these static methods; everything
 * answers JSON text so the Python side stays simple.
 */
object LocalAi {
    @Volatile private var app: Context? = null
    @Volatile private var engine: Engine? = null
    @Volatile private var loadedPath: String = ""
    @Volatile private var loadedOn: String = ""
    private val lock = Any()

    fun init(context: Context) { app = context.applicationContext }

    @JvmStatic fun modelsDir(): String {
        val ctx = app ?: return ""
        val dir = File(ctx.getExternalFilesDir(null) ?: ctx.filesDir, "models").apply { mkdirs() }
        return dir.absolutePath
    }

    @JvmStatic fun device(): String {
        val ctx = app ?: return "{\"ok\":false}"
        val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val mem = ActivityManager.MemoryInfo().also { am.getMemoryInfo(it) }
        val stat = StatFs(modelsDir())
        return JSONObject()
            .put("ok", true)
            .put("ram_total_gb", mem.totalMem / 1073741824.0)
            .put("ram_free_gb", mem.availMem / 1073741824.0)
            .put("low_memory", mem.lowMemory)
            .put("disk_free_gb", stat.availableBytes / 1073741824.0)
            .put("cores", Runtime.getRuntime().availableProcessors())
            .put("abi", Build.SUPPORTED_ABIS.firstOrNull() ?: "")
            .put("device", "${Build.MANUFACTURER} ${Build.MODEL}")
            .put("android", Build.VERSION.RELEASE)
            .put("loaded", loadedPath)
            .put("backend", loadedOn)
            .toString()
    }

    /** Loads a model file (once). backend: "cpu" or "gpu"; tokens: the context size. */
    @JvmStatic fun load(path: String, backend: String, tokens: Int, threads: Int): String = synchronized(lock) {
        try {
            if (engine != null && loadedPath == path && loadedOn == backend) return "{\"ok\":true,\"already\":true}"
            unloadLocked()
            val ctx = app ?: return "{\"ok\":false,\"error\":\"not ready\"}"
            val chosen = if (backend == "gpu") Backend.GPU() else Backend.CPU(if (threads > 0) threads else null, null)
            val e = Engine(EngineConfig(path, chosen, null, null, tokens.coerceIn(512, 32768), null, ctx.cacheDir.absolutePath))
            e.initialize()
            engine = e; loadedPath = path; loadedOn = backend
            JSONObject().put("ok", true).toString()
        } catch (t: Throwable) {
            unloadLocked()
            JSONObject().put("ok", false).put("error", (t.message ?: t.toString()).take(500)).toString()
        }
    }

    @JvmStatic fun unload(): String = synchronized(lock) { unloadLocked(); "{\"ok\":true}" }

    private fun unloadLocked() {
        runCatching { engine?.close() }
        engine = null; loadedPath = ""; loadedOn = ""
    }

    /**
     * One answer. request JSON: {system, history:[{role:user|model, text}], prompt, temperature, max_tokens}.
     * A fresh conversation each time, filled with the history, so any chat can continue on any model.
     */
    @JvmStatic fun generate(request: String): String = synchronized(lock) {
        val e = engine ?: return "{\"ok\":false,\"error\":\"No local model is loaded.\"}"
        try {
            val req = JSONObject(request)
            val hist = req.optJSONArray("history") ?: JSONArray()
            val initial = ArrayList<Message>()
            for (i in 0 until hist.length()) {
                val m = hist.getJSONObject(i)
                val text = m.optString("text")
                initial.add(if (m.optString("role") == "model") Message.model(text) else Message.user(text))
            }
            val temp = req.optDouble("temperature", 0.3)
            val config = ConversationConfig(
                systemInstruction = Contents.of(req.optString("system")),
                initialMessages = initial,
                samplerConfig = SamplerConfig(40, 0.95, temp, 0),
            )
            val started = System.currentTimeMillis()
            e.createConversation(config).use { conv ->
                val reply = conv.sendMessage(req.optString("prompt"))
                val text = reply.contents.contents.filterIsInstance<Content.Text>().joinToString("") { it.text }
                JSONObject().put("ok", true).put("text", text)
                    .put("seconds", (System.currentTimeMillis() - started) / 1000.0).toString()
            }
        } catch (t: Throwable) {
            JSONObject().put("ok", false).put("error", (t.message ?: t.toString()).take(500)).toString()
        }
    }
}
