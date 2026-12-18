// Rust TCP RESP2 wire transport for `redis/native/rust/wire.term`.
// Prepended via `bind redis-wire, name 'global:redis-wire'`.
mod redis_wire {
    use std::io::{Read, Write};

    pub async fn send_resp2(
        host: String,
        port: i64,
        use_tls: bool,
        wire_payload: String,
        timeout_milliseconds: i64,
    ) -> String {
        if use_tls {
            return "{\"ok\":false,\"error\":\"redis rust TLS client requires rustls transport\"}"
                .to_string();
        }
        let addr = format!("{}:{}", host, port as u16);
        let timeout = std::time::Duration::from_millis((timeout_milliseconds.max(100)) as u64);
        match std::net::TcpStream::connect(&addr) {
            Err(e) => serde_json::json!({ "ok": false, "error": e.to_string() }).to_string(),
            Ok(mut stream) => {
                let _ = stream.set_read_timeout(Some(timeout));
                let _ = stream.set_write_timeout(Some(timeout));
                if let Err(e) = stream.write_all(wire_payload.as_bytes()) {
                    return serde_json::json!({ "ok": false, "error": e.to_string() }).to_string();
                }
                let mut buf = [0u8; 4096];
                match stream.read(&mut buf) {
                    Err(e) => serde_json::json!({ "ok": false, "error": e.to_string() }).to_string(),
                    Ok(n) => {
                        let text = String::from_utf8_lossy(&buf[..n]).into_owned();
                        if let Some(rest) = text.strip_prefix('-') {
                            let msg = rest.split("\r\n").next().unwrap_or(rest);
                            serde_json::json!({ "ok": false, "error": msg }).to_string()
                        } else if let Some(rest) =
                            text.strip_prefix('+').or_else(|| text.strip_prefix(':'))
                        {
                            let val = rest.split("\r\n").next().unwrap_or(rest);
                            serde_json::json!({ "ok": true, "value": val }).to_string()
                        } else if let Some(rest) = text.strip_prefix('$') {
                            let mut parts = rest.splitn(2, "\r\n");
                            let len_s = parts.next().unwrap_or("-1");
                            let body = parts.next().unwrap_or("");
                            if len_s.starts_with('-') {
                                serde_json::json!({ "ok": true, "value": "" }).to_string()
                            } else {
                                let val = body.strip_suffix("\r\n").unwrap_or(body);
                                serde_json::json!({ "ok": true, "value": val }).to_string()
                            }
                        } else {
                            serde_json::json!({ "ok": true, "value": text }).to_string()
                        }
                    }
                }
            }
        }
    }
}
