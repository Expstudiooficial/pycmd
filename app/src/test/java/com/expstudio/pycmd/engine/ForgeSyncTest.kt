package com.expstudio.pycmd.engine

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.security.MessageDigest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** A sandbox in memory. A "program" is a function that changes its files. */
class FakeForge : ForgeDoor {
    val files = sortedMapOf<String, ByteArray>()
    val puts = ArrayList<String>()
    val runs = ArrayList<String>()
    /** What the next calls to run do instead of running, in order. */
    val trouble = ArrayDeque<Exception>()
    var allowed = true
    var refused = ""
    var program: (FakeForge) -> ForgeEnd = { ForgeEnd(0, "run", "", 1) }
    var says = ""
    var complains = ""

    override fun state() = ForgeState(
        listOf(
            ForgeLanguage("python", "Python", "main.py", false, 15, "print(1)\n", true),
            ForgeLanguage("c", "C", "main.c", true, 70, "", true),
            ForgeLanguage("ruby", "Ruby", "main.rb", false, 10, "puts 1\n", false),
            ForgeLanguage("asm", "Assembly", "main.S", true, 70, "", true),
        ),
        listOf("python", "c", "bash"), allowed, false,
    )

    private inner class Ended(text: String, bad: String, val end: ForgeEnd) : ForgeProgram {
        override val output: InputStream = ByteArrayInputStream(text.toByteArray())
        override val errors: InputStream = ByteArrayInputStream(bad.toByteArray())
        override val input = ByteArrayOutputStream()
        override fun end() = end
        override fun size(columns: Int, rows: Int) = Unit
        override fun stop() = Unit
    }

    override fun run(lang: String, code: String, network: Boolean, seconds: Int, memoryMb: Int): ForgeProgram {
        trouble.removeFirstOrNull()?.let { throw it }
        runs += "$lang net=$network"
        files[state().languages.first { it.id == lang }.file] = code.toByteArray()
        return Ended(says, complains, program(this))
    }

    override fun exec(argv: List<String>, network: Boolean, seconds: Int, memoryMb: Int, terminal: Boolean, columns: Int, rows: Int): ForgeProgram {
        if (argv[0] != "sha256sum") { runs += "exec ${argv.last()} net=$network"; return Ended(says, "", program(this)) }
        val text = argv.drop(2).filter { it in files }.joinToString("") { path ->
            MessageDigest.getInstance("SHA-256").digest(files[path]!!).joinToString("") { "%02x".format(it) } + "  $path\n"
        }
        return Ended(text, "", ForgeEnd(0, "run", "", 1))
    }

    override fun install(what: List<String>) = throw ForgeNeeds("install", "$what is not installed yet", emptyList()) {}
    override fun put(path: String, file: File) {
        if (path == refused) throw ForgeBlocked("blocked", listOf("It mines coins (line 1)"))
        puts += path
        files[path] = file.readBytes()
    }
    override fun get(path: String) = ByteArrayInputStream(files[path]!!)
    override fun list(path: String): List<ForgeFile> {
        val under = files.filterKeys { path.isEmpty() || it.startsWith("$path/") }.mapKeys { if (path.isEmpty()) it.key else it.key.substring(path.length + 1) }
        return under.entries.groupBy { it.key.substringBefore('/') }.map { (name, inside) ->
            ForgeFile(name, inside.first().value.size.toLong(), inside.first().key.contains('/'))
        }
    }
    override fun remove(path: String) { files.remove(path) }
}

class ForgeSyncTest {
    @get:Rule val temp = TemporaryFolder()
    private val forge = FakeForge()
    private val project by lazy { temp.newFolder("project") }
    private fun sync() = ForgeSync(forge, File(temp.root, "ledger.tsv"), File(temp.root, "temp"))
    private fun write(name: String, text: String, at: Long = 1_700_000_000_000) =
        File(project, name).apply { parentFile!!.mkdirs(); writeText(text); setLastModified(at) }

    @Test fun `hidden files with the user's keys are never copied`() {
        write("a.py", "1"); write(".pycmd/tools-store.json", "AI KEY"); write(".env", "SECRET"); write("lib/.git/config", "x")
        sync().push(project, emptySet())
        assertEquals(setOf("a.py"), forge.files.keys)
    }

    @Test fun `an unchanged file is not sent twice, also after a restart`() {
        write("a.py", "1"); write("lib/b.py", "2")
        assertEquals(2, sync().push(project, emptySet()).copied)
        assertEquals(0, sync().push(project, emptySet()).copied)
        write("a.py", "3", at = 1_700_000_005_000)
        assertEquals(1, sync().push(project, emptySet()).copied)
    }

    @Test fun `new and changed files come back`() {
        write("a.txt", "one"); write("same.txt", "aaa")
        val s = sync()
        val pushed = s.push(project, setOf("main.py"))
        forge.files["out/new.txt"] = "made".toByteArray()
        forge.files["a.txt"] = "longer".toByteArray()
        forge.files["same.txt"] = "bbb".toByteArray()   // same size, other words
        forge.files["main.py"] = "Forge's own".toByteArray()
        forge.files[".cache/x"] = "hidden".toByteArray()
        val pulled = s.pull(project, setOf("main.py"), pushed.before)
        assertEquals(setOf("a.txt", "same.txt", "out/new.txt"), pulled.changed.toSet())
        assertEquals("made", File(project, "out/new.txt").readText())
        assertEquals("bbb", File(project, "same.txt").readText())
        assertFalse(File(project, "main.py").exists())
        assertFalse(File(project, ".cache").exists())
        assertEquals(0, s.push(project, setOf("main.py")).copied)
    }

    @Test fun `a file edited in PyCmd meanwhile is asked about, never overwritten`() {
        write("notes.txt", "old")
        val s = sync()
        val pushed = s.push(project, emptySet())
        forge.files["notes.txt"] = "from forge".toByteArray()
        write("notes.txt", "my newer words", at = 1_700_000_009_000)
        val pulled = s.pull(project, emptySet(), pushed.before)
        assertTrue(pulled.changed.isEmpty())
        assertEquals("my newer words", File(project, "notes.txt").readText())
        val conflict = pulled.conflicts.single()
        assertEquals("notes (from Forge).txt", s.settle(project, conflict, ForgeSync.Choice.BOTH))
        assertEquals("my newer words", File(project, "notes.txt").readText())
        assertEquals("from forge", File(project, "notes (from Forge).txt").readText())
    }

    @Test fun `keeping PyCmd's file sends it next time, taking the other replaces it`() {
        write("n.txt", "old")
        val s = sync()
        fun clash(at: Long): ForgeSync.Conflict {
            val before = s.push(project, emptySet()).before
            forge.files["n.txt"] = "forge $at".toByteArray()
            write("n.txt", "mine", at)
            return s.pull(project, emptySet(), before).conflicts.single()
        }
        assertNull(s.settle(project, clash(1_700_000_001_000), ForgeSync.Choice.KEEP))
        s.push(project, emptySet())
        assertEquals("mine", String(forge.files["n.txt"]!!))
        s.settle(project, clash(1_700_000_003_000), ForgeSync.Choice.TAKE)
        assertEquals("forge 1700000003000", File(project, "n.txt").readText())
    }

    @Test fun `another project replaces the last one, and Terminal files stay`() {
        write("a.py", "1")
        val s = sync()
        s.push(project, emptySet())
        forge.files["from-terminal.txt"] = "keep me".toByteArray()
        val other = temp.newFolder("other").also { File(it, "b.py").writeText("2") }
        val pushed = s.push(other, emptySet())
        assertEquals(setOf("b.py", "from-terminal.txt"), forge.files.keys)
        assertTrue(s.pull(other, emptySet(), pushed.before).changed.isEmpty())
    }

    @Test fun `an edit made in the Terminal is brought back before the next copy`() {
        write("a.py", "1")
        val s = sync()
        s.push(project, emptySet())
        forge.files["a.py"] = "edited with nano".toByteArray()
        assertEquals(listOf("a.py"), s.catchUp()!!.second.changed)
        assertEquals("edited with nano", File(project, "a.py").readText())
    }

    @Test fun `a file deleted in PyCmd is deleted in the sandbox`() {
        write("a.py", "1"); val b = write("b.py", "2")
        val s = sync()
        s.push(project, emptySet())
        b.delete()
        s.push(project, emptySet())
        assertEquals(setOf("a.py"), forge.files.keys)
    }

    @Test fun `a refused file is reported and the rest goes on`() {
        write("a.py", "1"); write("bad.py", "2")
        forge.refused = "bad.py"
        val pushed = sync().push(project, emptySet())
        assertEquals("bad.py", pushed.refused.single().first)
        assertEquals(1, pushed.copied)
    }
}
