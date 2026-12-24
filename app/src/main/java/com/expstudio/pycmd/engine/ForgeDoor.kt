package com.expstudio.pycmd.engine

import android.app.Activity
import android.content.Context
import android.os.ParcelFileDescriptor
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import org.json.JSONArray
import org.json.JSONObject

/**
 * What PyCmd asks of Forge.
 *
 * [Forge] itself is the file from Atlarilic OS, copied unchanged, and it can only be used on a phone that has it. Behind
 * this interface the rest of the engine can be tested on a computer. Every call waits for an answer: never call one on
 * the main thread.
 */
interface ForgeDoor {
    fun state(): ForgeState
    fun run(lang: String, code: String, network: Boolean, seconds: Int, memoryMb: Int): ForgeProgram
    fun exec(argv: List<String>, network: Boolean, seconds: Int, memoryMb: Int, terminal: Boolean = false, columns: Int = 80, rows: Int = 24): ForgeProgram
    /** Always ends in [ForgeNeeds]: the user decides what is installed. */
    fun install(what: List<String>)
    fun put(path: String, file: File)
    fun get(path: String): InputStream
    fun list(path: String): List<ForgeFile>
    fun remove(path: String)
}

data class ForgeFile(val name: String, val size: Long, val dir: Boolean)
data class ForgeEnd(val code: Int, val stage: String, val why: String, val millis: Long)

interface ForgeProgram {
    val output: InputStream
    val errors: InputStream
    val input: OutputStream
    fun end(): ForgeEnd
    fun size(columns: Int, rows: Int)
    fun stop()
}

/** The user has to do something first. [show] opens the screen for it. */
class ForgeNeeds(val what: String, message: String, val reasons: List<String>, val show: (Activity) -> Unit) : Exception(message)
class ForgeBlocked(message: String, val reasons: List<String>) : Exception(message)
class ForgeFailed(message: String) : Exception(message)

/** One language Forge knows. Everything here comes from Forge, so a language it learns later needs no change in PyCmd. */
data class ForgeLanguage(
    val id: String,
    val name: String,
    /** The name Forge gives the source, such as main.py. */
    val file: String,
    val builds: Boolean,
    val downloadMb: Int,
    val hello: String,
    val installed: Boolean,
) {
    val extension: String get() = file.substringAfterLast('.', "").lowercase()
}

data class ForgeState(val languages: List<ForgeLanguage>, val installed: List<String>, val allowed: Boolean, val network: Boolean) {
    /** The language of a file, by its extension. */
    fun forFile(name: String): ForgeLanguage? {
        val raw = name.substringAfterLast('.', "").lowercase()
        val extension = SAME_AS[raw] ?: raw
        return if (extension.isEmpty()) null else languages.firstOrNull { it.extension == extension }
    }

    companion object {
        /** Other spellings of an extension Forge names once. */
        val SAME_AS = mapOf("pyw" to "py", "mjs" to "js", "cjs" to "js", "cc" to "cpp", "cxx" to "cpp", "c++" to "cpp", "bash" to "sh", "asm" to "s")

        fun parse(ids: List<String>, installed: List<String>, details: String, allowed: Boolean, network: Boolean): ForgeState {
            val rows = JSONObject(details).optJSONArray("languages") ?: JSONArray()
            val known = (0 until rows.length()).map { rows.getJSONObject(it) }.associateBy { it.optString("id") }
            return ForgeState(
                ids.map { id ->
                    val row = known[id] ?: JSONObject()
                    ForgeLanguage(
                        id = id,
                        name = row.optString("name", id),
                        file = row.optString("file"),
                        builds = (row.optJSONArray("build")?.length() ?: 0) > 0,
                        downloadMb = row.optInt("get"),
                        hello = row.optString("hello"),
                        installed = id in installed,
                    )
                },
                installed, allowed, network,
            )
        }
    }
}

/** The real one: [Forge], with its answers in PyCmd's words. */
class PhoneForge(context: Context) : ForgeDoor {
    private val forge = Forge(context.applicationContext)

    private inline fun <T> ask(what: () -> T): T = try {
        what()
    } catch (e: Forge.Needs) {
        throw ForgeNeeds(e.what, e.message.orEmpty(), e.reasons) { activity -> e.show(activity) }
    } catch (e: Forge.Blocked) {
        throw ForgeBlocked(e.message.orEmpty(), e.reasons)
    } catch (e: Forge.Failed) {
        throw ForgeFailed(e.message.orEmpty())
    }

    override fun state() = ask { forge.state().let { ForgeState.parse(it.languages, it.installed, it.detailsJson, it.allowed, it.network) } }

    override fun run(lang: String, code: String, network: Boolean, seconds: Int, memoryMb: Int): ForgeProgram =
        ask { Running(forge.run(lang, code, network = network, seconds = seconds, memoryMb = memoryMb)) }

    override fun exec(argv: List<String>, network: Boolean, seconds: Int, memoryMb: Int, terminal: Boolean, columns: Int, rows: Int): ForgeProgram =
        ask { Running(forge.exec(*argv.toTypedArray(), network = network, seconds = seconds, memoryMb = memoryMb, terminal = terminal, columns = columns, rows = rows)) }

    override fun install(what: List<String>) = ask { forge.install(*what.toTypedArray()) }

    override fun put(path: String, file: File) = ask {
        // An answer between two apps holds about 1 MB, so bigger files are handed over open.
        if (file.length() > BY_HAND) {
            ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { forge.put(path, it) }
        } else {
            forge.put(path, file.readBytes())
        }
    }

    override fun get(path: String): InputStream = ask { forge.get(path) }

    override fun list(path: String): List<ForgeFile> = ask {
        val rows = JSONArray(forge.list(path))
        (0 until rows.length()).map { rows.getJSONObject(it) }.map { ForgeFile(it.getString("name"), it.optLong("size"), it.optBoolean("dir")) }
    }

    override fun remove(path: String) = ask { forge.remove(path) }

    private inner class Running(private val program: Forge.Program) : ForgeProgram {
        override val output get() = program.output
        override val errors get() = program.errors
        override val input get() = program.input
        override fun end() = ask { program.end().let { ForgeEnd(it.code, it.stage, it.why, it.millis) } }
        override fun size(columns: Int, rows: Int) = ask { program.size(columns, rows) }
        override fun stop() = ask { program.stop() }
    }

    private companion object {
        const val BY_HAND = 500 * 1024
    }
}
