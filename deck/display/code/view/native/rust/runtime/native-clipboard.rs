// The clipboard for a Rust program (device-layer-0014), docked by ../clipboard.term as `<global:native-clipboard>`.
// Explicitly distinguishes headless/SSH unavailability (`unavailable`) from an
// empty desktop clipboard (`value:`) and non-empty text (`value:<payload>`).
mod native_clipboard {
    use std::io::Write;
    use std::process::{Command, Stdio};

    pub fn is_headless() -> bool {
        if cfg!(target_os = "linux") {
            let has_wayland = std::env::var_os("WAYLAND_DISPLAY").map(|v| !v.is_empty()).unwrap_or(false);
            let has_x11 = std::env::var_os("DISPLAY").map(|v| !v.is_empty()).unwrap_or(false);
            return !has_wayland && !has_x11;
        }
        false
    }

    pub fn profile() -> String {
        if is_headless() { "headless".to_string() } else { "desktop-gui".to_string() }
    }

    fn writers() -> Vec<(&'static str, Vec<&'static str>)> {
        if cfg!(windows) {
            vec![("powershell", vec!["-NoProfile", "-NonInteractive", "-Command", "[Console]::InputEncoding = [Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())"])]
        } else if cfg!(target_os = "macos") {
            vec![("pbcopy", vec![])]
        } else if std::env::var_os("WAYLAND_DISPLAY").is_some() {
            vec![("wl-copy", vec![]), ("xclip", vec!["-selection", "clipboard"]), ("xsel", vec!["--clipboard", "--input"])]
        } else {
            vec![("xclip", vec!["-selection", "clipboard"]), ("xsel", vec!["--clipboard", "--input"])]
        }
    }

    fn readers() -> Vec<(&'static str, Vec<&'static str>)> {
        if cfg!(windows) {
            vec![("powershell", vec!["-NoProfile", "-NonInteractive", "-Command", "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-Clipboard -Raw"])]
        } else if cfg!(target_os = "macos") {
            vec![("pbpaste", vec![])]
        } else if std::env::var_os("WAYLAND_DISPLAY").is_some() {
            vec![("wl-paste", vec!["--no-newline"]), ("xclip", vec!["-selection", "clipboard", "-out"]), ("xsel", vec!["--clipboard", "--output"])]
        } else {
            vec![("xclip", vec!["-selection", "clipboard", "-out"]), ("xsel", vec!["--clipboard", "--output"])]
        }
    }

    // Tagged read distinguishing headless/missing tool (`unavailable`) from
    // empty clipboard (`value:`) and non-empty text (`value:<payload>`).
    pub fn read_tagged() -> String {
        if is_headless() {
            return "unavailable".to_string();
        }
        for (tool, args) in readers() {
            if let Ok(out) = Command::new(tool).args(&args).stderr(Stdio::null()).output() {
                if out.status.success() {
                    let text = String::from_utf8_lossy(&out.stdout).into_owned();
                    let cleaned = if cfg!(windows) {
                        text.trim_end_matches(['\r', '\n']).to_string()
                    } else {
                        text
                    };
                    return format!("value:{}", cleaned);
                }
            }
        }
        "unavailable".to_string()
    }

    // Legacy plain-text read preserved for existing callers.
    pub fn read() -> String {
        let tagged = read_tagged();
        if let Some(payload) = tagged.strip_prefix("value:") {
            payload.to_string()
        } else {
            String::new()
        }
    }

    // `written`, or `unavailable` when headless or no clipboard tool is present.
    pub fn write(text: String) -> String {
        if is_headless() {
            return "unavailable".to_string();
        }
        for (tool, args) in writers() {
            let child = Command::new(tool).args(&args).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
            if let Ok(mut child) = child {
                if let Some(mut input) = child.stdin.take() {
                    let _ = input.write_all(text.as_bytes());
                }
                if child.wait().map(|status| status.success()).unwrap_or(false) {
                    return "written".to_string();
                }
            }
        }
        "unavailable".to_string()
    }
}
