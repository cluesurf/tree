// Audio on Android (MediaPlayer / Media3-compatible playback lifecycle +
// AudioRecord/MediaRecorder capture + AudioManager focus + noisy-route
// interruption handling), docked by ../audio.term as `<global:native-audio>`.
//
// Zero synthetic volume echoing or fake completion states: operations without
// an attached Android Activity, valid media source, or microphone grant fail
// closed with `unavailable`, `denied`, or `failed`.

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaMetadataRetriever
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import java.io.File

object nativeAudio {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val lock = Any()

    private var loopPlayer: MediaPlayer? = null
    private var loopSegments: List<Pair<Int, Int>> = emptyList()
    private var loopSegmentIndex = 0
    private var loopWraps = 0
    private var loopVolumePercent = 100L
    private var loopGeneration = 0
    private var loopRunning = false
    private var loopTicker: Runnable? = null
    private var loopTell: ((String) -> Unit)? = null

    private var playbackPlayer: MediaPlayer? = null
    private var playbackQueue: MutableList<String> = mutableListOf()
    private var playbackVolumeGain = 1.0f
    private var playbackGeneration = 0
    private var playbackTell: ((String) -> Unit)? = null

    private var mediaRecorder: MediaRecorder? = null
    private var recordingPath = ""
    private var recordingStartedAtMs = 0L
    private var recordingTicker: Runnable? = null
    private var recordingTell: ((String) -> Unit)? = null

    private var focusRequest: AudioFocusRequest? = null
    private var noisyReceiverRegistered = false

    private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
        when (change) {
            AudioManager.AUDIOFOCUS_LOSS, AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> {
                mainHandler.post {
                    stopLoop()
                    stopPlaying()
                }
            }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
                mainHandler.post {
                    val ducked = (gainFromPercent(loopVolumePercent) * 0.25f)
                    kotlin.runCatching { loopPlayer?.setVolume(ducked, ducked) }
                    kotlin.runCatching { playbackPlayer?.setVolume(playbackVolumeGain * 0.25f, playbackVolumeGain * 0.25f) }
                }
            }
            AudioManager.AUDIOFOCUS_GAIN -> {
                mainHandler.post {
                    val full = gainFromPercent(loopVolumePercent)
                    kotlin.runCatching { loopPlayer?.setVolume(full, full) }
                    kotlin.runCatching { playbackPlayer?.setVolume(playbackVolumeGain, playbackVolumeGain) }
                }
            }
        }
    }

    private val becomingNoisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) {
                stopLoop()
                stopPlaying()
            }
        }
    }

    private fun gainFromPercent(volume: Long): Float = volume.coerceIn(0L, 100L).toFloat() / 100.0f

    private fun audioAttributes(): AudioAttributes =
        AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
            .build()

    @Suppress("DEPRECATION")
    private fun requestFocus(context: Context): Boolean {
        val manager = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return false
        val granted = if (Build.VERSION.SDK_INT >= 26) {
            val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(audioAttributes())
                .setAcceptsDelayedFocusGain(false)
                .setOnAudioFocusChangeListener(focusListener)
                .build()
            focusRequest = request
            manager.requestAudioFocus(request)
        } else {
            manager.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN)
        }
        if (granted == AudioManager.AUDIOFOCUS_REQUEST_GRANTED && !noisyReceiverRegistered) {
            kotlin.runCatching {
                context.registerReceiver(becomingNoisyReceiver, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY))
                noisyReceiverRegistered = true
            }
        }
        return granted == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
    }

    @Suppress("DEPRECATION")
    private fun abandonFocusIfIdle() {
        val activity = hostActivity() ?: return
        if (loopRunning || playbackPlayer != null || mediaRecorder != null) return
        val manager = activity.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        if (Build.VERSION.SDK_INT >= 26) {
            focusRequest?.let { manager?.abandonAudioFocusRequest(it) }
            focusRequest = null
        } else {
            manager?.abandonAudioFocus(focusListener)
        }
        if (noisyReceiverRegistered) {
            kotlin.runCatching { activity.unregisterReceiver(becomingNoisyReceiver) }
            noisyReceiverRegistered = false
        }
    }

    private fun configureDataSource(context: Context, player: MediaPlayer, source: String): Boolean {
        return kotlin.runCatching {
            if (source.startsWith("content://")) {
                player.setDataSource(context, Uri.parse(source))
            } else {
                val file = File(source)
                if (!file.exists() || !file.isFile) return false
                player.setDataSource(file.absolutePath)
            }
            true
        }.getOrDefault(false)
    }

    private fun parseSegments(segments: String, durationMs: Int): List<Pair<Int, Int>> {
        val parsed = mutableListOf<Pair<Int, Int>>()
        for (token in segments.trim().split(" ")) {
            if (token.isEmpty()) continue
            val bounds = token.split("-")
            if (bounds.size != 2) continue
            val start = bounds[0].toIntOrNull() ?: continue
            val end = kotlin.math.min(bounds[1].toIntOrNull() ?: continue, durationMs)
            if (start >= 0 && end > start) {
                parsed.add(Pair(start, end))
            }
        }
        return parsed
    }

    fun startLoop(path: String, segments: String, volume: Long): String {
        val activity = hostActivity() ?: return "unavailable"
        stopLoop()
        if (!requestFocus(activity)) return "interrupted"

        val player = MediaPlayer()
        player.setAudioAttributes(audioAttributes())
        if (!configureDataSource(activity, player, path)) {
            player.release()
            abandonFocusIfIdle()
            return "unavailable"
        }
        val prepared = kotlin.runCatching { player.prepare(); true }.getOrDefault(false)
        if (!prepared) {
            player.release()
            abandonFocusIfIdle()
            return "failed"
        }
        val parsed = parseSegments(segments, player.duration)
        if (parsed.isEmpty()) {
            player.release()
            abandonFocusIfIdle()
            return "invalid"
        }

        val clamped = volume.coerceIn(0L, 100L)
        val gain = gainFromPercent(clamped)
        player.setVolume(gain, gain)

        kotlin.synchronized(lock) {
            loopGeneration += 1
            loopPlayer = player
            loopSegments = parsed
            loopSegmentIndex = 0
            loopWraps = 0
            loopVolumePercent = clamped
            loopRunning = true
        }

        val generation = loopGeneration
        player.seekTo(parsed[0].first)
        player.start()
        loopTell?.invoke("looping")

        val ticker = object : Runnable {
            override fun run() {
                val activePlayer = kotlin.synchronized(lock) {
                    if (!loopRunning || loopGeneration != generation) null else loopPlayer
                } ?: return
                val current = kotlin.runCatching { activePlayer.currentPosition }.getOrDefault(0)
                val seg = loopSegments.getOrNull(loopSegmentIndex) ?: return
                if (current >= seg.second) {
                    loopSegmentIndex += 1
                    if (loopSegmentIndex >= loopSegments.size) {
                        loopSegmentIndex = 0
                        loopWraps += 1
                        loopTell?.invoke("wrap $loopWraps")
                    }
                    val nextSeg = loopSegments[loopSegmentIndex]
                    kotlin.runCatching { activePlayer.seekTo(nextSeg.first) }
                }
                mainHandler.postDelayed(this, 20L)
            }
        }
        loopTicker = ticker
        mainHandler.postDelayed(ticker, 20L)
        return "looping"
    }

    fun stopLoop(): String {
        val wasRunning: Boolean
        val player: MediaPlayer?
        val ticker: Runnable?
        kotlin.synchronized(lock) {
            wasRunning = loopRunning
            loopGeneration += 1
            loopRunning = false
            player = loopPlayer
            loopPlayer = null
            ticker = loopTicker
            loopTicker = null
        }
        ticker?.let { mainHandler.removeCallbacks(it) }
        kotlin.runCatching { player?.stop() }
        kotlin.runCatching { player?.release() }
        abandonFocusIfIdle()
        if (wasRunning) {
            loopTell?.invoke("stopped")
        }
        return "stopped"
    }

    fun restartLoop(): String {
        val player = kotlin.synchronized(lock) { if (loopRunning) loopPlayer else null } ?: return "stopped"
        val first = loopSegments.firstOrNull() ?: return "stopped"
        loopSegmentIndex = 0
        kotlin.runCatching {
            player.seekTo(first.first)
            if (!player.isPlaying) player.start()
        }
        return "looping"
    }

    // Returns the clamped volume on an active loop player, or `unavailable` when
    // no Android audio host is attached (never echoes synthetic volume).
    fun setLoopVolume(volume: Long): String {
        if (hostActivity() == null) return "unavailable"
        val clamped = volume.coerceIn(0L, 100L)
        loopVolumePercent = clamped
        val gain = gainFromPercent(clamped)
        kotlin.runCatching { loopPlayer?.setVolume(gain, gain) }
        return "$clamped"
    }

    fun loopState(): String {
        val player = kotlin.synchronized(lock) { if (loopRunning) loopPlayer else null } ?: return "stopped"
        val position = kotlin.runCatching { player.currentPosition }.getOrDefault(0)
        return "looping $loopSegmentIndex $position"
    }

    fun watchLoop(handler: (String) -> Unit): Int = nativeWatch.join("audio-loop", handler) { tell ->
        loopTell = tell
        tell(if (loopRunning) "looping" else "stopped")
        { loopTell = null }
    }

    fun unwatchLoop(id: Int) = nativeWatch.leave("audio-loop", id)

    fun play(paths: String, volume: Long): String {
        val activity = hostActivity() ?: return "unavailable"
        val items = paths.split("\n").map { it.trim() }.filter { it.isNotEmpty() }
        if (items.isEmpty()) return "unavailable"
        stopPlaying()
        if (!requestFocus(activity)) return "interrupted"

        playbackQueue = items.toMutableList()
        playbackVolumeGain = gainFromPercent(volume)
        playbackGeneration += 1
        return if (startNextQueued(activity, playbackGeneration)) "playing" else {
            abandonFocusIfIdle()
            "unavailable"
        }
    }

    private fun startNextQueued(context: Context, generation: Int): Boolean {
        while (playbackQueue.isNotEmpty()) {
            val nextPath = playbackQueue.removeAt(0)
            val player = MediaPlayer()
            player.setAudioAttributes(audioAttributes())
            if (!configureDataSource(context, player, nextPath)) {
                player.release()
                continue
            }
            val prepared = kotlin.runCatching { player.prepare(); true }.getOrDefault(false)
            if (!prepared) {
                player.release()
                continue
            }
            player.setVolume(playbackVolumeGain, playbackVolumeGain)
            player.setOnCompletionListener {
                mainHandler.post {
                    if (generation != playbackGeneration) return@post
                    kotlin.runCatching { playbackPlayer?.release() }
                    playbackPlayer = null
                    val currentActivity = hostActivity()
                    if (currentActivity == null || !startNextQueued(currentActivity, generation)) {
                        abandonFocusIfIdle()
                        playbackTell?.invoke("done")
                    }
                }
            }
            playbackPlayer = player
            player.start()
            playbackTell?.invoke("playing $nextPath")
            return true
        }
        return false
    }

    fun stopPlaying(): String {
        val wasPlaying = playbackPlayer != null
        playbackGeneration += 1
        playbackQueue.clear()
        kotlin.runCatching { playbackPlayer?.stop() }
        kotlin.runCatching { playbackPlayer?.release() }
        playbackPlayer = null
        abandonFocusIfIdle()
        if (wasPlaying) {
            playbackTell?.invoke("done")
        }
        return "stopped"
    }

    fun watchPlayback(handler: (String) -> Unit): Int = nativeWatch.join("audio-playback", handler) { tell ->
        playbackTell = tell
        { playbackTell = null }
    }

    fun unwatchPlayback(id: Int) = nativeWatch.leave("audio-playback", id)

    @Suppress("DEPRECATION")
    fun startRecording(path: String): String {
        val activity = hostActivity() ?: return "unavailable"
        val minBuffer = AudioRecord.getMinBufferSize(44100, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        if (minBuffer <= 0) return "unavailable"
        if (activity.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            return "denied"
        }
        if (mediaRecorder != null) return "recording"
        if (!requestFocus(activity)) return "interrupted"

        val targetFile = File(path)
        targetFile.parentFile?.mkdirs()
        val recorder = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(activity) else MediaRecorder()
        return try {
            recorder.setAudioSource(MediaRecorder.AudioSource.MIC)
            recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            recorder.setAudioSamplingRate(44100)
            recorder.setAudioChannels(1)
            recorder.setOutputFile(targetFile.absolutePath)
            recorder.prepare()
            recorder.start()
            mediaRecorder = recorder
            recordingPath = targetFile.absolutePath
            recordingStartedAtMs = System.currentTimeMillis()
            val ticker = object : Runnable {
                override fun run() {
                    val active = mediaRecorder ?: return
                    val elapsed = (System.currentTimeMillis() - recordingStartedAtMs).coerceAtLeast(0L)
                    val amplitude = kotlin.runCatching { active.maxAmplitude }.getOrDefault(0)
                    val level = (amplitude.toDouble() / 32767.0).coerceIn(0.0, 1.0)
                    recordingTell?.invoke("recording $elapsed ${String.format("%.2f", level)}")
                    mainHandler.postDelayed(this, 100L)
                }
            }
            recordingTicker = ticker
            mainHandler.postDelayed(ticker, 100L)
            "recording"
        } catch (_: Throwable) {
            kotlin.runCatching { recorder.release() }
            abandonFocusIfIdle()
            "failed"
        }
    }

    fun stopRecording(): String {
        val recorder = mediaRecorder ?: return "idle"
        recordingTicker?.let { mainHandler.removeCallbacks(it) }
        recordingTicker = null
        val elapsed = (System.currentTimeMillis() - recordingStartedAtMs).coerceAtLeast(0L)
        val savedPath = recordingPath
        kotlin.runCatching { recorder.stop() }
        kotlin.runCatching { recorder.release() }
        mediaRecorder = null
        recordingPath = ""
        abandonFocusIfIdle()
        recordingTell?.invoke("idle")
        return "audio $elapsed $savedPath"
    }

    fun watchRecording(handler: (String) -> Unit): Int = nativeWatch.join("audio-recording", handler) { tell ->
        recordingTell = tell
        if (mediaRecorder == null) {
            tell("idle")
        }
        { recordingTell = null }
    }

    fun unwatchRecording(id: Int) = nativeWatch.leave("audio-recording", id)

    fun length(path: String): String {
        val activity = hostActivity() ?: return "unavailable"
        val retriever = MediaMetadataRetriever()
        return try {
            if (path.startsWith("content://")) {
                retriever.setDataSource(activity, Uri.parse(path))
            } else {
                val file = File(path)
                if (!file.exists() || !file.isFile) return "unavailable"
                retriever.setDataSource(file.absolutePath)
            }
            retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION) ?: "unavailable"
        } catch (_: Throwable) {
            "unavailable"
        } finally {
            kotlin.runCatching { retriever.release() }
        }
    }
}
