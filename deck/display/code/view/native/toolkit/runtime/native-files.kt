// Android Storage Access Framework (SAF) document picker and lifecycle-aware
// activity-result broker shared by Android Views and Jetpack Compose, docked by
// ../files.term as `<global:native-files>`.
//
// Uses `Intent.ACTION_OPEN_DOCUMENT` and `Intent.ACTION_CREATE_DOCUMENT`
// (matching `ActivityResultContracts.OpenDocument` / `CreateDocument`) and
// returns opaque `content://` URI handles without forcing raw POSIX file paths.

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import java.io.InputStream
import kotlin.coroutines.Continuation
import kotlin.coroutines.resume
import kotlin.coroutines.suspendCoroutine

// Shared lifecycle-aware activity-result and permission owner across Android
// Views and Jetpack Compose. Survives Activity recreation by decoupling
// pending request continuations from transient Activity instances and
// suppressing duplicate recomposition replays via active request keys.
object nativeActivityBroker {
    private val lock = Any()
    private var nextCode = 7400
    private var ownerGeneration = 0
    private val pendingResults = kotlin.collections.mutableMapOf<Int, Continuation<Pair<Int, Intent?>>>()
    private val activeKeys = kotlin.collections.mutableSetOf<String>()

    fun attachOwner(): Int = kotlin.synchronized(lock) {
        ownerGeneration += 1
        ownerGeneration
    }

    fun currentGeneration(): Int = kotlin.synchronized(lock) { ownerGeneration }

    fun deliverActivityResult(requestCode: Int, resultCode: Int, data: Intent?): Boolean {
        val continuation = kotlin.synchronized(lock) { pendingResults.remove(requestCode) } ?: return false
        continuation.resume(Pair(resultCode, data))
        return true
    }

    fun cancelAllPending() {
        val pending = kotlin.synchronized(lock) {
            val copy = pendingResults.values.toList()
            pendingResults.clear()
            activeKeys.clear()
            copy
        }
        for (continuation in pending) {
            continuation.resume(Pair(Activity.RESULT_CANCELED, null))
        }
    }

    suspend fun launchForResult(dedupKey: String, intent: Intent): Pair<Int, Intent?>? {
        val activity = hostActivity() ?: return null
        val code: Int
        kotlin.synchronized(lock) {
            if (!activeKeys.add(dedupKey)) return Pair(Int.MIN_VALUE, null)
            nextCode += 1
            code = nextCode
        }
        return try {
            suspendCoroutine { continuation ->
                kotlin.synchronized(lock) { pendingResults[code] = continuation }
                try {
                    activity.startActivityForResult(intent, code)
                } catch (_: Throwable) {
                    val removed = kotlin.synchronized(lock) { pendingResults.remove(code) }
                    if (removed != null) {
                        removed.resume(Pair(Activity.RESULT_CANCELED, null))
                    }
                }
            }
        } finally {
            kotlin.synchronized(lock) { activeKeys.remove(dedupKey) }
        }
    }
}

object nativeFiles {
    private fun mimeTypesFor(kind: String): Array<String> = when (kind) {
        "audio" -> arrayOf("audio/*")
        "json" -> arrayOf("application/json", "text/json")
        "image" -> arrayOf("image/*")
        "pdf" -> arrayOf("application/pdf")
        else -> arrayOf("*/*")
    }

    // Open a user-selected document through Android Storage Access Framework
    // (`ACTION_OPEN_DOCUMENT`) returning an opaque `content://` `file-reference`
    // handle (`file content://...`), `cancelled`, `busy`, or `unavailable`.
    suspend fun pick(kind: String): String {
        val activity = hostActivity() ?: return "unavailable"
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            val mimes = mimeTypesFor(kind)
            type = if (mimes.size == 1) mimes[0] else "*/*"
            if (mimes.size > 1) {
                putExtra(Intent.EXTRA_MIME_TYPES, mimes)
            }
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        val outcome = nativeActivityBroker.launchForResult("saf-open:$kind", intent) ?: return "unavailable"
        if (outcome.first == Int.MIN_VALUE) return "busy"
        if (outcome.first != Activity.RESULT_OK) return "cancelled"
        val uri = outcome.second?.data ?: return "cancelled"
        kotlin.runCatching {
            val takeFlags = (outcome.second?.flags ?: 0) and Intent.FLAG_GRANT_READ_URI_PERMISSION
            if (takeFlags != 0) {
                activity.contentResolver.takePersistableUriPermission(uri, takeFlags)
            }
        }
        return "file $uri"
    }

    // Create a user-selected destination document through SAF
    // (`ACTION_CREATE_DOCUMENT`), returning `file content://...`, `cancelled`,
    // `busy`, or `unavailable`.
    suspend fun create(displayName: String, mediaType: String): String {
        val activity = hostActivity() ?: return "unavailable"
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = if (mediaType.isNotEmpty()) mediaType else "application/octet-stream"
            putExtra(Intent.EXTRA_TITLE, displayName)
            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        val outcome = nativeActivityBroker.launchForResult("saf-create:$displayName", intent) ?: return "unavailable"
        if (outcome.first == Int.MIN_VALUE) return "busy"
        if (outcome.first != Activity.RESULT_OK) return "cancelled"
        val uri = outcome.second?.data ?: return "cancelled"
        kotlin.runCatching {
            val takeFlags = (outcome.second?.flags ?: 0) and Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            if (takeFlags != 0) {
                activity.contentResolver.takePersistableUriPermission(uri, takeFlags)
            }
        }
        return "file $uri"
    }

    // Read display name, MIME type, and byte size for an opaque `content://`
    // URI through `ContentResolver.query` without extracting a filesystem path.
    fun queryMetadata(uriText: String): Triple<String, String, Long>? {
        val activity = hostActivity() ?: return null
        val uri = Uri.parse(uriText)
        val mime = activity.contentResolver.getType(uri) ?: "application/octet-stream"
        var displayName = uri.lastPathSegment ?: "document"
        var byteLength = 0L
        activity.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
                if (nameIndex >= 0 && !cursor.isNull(nameIndex)) {
                    displayName = cursor.getString(nameIndex)
                }
                if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) {
                    byteLength = cursor.getLong(sizeIndex)
                }
            }
        }
        return Triple(displayName, mime, byteLength)
    }

    // Open a streamed `InputStream` for an opaque `content://` URI.
    fun openInputStream(uriText: String): InputStream? {
        val activity = hostActivity() ?: return null
        return kotlin.runCatching { activity.contentResolver.openInputStream(Uri.parse(uriText)) }.getOrNull()
    }
}
