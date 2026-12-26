package com.expstudio.pycmd.util

import java.io.File
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.Charset
import java.nio.charset.CodingErrorAction

/**
 * Reads and writes text files without changing what the user did not touch.
 *
 * A file that is not UTF-8 used to be read with every odd byte turned into U+FFFD, and saving it wrote that over the
 * original. Now such a file is read as what it most likely is and written back the same way. Line endings are kept
 * too: the editor works with "\n" only, a Windows file stays a Windows file.
 */
object TextFile {
    private val OLD: Charset = Charset.forName("windows-1252")

    private fun strict(bytes: ByteArray, charset: Charset): String? = try {
        charset.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
            .decode(ByteBuffer.wrap(bytes)).toString()
    } catch (_: CharacterCodingException) {
        null
    }

    fun decode(bytes: ByteArray): Pair<String, Charset> {
        strict(bytes, Charsets.UTF_8)?.let { return it to Charsets.UTF_8 }
        // Only when every byte survives the way back: a few have no letter in windows-1252.
        strict(bytes, OLD)?.takeIf { it.toByteArray(OLD).contentEquals(bytes) }?.let { return it to OLD }
        return String(bytes, Charsets.ISO_8859_1) to Charsets.ISO_8859_1
    }

    fun read(file: File): String = decode(file.readBytes()).first

    fun write(file: File, content: String) {
        val old = if (file.isFile) file.readBytes() else ByteArray(0)
        val (before, charset) = decode(old)
        val windows = before.split("\r\n").size - 1
        val others = before.count { it == '\n' } - windows
        val text = content.replace("\r\n", "\n").let { if (windows > 0 && windows >= others) it.replace("\n", "\r\n") else it }
        val bytes = if (charset.newEncoder().canEncode(text)) text.toByteArray(charset) else text.toByteArray()
        file.parentFile?.mkdirs()
        // Beside it first, then over it: a full disk or a killed app leaves the old file, not half of the new one.
        val part = File(file.parentFile, ".${file.name}.saving")
        try {
            part.writeBytes(bytes)
            if (!part.renameTo(file)) file.writeBytes(bytes)
        } finally {
            part.delete()
        }
    }
}
