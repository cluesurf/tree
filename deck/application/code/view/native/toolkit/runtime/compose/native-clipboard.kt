// The clipboard under Compose on the desktop (device-layer-0005), docked by ../../clipboard.term as
// `<global:native-clipboard>` and found ahead of ../native-clipboard.kt (Android's) because the prelude tries
// `runtime/<env>/` first. Uses the AWT system clipboard on macOS, Linux, and Windows while exposing an explicit
// headless profile so headless servers distinguish `unavailable` from an empty desktop clipboard (`value:`).

import java.awt.GraphicsEnvironment
import java.awt.Toolkit
import java.awt.datatransfer.DataFlavor
import java.awt.datatransfer.StringSelection

object nativeClipboard {
    fun isHeadless(): Boolean = GraphicsEnvironment.isHeadless()

    // Explicit desktop runtime profile: `headless` when no display server is attached, else `desktop-gui`.
    fun profile(): String = if (isHeadless()) "headless" else "desktop-gui"

    private fun clipboard(): java.awt.datatransfer.Clipboard? =
        if (isHeadless()) null else kotlin.runCatching { Toolkit.getDefaultToolkit().systemClipboard }.getOrNull()

    // Tagged clipboard read distinguishing headless unavailability (`unavailable`),
    // permission/ownership denial (`denied`), empty clipboard (`value:`), and
    // non-empty text (`value:<payload>`).
    fun readTagged(): String {
        val board = clipboard() ?: return "unavailable"
        return try {
            if (!board.isDataFlavorAvailable(DataFlavor.stringFlavor)) {
                "value:"
            } else {
                val payload = board.getData(DataFlavor.stringFlavor) as? String ?: ""
                "value:$payload"
            }
        } catch (_: SecurityException) {
            "denied"
        } catch (_: IllegalStateException) {
            "denied"
        } catch (_: Throwable) {
            "unavailable"
        }
    }

    // Legacy plain-text read preserved for existing callers: empty text when clipboard holds no text or is headless.
    fun read(): String {
        val tagged = readTagged()
        return if (tagged.startsWith("value:")) tagged.substring(6) else ""
    }

    // `written`, `denied` when another app holds the clipboard open, or `unavailable` with no display
    fun write(text: String): String {
        val board = clipboard() ?: return "unavailable"
        return kotlin.runCatching { board.setContents(StringSelection(text), null) }.fold({ "written" }, { "denied" })
    }
}
