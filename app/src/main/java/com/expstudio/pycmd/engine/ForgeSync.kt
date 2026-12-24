package com.expstudio.pycmd.engine

import java.io.File
import java.io.InputStream
import java.security.MessageDigest

/**
 * Copies a project into the sandbox before a run, and what the program changed back afterwards.
 *
 * Forge starts a script in PyCmd's own folder in the sandbox, so the project's files go straight into that folder. Only
 * one project is there at a time: the files of the last one are taken out first. What was copied is remembered in
 * [ledger], so an unchanged file is not sent twice, and a file that changed on both sides is noticed instead of overwritten.
 *
 * Hidden files and folders are never copied. That is not tidiness: `.pycmd` in the workspace holds the user's AI keys.
 */
class ForgeSync(private val door: ForgeDoor, private val ledger: File, private val temp: File) {

    private data class Known(val size: Long, val modified: Long, val sha: String)

    data class Pushed(
        val copied: Int,
        /** Files that stayed behind because there were too many or they are too big. */
        val leftOut: Int,
        /** Files the safety checker refused, with its reasons. */
        val refused: List<Pair<String, List<String>>>,
        /** What was in the sandbox before the program started. */
        val before: Map<String, Long>,
    )

    /** A file that changed in the sandbox and in PyCmd. [theirs] is the sandbox's version, kept until [settle]. */
    data class Conflict(val path: String, val theirs: File, val size: Long, val sha: String)
    data class Pulled(val changed: List<String>, val conflicts: List<Conflict>, val tooBig: List<String>)
    enum class Choice { TAKE, KEEP, BOTH }

    private var project = ""
    private val known = LinkedHashMap<String, Known>()
    private var loaded = false

    /** [skip]: names Forge writes itself, such as main.py. */
    @Synchronized
    fun push(folder: File, skip: Set<String>, wholeWorkspace: Boolean = false): Pushed {
        load()
        val name = folder.canonicalPath
        if (project != name) {
            known.keys.forEach { path -> runCatching { door.remove(path) } }
            known.clear()
            project = name
            save()
        }
        val (files, leftOut) = collect(folder, if (wholeWorkspace) ROOT_FILES else MAX_FILES, if (wholeWorkspace) ROOT_BYTES else MAX_BYTES)
        // A file deleted in PyCmd must not live on in the sandbox, where a script could still import it.
        (known.keys - files.keys).forEach { path -> runCatching { door.remove(path) }; known.remove(path) }
        val there = HashMap(listing())
        val refused = ArrayList<Pair<String, List<String>>>()
        var copied = 0
        try {
            for ((path, file) in files) {
                if (path in skip) { known.remove(path); continue }
                val size = file.length()
                val modified = file.lastModified()
                val old = known[path]
                if (old != null && old.size == size && old.modified == modified && there[path] == size) continue
                try {
                    door.put(path, file)
                } catch (e: ForgeBlocked) {
                    known.remove(path)
                    refused += path to e.reasons
                    continue
                }
                known[path] = Known(size, modified, sha(file.inputStream()))
                there[path] = size
                copied++
            }
        } finally {
            save()
        }
        return Pushed(copied, leftOut, refused, there)
    }

    /**
     * Brings back edits made in the sandbox since the last run, in the Terminal for example. Without this the next copy
     * of the project would replace them. Gives back the project's folder with what was found, or null when there is none.
     */
    @Synchronized
    fun catchUp(): Pair<File, Pulled>? {
        load()
        val folder = File(project)
        if (project.isEmpty() || known.isEmpty() || !folder.isDirectory) return null
        // Files that PyCmd did not put there belong to the Terminal, so they count as old here and stay where they are.
        return folder to pull(folder, emptySet(), listing().filterKeys { it !in known })
    }

    /** Brings back what is new or different. Nothing that also changed in PyCmd is touched: that comes back as a [Conflict]. */
    @Synchronized
    fun pull(folder: File, skip: Set<String>, before: Map<String, Long>): Pulled {
        load()
        val changed = ArrayList<String>()
        val conflicts = ArrayList<Conflict>()
        val tooBig = ArrayList<String>()
        val now = listing().filterKeys { it !in skip }
        // A size that stayed the same says nothing, so those files are compared by content.
        val same = now.filter { (path, size) -> known[path]?.size == size }.keys.toList()
        val sums = sums(same)
        val root = folder.canonicalPath + File.separator
        for ((path, size) in now) {
            val old = known[path]
            if (old == null && before[path] == size) continue
            if (old != null && old.size == size && sums[path] == old.sha) continue
            val target = File(folder, path)
            if (!target.canonicalPath.startsWith(root)) continue
            if (size > MAX_BACK) { tooBig += path; continue }
            temp.mkdirs()
            val theirs = File.createTempFile("forge", null, temp)
            val sha = runCatching { door.get(path).use { from -> theirs.outputStream().use { from.copyTo(it) } }; sha(theirs.inputStream()) }
                .getOrElse { theirs.delete(); throw it }
            if (old != null && sha == old.sha) { theirs.delete(); continue }
            val mine = target.isFile
            if (mine && sha(target.inputStream()) == sha) {
                known[path] = Known(target.length(), target.lastModified(), sha)
                theirs.delete()
                continue
            }
            val untouched = old != null && target.length() == old.size && target.lastModified() == old.modified
            if (target.exists() && !untouched) {
                conflicts += Conflict(path, theirs, size, sha)
            } else {
                place(theirs, target)
                known[path] = Known(target.length(), target.lastModified(), sha)
                changed += path
            }
        }
        save()
        return Pulled(changed, conflicts, tooBig)
    }

    /** Does what the user chose. Gives back the path that was written, or null when PyCmd's file stays alone. */
    @Synchronized
    fun settle(folder: File, conflict: Conflict, choice: Choice): String? {
        val target = File(folder, conflict.path)
        return when (choice) {
            Choice.KEEP -> { conflict.theirs.delete(); null }
            Choice.TAKE -> {
                place(conflict.theirs, target)
                known[conflict.path] = Known(target.length(), target.lastModified(), conflict.sha)
                save()
                conflict.path
            }
            Choice.BOTH -> {
                val dot = target.name.lastIndexOf('.').let { if (it <= 0) target.name.length else it }
                val name = { n: Int -> target.name.substring(0, dot) + (if (n == 1) " (from Forge)" else " (from Forge $n)") + target.name.substring(dot) }
                val free = generateSequence(1) { it + 1 }.map { File(target.parentFile, name(it)) }.first { !it.exists() }
                place(conflict.theirs, free)
                free.relativeTo(folder).path
            }
        }
    }

    private fun place(from: File, to: File) {
        to.parentFile?.mkdirs()
        // Written beside its place and then moved, so a full disk cannot leave half a file.
        val part = File(to.parentFile, ".${to.name}.forge")
        try {
            from.copyTo(part, overwrite = true)
            if (!part.renameTo(to)) { part.copyTo(to, overwrite = true) }
        } finally {
            part.delete()
            from.delete()
        }
    }

    /** The project's files, the nearest first, up to the limits. */
    private fun collect(folder: File, maxFiles: Int, maxBytes: Long): Pair<Map<String, File>, Int> {
        val out = LinkedHashMap<String, File>()
        var bytes = 0L
        var left = 0
        val queue = ArrayDeque(listOf("" to folder))
        while (queue.isNotEmpty()) {
            val (prefix, directory) = queue.removeFirst()
            for (file in directory.listFiles().orEmpty().sortedBy { it.name }) {
                if (file.name.startsWith(".") || file.name.any { it < ' ' } || isLink(file)) continue
                val path = prefix + file.name
                if (file.isDirectory) {
                    if (file.name !in NOT_COPIED && path.count { it == '/' } < MAX_DEPTH) queue += "$path/" to file
                } else if (path.length > 480 || out.size >= maxFiles || bytes + file.length() > maxBytes) {
                    left++
                } else {
                    out[path] = file
                    bytes += file.length()
                }
            }
        }
        return out to left
    }

    private fun isLink(file: File) = runCatching {
        val parent = file.parentFile!!.canonicalFile
        File(parent, file.name).let { it.canonicalFile != it.absoluteFile }
    }.getOrDefault(true)

    /** Every file in the sandbox's folder with its size, without hidden ones (caches, installed packages). */
    private fun listing(): Map<String, Long> {
        val out = LinkedHashMap<String, Long>()
        val queue = ArrayDeque(listOf(""))
        while (queue.isNotEmpty() && out.size < 10_000) {
            val folder = queue.removeFirst()
            for (file in door.list(folder)) {
                if (file.name.startsWith(".") || file.name.any { it < ' ' }) continue
                val path = if (folder.isEmpty()) file.name else "$folder/${file.name}"
                if (!file.dir) out[path] = file.size
                else if (file.name !in NOT_COPIED && path.count { it == '/' } < MAX_DEPTH) queue += path
            }
        }
        return out
    }

    /** Checksums from inside the sandbox: one program for hundreds of files, instead of fetching each. */
    private fun sums(paths: List<String>): Map<String, String> {
        val out = HashMap<String, String>()
        for (part in paths.chunked(300)) {
            runCatching {
                val program = door.exec(listOf("sha256sum", "--") + part, network = false, seconds = 120, memoryMb = 256)
                program.input.close()
                val quiet = kotlin.concurrent.thread { runCatching { program.errors.use { it.readBytes() } } }
                val text = program.output.bufferedReader().use { it.readText() }
                quiet.join()
                program.end()
                text.lineSequence().filter { it.length > 66 && it[64] == ' ' }.forEach { out[it.substring(66)] = it.substring(0, 64) }
            }
        }
        // Not listed: read it instead, so a change is never missed.
        for (path in paths) if (path !in out) runCatching { out[path] = sha(door.get(path)) }
        return out
    }

    private fun load() {
        if (loaded) return
        loaded = true
        runCatching {
            val lines = ledger.readLines()
            project = lines.first()
            for (line in lines.drop(1)) line.split('\t', limit = 4).let { known[it[3]] = Known(it[0].toLong(), it[1].toLong(), it[2]) }
        }
    }

    private fun save() {
        ledger.parentFile?.mkdirs()
        ledger.writeText((listOf(project) + known.map { (path, k) -> "${k.size}\t${k.modified}\t${k.sha}\t$path" }).joinToString("\n"))
    }

    companion object {
        private const val MAX_FILES = 2000
        private const val MAX_BYTES = 64L shl 20
        /** A script that lies loose in the workspace does not need all of it. */
        private const val ROOT_FILES = 400
        private const val ROOT_BYTES = 16L shl 20
        private const val MAX_BACK = 256L shl 20
        private const val MAX_DEPTH = 8
        private val NOT_COPIED = setOf("node_modules", "__pycache__", "venv", "site-packages")

        private fun sha(from: InputStream): String {
            val digest = MessageDigest.getInstance("SHA-256")
            from.use { val b = ByteArray(65536); while (true) { val n = it.read(b); if (n < 0) break; digest.update(b, 0, n) } }
            return digest.digest().joinToString("") { "%02x".format(it) }
        }
    }
}
