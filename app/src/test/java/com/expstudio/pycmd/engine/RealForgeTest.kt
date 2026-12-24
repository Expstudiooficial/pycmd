package com.expstudio.pycmd.engine

import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.io.PipedInputStream
import java.io.PipedOutputStream
import java.net.Socket
import java.util.concurrent.CompletableFuture
import kotlin.concurrent.thread
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private fun JSONArray.all(): List<Any> = List(length()) { get(it) }

/**
 * PyCmd's engine against the real Forge service from Atlarilic OS, running on this computer.
 *
 * It is skipped unless FORGE_PORT names a TCP port that leads to the service's socket and FORGE_LANGS the output of
 * `cargo run -p forge --example langs`. What is not real here is Android: this class does what Forge's own provider does.
 */
class ServiceForge(private val port: Int, private val details: String, private val box: Int) : ForgeDoor {
    private inner class Line(question: JSONObject) {
        val socket = Socket("127.0.0.1", port)
        val input = DataInputStream(socket.getInputStream().buffered())
        init { send(0, question.put("box", box).toString().toByteArray()) }
        @Synchronized fun send(kind: Int, bytes: ByteArray) = socket.getOutputStream().run {
            write(byteArrayOf(kind.toByte()) + java.nio.ByteBuffer.allocate(4).putInt(bytes.size).array() + bytes); flush()
        }
        fun end(out: (Int, ByteArray) -> Unit = { _, _ -> }): Any? {
            while (true) {
                val kind = runCatching { input.readUnsignedByte() }.getOrElse { throw ForgeFailed("Stopped") }
                val bytes = ByteArray(input.readInt()).also { input.readFully(it) }
                if (kind != 3) { out(kind, bytes); continue }
                socket.close()
                val answer = JSONObject(String(bytes))
                if (answer.has("error")) throw ForgeFailed(answer.getString("error"))
                return answer.opt("ok")
            }
        }
    }
    private fun ask(question: JSONObject) = Line(question).end()

    override fun state(): ForgeState {
        val s = ask(JSONObject().put("cmd", "state")) as JSONObject
        val ids = JSONObject(details).getJSONArray("languages").let { a -> List(a.length()) { a.getJSONObject(it).getString("id") } }
        return ForgeState.parse(ids, s.getJSONArray("languages").all().map { it.toString() }, details, allowed = true, network = true)
    }

    override fun run(lang: String, code: String, network: Boolean, seconds: Int, memoryMb: Int): ForgeProgram {
        val row = JSONObject(details).getJSONArray("languages").all().first { (it as JSONObject).getString("id") == lang } as JSONObject
        if (state().languages.none { it.id == lang && it.installed }) throw ForgeNeeds("language", "${row.getString("name")} is not installed yet", emptyList()) {}
        put(row.getString("file"), File.createTempFile("code", null).apply { writeText(code) })
        val steps = listOf(row.getJSONArray("build"), row.getJSONArray("run")).map { a -> a.all().map { it.toString() } }.filter { it.isNotEmpty() }
        return Running(steps, seconds, memoryMb, null)
    }

    override fun exec(argv: List<String>, network: Boolean, seconds: Int, memoryMb: Int, terminal: Boolean, columns: Int, rows: Int): ForgeProgram =
        Running(listOf(argv), seconds, memoryMb, if (terminal) JSONArray(listOf(columns, rows)) else null)

    private inner class Running(steps: List<List<String>>, seconds: Int, memoryMb: Int, tty: JSONArray?) : ForgeProgram {
        private val out = PipedOutputStream(); private val err = PipedOutputStream()
        override val output: InputStream = PipedInputStream(out, 65536)
        override val errors: InputStream = PipedInputStream(err, 65536)
        private val ended = CompletableFuture<ForgeEnd>()
        private val ready = CompletableFuture<Line>()
        init {
            thread {
                var end = ForgeEnd(-1, "", "Stopped", 0)
                try {
                    for ((i, argv) in steps.withIndex()) {
                        val last = i == steps.lastIndex
                        val q = JSONObject().put("cmd", "run").put("argv", JSONArray(argv)).put("secs", seconds).put("mem", memoryMb.toLong() shl 20)
                        if (tty != null) q.put("tty", tty).put("max", Long.MAX_VALUE)
                        val line = Line(q)
                        if (last) ready.complete(line) else line.send(5, ByteArray(0))
                        val r = line.end { kind, bytes -> (if (kind == 2) err else out).run { write(bytes); flush() } } as JSONObject
                        end = ForgeEnd(r.getInt("code"), if (last) "run" else "build", r.getString("why"), r.getLong("ms"))
                        if (end.code != 0) break
                    }
                } catch (_: Exception) {
                }
                ended.complete(end); out.close(); err.close()
            }
        }
        override val input = object : OutputStream() {
            override fun write(b: Int) = write(byteArrayOf(b.toByte()))
            override fun write(b: ByteArray, off: Int, len: Int) { ready.get().send(4, b.copyOfRange(off, off + len)) }
            override fun close() { runCatching { ready.getNow(null)?.send(5, ByteArray(0)) } }
        }
        override fun end(): ForgeEnd = ended.get()
        override fun size(columns: Int, rows: Int) { ready.get().send(7, java.nio.ByteBuffer.allocate(4).putShort(columns.toShort()).putShort(rows.toShort()).array()) }
        override fun stop() { ready.get().socket.close() }
    }

    override fun install(what: List<String>) = throw ForgeNeeds("install", "$what is not installed yet", emptyList()) {}
    override fun put(path: String, file: File) {
        val line = Line(JSONObject().put("cmd", "put").put("path", path).put("exec", false))
        if (file.length() > 0) line.send(4, file.readBytes())
        line.send(5, ByteArray(0)); line.end()
    }
    override fun get(path: String): InputStream {
        val bytes = ByteArrayOutputStream(); Line(JSONObject().put("cmd", "get").put("path", path)).end { _, b -> bytes.write(b) }
        return bytes.toByteArray().inputStream()
    }
    override fun list(path: String) = (ask(JSONObject().put("cmd", "list").put("path", path)) as JSONArray).all().map { it as JSONObject }
        .map { ForgeFile(it.getString("name"), it.getLong("size"), it.getBoolean("dir")) }
    override fun remove(path: String) { ask(JSONObject().put("cmd", "remove").put("path", path)) }
    fun wipe() { runCatching { ask(JSONObject().put("cmd", "wipe")) } }
}

class RealForgeTest {
    @get:Rule val temp = TemporaryFolder()
    private val port = System.getenv("FORGE_PORT")?.toIntOrNull()
    private val talk = Heard()
    private var live = 0
    private val workspace by lazy { temp.newFolder("workspace") }
    private lateinit var door: ServiceForge
    private lateinit var engine: ForgeEngine
    private lateinit var terminals: ForgeTerminals

    @Before fun connect() {
        assumeTrue(port != null)
        door = ServiceForge(port!!, File(System.getenv("FORGE_LANGS")!!).readText(), 7)
        engine = ForgeEngine(door, ForgeSync(door, File(temp.root, "ledger.tsv"), File(temp.root, "temp")), { _, _ -> true }, { ForgeSync.Choice.KEEP }, { live = it })
        terminals = ForgeTerminals(engine, { true }, workspace)
    }
    @After fun clean() { if (port != null) door.wipe() }

    private fun script(name: String, code: String) = File(workspace, "p/$name").apply { parentFile!!.mkdirs(); writeText(code) }
    private fun run(file: File) = engine.runFile(file, engine.language(file.name)!!, workspace, talk)

    private fun call(op: String, vararg with: Pair<String, Any>) = JSONObject(terminals.call(op, JSONObject(mapOf(*with)).toString()))
    private fun until(id: String, what: String): String {
        val seen = StringBuilder(); val end = System.currentTimeMillis() + 10_000
        while (what !in seen) { check(System.currentTimeMillis() < end) { "waited for <$what>, saw <$seen>" }; seen.append(call("read", "id" to id).getString("data")); Thread.sleep(10) }
        return seen.toString()
    }

    @Test fun `python reads its project and its new file shows up in PyCmd`() {
        script("helper.py", "WORD = 'imported'\n"); script("data/in.txt", "from a file")
        val main = script("game.py", "import helper\nprint(helper.WORD, open('data/in.txt').read(), 'žlutý')\nopen('data/out.txt','w').write('made in forge')\nopen('data/in.txt','w').write('from a FILE')\n")
        assertEquals(talk.err.toString(), "ok", run(main))
        assertEquals("imported from a file žlutý\n", talk.out.toString())
        assertEquals("made in forge", File(workspace, "p/data/out.txt").readText())
        assertEquals("from a FILE", File(workspace, "p/data/in.txt").readText())
        assertEquals(setOf("helper.py", "game.py", "data"), File(workspace, "p").list()!!.toSet())
        assertEquals(0, live)
    }

    @Test fun `a C program builds, runs, and leaves no program behind`() {
        assertEquals("ok", run(script("a.c", "#include <stdio.h>\nint main(void){ puts(\"C here\"); return 0; }")))
        assertEquals("C here\n", talk.out.toString())
        assertEquals(listOf("a.c"), File(workspace, "p").list()!!.toList())
        assertEquals("error", run(script("b.c", "int main(void){ oops }")))
        assertTrue(talk.err.contains("could not build"))
    }

    @Test fun `input reaches a waiting program`() {
        talk.lines += "Ada\n"
        assertEquals("ok", run(script("a.py", "print('hi', input('name? '))")))
        assertEquals("name? hi Ada\n", talk.out.toString())
    }

    @Test fun `errors, exit codes and a flood on both pipes`() {
        assertEquals("error", run(script("a.py", "import sys\nfor i in range(60000):\n print('o'*20); print('e'*20, file=sys.stderr)\nsys.exit(3)")))
        assertEquals(60000 * 21, talk.out.length)
        assertTrue(talk.err.contains("exited with status 3"))
    }

    @Test fun `Stop ends an endless program`() {
        val main = script("a.py", "print('going')\nwhile True: pass")
        thread { while (!talk.out.contains("going")) Thread.sleep(20); talk.stopped = true; engine.stop() }
        assertEquals("stopped", run(main))
    }

    @Test fun `a missing language is said in words`() {
        assertEquals("error", run(script("a.rb", "puts 1")))
        assertTrue(talk.err.contains("Ruby is not installed yet"))
    }

    @Test fun `a terminal types, resizes, stops with Ctrl+C and closes`() {
        val id = call("open", "kind" to "forge", "cols" to 90, "rows" to 30).getJSONObject("session").getString("id")
        call("write", "id" to id, "data" to "tty; stty size\r")
        val first = until(id, "30 90")
        assertTrue(first, "/dev/pts/" in first)
        call("resize", "id" to id, "cols" to 120, "rows" to 40)
        Thread.sleep(200)
        call("write", "id" to id, "data" to "stty size\r")
        until(id, "40 120")
        call("write", "id" to id, "data" to "echo sta''rt; sleep 60; echo code=$?\r")
        until(id, "start")
        Thread.sleep(200)
        call("write", "id" to id, "data" to "\u0003")
        call("write", "id" to id, "data" to "echo after=$?\r")
        until(id, "after=130")
        assertEquals(1, live)
        assertTrue(call("attach", "id" to id).getString("history").contains("after=130"))
        call("close", "id" to id)
        val end = System.currentTimeMillis() + 5000
        while (live != 0 && System.currentTimeMillis() < end) Thread.sleep(20)
        assertEquals(0, live)
        assertTrue(call("read", "id" to id).getBoolean("gone"))
    }

    @Test fun `the ninth program is refused with a reason`() {
        val ids = (1..8).map { call("open", "kind" to "forge").getJSONObject("session").getString("id") }
        ids.forEach { until(it, "$") }
        assertEquals("error", run(script("a.py", "print(1)")))
        assertTrue(talk.err.toString(), talk.err.contains("8 programs of PyCmd at once"))
        ids.forEach { call("close", "id" to it) }
        Thread.sleep(500)
        assertEquals("ok", run(script("a.py", "print(1)")))
    }

    @Test fun `the agent's command works on a copy of the PyCmd files`() {
        File(workspace, "list.txt").writeText("b\na\n")
        val r = call("run", "command" to "sort list.txt > sorted.txt; cat sorted.txt; exit 4", "timeout" to 20)
        assertEquals(4, r.getInt("code"))
        assertTrue(r.getString("output").startsWith("a\nb\n"))
        assertEquals("a\nb\n", File(workspace, "sorted.txt").readText())
    }
}
