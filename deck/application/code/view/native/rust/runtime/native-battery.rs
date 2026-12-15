// The battery for a Rust program (device-layer-0014), docked by ../battery.term as `<global:native-battery>`.
// Reads `/sys/class/power_supply` on Linux, `GetSystemPowerStatus` on Windows,
// and `pmset -g batt` on macOS, plus a bounded background polling watcher with
// duplicate suppression and clean idempotent teardown via `stop_watch(id)`.
mod native_battery {
    use std::collections::{HashMap, VecDeque};
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    use std::sync::{Arc, Mutex, OnceLock};
    use std::thread;
    use std::time::Duration;

    const DEFAULT_INTERVAL_MS: u64 = 5000;
    const MIN_INTERVAL_MS: u64 = 1000;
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

    // the level to two places, as the other hosts write it
    fn level(fraction: f64) -> String {
        format!("{:.2}", fraction.clamp(0.0, 1.0))
    }

    // `<level> <state>`, the state charging, full, unplugged or unknown; or unavailable
    pub fn read() -> String {
        read_platform().unwrap_or_else(|| "unavailable".to_string())
    }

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
            let step = Duration::from_millis(200);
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

    #[cfg(target_os = "linux")]
    fn read_platform() -> Option<String> {
        for entry in std::fs::read_dir("/sys/class/power_supply").ok()?.flatten() {
            let path = entry.path();
            let field = |name: &str| std::fs::read_to_string(path.join(name)).map(|text| text.trim().to_string()).unwrap_or_default();
            if field("type") != "Battery" {
                continue;
            }
            let capacity: f64 = field("capacity").parse().ok()?;
            let state = match field("status").as_str() {
                "Charging" => "charging",
                "Full" => "full",
                "Discharging" => "unplugged",
                _ => "unknown",
            };
            return Some(format!("{} {}", level(capacity / 100.0), state));
        }
        None
    }

    #[cfg(windows)]
    fn read_platform() -> Option<String> {
        #[repr(C)]
        #[derive(Default)]
        struct PowerStatus {
            ac_line: u8,
            battery_flag: u8,
            life_percent: u8,
            saver: u8,
            life_time: u32,
            full_life_time: u32,
        }
        #[link(name = "kernel32")]
        extern "system" {
            fn GetSystemPowerStatus(status: *mut PowerStatus) -> i32;
        }
        let mut status = PowerStatus::default();
        // SAFETY: the struct is SYSTEM_POWER_STATUS's layout, and the call only writes it
        if unsafe { GetSystemPowerStatus(&mut status) } == 0 {
            return None;
        }
        if status.battery_flag == 128 || status.battery_flag == 255 || status.life_percent == 255 {
            return None;
        }
        let state = if status.battery_flag & 8 != 0 {
            "charging"
        } else if status.ac_line == 1 {
            if status.life_percent >= 100 { "full" } else { "unknown" }
        } else if status.ac_line == 0 {
            "unplugged"
        } else {
            "unknown"
        };
        Some(format!("{} {}", level(f64::from(status.life_percent) / 100.0), state))
    }

    #[cfg(target_os = "macos")]
    fn read_platform() -> Option<String> {
        let out = std::process::Command::new("pmset").args(["-g", "batt"]).output().ok()?;
        let text = String::from_utf8_lossy(&out.stdout);
        let line = text.lines().find(|line| line.contains("InternalBattery"))?;
        let percent: f64 = line.split('%').next()?.rsplit(|c: char| !c.is_ascii_digit()).next()?.parse().ok()?;
        let state = if line.contains("charged") {
            "full"
        } else if line.contains("discharging") {
            "unplugged"
        } else if line.contains("charging") {
            "charging"
        } else {
            "unknown"
        };
        Some(format!("{} {}", level(percent / 100.0), state))
    }

    #[cfg(not(any(target_os = "linux", windows, target_os = "macos")))]
    fn read_platform() -> Option<String> {
        None
    }
}
