// Network under Compose on the desktop (device-layer-0010), docked by ../../network.term as
// `<global:native-network>` and found ahead of ../native-network.kt (Android's).
//
// Delivers an immediate initial reading followed by bounded background polling
// (default 2000 ms, clamped to [500, 60000] ms) with strict duplicate
// suppression so callbacks fire only on actual interface transitions, and
// clean daemon-thread cancellation when the last watcher leaves.

import java.net.NetworkInterface
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

object nativeNetwork {
    private const val DEFAULT_POLL_INTERVAL_MS = 2000L
    private const val MIN_POLL_INTERVAL_MS = 500L
    private const val MAX_POLL_INTERVAL_MS = 60000L

    // `<online|offline> <kind>`
    suspend fun read(): String = interfacesUp()

    fun watch(handler: (String) -> Unit): Int = watchWithInterval(DEFAULT_POLL_INTERVAL_MS, handler)

    fun watchWithInterval(intervalMs: Long, handler: (String) -> Unit): Int =
        nativeWatch.join("network", handler) { tell ->
            val boundedMs = intervalMs.coerceIn(MIN_POLL_INTERVAL_MS, MAX_POLL_INTERVAL_MS)
            val initial = interfacesUp()
            val lastObserved = AtomicReference(initial)
            tell(initial)

            val executor = Executors.newSingleThreadScheduledExecutor { runnable ->
                Thread(runnable, "term-compose-network-watch").apply { isDaemon = true }
            }
            val future: ScheduledFuture<*> = executor.scheduleWithFixedDelay(
                {
                    val current = interfacesUp()
                    val previous = lastObserved.getAndSet(current)
                    if (previous != current) {
                        tell(current)
                    }
                },
                boundedMs,
                boundedMs,
                TimeUnit.MILLISECONDS,
            )
            {
                future.cancel(false)
                executor.shutdownNow()
            }
        }

    fun unwatch(id: Int) = nativeWatch.leave("network", id)

    private fun interfacesUp(): String {
        val up = kotlin.runCatching {
            NetworkInterface.getNetworkInterfaces()?.toList().orEmpty().any {
                it.isUp && !it.isLoopback && it.inetAddresses.hasMoreElements()
            }
        }.getOrDefault(false)
        return if (up) "online other" else "offline none"
    }
}
