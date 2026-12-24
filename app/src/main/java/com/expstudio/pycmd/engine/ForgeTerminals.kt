package com.expstudio.pycmd.engine

import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import kotlin.concurrent.thread
import org.json.JSONArray
import org.json.JSONObject

/**
 * Forge's terminals, for the Terminal page.
 *
 * The page and the AI agent talk to `pycmd_term.py`, which hands over here whatever is about Forge: [call] takes the same
 * operations and answers with the same JSON as its own shells. Nothing here waits for the user or for Forge - the
 * page's bridge must be answered at once - so a terminal is there immediately and starts in the background.
 */
class ForgeTerminals(private val engine: ForgeEngine, private val on: () -> Boolean, private val workspace: File) {

    private inner class Session(val id: String, val kind: String, @Volatile var columns: Int, @Volatile var rows: Int) : Talk {
        private val unread = StringBuilder()
        private val history = StringBuilder()
        private val early = StringBuilder()
        private var program: ForgeProgram? = null
        private var done = false
        private var code: Int? = null
        @Volatile override var stopped = false
        /** Keys, sizes and the end go through one thread, in order. */
        private val hands = Executors.newSingleThreadExecutor { Thread(it, "forge-keys").apply { isDaemon = true } }

        fun start() = thread(name = "forge-$id") {
            try {
                val p = engine.terminal(columns, rows, kind == NET, this)
                engine.holding(p, console = false) {
                    val typed = synchronized(this) { program = p; early.toString().also { early.setLength(0) } }
                    if (stopped) p.stop()
                    size(columns, rows)
                    if (typed.isNotEmpty()) write(typed)
                    val errors = thread { ForgeEngine.pour(p.errors, ::out) }
                    ForgeEngine.pour(p.output, ::out)
                    errors.join()
                    val end = p.end()
                    if (end.why.isNotEmpty() && !stopped) note("\nForge ended this terminal: ${end.why}\n")
                    synchronized(this) { code = end.code }
                }
            } catch (e: ForgeNeeds) {
                note(ForgeEngine.refusal(e) + "\n")
            } catch (e: ForgeBlocked) {
                note(ForgeEngine.blocked(e))
            } catch (e: Exception) {
                if (!stopped) note("Forge: ${e.message}\n")
            } finally {
                synchronized(this) { done = true; program = null }
                hands.shutdown()
            }
        }

        override fun out(text: String) = synchronized(this) {
            unread.append(text)
            if (unread.length > UNREAD) unread.delete(0, unread.length - UNREAD)
            history.append(text)
            if (history.length > KEEP * 2) history.delete(0, history.length - KEEP)
            Unit
        }
        override fun err(text: String) = out(text)
        override fun note(text: String) = out("\u001b[2m" + text.replace("\n", "\r\n") + "\u001b[0m")
        override fun line(millis: Long): String? = null

        fun write(text: String) {
            val p = synchronized(this) { if (done) return; program ?: run { early.append(text); return } }
            runCatching { hands.execute { runCatching { p.input.write(text.toByteArray()); p.input.flush() } } }
        }

        fun size(c: Int, r: Int) {
            val wide = c.coerceIn(10, 500)
            val high = r.coerceIn(4, 300)
            columns = wide; rows = high
            val p = synchronized(this) { program } ?: return
            // Only the newest size counts when several are waiting.
            runCatching { hands.execute { if (wide == columns && high == rows) runCatching { p.size(wide, high) } } }
        }

        fun stop() {
            stopped = true
            // Not through [hands]: a program that reads nothing can hold that thread.
            synchronized(this) { program }?.let { p -> thread { runCatching { p.stop() } } }
        }

        fun read(): JSONObject = synchronized(this) {
            JSONObject().put("ok", true).put("data", unread.toString()).put("done", done).put("code", code ?: JSONObject.NULL).also { unread.setLength(0) }
        }
        fun past(): String = synchronized(this) { unread.setLength(0); history.takeLast(KEEP).toString() }
        fun info(): JSONObject = synchronized(this) {
            JSONObject().put("id", id).put("kind", kind).put("title", if (kind == NET) "Forge · online" else "Forge").put("done", done).put("code", code ?: JSONObject.NULL)
        }
        val over get() = synchronized(this) { done }
    }

    private val sessions = ConcurrentHashMap<String, Session>()
    private var next = 1

    /** Called from pycmd_term.py. */
    @Suppress("unused")
    fun call(op: String, json: String): String = runCatching {
        val body = JSONObject(json.ifEmpty { "{}" })
        answer(op, body)
    }.getOrElse { JSONObject().put("ok", false).put("error", it.message ?: "Forge did not answer") }.toString()

    private fun answer(op: String, body: JSONObject): JSONObject = when (op) {
        "kinds" -> JSONObject().put("ok", true).put("kinds", JSONArray().apply { if (on()) put(card()) })
            .put("sessions", JSONArray().apply {
                sessions.values.filter { it.over }.forEach { sessions.remove(it.id) }
                sessions.values.sortedBy { it.id.drop(1).toInt() }.forEach { put(it.info()) }
            })
        "open" -> open(body.optString("kind", KIND), body.optInt("cols", 80), body.optInt("rows", 24))
        "run" -> run(body.optString("command"), body.optInt("timeout", 60))
        else -> {
            val s = sessions[body.optString("id")]
            if (s == null) JSONObject().put("ok", false).put("error", "That terminal is closed.").put("gone", true)
            else when (op) {
                "read" -> s.read()
                "attach" -> JSONObject().put("ok", true).put("session", s.info()).put("history", s.past())
                "write" -> { s.write(body.optString("data")); ok() }
                "signal" -> { s.write("\u0003"); ok() }
                "resize" -> { s.size(body.optInt("cols", 80), body.optInt("rows", 24)); ok() }
                "close" -> { sessions.remove(s.id); s.stop(); ok() }
                else -> JSONObject().put("ok", false).put("error", "no terminal call '$op'")
            }
        }
    }

    private fun ok() = JSONObject().put("ok", true)

    private fun card() = JSONObject().put("id", KIND).put("title", "Forge").put("ready", true).put("note", "")
        .put("about", "This phone's own Linux and compilers. The files of the project you ran last are here too.")
        .put("more", JSONObject().put("id", NET).put("title", "With internet"))

    @Synchronized
    private fun open(kind: String, columns: Int, rows: Int): JSONObject {
        if (kind != KIND && kind != NET) return JSONObject().put("ok", false).put("error", "no shell called $kind here")
        val s = Session("f${next++}", kind, columns, rows)
        sessions[s.id] = s
        s.start()
        return JSONObject().put("ok", true).put("session", s.info())
    }

    private fun run(command: String, seconds: Int): JSONObject {
        val all = StringBuffer()
        val talk = object : Talk {
            override fun out(text: String) { all.append(text) }
            override fun err(text: String) { all.append(text) }
            override fun note(text: String) { all.append("[PyCmd] ").append(text) }
            override fun line(millis: Long): String? = null
            override val stopped = false
        }
        val answer = JSONObject().put("kind", KIND)
        try {
            val end = engine.command(command, workspace, seconds.coerceIn(1, 600), talk)
            answer.put("ok", end.why.isEmpty()).put("code", end.code)
            if (end.why.isNotEmpty()) answer.put("error", end.why)
        } catch (e: ForgeNeeds) {
            answer.put("ok", false).put("error", ForgeEngine.refusal(e))
        } catch (e: ForgeBlocked) {
            answer.put("ok", false).put("error", ForgeEngine.blocked(e))
        } catch (e: Exception) {
            answer.put("ok", false).put("error", e.message ?: "Forge did not answer")
        }
        return answer.put("output", all.toString().takeLast(20_000)).put("cut", all.length > 20_000)
            .put("note", "Ran in Forge's sandbox, in a copy of the PyCmd folder. Changed files were copied back.")
    }

    companion object {
        const val KIND = "forge"
        const val NET = "forge:net"
        private const val KEEP = 256 * 1024
        private const val UNREAD = 2 * 1024 * 1024
    }
}
