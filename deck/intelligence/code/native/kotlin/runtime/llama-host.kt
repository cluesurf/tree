// Thin Kotlin runtime primitives for `@tree/intelligence` llama.cpp native bridge.
// Bound via `bind llama-host, name 'global:llama-host'` in
// `../../../language-model/native/llama.term`.
object llamaHost {
    fun probeBinary(binaryName: String): String {
        val directories = listOf("/opt/homebrew/bin", "/usr/local/bin", "/usr/bin")
        for (directory in directories) {
            val file = java.io.File(directory, binaryName)
            if (file.exists() && file.canExecute()) {
                return file.absolutePath
            }
        }
        return ""
    }

    fun probeLibrary(): String {
        val directories = listOf("/opt/homebrew/lib", "/usr/local/lib", "/usr/lib")
        val names = listOf("libllama.dylib", "libllama.so")
        for (directory in directories) {
            for (name in names) {
                val file = java.io.File(directory, name)
                if (file.exists()) {
                    return file.absolutePath
                }
            }
        }
        return ""
    }

    fun accelerationLabel(): String {
        return "jvm-cpu"
    }

    fun fileBytes(targetPath: String): Long {
        val file = java.io.File(targetPath)
        return if (file.exists()) file.length() else 0L
    }

    fun spawnQuantize(binaryPath: String, arguments: MutableList<String>): String {
        return "-1|kotlin target requires direct libllama JNI linkage for quantization"
    }
}
