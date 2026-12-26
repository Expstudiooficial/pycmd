package com.expstudio.pycmd.util

import java.io.File
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class TextFileTest {
    @get:Rule val temp = TemporaryFolder()
    private val old = charset("windows-1252")
    private fun file(bytes: ByteArray): File = temp.newFile().apply { writeBytes(bytes) }

    @Test fun `an old file that is not UTF-8 survives an edit`() {
        val f = file("café naïve\r\nend\r\n".toByteArray(old))
        val text = TextFile.read(f)
        assertEquals("café naïve\r\nend\r\n", text)
        TextFile.write(f, text.replace("\r\n", "\n") + "more\n")
        assertArrayEquals("café naïve\r\nend\r\nmore\r\n".toByteArray(old), f.readBytes())
    }

    @Test fun `every byte comes back`() {
        val all = (1..255).filter { it != 10 && it != 13 }.map { it.toByte() }.toByteArray()
        val f = file(all)
        TextFile.write(f, TextFile.read(f))
        assertArrayEquals(all, f.readBytes())
    }

    @Test fun `a letter the old encoding lacks makes it UTF-8, not a question mark`() {
        val f = file("café".toByteArray(old))
        TextFile.write(f, TextFile.read(f) + " 🐍")
        assertEquals("café 🐍", f.readText())
    }

    @Test fun `new and UTF-8 files stay as before`() {
        val f = File(temp.root, "sub/new.py")
        TextFile.write(f, "print('žltý')\n")
        assertEquals("print('žltý')\n", f.readText())
        TextFile.write(f, "a\nb")
        assertEquals("a\nb", f.readText())
        assertEquals(listOf("new.py"), f.parentFile!!.list()!!.toList())
    }
}
