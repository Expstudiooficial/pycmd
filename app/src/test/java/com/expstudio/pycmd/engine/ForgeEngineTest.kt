package com.expstudio.pycmd.engine

import com.expstudio.pycmd.python.LanguageInfo
import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class Heard : Talk {
    val out = StringBuffer(); val err = StringBuffer(); val notes = StringBuffer()
    val lines = java.util.concurrent.LinkedBlockingQueue<String>()
    @Volatile override var stopped = false
    override fun out(text: String) { out.append(text) }
    override fun err(text: String) { err.append(text) }
    override fun note(text: String) { notes.append(text) }
    override fun line(millis: Long): String? = lines.poll(millis, java.util.concurrent.TimeUnit.MILLISECONDS)
}

class ForgeEngineTest {
    @get:Rule val temp = TemporaryFolder()
    private val forge = FakeForge()
    private val shown = ArrayList<String>()
    private var comesBack = true
    private val talk = Heard()
    private val workspace by lazy { temp.newFolder("workspace") }
    private val engine by lazy {
        ForgeEngine(forge, ForgeSync(forge, File(temp.root, "ledger.tsv"), File(temp.root, "temp")), { needs, _ -> shown += needs.what; comesBack }, { ForgeSync.Choice.KEEP })
    }
    private fun script(name: String, code: String) = File(workspace, "p/$name").apply { parentFile!!.mkdirs(); writeText(code) }
    private fun run(file: File) = engine.runFile(file, engine.language(file.name)!!, workspace, talk)
    private fun needs(what: String) = ForgeNeeds(what, "The user has to allow this first", listOf("reason one")) {}

    @Test fun `runs a script and brings its file back`() {
        forge.says = "hi\n"
        forge.program = { it.files["made.txt"] = "x".toByteArray(); ForgeEnd(0, "run", "", 5) }
        assertEquals("ok", run(script("game.py", "print('hi')")))
        assertEquals("hi\n", talk.out.toString())
        assertEquals("x", File(workspace, "p/made.txt").readText())
        assertEquals(listOf("python net=false"), forge.runs)
    }

    @Test fun `asks the user once and then tries again`() {
        forge.trouble += needs("permission"); forge.trouble += needs("language")
        assertEquals("ok", run(script("a.py", "print(1)")))
        assertEquals(listOf("permission", "language"), shown)
    }

    @Test fun `a refused permission is a clear message and no loop`() {
        repeat(5) { forge.trouble += needs("permission") }
        assertEquals("error", run(script("a.py", "print(1)")))
        assertEquals(listOf("permission"), shown)
        assertTrue(talk.err.contains("may not run code in Forge yet"))
        assertTrue(forge.runs.isEmpty())
    }

    @Test fun `a missing language that is not installed is a clear message`() {
        repeat(3) { forge.trouble += ForgeNeeds("language", "Ruby is not installed yet", emptyList()) {} }
        assertEquals("error", run(script("a.rb", "puts 1")))
        assertTrue(talk.err.contains("Ruby is not installed yet. Install it in Forge's Code app"))
    }

    @Test fun `blocked code shows every reason and is not tried again`() {
        forge.trouble += ForgeBlocked("This code was blocked", listOf("It mines coins (line 3)", "It hides (line 9)"))
        assertEquals("error", run(script("a.py", "print(1)")))
        assertTrue(talk.err.contains("It mines coins (line 3)") && talk.err.contains("It hides (line 9)"))
        assertTrue(forge.runs.isEmpty() && shown.isEmpty())
    }

    @Test fun `asks for the internet only when the code needs it`() {
        run(script("a.py", "import requests\nprint(requests.get('x'))"))
        assertEquals(listOf("python net=true"), forge.runs)
        assertTrue(talk.notes.contains("internet"))
        assertFalse(ForgeEngine.goesOnline("# https://example.com\nprint(1)"))
        assertFalse(ForgeEngine.goesOnline("// see http://x\nint main(){}"))
        assertTrue(ForgeEngine.goesOnline("import socket"))
    }

    @Test fun `runs offline when the internet is refused or not there`() {
        forge.trouble += needs("permission"); forge.trouble += needs("permission")
        run(script("a.py", "import requests"))
        forge.trouble += ForgeFailed("A VPN is on")
        run(script("a.py", "import requests"))
        assertEquals(listOf("python net=false", "python net=false"), forge.runs)
        assertTrue(talk.notes.contains("A VPN is on"))
    }

    @Test fun `limits and exit codes are said in words`() {
        forge.program = { ForgeEnd(-1, "run", "It used too much memory", 5) }
        assertEquals("error", run(script("a.py", "print(1)")))
        assertTrue(talk.err.contains("It used too much memory"))
        forge.program = { ForgeEnd(1, "build", "", 5) }
        assertEquals("error", run(script("a.c", "int main(")))
        assertTrue(talk.err.contains("C could not build this"))
    }

    @Test fun `a package that only PyCmd has gets a hint`() {
        forge.program = { ForgeEnd(1, "run", "", 5) }
        forge.complains = "ModuleNotFoundError: No module named 'flask.views'\n"
        run(script("a.py", "print(1)"))
        assertTrue(talk.notes.contains("--break-system-packages flask"))
    }

    @Test fun `languages come from Forge, whatever they are`() {
        val state = ForgeState.parse(
            listOf("python", "cobol"), listOf("python"),
            """{"languages":[{"id":"python","name":"Python","file":"main.py","build":[],"get":15,"hello":"x"},{"id":"cobol","name":"COBOL","file":"main.cob","build":["cobc"],"get":9,"hello":"y"}]}""",
            allowed = true, network = false,
        )
        assertEquals("cobol", state.forFile("bank.COB")!!.id)
        assertTrue(state.forFile("bank.cob")!!.builds)
        assertEquals("python", state.forFile("a.pyw")!!.id)
        assertEquals("asm", forge.state().forFile("x.s")!!.id)
        assertEquals(null, state.forFile("game.pcmd"))
        assertEquals(null, state.forFile("README"))
    }

    @Test fun `PyCmd's file types gain Run, and new ones appear`() {
        val mine = listOf(LanguageInfo("python", "Python", ".py", "run", "python", "own"), LanguageInfo("ruby", "Ruby", ".rb", "edit", "ruby", "no"), LanguageInfo("html", "HTML", ".html", "preview", "html", ""))
        val all = mine.withForge(forge.state().languages)
        assertEquals("own", all.first { it.id == "python" }.note)
        assertTrue(all.first { it.id == "ruby" }.canRun)
        assertFalse(all.first { it.id == "html" }.canRun)
        assertEquals(setOf("forge-c", "forge-asm"), all.drop(3).map { it.id }.toSet())
        assertEquals(mine, mine.withForge(emptyList()))
    }

    @Test fun `the Terminal shows Forge only while it is switched on`() {
        var on = true
        val terminals = ForgeTerminals(engine, { on }, workspace)
        assertEquals("forge", JSONObject(terminals.call("kinds", "{}")).getJSONArray("kinds").getJSONObject(0).getString("id"))
        on = false
        assertEquals(0, JSONObject(terminals.call("kinds", "{}")).getJSONArray("kinds").length())
        assertTrue(JSONObject(terminals.call("read", """{"id":"f9"}""")).getBoolean("gone"))
    }
}
