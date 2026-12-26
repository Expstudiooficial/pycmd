package com.expstudio.pycmd.ui

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EditorTabsTest {
    private var count = 100L
    private fun tab(path: String?, text: String = "x", saved: String = text) =
        (++count).let { EditorState(path?.let(::File), text, saved, epoch = it, id = it, used = it) }

    private fun open(vararg tabs: EditorState) = tabs.fold(EditorTabs()) { all, one -> all.open(one) }
    private fun EditorTabs.names() = all.map { it.fileName }

    @Test fun `an untouched empty tab makes room, a written one stays`() {
        assertEquals(listOf("a.py"), open(tab("/w/a.py")).names())
        val written = open(tab(null, "hello", ""), tab("/w/a.py"))
        assertEquals(listOf("untitled.py", "a.py"), written.names())
        assertEquals("a.py", written.active.fileName)
    }

    @Test fun `a new tab stands next to the active one`() {
        val a = tab("/w/a.py")
        val tabs = open(a, tab("/w/b.py")).copy(activeId = a.id).open(tab("/w/c.py"))
        assertEquals(listOf("a.py", "c.py", "b.py"), tabs.names())
    }

    @Test fun `too many tabs close the longest unseen saved one, never unsaved text`() {
        val first = tab("/w/first.py", "new", "old")
        var tabs = open(first)
        repeat(EditorTabs.MAX + 3) { tabs = tabs.open(tab("/w/$it.py")) }
        assertEquals(EditorTabs.MAX, tabs.all.size)
        assertEquals("new", tabs.byId(first.id)?.content)
        assertNull(tabs.byFile(File("/w/0.py")))
        var dirty = EditorTabs()
        repeat(EditorTabs.MAX + 3) { dirty = dirty.open(tab("/w/$it.py", "new", "old")) }
        assertEquals(EditorTabs.MAX + 3, dirty.all.size)
    }

    @Test fun `closing goes to the neighbour, and the last leaves an empty one`() {
        val (a, b, c) = listOf(tab("/w/a.py"), tab("/w/b.py"), tab("/w/c.py"))
        val tabs = open(a, b, c)
        assertEquals(b.id, tabs.close(c.id, tab(null)).activeId)
        assertEquals(c.id, tabs.copy(activeId = b.id).close(b.id, tab(null)).activeId)
        assertEquals(c.id, tabs.close(a.id, tab(null)).activeId)
        val empty = tab(null, "")
        assertEquals(listOf(empty), open(a).close(a.id, empty).all)
        assertEquals(tabs, tabs.close(999, empty))
    }

    @Test fun `a late change for a closed tab changes nothing`() {
        val (a, b) = tab("/w/a.py") to tab("/w/b.py")
        val tabs = open(a, b).close(a.id, tab(null))
        assertEquals(tabs, tabs.put(a.copy(content = "late")))
        assertNull(tabs.byDoc(a.epoch))
    }

    @Test fun `renaming a file or its folder is followed, a look-alike is not`() {
        val tabs = open(tab("/w/game/a.py"), tab("/w/game2/b.py"))
        assertEquals(listOf("/w/fun/a.py", "/w/game2/b.py"), tabs.renamed(File("/w/game"), File("/w/fun")).all.map { it.file?.path })
        assertEquals("/w/game/z.py", tabs.renamed(File("/w/game/a.py"), File("/w/game/z.py")).all[0].file?.path)
    }

    @Test fun `deleting a folder closes what was saved and keeps what was not`() {
        val lost = tab("/w/game/b.py", "new", "old")
        val tabs = open(tab("/w/game/a.py"), lost, tab("/w/c.py")).deleted(File("/w/game"), tab(null, ""))
        assertEquals(listOf("untitled.py", "c.py"), tabs.names())
        assertEquals("new", tabs.byId(lost.id)?.content)
        assertTrue(tabs.byId(lost.id)!!.isDirty)
        assertEquals(listOf("untitled.py"), open(tab("/w/a.py")).deleted(File("/w/a.py"), tab(null, "")).names())
    }

    @Test fun `twins show their folder`() {
        val (a, b, c) = listOf(tab("/w/one/main.py"), tab("/w/two/main.py"), tab("/w/c.py"))
        val tabs = open(a, b, c)
        assertEquals(listOf("one/main.py", "two/main.py", "c.py"), tabs.all.map(tabs::label))
    }

    @Test fun `tabs come back after the app was closed`() {
        val draft = tab(null, "never \"saved\"\n<b>é😀", "")
        val half = tab("/w/half.py", "new", "old").copy(line = 7)
        val tabs = open(draft, half, tab("/w/gone.py"), tab("/w/a.py"), tab(null, "", "")).copy(activeId = half.id)
        val back = EditorTabs.fromJson(tabs.toJson(), { if (it.name == "a.py") "disk" else null }, { ++count })!!
        assertEquals(listOf("untitled.py", "half.py", "a.py"), back.names())
        assertEquals(listOf(draft.content, "new", "disk"), back.all.map { it.content })
        assertEquals(listOf(true, true, false), back.all.map { it.isDirty })
        assertEquals("half.py", back.active.fileName)
        assertEquals(7, back.active.goTo)
        assertEquals(3, back.all.map { it.epoch }.toSet().size)
    }

    @Test fun `a damaged or empty list is no list`() {
        for (json in listOf("", "{", "[]", "{}", "{\"tabs\":[]}", "{\"tabs\":[3,null]}", "{\"tabs\":[{\"line\":2}]}", EditorTabs().toJson())) {
            assertNull(json, EditorTabs.fromJson(json, { null }, { ++count }))
        }
    }
}
