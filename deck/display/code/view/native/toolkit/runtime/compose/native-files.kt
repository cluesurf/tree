// Document picker under Compose Desktop JVM, docked by ../../files.term as
// `<global:native-files>` and selected ahead of Android's `native-files.kt`.
// Explicitly checks `GraphicsEnvironment.isHeadless()` so headless servers
// return `unavailable` honestly instead of hanging or failing with HeadlessException.

import java.awt.FileDialog
import java.awt.Frame
import java.awt.GraphicsEnvironment
import java.io.File
import java.io.FilenameFilter

object nativeFiles {
    private fun allowedExtensions(kind: String): Set<String> = when (kind) {
        "audio" -> setOf("wav", "mp3", "m4a", "aac", "flac", "ogg", "aif", "aiff")
        "json" -> setOf("json")
        "image" -> setOf("png", "jpg", "jpeg", "webp", "gif")
        "pdf" -> setOf("pdf")
        else -> emptySet()
    }

    suspend fun pick(kind: String): String {
        if (GraphicsEnvironment.isHeadless()) return "unavailable"
        return kotlin.runCatching {
            val dialog = FileDialog(null as Frame?, "Choose File", FileDialog.LOAD)
            val extensions = allowedExtensions(kind)
            if (extensions.isNotEmpty()) {
                dialog.filenameFilter = FilenameFilter { _, name ->
                    val ext = name.substringAfterLast('.', "").lowercase()
                    extensions.contains(ext)
                }
            }
            dialog.isVisible = true
            val directory = dialog.directory
            val file = dialog.file
            dialog.dispose()
            if (directory == null || file == null) {
                "cancelled"
            } else {
                "file ${File(directory, file).absolutePath}"
            }
        }.getOrDefault("unavailable")
    }
}
