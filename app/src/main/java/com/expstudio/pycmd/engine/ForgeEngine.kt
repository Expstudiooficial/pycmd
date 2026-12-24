package com.expstudio.pycmd.engine

import java.io.File
import java.io.InputStream
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.thread

/** Where a program's words go to and come from: the console, or a list in a test. */
interface Talk {
    fun out(text: String)
    fun err(text: String)
    /** A line from PyCmd itself, not from the program. */
    fun note(text: String)
    /** The next line the user typed, or null when there was none for [millis]. */
    fun line(millis: Long): String?
    val stopped: Boolean
}

/** Shows the user what Forge needs, and waits until they are back. False when nothing could be shown. */
fun interface ForgeScreen {
    fun ask(needs: ForgeNeeds, stopped: () -> Boolean): Boolean
}

/** Decides what happens to a file that changed on both sides. */
fun interface ForgeChooser {
    fun choose(conflict: ForgeSync.Conflict): ForgeSync.Choice
}

/**
 * Runs scripts and commands through Forge. No Android in here, so all of it can be tested on a computer.
 * Every function waits; call them from a background thread.
 */
class ForgeEngine(
    val door: ForgeDoor,
    private val sync: ForgeSync,
    private val screen: ForgeScreen,
    private val chooser: ForgeChooser,
    private val count: (Int) -> Unit = {},
) {
    private val live = AtomicInteger(0)
    /** The sandbox holds one project at a time, so one run uses it at a time. */
    private val one = ReentrantLock()
    @Volatile private var current: ForgeProgram? = null

    fun language(name: String): ForgeLanguage? = door.state().forFile(name)

    /** Runs one file. "ok", "error" or "stopped", like PyCmd's own engine. */
    fun runFile(file: File, language: ForgeLanguage, workspace: File, talk: Talk): String =
        guarded(talk) { run(file.readText(), file, language, workspace, talk) }

    /** Runs code that is not in a file. */
    fun runText(code: String, language: ForgeLanguage, talk: Talk): String = guarded(talk) { run(code, null, language, null, talk) }

    /** Ends the program in the console. Terminals are not touched. */
    fun stop() { current?.let { p -> thread { runCatching { p.stop() } } } }

    private fun run(code: String, file: File?, language: ForgeLanguage, workspace: File?, talk: Talk): String {
        val folder = file?.absoluteFile?.parentFile
        // What Forge writes itself. The project's own files with these names are neither sent nor replaced.
        val skip = setOf(language.file) + if (language.builds) setOf("app", "app.o") else emptySet()
        var before: Map<String, Long> = emptyMap()
        val wants = goesOnline(code)
        if (wants) talk.note("This program goes online or opens a port, so Forge is asked for the internet.\n")

        val (program, online) = withUser(talk, wants) { net ->
            if (folder != null) before = copyIn(folder, skip, folder.canonicalPath == workspace?.canonicalPath, file.name, language, talk)
            door.run(language.id, code, net, SECONDS, MEMORY)
        }
        if (wants && !online) talk.note("It runs without the internet.\n")
        val errors = StringBuilder()
        val end = holding(program) { follow(program, talk) { text -> errors.append(text); if (errors.length > 8000) errors.delete(0, errors.length - 4000) } }
        if (folder != null) bringBack(sync.pull(folder, skip, before), folder, talk)
        return say(end, language, errors, talk)
    }

    private fun say(end: ForgeEnd, language: ForgeLanguage, errors: CharSequence, talk: Talk): String {
        if (talk.stopped) { talk.err("\nStopped\n"); return "stopped" }
        if (end.why.isNotEmpty()) { talk.err("\nForge ended the program: ${end.why}\n"); return "error" }
        if (end.code == 0) return "ok"
        talk.err(if (end.stage == "build") "${language.name} could not build this\n" else "${language.name} exited with status ${end.code}\n")
        Regex("ModuleNotFoundError: No module named '([\\w.]+)'").find(errors)?.let {
            val name = it.groupValues[1].substringBefore('.')
            talk.note(
                "Forge has its own Python, without the packages installed in PyCmd. To get this one, open Console > Terminal > " +
                    "Forge with internet and type:\n  pip install --user --break-system-packages $name\nOr set More > Run code with to PyCmd.\n",
            )
        }
        return "error"
    }

    /**
     * One command in the sandbox with a copy of [project], start to finish: what the AI agent uses.
     * Files that changed on both sides are kept twice, since there is nobody to ask.
     */
    fun command(command: String, project: File?, seconds: Int, talk: Talk): ForgeEnd {
        val free = one.tryLock()
        if (!free) talk.note("Another program is using the copied files, so this runs beside them and copies nothing.\n")
        try {
            return commandIn(command, if (free) project else null, seconds, talk)
        } finally {
            if (free) one.unlock()
        }
    }

    private fun commandIn(command: String, folder: File?, seconds: Int, talk: Talk): ForgeEnd {
        full()
        var before: Map<String, Long> = emptyMap()
        val (program, _) = withUser(talk, goesOnline(command)) { net ->
            if (folder != null) before = copyIn(folder, emptySet(), true, null, null, talk)
            door.exec(listOf("sh", "-c", command), net, seconds, MEMORY)
        }
        program.input.close()
        val end = holding(program, console = false) { follow(program, talk, typed = false) {} }
        if (folder != null) bringBack(sync.pull(folder, emptySet(), before), folder, talk) { ForgeSync.Choice.BOTH }
        return end
    }

    /** A real terminal: a program that only ends when the user or [ForgeProgram.stop] ends it. */
    fun terminal(columns: Int, rows: Int, network: Boolean, talk: Talk): ForgeProgram {
        full()
        return withUser(talk, network) { net ->
            val state = door.state()
            // Asked for only once PyCmd is allowed: before that, exec below asks for the permission first.
            if (state.allowed && "bash" !in state.installed) door.install(listOf("bash"))
            door.exec(listOf("bash", "-i"), net, SECONDS, MEMORY, terminal = true, columns = columns, rows = rows)
        }.also { (_, online) -> if (network && !online) talk.note("This terminal has no internet.\n") }.first
    }

    /** Asks for languages or tools. Null when the user has been shown the screen, else what went wrong. */
    fun install(what: List<String>, stopped: () -> Boolean = { false }): String? = try {
        door.install(what)
        null
    } catch (e: ForgeNeeds) {
        if (screen.ask(e, stopped)) null else e.message
    } catch (e: Exception) {
        e.message
    }

    /** Counts a program while it runs, so the foreground service knows. */
    fun <T> holding(program: ForgeProgram, console: Boolean = true, body: () -> T): T {
        if (console) current = program
        count(live.incrementAndGet())
        try {
            return body()
        } finally {
            if (console) current = null
            count(live.decrementAndGet())
        }
    }

    private fun full() {
        if (live.get() >= AT_ONCE) throw ForgeFailed("Forge runs $AT_ONCE programs of PyCmd at once, and $AT_ONCE are running. Close a terminal or stop a program first.")
    }

    /**
     * Starts something, and when Forge needs the user first, shows them the screen and tries once more after they are back.
     * Each kind of need is shown once: a second time means the user said no.
     */
    private fun <T> withUser(talk: Talk, network: Boolean, start: (Boolean) -> T): Pair<T, Boolean> {
        val shown = HashSet<String>()
        var net = network
        while (true) {
            if (talk.stopped) throw ForgeFailed("Stopped")
            try {
                return start(net) to net
            } catch (e: ForgeNeeds) {
                if (e.what in shown) {
                    // Allowed to run, but not to go online: then it runs offline.
                    if (net && e.what == "permission" && door.state().allowed) { net = false; continue }
                    throw e
                }
                shown += e.what
                talk.note(e.message + ".\n")
                e.reasons.forEach { talk.note("  - $it\n") }
                if (!screen.ask(e) { talk.stopped }) throw e
            } catch (e: ForgeFailed) {
                // No connection, or a VPN: Forge then starts nothing that wants to go online. It may still run offline.
                if (!net) throw e
                talk.note(e.message + "\n")
                net = false
            }
        }
    }

    private fun guarded(talk: Talk, body: () -> String): String {
        while (!one.tryLock(200, TimeUnit.MILLISECONDS)) if (talk.stopped) return "stopped"
        return try {
            full()
            body()
        } catch (e: ForgeNeeds) {
            talk.err(refusal(e) + "\n")
            "error"
        } catch (e: ForgeBlocked) {
            talk.err(blocked(e))
            "error"
        } catch (e: ForgeFailed) {
            if (talk.stopped) { talk.err("\nStopped\n"); "stopped" } else { talk.err("Forge: ${e.message}\n"); "error" }
        } catch (e: java.io.IOException) {
            talk.err("Forge: ${e.message}\n")
            "error"
        } finally {
            one.unlock()
        }
    }

    private fun copyIn(folder: File, skip: Set<String>, whole: Boolean, name: String?, language: ForgeLanguage?, talk: Talk): Map<String, Long> {
        sync.catchUp()?.let { (old, pulled) -> bringBack(pulled, old, talk) }
        val pushed = sync.push(folder, skip, whole)
        if (pushed.leftOut > 0) talk.note("${pushed.leftOut} files of this folder were not copied to Forge: there are too many, or they are too big.\n")
        for ((path, reasons) in pushed.refused) {
            // The script itself is checked again when it starts, and then says so on its own.
            if (path == name) continue
            talk.note("Forge refused $path, so the program cannot see it:\n")
            reasons.forEach { talk.note("  - $it\n") }
        }
        if (language != null && name != language.file && File(folder, language.file).exists()) {
            talk.note("Forge runs $name under the name ${language.file}, so the program cannot see this folder's own ${language.file}.\n")
        }
        return pushed.before
    }

    private fun bringBack(pulled: ForgeSync.Pulled, folder: File, talk: Talk, choose: (ForgeSync.Conflict) -> ForgeSync.Choice = chooser::choose) {
        val changed = pulled.changed + pulled.conflicts.mapNotNull { sync.settle(folder, it, choose(it)) }
        if (changed.isNotEmpty()) talk.note("Files from the program: " + changed.take(12).joinToString() + (if (changed.size > 12) " and ${changed.size - 12} more" else "") + "\n")
        if (pulled.tooBig.isNotEmpty()) talk.note("Too big to bring back: " + pulled.tooBig.joinToString() + "\n")
    }

    /** Carries words both ways until the end. Output and errors are read at the same time: a full pipe stops the program. */
    private fun follow(program: ForgeProgram, talk: Talk, typed: Boolean = true, onError: (String) -> Unit): ForgeEnd {
        val over = java.util.concurrent.atomic.AtomicBoolean(false)
        val typing = if (!typed) null else thread(name = "forge-input") {
            runCatching {
                while (!over.get()) talk.line(150)?.let { program.input.write(it.toByteArray()); program.input.flush() }
            }
        }
        val errors = thread(name = "forge-errors") { pour(program.errors) { onError(it); talk.err(it) } }
        // Stop may have been pressed before there was a program to stop.
        if (talk.stopped) runCatching { program.stop() }
        pour(program.output, talk::out)
        errors.join()
        val end = program.end()
        over.set(true)
        typing?.join(1000)
        runCatching { program.input.close() }
        return end
    }

    companion object {
        /** What Forge allows one app. */
        const val AT_ONCE = 8
        /** PyCmd has never had a time limit, so it asks for the longest one there is: 90 days. The Stop button is the limit. */
        const val SECONDS = 90 * 86_400
        /** Forge lowers this to what the user set there. */
        const val MEMORY = 2048

        private val ONLINE = listOf(
            "socket", "http", "urllib", "requests", "flask", "fetch(", "reqwest", "curl", "wget", "tcpstream", "tcplistener",
            "udpsocket", "pip install", "npm install", "npm i ", "npx ", "cargo add", "git clone", "git pull", "git push", "connect(", "listen(",
        )

        /** A guess from the text, like Forge's own. Comments do not count. */
        fun goesOnline(code: String): Boolean = code.lineSequence().map { it.trim().lowercase() }
            .filterNot { line -> line.startsWith("//") || line.startsWith("* ") || line.startsWith("#") && !line.startsWith("#include") }
            .any { line -> ONLINE.any { it in line } }

        fun blocked(e: ForgeBlocked) = "Forge's safety checker blocked this code:\n" + e.reasons.joinToString("") { "  - $it\n" }

        fun refusal(e: ForgeNeeds) = when (e.what) {
            "permission" -> "PyCmd may not run code in Forge yet. Run it again to be asked again, or set More > Run code with to PyCmd."
            "review" -> "The code did not run, because you did not allow it."
            else -> "${e.message}. Install it in Forge's Code app and run this again, or set More > Run code with to PyCmd."
        }

        fun pour(from: InputStream, to: (String) -> Unit) {
            runCatching {
                from.reader().use { r -> val b = CharArray(8192); while (true) { val n = r.read(b); if (n < 0) break; if (n > 0) to(String(b, 0, n)) } }
            }
        }
    }
}
