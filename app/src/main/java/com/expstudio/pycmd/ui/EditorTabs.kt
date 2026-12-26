package com.expstudio.pycmd.ui

import java.io.File
import org.json.JSONArray
import org.json.JSONObject

/** One open document. */
data class EditorState(
    val file: File? = null,
    val content: String = "",
    val savedContent: String = "",
    val line: Int = 1,
    val column: Int = 1,
    /**
     * Bumped whenever a different document is loaded. The editor WebView keys
     * off this to know when to replace its buffer - the file path alone cannot
     * tell "new untitled" from "still untitled". The page sends it back with every change, so that late letters
     * reach the document they were typed in and no other.
     */
    val epoch: Long = 0,
    /** Where to put the cursor once the text is in, or 0. */
    val goTo: Int = 0,
    /** Changes when the cursor has to go to [goTo] in a document that is already on the screen. */
    val jump: Long = 0,
    /** Which tab this is: stays the same however often the text is replaced. */
    val id: Long = 0,
    /** When it was last looked at, as a counter. */
    val used: Long = 0,
) {
    val fileName: String get() = file?.name ?: "untitled.py"
    val isDirty: Boolean get() = content != savedContent
}

/** Everything that is open in the editor, and which of it is on the screen. There is always at least one. */
data class EditorTabs(val all: List<EditorState> = listOf(EditorState()), val activeId: Long = 0) {
    val active: EditorState get() = byId(activeId) ?: all.first()

    fun byId(id: Long) = all.firstOrNull { it.id == id }
    fun byDoc(epoch: Long) = all.firstOrNull { it.epoch == epoch }
    fun byFile(file: File) = all.firstOrNull { it.file?.absolutePath == file.absolutePath }

    /** Puts a newer version of a tab in its place. One that was closed meanwhile stays closed. */
    fun put(state: EditorState) = copy(all = all.map { if (it.id == state.id) state else it })

    /** A new tab next to the active one, in front. An untouched empty one is replaced, and only saved ones are ever closed for room. */
    fun open(state: EditorState): EditorTabs {
        val here = active
        val replace = here.file == null && !here.isDirty
        val list = all.flatMap { if (it.id != here.id) listOf(it) else if (replace) listOf(state) else listOf(it, state) }
        val spare = (list.size - MAX).coerceAtLeast(0)
        val gone = list.filter { it.id != state.id && !it.isDirty }.sortedBy { it.used }.take(spare).map { it.id }.toSet()
        return EditorTabs(list.filter { it.id !in gone }, state.id)
    }

    /** Without that tab. [empty] is what is left when it was the last one. */
    fun close(id: Long, empty: EditorState): EditorTabs {
        val at = all.indexOfFirst { it.id == id }
        if (at < 0) return this
        val rest = all.filter { it.id != id }
        if (rest.isEmpty()) return EditorTabs(listOf(empty), empty.id)
        return EditorTabs(rest, if (id == active.id) rest[at.coerceAtMost(rest.size - 1)].id else activeId)
    }

    /** A file or a folder has a new name: what is open from it follows. */
    fun renamed(from: File, to: File) = copy(all = all.map { tab ->
        val inside = tab.file?.let { within(from, it) } ?: return@map tab
        tab.copy(file = if (inside.isEmpty()) to else File(to, inside))
    })

    /** A file or a folder was deleted: its tabs close. Text that was never saved stays, as a new file. */
    fun deleted(what: File, empty: EditorState): EditorTabs {
        val (hit, _) = all.partition { tab -> tab.file?.let { within(what, it) } != null }
        return hit.fold(this) { tabs, tab ->
            if (tab.isDirty) tabs.put(tab.copy(file = null, savedContent = "")) else tabs.close(tab.id, empty)
        }
    }

    /** The name on a tab, with its folder in front when two have the same name. */
    fun label(tab: EditorState): String {
        val twins = all.count { it.fileName == tab.fileName } > 1
        val folder = tab.file?.parentFile?.name
        return if (twins && folder != null) "$folder/${tab.fileName}" else tab.fileName
    }

    /** What has to survive the app being closed: which files, and every text that is not saved. */
    fun toJson(): String = JSONObject().put("tabs", JSONArray().also { list ->
        all.forEach { tab ->
            val one = JSONObject().put("line", tab.line)
            if (tab.id == active.id) one.put("active", true)
            tab.file?.let { one.put("path", it.absolutePath) }
            if (tab.isDirty) one.put("text", tab.content).put("saved", tab.savedContent)
            if (tab.isDirty || tab.file != null) list.put(one)
        }
    }).toString()

    companion object {
        const val MAX = 12

        /** What is below [top], or null when [file] is not in there; "" is [top] itself. */
        private fun within(top: File, file: File): String? {
            val a = top.absolutePath
            val b = file.absolutePath
            return if (a == b) "" else if (b.startsWith("$a/")) b.substring(a.length + 1) else null
        }

        /**
         * The tabs [toJson] wrote. [read] gives a file's text or null, [next] a fresh number.
         * A saved file that is gone is left out; text that was not saved always comes back.
         */
        fun fromJson(json: String, read: (File) -> String?, next: () -> Long): EditorTabs? {
            val top = runCatching { JSONObject(json) }.getOrNull() ?: return null
            val list = top.optJSONArray("tabs") ?: return null
            var active: Long? = null
            val tabs = (0 until list.length()).mapNotNull { at ->
                val one = list.optJSONObject(at) ?: return@mapNotNull null
                val file = one.optString("path").takeIf { it.isNotEmpty() }?.let(::File)
                val line = one.optInt("line", 1)
                val number = next()
                val state = EditorState(file = file, line = line, goTo = line, id = number, epoch = number, used = number)
                val tab = if (one.has("text")) {
                    state.copy(content = one.optString("text"), savedContent = one.optString("saved"))
                } else {
                    val text = file?.let(read) ?: return@mapNotNull null
                    state.copy(content = text, savedContent = text)
                }
                if (one.optBoolean("active")) active = number
                tab
            }
            return if (tabs.isEmpty()) null else EditorTabs(tabs, active ?: tabs.last().id)
        }
    }
}
