// The network for a Rust program (device-layer-0014), docked by ../network.term as `<global:native-network>`.
// Probing uses a non-transmitting UDP route check; continuous watching runs a
// bounded polling thread with duplicate suppression and clean idempotent
// teardown via `stop_watch(id)`.
mod native_network {
    use std::collections::{HashMap, VecDeque};
    use std::net::UdpSocket;
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    use std::sync::{Arc, Mutex, OnceLock};
    use std::thread;
    use std::time::Duration;

    const DEFAULT_INTERVAL_MS: u64 = 2000;
    const MIN_INTERVAL_MS: u64 = 500;
    const MAX_INTERVAL_MS: u64 = 60_000;

    static NEXT_WATCH_ID: AtomicU64 = AtomicU64::new(1);

    struct WatchEntry {
        running: Arc<AtomicBool>,
        changes: Arc<Mutex<VecDeque<String>>>,
    }

    fn active_watchers() -> &'static Mutex<HashMap<u64, WatchEntry>> {
        static WATCHERS: OnceLock<Mutex<HashMap<u64, WatchEntry>>> = OnceLock::new();
        WATCHERS.get_or_init(|| Mutex::new(HashMap::new()))
    }

    // `<online|offline> <kind>`
    pub fn read() -> String {
        let routed = UdpSocket::bind("0.0.0.0:0")
            .and_then(|socket| socket.connect("192.0.2.1:9").map(|_| socket))
            .and_then(|socket| socket.local_addr())
            .map(|address| !address.ip().is_loopback() && !address.ip().is_unspecified())
            .unwrap_or(false);
        if routed { "online other".to_string() } else { "offline none".to_string() }
    }

    // Start a bounded background polling watcher with duplicate suppression.
    // Returns a handle id drained via `poll_change(id)` and stopped cleanly by
    // `stop_watch(id)`.
    pub fn start_watch(interval_ms: i64) -> i64 {
        let poll_ms = if interval_ms <= 0 {
            DEFAULT_INTERVAL_MS
        } else {
            (interval_ms as u64).clamp(MIN_INTERVAL_MS, MAX_INTERVAL_MS)
        };
        let initial = read();
        let id = NEXT_WATCH_ID.fetch_add(1, Ordering::SeqCst);
        let running = Arc::new(AtomicBool::new(true));
        let changes = Arc::new(Mutex::new(VecDeque::new()));
        if let Ok(mut guard) = active_watchers().lock() {
            guard.insert(
                id,
                WatchEntry {
                    running: Arc::clone(&running),
                    changes: Arc::clone(&changes),
                },
            );
        }

        let stop_flag = Arc::clone(&running);
        let queue = Arc::clone(&changes);
        thread::spawn(move || {
            let mut last = initial;
            let step = Duration::from_millis(100);
            let mut elapsed = Duration::ZERO;
            let interval = Duration::from_millis(poll_ms);
            while stop_flag.load(Ordering::Acquire) {
                thread::sleep(step);
                if !stop_flag.load(Ordering::Acquire) {
                    break;
                }
                elapsed += step;
                if elapsed >= interval {
                    elapsed = Duration::ZERO;
                    let current = read();
                    if current != last {
                        last = current.clone();
                        if let Ok(mut pending) = queue.lock() {
                            if pending.len() >= 32 {
                                pending.pop_front();
                            }
                            pending.push_back(current);
                        }
                    }
                }
            }
        });
        id as i64
    }

    // Pop the next distinct state change (`changed:<value>`), or `unchanged`,
    // or `stopped` after `stop_watch`.
    pub fn poll_change(id: i64) -> String {
        if id <= 0 {
            return "stopped".to_string();
        }
        let queue = match active_watchers().lock() {
            Ok(guard) => match guard.get(&(id as u64)) {
                Some(entry) => Arc::clone(&entry.changes),
                None => return "stopped".to_string(),
            },
            Err(_) => return "stopped".to_string(),
        };
        match queue.lock() {
            Ok(mut pending) => match pending.pop_front() {
                Some(value) => format!("changed:{}", value),
                None => "unchanged".to_string(),
            },
            Err(_) => "unchanged".to_string(),
        }
    }

    // Idempotent unsubscribe: terminates the background watcher thread cleanly.
    pub fn stop_watch(id: i64) {
        if id <= 0 {
            return;
        }
        if let Ok(mut guard) = active_watchers().lock() {
            if let Some(entry) = guard.remove(&(id as u64)) {
                entry.running.store(false, Ordering::Release);
            }
        }
    }
}
