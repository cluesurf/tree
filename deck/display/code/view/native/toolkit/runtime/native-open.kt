// Handing addresses, text, and files to the platform on Android
// (device-layer-0008), docked by ../open.term as `<global:native-open>`, for
// both Android Views and Jetpack Compose hosts.
//
// Addresses launch `ACTION_VIEW`; text shares via `ACTION_SEND`; files are
// offered strictly as `content://` URIs backed by Android `FileProvider` with
// `FLAG_GRANT_READ_URI_PERMISSION` and `ClipData.newRawUri` so raw `file://`
// URIs never trigger `FileUriExposedException`.

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import java.io.File

object nativeOpen {
    // opened, or unavailable when nothing handles the address (or it is not one)
    suspend fun address(address: String): String {
        val activity = hostActivity() ?: return "unavailable"
        val uri = Uri.parse(address)
        if (uri.scheme.isNullOrEmpty()) return "unavailable"
        return try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, uri))
            "opened"
        } catch (_: ActivityNotFoundException) {
            "unavailable"
        }
    }

    // shown: the chooser is up, and the person decides
    suspend fun share(text: String): String {
        val activity = hostActivity() ?: return "unavailable"
        val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
        return try {
            activity.startActivity(Intent.createChooser(send, null))
            "shown"
        } catch (_: ActivityNotFoundException) {
            "unavailable"
        }
    }

    // Resolve an opaque `content://` URI for `path`: passes existing
    // `content://` handles straight through and resolves local files via
    // `androidx.core.content.FileProvider.getUriForFile(...)` using the app's
    // `${packageName}.fileprovider` authority. Never falls back to raw `file://`.
    private fun resolveShareUri(context: Context, path: String): Uri? {
        if (path.startsWith("content://")) {
            return Uri.parse(path)
        }
        val file = File(path)
        if (!file.exists() || !file.isFile) return null
        val authority = "${context.packageName}.fileprovider"
        return kotlin.runCatching {
            val providerClass = Class.forName("androidx.core.content.FileProvider")
            val method = providerClass.getMethod("getUriForFile", Context::class.java, String::class.java, File::class.java)
            method.invoke(null, context, authority, file) as? Uri
        }.getOrNull()
    }

    // Share a file via `FileProvider` with scoped temporary URI read permission
    // (`FLAG_GRANT_READ_URI_PERMISSION`). Returns `shown` when the system share
    // sheet opens, or `unavailable` when the file or FileProvider grant is
    // absent.
    suspend fun shareFile(path: String): String {
        val activity = hostActivity() ?: return "unavailable"
        if (path.startsWith("file://")) return "unavailable"
        val contentUri = resolveShareUri(activity, path) ?: return "unavailable"
        val mimeType = activity.contentResolver.getType(contentUri) ?: "application/octet-stream"
        val send = Intent(Intent.ACTION_SEND).apply {
            type = mimeType
            putExtra(Intent.EXTRA_STREAM, contentUri)
            clipData = ClipData.newRawUri("shared-file", contentUri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val chooser = Intent.createChooser(send, null).apply {
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        return try {
            activity.startActivity(chooser)
            "shown"
        } catch (_: ActivityNotFoundException) {
            "unavailable"
        } catch (_: SecurityException) {
            "denied"
        }
    }

    // Canonical AndroidManifest `<provider>` declaration matching `resolveShareUri`.
    fun fileProviderManifestXml(applicationId: String): String =
        """<provider android:name="androidx.core.content.FileProvider" android:authorities="$applicationId.fileprovider" android:exported="false" android:grantUriPermissions="true"><meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/term_file_provider_paths" /></provider>"""
}
