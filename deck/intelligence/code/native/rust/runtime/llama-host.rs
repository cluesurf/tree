// Thin Rust runtime primitives for `@tree/intelligence` llama.cpp native bridge.
// Bound via `bind llama-host, name 'global:llama-host'` in
// `../../../language-model/native/llama.term`.
mod llama_host {
    use std::cell::RefCell;
    use std::path::Path;
    use std::process::Command;
    use std::rc::Rc;

    pub fn probe_binary(binary_name: String) -> String {
        let mut directories: Vec<String> = std::env::var("PATH")
            .unwrap_or_default()
            .split(':')
            .filter(|part| !part.is_empty())
            .map(|part| part.to_string())
            .collect();
        for extra in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
            if !directories.iter().any(|entry| entry == extra) {
                directories.push(extra.to_string());
            }
        }
        for directory in directories {
            let candidate = Path::new(&directory).join(&binary_name);
            if candidate.is_file() {
                return candidate.to_string_lossy().to_string();
            }
        }
        String::new()
    }

    pub fn probe_library() -> String {
        let names = if cfg!(target_os = "macos") {
            ["libllama.dylib", "libllama.so"]
        } else {
            ["libllama.so", "libllama.dylib"]
        };
        let directories = [
            "/opt/homebrew/lib",
            "/usr/local/lib",
            "/usr/lib",
            "/usr/lib/x86_64-linux-gnu",
            "/usr/lib/aarch64-linux-gnu",
        ];
        for directory in directories {
            for name in names {
                let candidate = Path::new(directory).join(name);
                if candidate.is_file() {
                    return candidate.to_string_lossy().to_string();
                }
            }
        }
        String::new()
    }

    pub fn acceleration_label() -> String {
        if cfg!(target_os = "macos") {
            "metal".to_string()
        } else {
            "cpu-native".to_string()
        }
    }

    pub fn file_bytes(target_path: String) -> i64 {
        std::fs::metadata(&target_path)
            .map(|metadata| metadata.len() as i64)
            .unwrap_or(0)
    }

    pub fn spawn_quantize(binary_path: String, arguments: Rc<RefCell<Vec<String>>>) -> String {
        let args = arguments.borrow();
        match Command::new(&binary_path).args(args.iter()).output() {
            Ok(output) => {
                let code = output.status.code().unwrap_or(-1);
                let message = String::from_utf8_lossy(if !output.stderr.is_empty() {
                    &output.stderr
                } else {
                    &output.stdout
                })
                .trim()
                .to_string();
                format!("{}|{}", code, message)
            }
            Err(error) => format!("-1|{}", error),
        }
    }
}
