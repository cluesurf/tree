// Rust async TCP/TLS RESP2 wire transport for `redis/native/rust/wire.term`.
// minimal-shim-ok: tokio TCP + tokio_rustls TLS socket and streaming RESP2 frame reader
// Prepended via `bind redis-wire, name 'global:redis-wire'`.
mod redis_wire {
    use std::future::Future;
    use std::pin::Pin;
    use std::sync::Arc;
    use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};

    enum Resp2Frame {
        Text(String),
        Error(String),
        Null,
        Array(Vec<serde_json::Value>),
    }

    async fn read_crlf_line<R: AsyncBufRead + Unpin>(reader: &mut R) -> Result<String, String> {
        let mut line = Vec::new();
        let n = reader.read_until(b'\n', &mut line).await.map_err(|e| e.to_string())?;
        if n == 0 {
            return Err("redis connection closed before reply".to_string());
        }
        while line.ends_with(b"\n") || line.ends_with(b"\r") {
            line.pop();
        }
        Ok(String::from_utf8_lossy(&line).into_owned())
    }

    fn read_resp2_frame<'a, R: AsyncBufRead + Unpin + Send + 'a>(
        reader: &'a mut R,
    ) -> Pin<Box<dyn Future<Output = Result<Resp2Frame, String>> + Send + 'a>> {
        Box::pin(async move {
            let line = read_crlf_line(reader).await?;
            let mut chars = line.chars();
            let prefix = chars.next().ok_or_else(|| "empty RESP2 line".to_string())?;
            let rest = chars.as_str();
            match prefix {
                '+' | ':' => Ok(Resp2Frame::Text(rest.to_string())),
                '-' => Ok(Resp2Frame::Error(rest.to_string())),
                '$' => {
                    let len = rest.trim().parse::<i64>().unwrap_or(-1);
                    if len < 0 {
                        return Ok(Resp2Frame::Null);
                    }
                    let mut payload = vec![0u8; len as usize];
                    reader.read_exact(&mut payload).await.map_err(|e| e.to_string())?;
                    let mut tail = [0u8; 2];
                    reader.read_exact(&mut tail).await.map_err(|e| e.to_string())?;
                    Ok(Resp2Frame::Text(String::from_utf8_lossy(&payload).into_owned()))
                }
                '*' => {
                    let count = rest.trim().parse::<i64>().unwrap_or(-1);
                    if count < 0 {
                        return Ok(Resp2Frame::Null);
                    }
                    let mut items = Vec::with_capacity(count as usize);
                    for _ in 0..count {
                        let elem = read_resp2_frame(reader).await?;
                        items.push(match elem {
                            Resp2Frame::Text(s) => serde_json::Value::String(s),
                            Resp2Frame::Null => serde_json::Value::Null,
                            Resp2Frame::Array(a) => serde_json::Value::Array(a),
                            Resp2Frame::Error(e) => serde_json::json!({ "error": e }),
                        });
                    }
                    Ok(Resp2Frame::Array(items))
                }
                _ => Ok(Resp2Frame::Text(line)),
            }
        })
    }

    async fn exchange_stream<S: AsyncRead + AsyncWrite + Unpin + Send>(
        stream: S,
        wire_payload: &str,
        database_index: i64,
        auth_wire: &str,
        select_wire: &str,
    ) -> Result<Resp2Frame, String> {
        let mut reader = BufReader::new(stream);
        if !auth_wire.is_empty() {
            reader.get_mut().write_all(auth_wire.as_bytes()).await.map_err(|e| e.to_string())?;
            reader.get_mut().flush().await.map_err(|e| e.to_string())?;
            if let Resp2Frame::Error(msg) = read_resp2_frame(&mut reader).await? {
                return Err(msg);
            }
        }
        let effective_select = if !select_wire.is_empty() {
            select_wire.to_string()
        } else if database_index > 0 {
            let db_s = database_index.to_string();
            format!("*2\r\n$6\r\nSELECT\r\n${}\r\n{}\r\n", db_s.len(), db_s)
        } else {
            String::new()
        };
        if !effective_select.is_empty() {
            reader.get_mut().write_all(effective_select.as_bytes()).await.map_err(|e| e.to_string())?;
            reader.get_mut().flush().await.map_err(|e| e.to_string())?;
            if let Resp2Frame::Error(msg) = read_resp2_frame(&mut reader).await? {
                return Err(msg);
            }
        }
        reader.get_mut().write_all(wire_payload.as_bytes()).await.map_err(|e| e.to_string())?;
        reader.get_mut().flush().await.map_err(|e| e.to_string())?;
        read_resp2_frame(&mut reader).await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn send_resp2(
        host: String,
        port: i64,
        use_tls: bool,
        wire_payload: String,
        timeout_milliseconds: i64,
        database_index: i64,
        auth_wire: String,
        select_wire: String,
    ) -> String {
        let timeout = std::time::Duration::from_millis((timeout_milliseconds.max(100)) as u64);
        let addr = format!("{}:{}", host, port as u16);
        let run = async {
            let tcp = tokio::net::TcpStream::connect(&addr).await.map_err(|e| e.to_string())?;
            let _ = tcp.set_nodelay(true);
            if use_tls {
                let mut roots = tokio_rustls::rustls::RootCertStore::empty();
                roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
                let tls_cfg = tokio_rustls::rustls::ClientConfig::builder()
                    .with_root_certificates(roots)
                    .with_no_client_auth();
                let connector = tokio_rustls::TlsConnector::from(Arc::new(tls_cfg));
                let server_name =
                    tokio_rustls::rustls::pki_types::ServerName::try_from(host.clone())
                        .map_err(|e| format!("invalid redis TLS server name: {}", e))?;
                let tls_stream = connector.connect(server_name, tcp).await.map_err(|e| e.to_string())?;
                exchange_stream(tls_stream, &wire_payload, database_index, &auth_wire, &select_wire).await
            } else {
                exchange_stream(tcp, &wire_payload, database_index, &auth_wire, &select_wire).await
            }
        };
        match tokio::time::timeout(timeout, run).await {
            Err(_) => serde_json::json!({ "ok": false, "error": "redis socket timeout" }).to_string(),
            Ok(Err(msg)) => serde_json::json!({ "ok": false, "error": msg }).to_string(),
            Ok(Ok(Resp2Frame::Error(msg))) => serde_json::json!({ "ok": false, "error": msg }).to_string(),
            Ok(Ok(Resp2Frame::Null)) => serde_json::json!({ "ok": true, "value": "" }).to_string(),
            Ok(Ok(Resp2Frame::Text(val))) => serde_json::json!({ "ok": true, "value": val }).to_string(),
            Ok(Ok(Resp2Frame::Array(items))) => {
                let encoded = serde_json::to_string(&items).unwrap_or_else(|_| "[]".to_string());
                serde_json::json!({ "ok": true, "value": encoded }).to_string()
            }
        }
    }
}
