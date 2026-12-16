// Thin Rust host primitives for `@tree/secret`: private-mode file writes,
// `/dev/tty` no-echo secret prompts, interactive ceremony prompts, stderr
// writes, inherited-stdio secret injection, synchronous backoff sleep, and
// pinned `bws` archive download + single-entry zip unpack.
//
// Bound via `bind secret-host, name 'global:secret-host'` in `../host.term`.
mod secret_host {
    use std::fs::{self, OpenOptions};
    use std::io::{self, BufRead, IsTerminal, Read, Write};
    use std::path::Path;
    use std::process::{Command, Stdio};
    use std::time::Duration;

    pub fn save_private(file_path: String, value: String) {
        let target = Path::new(&file_path);
        if let Some(parent) = target.parent() {
            let _ = fs::create_dir_all(parent);
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = fs::set_permissions(parent, fs::Permissions::from_mode(0o700));
            }
        }
        let mut options = OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        if let Ok(mut file) = options.open(target) {
            let _ = file.write_all(value.as_bytes());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(target, fs::Permissions::from_mode(0o600));
        }
    }

    pub fn make_private_directory(directory_path: String) {
        let target = Path::new(&directory_path);
        let _ = fs::create_dir_all(target);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(target, fs::Permissions::from_mode(0o700));
        }
    }

    pub fn make_executable(file_path: String) {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(Path::new(&file_path), fs::Permissions::from_mode(0o755));
        }
        #[cfg(not(unix))]
        {
            let _ = file_path;
        }
    }

    pub fn write_error(value: String) {
        let mut stderr = io::stderr();
        let _ = stderr.write_all(value.as_bytes());
        let _ = stderr.flush();
    }

    pub fn ask_secret(prompt: String) -> String {
        if !io::stdin().is_terminal() {
            let mut raw = String::new();
            let _ = io::stdin().read_to_string(&mut raw);
            return raw.replace("\r\n", "\n").replace('\r', "\n").trim().to_string();
        }
        #[cfg(unix)]
        {
            let tty = match OpenOptions::new().read(true).write(true).open("/dev/tty") {
                Ok(file) => file,
                Err(_) => return String::new(),
            };
            let mut writer = match tty.try_clone() {
                Ok(file) => file,
                Err(_) => return String::new(),
            };
            let _ = writer.write_all(prompt.as_bytes());
            let _ = writer.flush();
            let _ = Command::new("stty")
                .args(["-echo"])
                .stdin(Stdio::from(tty.try_clone().unwrap()))
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
            let mut reader = io::BufReader::new(tty.try_clone().unwrap());
            let mut line = String::new();
            let _ = reader.read_line(&mut line);
            let _ = Command::new("stty")
                .args(["echo"])
                .stdin(Stdio::from(tty))
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
            let _ = writer.write_all(b"\n");
            let _ = writer.flush();
            return line.trim().to_string();
        }
        #[cfg(not(unix))]
        {
            write_error(prompt);
            let mut line = String::new();
            let _ = io::stdin().read_line(&mut line);
            line.trim().to_string()
        }
    }

    pub async fn ask_line(prompt: String) -> String {
        write_error(prompt);
        let mut line = String::new();
        let _ = io::stdin().read_line(&mut line);
        line.trim_end_matches(&['\r', '\n'][..]).to_string()
    }

    pub fn spawn_inherited(
        command: String,
        arguments_list: Vec<String>,
        names: Vec<String>,
        values: Vec<String>,
    ) -> i64 {
        let mut child = Command::new(&command);
        child
            .args(&arguments_list)
            .stdin(Stdio::inherit())
            .stdout(Stdio::inherit())
            .stderr(Stdio::inherit());
        for (name, body) in names.into_iter().zip(values.into_iter()) {
            child.env(name, body);
        }
        match child.status() {
            Ok(status) => {
                if let Some(code) = status.code() {
                    return code as i64;
                }
                #[cfg(unix)]
                {
                    use std::os::unix::process::ExitStatusExt;
                    if let Some(signal) = status.signal() {
                        return 128 + (signal as i64);
                    }
                }
                1
            }
            Err(error) => {
                write_error(format!("Could not start \"{}\": {}\n", command, error));
                127
            }
        }
    }

    pub fn sleep_sync(milliseconds: i64) {
        if milliseconds > 0 {
            std::thread::sleep(Duration::from_millis(milliseconds as u64));
        }
    }

    pub fn download_file_sync(
        url: String,
        destination: String,
        user_agent: String,
        timeout_ms: i64,
        max_bytes: i64,
    ) -> String {
        let seconds = ((timeout_ms.max(1000) + 999) / 1000).to_string();
        let max_size = max_bytes.max(1).to_string();
        let output = Command::new("curl")
            .args([
                "-fsSL",
                "--max-time",
                &seconds,
                "--max-filesize",
                &max_size,
                "-A",
                &user_agent,
                "-o",
                &destination,
                &url,
            ])
            .output();
        match output {
            Ok(result) if result.status.success() => String::new(),
            Ok(result) => {
                let reason = String::from_utf8_lossy(&result.stderr).trim().to_string();
                format!(
                    "bws could not be fetched from {}\n\n  {}\n\nNothing was asked of the provider.",
                    url, reason
                )
            }
            Err(error) => format!(
                "bws could not be fetched from {}\n\n  {}\n\nNothing was asked of the provider.",
                url, error
            ),
        }
    }

    pub async fn download_file(
        url: String,
        destination: String,
        user_agent: String,
        timeout_ms: i64,
        max_bytes: i64,
    ) -> String {
        download_file_sync(url, destination, user_agent, timeout_ms, max_bytes)
    }

    pub fn unzip_entry_to_file(
        zip_path: String,
        entry_name: String,
        destination: String,
        max_bytes: i64,
    ) -> String {
        if entry_name.is_empty()
            || entry_name.contains('/')
            || entry_name.contains('\\')
            || entry_name.contains("..")
        {
            return format!("invalid entry name {}", entry_name);
        }
        let output = Command::new("unzip").args(["-p", &zip_path, &entry_name]).output();
        match output {
            Ok(result) if result.status.success() => {
                if (result.stdout.len() as i64) > max_bytes {
                    return format!("its {} is over {} bytes", entry_name, max_bytes);
                }
                let mut options = OpenOptions::new();
                options.write(true).create_new(true);
                #[cfg(unix)]
                {
                    use std::os::unix::fs::OpenOptionsExt;
                    options.mode(0o600);
                }
                match options.open(&destination) {
                    Ok(mut file) => match file.write_all(&result.stdout) {
                        Ok(()) => String::new(),
                        Err(error) => error.to_string(),
                    },
                    Err(error) => error.to_string(),
                }
            }
            Ok(result) => String::from_utf8_lossy(&result.stderr).trim().to_string(),
            Err(error) => error.to_string(),
        }
    }
}
