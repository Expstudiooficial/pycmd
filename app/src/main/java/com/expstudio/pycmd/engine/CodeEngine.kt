package com.expstudio.pycmd.engine

import android.app.Activity
import android.app.Application
import android.content.Context
import android.os.Bundle
import com.expstudio.pycmd.python.LanguageInfo
import com.expstudio.pycmd.python.OutputChunk
import com.expstudio.pycmd.python.PythonEngine
import com.expstudio.pycmd.util.DebugLog
import java.io.File
import java.util.concurrent.CompletableFuture
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext

/** What runs a file when the user presses Run. There are two: PyCmd's own engine, and Forge on Atlarilic OS. */
interface CodeEngine {
    /** Runs a file and waits for its end: "ok", "error" or "stopped". */
    suspend fun runFile(path: String): String
    /** Runs Python code that is not in a file. */
    suspend fun runText(source: String, name: String): String
}

/** What every phone has: the interpreters inside PyCmd. */
object BuiltInEngine : CodeEngine {
    override suspend fun runFile(path: String) = PythonEngine.runAny(path)
    override suspend fun runText(source: String, name: String) = PythonEngine.run(source, sourceName = name, echoResult = false)
}

/** The one place that chooses the engine. */
object Engines {
    private const val TAG = "forge"
    private const val PREFS = "pycmd-engine"
    private const val USE_FORGE = "forge"

    /** True only on Atlarilic OS. Everywhere else nothing below does anything. */
    var hasForge = false
        private set

    private val _forgeOn = MutableStateFlow(false)
    /** The setting "Run code with": true for Forge. Always false on other phones. */
    val forgeOn: StateFlow<Boolean> = _forgeOn.asStateFlow()

    private val _running = MutableStateFlow(0)
    /** Programs and terminals running in Forge now. The app holds its foreground service while there are any. */
    val running: StateFlow<Int> = _running.asStateFlow()

    /** A file that changed in Forge and in PyCmd. The app shows it, and calls [Question.answer]. */
    class Question(val path: String, private val reply: CompletableFuture<ForgeSync.Choice>) {
        fun answer(choice: ForgeSync.Choice) { reply.complete(choice) }
    }
    private val _question = MutableStateFlow<Question?>(null)
    val question: StateFlow<Question?> = _question.asStateFlow()

    private lateinit var app: Application
    private lateinit var forge: ForgeEngine
    private lateinit var workspace: File

    /** The terminals, for pycmd_term.py. Null without Forge. */
    var terminals: ForgeTerminals? = null
        private set

    fun init(application: Application) {
        app = application
        hasForge = runCatching { Forge.here(application) }.getOrDefault(false)
        if (!hasForge) return
        workspace = File(application.filesDir, "workspace")
        val door = PhoneForge(application)
        forge = ForgeEngine(
            door = door,
            sync = ForgeSync(door, File(application.filesDir, "forge/copied.tsv"), File(application.cacheDir, "forge")),
            screen = UserScreen(application),
            chooser = ::ask,
            count = { _running.value = it },
        )
        terminals = ForgeTerminals(forge, { _forgeOn.value }, workspace)
        _forgeOn.value = prefs().getBoolean(USE_FORGE, true)
        DebugLog.info(TAG, "Forge is here", if (_forgeOn.value) "code runs with Forge" else "switched off: code runs with PyCmd")
    }

    private fun prefs() = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun useForge(on: Boolean) {
        if (!hasForge) return
        prefs().edit().putBoolean(USE_FORGE, on).apply()
        _forgeOn.value = on
    }

    val current: CodeEngine get() = if (_forgeOn.value) OnForge else BuiltInEngine

    /** Languages as Forge lists them now, or an empty list. Never on the main thread. */
    suspend fun languages(): List<ForgeLanguage> = withContext(Dispatchers.IO) {
        if (!_forgeOn.value) emptyList()
        else runCatching { forge.door.state().languages }.onFailure { DebugLog.warn(TAG, "Forge did not say what it knows", it.message.orEmpty()) }.getOrDefault(emptyList())
    }

    /** Shows the user Forge's screen for getting a language. Null when they have been there, else the problem. */
    suspend fun install(id: String): String? = withContext(Dispatchers.IO) { forge.install(listOf(id)) }

    /** The Stop button. Does nothing when no script runs in Forge. */
    fun stop() { if (hasForge) forge.stop() }

    private object OnForge : CodeEngine {
        override suspend fun runFile(path: String): String {
            val file = File(path)
            val language = withContext(Dispatchers.IO) { runCatching { forge.language(file.name) } }
                .getOrElse { problem(it); return "error" }
            // PyCmd's own language, and anything else Forge has never heard of.
            if (language == null) return BuiltInEngine.runFile(path)
            return PythonEngine.runOutside { console -> forge.runFile(file, language, workspace, ConsoleTalk(console)) }
        }

        override suspend fun runText(source: String, name: String): String {
            val language = withContext(Dispatchers.IO) { runCatching { forge.language(name) } }
                .getOrElse { problem(it); return "error" } ?: return BuiltInEngine.runText(source, name)
            return PythonEngine.runOutside { console -> forge.runText(source, language, ConsoleTalk(console)) }
        }

        private fun problem(e: Throwable) = PythonEngine.echo("Forge: ${e.message}\nTo run without Forge, set More > Run code with to PyCmd.\n", OutputChunk.Stream.STDERR)
    }

    private class ConsoleTalk(private val console: PythonEngine.OutsideConsole) : Talk {
        override fun out(text: String) = console.write(OutputChunk.Stream.STDOUT, text)
        override fun err(text: String) = console.write(OutputChunk.Stream.STDERR, text)
        override fun note(text: String) = console.write(OutputChunk.Stream.SYSTEM, text)
        override fun line(millis: Long) = console.line(millis)
        override val stopped get() = console.stopped
    }

    private fun ask(conflict: ForgeSync.Conflict): ForgeSync.Choice = synchronized(_question) {
        val reply = CompletableFuture<ForgeSync.Choice>()
        _question.value = Question(conflict.path, reply)
        try { reply.get() } finally { _question.value = null }
    }

    /** Opens what Forge needs the user for, and knows when they are back in PyCmd. */
    private class UserScreen(application: Application) : ForgeScreen, Application.ActivityLifecycleCallbacks {
        @Volatile private var front: Activity? = null
        @Volatile private var left = 0

        init { application.registerActivityLifecycleCallbacks(this) }

        override fun ask(needs: ForgeNeeds, stopped: () -> Boolean): Boolean {
            val activity = front ?: return false
            val before = left
            activity.runOnUiThread {
                runCatching { needs.show(activity) }.onFailure { DebugLog.warn(TAG, "Forge's screen did not open", it.message.orEmpty()) }
            }
            // Its screen covers PyCmd within moments, or it did not open at all.
            var waited = 0
            while (left == before) { if (stopped() || waited > 5000) return false; Thread.sleep(50); waited += 50 }
            while (front == null) { if (stopped()) return false; Thread.sleep(100) }
            return true
        }

        override fun onActivityResumed(activity: Activity) { front = activity }
        override fun onActivityPaused(activity: Activity) { if (front === activity) front = null; left++ }
        override fun onActivityDestroyed(activity: Activity) { if (front === activity) front = null }
        override fun onActivityCreated(activity: Activity, state: Bundle?) = Unit
        override fun onActivityStarted(activity: Activity) = Unit
        override fun onActivityStopped(activity: Activity) = Unit
        override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) = Unit
    }
}

/** The file types PyCmd offers, with Run also on those that Forge can run. */
fun List<LanguageInfo>.withForge(forge: List<ForgeLanguage>): List<LanguageInfo> {
    val new = forge.filter { it.extension.isNotEmpty() }.associateBy { it.extension }.toMutableMap()
    val mine = map { info ->
        val claims = info.extensions.split(",").map { it.trim().removePrefix(".").lowercase() }
        val match = claims.firstNotNullOfOrNull { new[ForgeState.SAME_AS[it] ?: it] }
        claims.forEach { new.remove(ForgeState.SAME_AS[it] ?: it) }
        if (match != null && info.mode == "edit") info.copy(mode = "run", note = "Runs with Forge.") else info
    }
    return mine + new.values.map { LanguageInfo("forge-${it.id}", it.name, ".${it.extension}", "run", "text", "Runs with Forge.") }
}
