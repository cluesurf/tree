// Audio under Compose Desktop JVM, docked by ../../audio.term as
// `<global:native-audio>`. Fails closed honestly without echoing synthetic
// volume or fake playback progress on headless/unsupported JVM audio hosts.

object nativeAudio {
    fun startLoop(path: String, segments: String, volume: Long): String = "unavailable"

    fun stopLoop(): String = "stopped"

    fun restartLoop(): String = "stopped"

    fun setLoopVolume(volume: Long): String = "unavailable"

    fun loopState(): String = "stopped"

    fun watchLoop(handler: (String) -> Unit): Int = nativeWatch.join("audio-loop", handler) { tell ->
        tell("stopped")
        {}
    }

    fun unwatchLoop(id: Int) = nativeWatch.leave("audio-loop", id)

    fun play(paths: String, volume: Long): String = "unavailable"

    fun stopPlaying(): String = "stopped"

    fun watchPlayback(handler: (String) -> Unit): Int = nativeWatch.join("audio-playback", handler) { tell ->
        tell("done")
        {}
    }

    fun unwatchPlayback(id: Int) = nativeWatch.leave("audio-playback", id)

    fun startRecording(path: String): String = "unavailable"

    fun stopRecording(): String = "idle"

    fun watchRecording(handler: (String) -> Unit): Int = nativeWatch.join("audio-recording", handler) { tell ->
        tell("idle")
        {}
    }

    fun unwatchRecording(id: Int) = nativeWatch.leave("audio-recording", id)

    fun length(path: String): String = "unavailable"
}
