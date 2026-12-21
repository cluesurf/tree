// Bounded PostgreSQL connection pool runtime over Rust `tokio_postgres` + `tokio_rustls`.
// minimal-shim-ok: tokio_postgres ToSql/FromSql binary OID traits and rustls_pemfile CA loading
// Reached through `native/rust/database/postgres.term`.
mod postgres {
    use std::any::Any;
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::future::Future;
    use std::rc::Rc;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::Instant;

    type PgStmtCache = Arc<Mutex<HashMap<String, tokio_postgres::Statement>>>;
    type PgPooledClient = (Arc<tokio_postgres::Client>, Instant, PgStmtCache);
    type PgPinnedClient = (
        Arc<tokio_postgres::Client>,
        PgStmtCache,
        Option<tokio::sync::OwnedSemaphorePermit>,
    );
    type PgExtraConfig = (String, i64, String);
    type PgPoolState = (
        String,
        i64,
        i64,
        Arc<Mutex<Option<Arc<tokio::runtime::Runtime>>>>,
        Arc<Mutex<Vec<PgPooledClient>>>,
        Arc<tokio::sync::Semaphore>,
        Arc<AtomicBool>,
        RefCell<Option<PgPinnedClient>>,
        RefCell<String>,
        PgExtraConfig,
    );

    const PG_EPOCH_UNIX_MICROS: i64 = 946_684_800_000_000;

    #[derive(Debug)]
    struct PgUuidParam(String);
    impl tokio_postgres::types::ToSql for PgUuidParam {
        fn to_sql(
            &self,
            ty: &tokio_postgres::types::Type,
            out: &mut bytes::BytesMut,
        ) -> Result<tokio_postgres::types::IsNull, Box<dyn std::error::Error + Sync + Send>> {
            if *ty == tokio_postgres::types::Type::UUID {
                let parsed = uuid::Uuid::parse_str(self.0.trim())?;
                out.extend_from_slice(parsed.as_bytes());
            } else {
                out.extend_from_slice(self.0.as_bytes());
            }
            Ok(tokio_postgres::types::IsNull::No)
        }
        fn accepts(ty: &tokio_postgres::types::Type) -> bool {
            matches!(
                *ty,
                tokio_postgres::types::Type::UUID
                    | tokio_postgres::types::Type::TEXT
                    | tokio_postgres::types::Type::VARCHAR
                    | tokio_postgres::types::Type::UNKNOWN
            )
        }
        tokio_postgres::types::to_sql_checked!();
    }

    #[derive(Debug)]
    struct PgJsonbParam(String);
    impl tokio_postgres::types::ToSql for PgJsonbParam {
        fn to_sql(
            &self,
            ty: &tokio_postgres::types::Type,
            out: &mut bytes::BytesMut,
        ) -> Result<tokio_postgres::types::IsNull, Box<dyn std::error::Error + Sync + Send>> {
            if *ty == tokio_postgres::types::Type::JSONB {
                out.extend_from_slice(&[1u8]);
            }
            out.extend_from_slice(self.0.as_bytes());
            Ok(tokio_postgres::types::IsNull::No)
        }
        fn accepts(ty: &tokio_postgres::types::Type) -> bool {
            matches!(
                *ty,
                tokio_postgres::types::Type::JSONB
                    | tokio_postgres::types::Type::JSON
                    | tokio_postgres::types::Type::TEXT
                    | tokio_postgres::types::Type::UNKNOWN
            )
        }
        tokio_postgres::types::to_sql_checked!();
    }

    #[derive(Debug)]
    struct PgTimestampParam(String);
    impl tokio_postgres::types::ToSql for PgTimestampParam {
        fn to_sql(
            &self,
            ty: &tokio_postgres::types::Type,
            out: &mut bytes::BytesMut,
        ) -> Result<tokio_postgres::types::IsNull, Box<dyn std::error::Error + Sync + Send>> {
            if matches!(
                *ty,
                tokio_postgres::types::Type::TIMESTAMP | tokio_postgres::types::Type::TIMESTAMPTZ
            ) {
                let trimmed = self.0.trim();
                let unix_micros = if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(trimmed) {
                    dt.timestamp_micros()
                } else if let Ok(ndt) =
                    chrono::NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%d %H:%M:%S%.f")
                        .or_else(|_| chrono::NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M:%S%.f"))
                {
                    ndt.and_utc().timestamp_micros()
                } else {
                    return Err(format!("invalid postgres timestamp: {}", trimmed).into());
                };
                out.extend_from_slice(&(unix_micros - PG_EPOCH_UNIX_MICROS).to_be_bytes());
            } else {
                out.extend_from_slice(self.0.as_bytes());
            }
            Ok(tokio_postgres::types::IsNull::No)
        }
        fn accepts(ty: &tokio_postgres::types::Type) -> bool {
            matches!(
                *ty,
                tokio_postgres::types::Type::TIMESTAMP
                    | tokio_postgres::types::Type::TIMESTAMPTZ
                    | tokio_postgres::types::Type::TEXT
                    | tokio_postgres::types::Type::UNKNOWN
            )
        }
        tokio_postgres::types::to_sql_checked!();
    }

    #[derive(Debug)]
    struct PgUuidArrayParam(Vec<String>);
    impl tokio_postgres::types::ToSql for PgUuidArrayParam {
        fn to_sql(
            &self,
            ty: &tokio_postgres::types::Type,
            out: &mut bytes::BytesMut,
        ) -> Result<tokio_postgres::types::IsNull, Box<dyn std::error::Error + Sync + Send>> {
            if *ty == tokio_postgres::types::Type::UUID_ARRAY {
                if self.0.is_empty() {
                    out.extend_from_slice(&0i32.to_be_bytes());
                    out.extend_from_slice(&0i32.to_be_bytes());
                    out.extend_from_slice(&(tokio_postgres::types::Type::UUID.oid() as i32).to_be_bytes());
                    return Ok(tokio_postgres::types::IsNull::No);
                }
                out.extend_from_slice(&1i32.to_be_bytes());
                out.extend_from_slice(&0i32.to_be_bytes());
                out.extend_from_slice(&(tokio_postgres::types::Type::UUID.oid() as i32).to_be_bytes());
                out.extend_from_slice(&(self.0.len() as i32).to_be_bytes());
                out.extend_from_slice(&1i32.to_be_bytes());
                for item in &self.0 {
                    let parsed = uuid::Uuid::parse_str(item.trim())?;
                    out.extend_from_slice(&16i32.to_be_bytes());
                    out.extend_from_slice(parsed.as_bytes());
                }
                Ok(tokio_postgres::types::IsNull::No)
            } else {
                self.0.to_sql(ty, out)
            }
        }
        fn accepts(ty: &tokio_postgres::types::Type) -> bool {
            matches!(
                *ty,
                tokio_postgres::types::Type::UUID_ARRAY
                    | tokio_postgres::types::Type::TEXT_ARRAY
                    | tokio_postgres::types::Type::VARCHAR_ARRAY
            )
        }
        tokio_postgres::types::to_sql_checked!();
    }

    struct PgTimestampText(String);
    impl<'a> tokio_postgres::types::FromSql<'a> for PgTimestampText {
        fn from_sql(
            _ty: &tokio_postgres::types::Type,
            raw: &'a [u8],
        ) -> Result<Self, Box<dyn std::error::Error + Sync + Send>> {
            if raw.len() != 8 {
                return Err(format!("invalid timestamp wire length: {}", raw.len()).into());
            }
            let pg_micros = i64::from_be_bytes([
                raw[0], raw[1], raw[2], raw[3], raw[4], raw[5], raw[6], raw[7],
            ]);
            let dt = chrono::DateTime::<chrono::Utc>::from_timestamp_micros(
                pg_micros + PG_EPOCH_UNIX_MICROS,
            )
            .ok_or("timestamp out of range")?;
            Ok(PgTimestampText(dt.to_rfc3339()))
        }
        fn accepts(ty: &tokio_postgres::types::Type) -> bool {
            matches!(
                *ty,
                tokio_postgres::types::Type::TIMESTAMP | tokio_postgres::types::Type::TIMESTAMPTZ
            )
        }
    }

    struct PgUuidText(String);
    impl<'a> tokio_postgres::types::FromSql<'a> for PgUuidText {
        fn from_sql(
            _ty: &tokio_postgres::types::Type,
            raw: &'a [u8],
        ) -> Result<Self, Box<dyn std::error::Error + Sync + Send>> {
            if raw.len() != 16 {
                return Err(format!("invalid uuid wire length: {}", raw.len()).into());
            }
            let hex: String = raw.iter().map(|b| format!("{:02x}", b)).collect();
            Ok(PgUuidText(format!(
                "{}-{}-{}-{}-{}",
                &hex[0..8],
                &hex[8..12],
                &hex[12..16],
                &hex[16..20],
                &hex[20..32]
            )))
        }
        fn accepts(ty: &tokio_postgres::types::Type) -> bool {
            *ty == tokio_postgres::types::Type::UUID
        }
    }

    struct PgJsonText(String);
    impl<'a> tokio_postgres::types::FromSql<'a> for PgJsonText {
        fn from_sql(
            ty: &tokio_postgres::types::Type,
            raw: &'a [u8],
        ) -> Result<Self, Box<dyn std::error::Error + Sync + Send>> {
            let slice = if *ty == tokio_postgres::types::Type::JSONB {
                if raw.first() != Some(&1) {
                    return Err("unsupported jsonb binary version".into());
                }
                &raw[1..]
            } else {
                raw
            };
            let text = std::str::from_utf8(slice)?;
            Ok(PgJsonText(text.to_string()))
        }
        fn accepts(ty: &tokio_postgres::types::Type) -> bool {
            *ty == tokio_postgres::types::Type::JSON || *ty == tokio_postgres::types::Type::JSONB
        }
    }

    enum PgDecodedCell {
        Null,
        Bool(bool),
        Int(i64),
        Float(f64),
        Bytes(Vec<u8>),
        Text(String),
        TextArray(Vec<String>),
    }

    fn ensure_runtime(state: &PgPoolState) -> Result<Arc<tokio::runtime::Runtime>, String> {
        match state.3.lock() {
            Ok(mut guard) => {
                if let Some(existing) = guard.as_ref() {
                    Ok(existing.clone())
                } else {
                    match tokio::runtime::Builder::new_multi_thread()
                        .worker_threads(2)
                        .enable_all()
                        .build()
                    {
                        Ok(built) => {
                            let shared = Arc::new(built);
                            *guard = Some(shared.clone());
                            Ok(shared)
                        }
                        Err(err) => Err(format!("tokio runtime build failed: {}", err)),
                    }
                }
            }
            Err(_) => Err("postgres runtime lock poisoned".to_string()),
        }
    }

    fn box_params(
        params: &Rc<RefCell<Vec<Rc<dyn Any>>>>,
    ) -> Vec<Box<dyn tokio_postgres::types::ToSql + Sync + Send>> {
        params
            .borrow()
            .iter()
            .map(|item| -> Box<dyn tokio_postgres::types::ToSql + Sync + Send> {
                if let Some((tag, val)) = item.downcast_ref::<(&'static str, String)>() {
                    match *tag {
                        "uuid" => Box::new(PgUuidParam(val.clone())),
                        "jsonb" => Box::new(PgJsonbParam(val.clone())),
                        "timestamp" => Box::new(PgTimestampParam(val.clone())),
                        _ => Box::new(val.clone()),
                    }
                } else if let Some((tag, vals)) = item.downcast_ref::<(&'static str, Vec<String>)>() {
                    if *tag == "uuid_array" {
                        Box::new(PgUuidArrayParam(vals.clone()))
                    } else {
                        Box::new(vals.clone())
                    }
                } else if let Some(vals) = item.downcast_ref::<Vec<String>>() {
                    Box::new(vals.clone())
                } else if let Some(s) = item.downcast_ref::<String>() {
                    Box::new(s.clone())
                } else if let Some(n) = item.downcast_ref::<i64>() {
                    Box::new(*n)
                } else if let Some(f) = item.downcast_ref::<f64>() {
                    Box::new(*f)
                } else if let Some(b) = item.downcast_ref::<bool>() {
                    Box::new(*b)
                } else if let Some(raw) = item.downcast_ref::<Vec<u8>>() {
                    Box::new(raw.clone())
                } else {
                    Box::new(Option::<String>::None)
                }
            })
            .collect()
    }

    fn load_custom_ca_certs(
        roots: &mut tokio_rustls::rustls::RootCertStore,
        ssl_ca_pem: &str,
    ) -> Result<(), String> {
        let pem_bytes = if !ssl_ca_pem.trim().is_empty() {
            ssl_ca_pem.as_bytes().to_vec()
        } else if let Ok(path) = std::env::var("PGSSLROOTCERT") {
            if path.trim().is_empty() {
                return Ok(());
            }
            std::fs::read(&path)
                .map_err(|err| format!("failed reading PGSSLROOTCERT '{}': {}", path, err))?
        } else {
            return Ok(());
        };
        let mut cursor = std::io::Cursor::new(pem_bytes);
        let mut loaded = 0usize;
        for cert_res in rustls_pemfile::certs(&mut cursor) {
            let cert = cert_res.map_err(|err| format!("invalid ssl-ca-pem certificate: {}", err))?;
            roots
                .add(cert)
                .map_err(|err| format!("failed adding ssl-ca-pem root certificate: {}", err))?;
            loaded += 1;
        }
        if loaded == 0 {
            return Err("invalid ssl-ca-pem: no PEM certificates found".to_string());
        }
        Ok(())
    }

    async fn connect_fresh(
        url_owned: &str,
        extra: &PgExtraConfig,
        driver_rt: &Arc<tokio::runtime::Runtime>,
    ) -> Result<(Arc<tokio_postgres::Client>, PgStmtCache), String> {
        let (ssl_ca_pem, connect_timeout_ms, startup_options) = extra;
        let mut pg_cfg: tokio_postgres::Config = url_owned
            .parse()
            .map_err(|err| format!("invalid postgres connection url: {}", err))?;
        if *connect_timeout_ms > 0 {
            pg_cfg.connect_timeout(std::time::Duration::from_millis(*connect_timeout_ms as u64));
        }
        if !startup_options.is_empty() {
            let merged = match pg_cfg.get_options() {
                Some(existing) if !existing.is_empty() => format!("{} {}", existing, startup_options),
                _ => startup_options.clone(),
            };
            pg_cfg.options(&merged);
        }
        let lower_url = url_owned.to_ascii_lowercase();
        let disable_tls = lower_url.contains("sslmode=disable");
        let require_tls = !ssl_ca_pem.trim().is_empty()
            || lower_url.contains("sslmode=require")
            || lower_url.contains("sslmode=verify-ca")
            || lower_url.contains("sslmode=verify-full");
        let is_local = lower_url.contains("@localhost")
            || lower_url.contains("//localhost")
            || lower_url.contains("127.0.0.1")
            || lower_url.contains("[::1]");
        let fresh_client = if disable_tls {
            let (c, conn) = pg_cfg
                .connect(tokio_postgres::NoTls)
                .await
                .map_err(|err| format!("postgres connect failed: {}", err))?;
            driver_rt.spawn(async move {
                let _ = conn.await;
            });
            c
        } else {
            let mut roots = tokio_rustls::rustls::RootCertStore::empty();
            roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
            load_custom_ca_certs(&mut roots, ssl_ca_pem)?;
            let tls_cfg = tokio_rustls::rustls::ClientConfig::builder()
                .with_root_certificates(roots)
                .with_no_client_auth();
            let tls = tokio_postgres_rustls::MakeRustlsConnect::new(tls_cfg);
            match pg_cfg.connect(tls).await {
                Ok((c, conn)) => {
                    driver_rt.spawn(async move {
                        let _ = conn.await;
                    });
                    c
                }
                Err(tls_err) if !require_tls && is_local => {
                    let (c, conn) = pg_cfg
                        .connect(tokio_postgres::NoTls)
                        .await
                        .map_err(|err| {
                            format!("postgres connect failed (tls: {}, plain: {})", tls_err, err)
                        })?;
                    driver_rt.spawn(async move {
                        let _ = conn.await;
                    });
                    c
                }
                Err(tls_err) => return Err(format!("postgres tls connect failed: {}", tls_err)),
            }
        };
        let fresh_cache: PgStmtCache = Arc::new(Mutex::new(HashMap::new()));
        Ok((Arc::new(fresh_client), fresh_cache))
    }

    async fn acquire_pooled_or_fresh(
        url_owned: &str,
        extra: &PgExtraConfig,
        idle_timeout_ms: i64,
        idle_pool: &Arc<Mutex<Vec<PgPooledClient>>>,
        semaphore: &Arc<tokio::sync::Semaphore>,
        driver_rt: &Arc<tokio::runtime::Runtime>,
    ) -> Result<(Arc<tokio_postgres::Client>, PgStmtCache, tokio::sync::OwnedSemaphorePermit), String>
    {
        let permit = semaphore
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| "postgres pool is closed".to_string())?;
        let mut reused: Option<(Arc<tokio_postgres::Client>, PgStmtCache)> = None;
        if let Ok(mut idle_vec) = idle_pool.lock() {
            if idle_timeout_ms > 0 {
                idle_vec.retain(|(c, ts, _)| {
                    !c.is_closed() && (ts.elapsed().as_millis() as i64) < idle_timeout_ms
                });
            }
            while let Some((candidate, _, cache)) = idle_vec.pop() {
                if !candidate.is_closed() {
                    reused = Some((candidate, cache));
                    break;
                }
            }
        }
        if let Some((found, cache)) = reused {
            Ok((found, cache, permit))
        } else {
            let (client, cache) = connect_fresh(url_owned, extra, driver_rt).await?;
            Ok((client, cache, permit))
        }
    }

    fn decode_row(row: &tokio_postgres::Row) -> Result<Vec<(String, PgDecodedCell)>, String> {
        let mut entries: Vec<(String, PgDecodedCell)> = Vec::with_capacity(row.columns().len());
        for (idx, col) in row.columns().iter().enumerate() {
            let decoded: Result<PgDecodedCell, String> = match *col.type_() {
                tokio_postgres::types::Type::BOOL => match row.try_get::<_, Option<bool>>(idx) {
                    Ok(Some(v)) => Ok(PgDecodedCell::Bool(v)),
                    Ok(None) => Ok(PgDecodedCell::Null),
                    Err(err) => Err(err.to_string()),
                },
                tokio_postgres::types::Type::INT2 => match row.try_get::<_, Option<i16>>(idx) {
                    Ok(Some(v)) => Ok(PgDecodedCell::Int(v as i64)),
                    Ok(None) => Ok(PgDecodedCell::Null),
                    Err(err) => Err(err.to_string()),
                },
                tokio_postgres::types::Type::INT4 => match row.try_get::<_, Option<i32>>(idx) {
                    Ok(Some(v)) => Ok(PgDecodedCell::Int(v as i64)),
                    Ok(None) => Ok(PgDecodedCell::Null),
                    Err(err) => Err(err.to_string()),
                },
                tokio_postgres::types::Type::INT8 => match row.try_get::<_, Option<i64>>(idx) {
                    Ok(Some(v)) => Ok(PgDecodedCell::Int(v)),
                    Ok(None) => Ok(PgDecodedCell::Null),
                    Err(err) => Err(err.to_string()),
                },
                tokio_postgres::types::Type::OID => match row.try_get::<_, Option<u32>>(idx) {
                    Ok(Some(v)) => Ok(PgDecodedCell::Int(v as i64)),
                    Ok(None) => Ok(PgDecodedCell::Null),
                    Err(err) => Err(err.to_string()),
                },
                tokio_postgres::types::Type::FLOAT4 => match row.try_get::<_, Option<f32>>(idx) {
                    Ok(Some(v)) => Ok(PgDecodedCell::Float(v as f64)),
                    Ok(None) => Ok(PgDecodedCell::Null),
                    Err(err) => Err(err.to_string()),
                },
                tokio_postgres::types::Type::FLOAT8 => match row.try_get::<_, Option<f64>>(idx) {
                    Ok(Some(v)) => Ok(PgDecodedCell::Float(v)),
                    Ok(None) => Ok(PgDecodedCell::Null),
                    Err(err) => Err(err.to_string()),
                },
                tokio_postgres::types::Type::BYTEA => {
                    match row.try_get::<_, Option<Vec<u8>>>(idx) {
                        Ok(Some(v)) => Ok(PgDecodedCell::Bytes(v)),
                        Ok(None) => Ok(PgDecodedCell::Null),
                        Err(err) => Err(err.to_string()),
                    }
                }
                tokio_postgres::types::Type::UUID => {
                    match row.try_get::<_, Option<PgUuidText>>(idx) {
                        Ok(Some(v)) => Ok(PgDecodedCell::Text(v.0)),
                        Ok(None) => Ok(PgDecodedCell::Null),
                        Err(err) => Err(err.to_string()),
                    }
                }
                tokio_postgres::types::Type::JSON | tokio_postgres::types::Type::JSONB => {
                    match row.try_get::<_, Option<PgJsonText>>(idx) {
                        Ok(Some(v)) => Ok(PgDecodedCell::Text(v.0)),
                        Ok(None) => Ok(PgDecodedCell::Null),
                        Err(err) => Err(err.to_string()),
                    }
                }
                tokio_postgres::types::Type::TIMESTAMP | tokio_postgres::types::Type::TIMESTAMPTZ => {
                    match row.try_get::<_, Option<PgTimestampText>>(idx) {
                        Ok(Some(v)) => Ok(PgDecodedCell::Text(v.0)),
                        Ok(None) => Ok(PgDecodedCell::Null),
                        Err(err) => Err(err.to_string()),
                    }
                }
                tokio_postgres::types::Type::TEXT_ARRAY | tokio_postgres::types::Type::VARCHAR_ARRAY => {
                    match row.try_get::<_, Option<Vec<String>>>(idx) {
                        Ok(Some(v)) => Ok(PgDecodedCell::TextArray(v)),
                        Ok(None) => Ok(PgDecodedCell::Null),
                        Err(err) => Err(err.to_string()),
                    }
                }
                tokio_postgres::types::Type::UUID_ARRAY => {
                    match row.try_get::<_, Option<Vec<PgUuidText>>>(idx) {
                        Ok(Some(v)) => Ok(PgDecodedCell::TextArray(v.into_iter().map(|u| u.0).collect())),
                        Ok(None) => Ok(PgDecodedCell::Null),
                        Err(err) => Err(err.to_string()),
                    }
                }
                _ => match row.try_get::<_, Option<String>>(idx) {
                    Ok(Some(v)) => Ok(PgDecodedCell::Text(v)),
                    Ok(None) => Ok(PgDecodedCell::Null),
                    Err(err) => Err(err.to_string()),
                },
            };
            match decoded {
                Ok(val) => entries.push((col.name().to_string(), val)),
                Err(err) => {
                    return Err(format!(
                        "postgres column '{}' ({}) decode failed: {}",
                        col.name(),
                        col.type_().name(),
                        err
                    ));
                }
            }
        }
        Ok(entries)
    }

    fn box_row(row_entries: Vec<(String, PgDecodedCell)>) -> Rc<dyn Any> {
        let mut boxed_entries: Vec<(String, Rc<dyn Any>)> = Vec::with_capacity(row_entries.len());
        for (name, cell) in row_entries {
            let val: Rc<dyn Any> = match cell {
                PgDecodedCell::Null => Rc::new(()),
                PgDecodedCell::Bool(v) => Rc::new(v),
                PgDecodedCell::Int(v) => Rc::new(v),
                PgDecodedCell::Float(v) => Rc::new(v),
                PgDecodedCell::Bytes(v) => Rc::new(v),
                PgDecodedCell::Text(v) => Rc::new(v),
                PgDecodedCell::TextArray(v) => Rc::new(v),
            };
            boxed_entries.push((name, val));
        }
        Rc::new(boxed_entries) as Rc<dyn Any>
    }

    async fn run_on_runtime<T, F>(
        rt: &Arc<tokio::runtime::Runtime>,
        fut: F,
        channel_error: &str,
    ) -> Result<T, String>
    where
        T: Send + 'static,
        F: Future<Output = Result<T, String>> + Send + 'static,
    {
        if tokio::runtime::Handle::try_current().is_ok() {
            let (tx, rx) = tokio::sync::oneshot::channel();
            rt.spawn(async move {
                let _ = tx.send(fut.await);
            });
            rx.await.unwrap_or_else(|_| Err(channel_error.to_string()))
        } else {
            rt.block_on(fut)
        }
    }

    pub fn take_error(dock: Rc<dyn Any>) -> String {
        match dock.downcast_ref::<PgPoolState>() {
            Some(state) => std::mem::take(&mut *state.8.borrow_mut()),
            None => "invalid postgres handle".to_string(),
        }
    }

    pub fn pool_state(dock: Rc<dyn Any>) -> String {
        match dock.downcast_ref::<PgPoolState>() {
            Some(state) => {
                if state.6.load(Ordering::SeqCst) {
                    "closed".to_string()
                } else if state.7.borrow().is_some() {
                    "ready".to_string()
                } else {
                    let has_runtime = state.3.lock().map(|guard| guard.is_some()).unwrap_or(false);
                    if has_runtime {
                        "ready".to_string()
                    } else {
                        "unopened".to_string()
                    }
                }
            }
            None => "closed".to_string(),
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn make_pool(
        url: impl AsRef<str>,
        limit: i64,
        idle: i64,
        ssl_ca_pem: impl AsRef<str>,
        connect_timeout_milliseconds: i64,
        _statement_timeout_milliseconds: i64,
        _lock_timeout_milliseconds: i64,
        _idle_in_transaction_timeout_milliseconds: i64,
        startup_options: impl AsRef<str>,
    ) -> Rc<dyn Any> {
        let bounded_limit = if limit < 1 { 1_usize } else { limit as usize };
        Rc::new((
            url.as_ref().to_string(),
            if limit < 1 { 1_i64 } else { limit },
            idle,
            Arc::new(Mutex::new(None::<Arc<tokio::runtime::Runtime>>)),
            Arc::new(Mutex::new(Vec::<PgPooledClient>::new())),
            Arc::new(tokio::sync::Semaphore::new(bounded_limit)),
            Arc::new(AtomicBool::new(false)),
            RefCell::new(None::<PgPinnedClient>),
            RefCell::new(String::new()),
            (
                ssl_ca_pem.as_ref().to_string(),
                connect_timeout_milliseconds,
                startup_options.as_ref().to_string(),
            ),
        )) as Rc<dyn Any>
    }

    pub async fn query_all(
        dock: Rc<dyn Any>,
        sql: impl AsRef<str>,
        params: Rc<RefCell<Vec<Rc<dyn Any>>>>,
    ) -> Rc<RefCell<Vec<Rc<dyn Any>>>> {
        let mut out: Vec<Rc<dyn Any>> = Vec::new();
        if let Some(state) = dock.downcast_ref::<PgPoolState>() {
            state.8.borrow_mut().clear();
            if state.6.load(Ordering::SeqCst) {
                *state.8.borrow_mut() = "postgres pool is closed".to_string();
            } else {
                match ensure_runtime(state) {
                    Err(err) => *state.8.borrow_mut() = err,
                    Ok(rt) => {
                        let pinned_client =
                            state.7.borrow().as_ref().map(|(c, sc, _)| (c.clone(), sc.clone()));
                        let url_owned = state.0.clone();
                        let extra_owned = state.9.clone();
                        let max_idle = if state.1 < 1 { 1_usize } else { state.1 as usize };
                        let idle_timeout_ms = state.2;
                        let idle_pool = state.4.clone();
                        let semaphore = state.5.clone();
                        let closed_flag = state.6.clone();
                        let driver_rt = rt.clone();
                        let boxed_params = box_params(&params);
                        let sql_owned = sql.as_ref().to_string();
                        let run_fut = async move {
                            let mut permit_guard: Option<tokio::sync::OwnedSemaphorePermit> = None;
                            let (client, stmt_cache, should_return) =
                                if let Some((pinned, pinned_cache)) = pinned_client {
                                    (pinned, pinned_cache, false)
                                } else {
                                    let (c, sc, permit) = acquire_pooled_or_fresh(
                                        &url_owned,
                                        &extra_owned,
                                        idle_timeout_ms,
                                        &idle_pool,
                                        &semaphore,
                                        &driver_rt,
                                    )
                                    .await?;
                                    permit_guard = Some(permit);
                                    (c, sc, true)
                                };
                            let param_refs: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> =
                                boxed_params
                                    .iter()
                                    .map(|p| p.as_ref() as &(dyn tokio_postgres::types::ToSql + Sync))
                                    .collect();
                            let cached_stmt =
                                stmt_cache.lock().ok().and_then(|g| g.get(sql_owned.as_str()).cloned());
                            let query_res = match cached_stmt {
                                Some(stmt) => client.query(&stmt, &param_refs).await,
                                None => match client.prepare(sql_owned.as_str()).await {
                                    Ok(stmt) => {
                                        if let Ok(mut g) = stmt_cache.lock() {
                                            if g.len() >= 128 {
                                                g.clear();
                                            }
                                            g.insert(sql_owned.clone(), stmt.clone());
                                        }
                                        client.query(&stmt, &param_refs).await
                                    }
                                    Err(_) => client.query(sql_owned.as_str(), &param_refs).await,
                                },
                            };
                            if should_return
                                && !client.is_closed()
                                && !closed_flag.load(Ordering::SeqCst)
                            {
                                if let Ok(mut idle_vec) = idle_pool.lock() {
                                    if idle_vec.len() < max_idle {
                                        idle_vec.push((client, Instant::now(), stmt_cache));
                                    }
                                }
                            }
                            drop(permit_guard);
                            let rows =
                                query_res.map_err(|err| format!("postgres query failed: {}", err))?;
                            let mut decoded_rows: Vec<Vec<(String, PgDecodedCell)>> =
                                Vec::with_capacity(rows.len());
                            for row in rows {
                                decoded_rows.push(decode_row(&row)?);
                            }
                            Ok::<_, String>(decoded_rows)
                        };
                        match run_on_runtime(&rt, run_fut, "postgres query channel closed").await {
                            Ok(decoded_rows) => {
                                out.reserve(decoded_rows.len());
                                for row_entries in decoded_rows {
                                    out.push(box_row(row_entries));
                                }
                            }
                            Err(err) => *state.8.borrow_mut() = err,
                        }
                    }
                }
            }
        }
        Rc::new(RefCell::new(out))
    }

    pub async fn query_first(
        dock: Rc<dyn Any>,
        sql: impl AsRef<str>,
        params: Rc<RefCell<Vec<Rc<dyn Any>>>>,
    ) -> Rc<dyn Any> {
        let mut answer: Rc<dyn Any> = Rc::new(());
        if let Some(state) = dock.downcast_ref::<PgPoolState>() {
            state.8.borrow_mut().clear();
            if state.6.load(Ordering::SeqCst) {
                *state.8.borrow_mut() = "postgres pool is closed".to_string();
            } else {
                match ensure_runtime(state) {
                    Err(err) => *state.8.borrow_mut() = err,
                    Ok(rt) => {
                        let pinned_client =
                            state.7.borrow().as_ref().map(|(c, sc, _)| (c.clone(), sc.clone()));
                        let url_owned = state.0.clone();
                        let extra_owned = state.9.clone();
                        let max_idle = if state.1 < 1 { 1_usize } else { state.1 as usize };
                        let idle_timeout_ms = state.2;
                        let idle_pool = state.4.clone();
                        let semaphore = state.5.clone();
                        let closed_flag = state.6.clone();
                        let driver_rt = rt.clone();
                        let boxed_params = box_params(&params);
                        let sql_owned = sql.as_ref().to_string();
                        let run_fut = async move {
                            let mut permit_guard: Option<tokio::sync::OwnedSemaphorePermit> = None;
                            let (client, stmt_cache, should_return) =
                                if let Some((pinned, pinned_cache)) = pinned_client {
                                    (pinned, pinned_cache, false)
                                } else {
                                    let (c, sc, permit) = acquire_pooled_or_fresh(
                                        &url_owned,
                                        &extra_owned,
                                        idle_timeout_ms,
                                        &idle_pool,
                                        &semaphore,
                                        &driver_rt,
                                    )
                                    .await?;
                                    permit_guard = Some(permit);
                                    (c, sc, true)
                                };
                            let param_refs: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> =
                                boxed_params
                                    .iter()
                                    .map(|p| p.as_ref() as &(dyn tokio_postgres::types::ToSql + Sync))
                                    .collect();
                            let cached_stmt =
                                stmt_cache.lock().ok().and_then(|g| g.get(sql_owned.as_str()).cloned());
                            let prepared_stmt = match cached_stmt {
                                Some(stmt) => Some(stmt),
                                None => match client.prepare(sql_owned.as_str()).await {
                                    Ok(stmt) => {
                                        if let Ok(mut g) = stmt_cache.lock() {
                                            if g.len() >= 128 {
                                                g.clear();
                                            }
                                            g.insert(sql_owned.clone(), stmt.clone());
                                        }
                                        Some(stmt)
                                    }
                                    Err(_) => None,
                                },
                            };
                            let raw_stream_res = match &prepared_stmt {
                                Some(stmt) => client.query_raw(stmt, param_refs).await,
                                None => client.query_raw(sql_owned.as_str(), param_refs).await,
                            };
                            let first_row_res = match raw_stream_res {
                                Ok(row_stream) => {
                                    let mut pinned_stream = std::pin::pin!(row_stream);
                                    match futures_util::StreamExt::next(&mut pinned_stream).await {
                                        Some(Ok(row)) => Ok(Some(row)),
                                        Some(Err(err)) => {
                                            Err(format!("postgres query failed: {}", err))
                                        }
                                        None => Ok(None),
                                    }
                                }
                                Err(err) => Err(format!("postgres query failed: {}", err)),
                            };
                            if should_return
                                && !client.is_closed()
                                && !closed_flag.load(Ordering::SeqCst)
                            {
                                if let Ok(mut idle_vec) = idle_pool.lock() {
                                    if idle_vec.len() < max_idle {
                                        idle_vec.push((client, Instant::now(), stmt_cache));
                                    }
                                }
                            }
                            drop(permit_guard);
                            match first_row_res? {
                                None => Ok::<_, String>(None),
                                Some(row) => Ok(Some(decode_row(&row)?)),
                            }
                        };
                        match run_on_runtime(&rt, run_fut, "postgres query channel closed").await {
                            Ok(Some(row_entries)) => answer = box_row(row_entries),
                            Ok(None) => {}
                            Err(err) => *state.8.borrow_mut() = err,
                        }
                    }
                }
            }
        }
        answer
    }

    pub async fn execute(
        dock: Rc<dyn Any>,
        sql: impl AsRef<str>,
        params: Rc<RefCell<Vec<Rc<dyn Any>>>>,
    ) -> i64 {
        let mut count = 0_i64;
        if let Some(state) = dock.downcast_ref::<PgPoolState>() {
            state.8.borrow_mut().clear();
            if state.6.load(Ordering::SeqCst) {
                *state.8.borrow_mut() = "postgres pool is closed".to_string();
            } else {
                match ensure_runtime(state) {
                    Err(err) => *state.8.borrow_mut() = err,
                    Ok(rt) => {
                        let pinned_client =
                            state.7.borrow().as_ref().map(|(c, sc, _)| (c.clone(), sc.clone()));
                        let url_owned = state.0.clone();
                        let extra_owned = state.9.clone();
                        let max_idle = if state.1 < 1 { 1_usize } else { state.1 as usize };
                        let idle_timeout_ms = state.2;
                        let idle_pool = state.4.clone();
                        let semaphore = state.5.clone();
                        let closed_flag = state.6.clone();
                        let driver_rt = rt.clone();
                        let boxed_params = box_params(&params);
                        let sql_owned = sql.as_ref().to_string();
                        let run_fut = async move {
                            let mut permit_guard: Option<tokio::sync::OwnedSemaphorePermit> = None;
                            let (client, stmt_cache, should_return) =
                                if let Some((pinned, pinned_cache)) = pinned_client {
                                    (pinned, pinned_cache, false)
                                } else {
                                    let (c, sc, permit) = acquire_pooled_or_fresh(
                                        &url_owned,
                                        &extra_owned,
                                        idle_timeout_ms,
                                        &idle_pool,
                                        &semaphore,
                                        &driver_rt,
                                    )
                                    .await?;
                                    permit_guard = Some(permit);
                                    (c, sc, true)
                                };
                            let param_refs: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> =
                                boxed_params
                                    .iter()
                                    .map(|p| p.as_ref() as &(dyn tokio_postgres::types::ToSql + Sync))
                                    .collect();
                            let cached_stmt =
                                stmt_cache.lock().ok().and_then(|g| g.get(sql_owned.as_str()).cloned());
                            let exec_res = match cached_stmt {
                                Some(stmt) => client.execute(&stmt, &param_refs).await,
                                None => match client.prepare(sql_owned.as_str()).await {
                                    Ok(stmt) => {
                                        if let Ok(mut g) = stmt_cache.lock() {
                                            if g.len() >= 128 {
                                                g.clear();
                                            }
                                            g.insert(sql_owned.clone(), stmt.clone());
                                        }
                                        client.execute(&stmt, &param_refs).await
                                    }
                                    Err(_) => client.execute(sql_owned.as_str(), &param_refs).await,
                                },
                            };
                            if should_return
                                && !client.is_closed()
                                && !closed_flag.load(Ordering::SeqCst)
                            {
                                if let Ok(mut idle_vec) = idle_pool.lock() {
                                    if idle_vec.len() < max_idle {
                                        idle_vec.push((client, Instant::now(), stmt_cache));
                                    }
                                }
                            }
                            drop(permit_guard);
                            exec_res
                                .map(|n| n as i64)
                                .map_err(|err| format!("postgres execute failed: {}", err))
                        };
                        match run_on_runtime(&rt, run_fut, "postgres execute channel closed").await
                        {
                            Ok(n) => count = n,
                            Err(err) => *state.8.borrow_mut() = err,
                        }
                    }
                }
            }
        }
        count
    }

    pub async fn checkout_client(dock: Rc<dyn Any>) -> Rc<dyn Any> {
        if let Some(state) = dock.downcast_ref::<PgPoolState>() {
            if state.6.load(Ordering::SeqCst) {
                return Rc::new((
                    state.0.clone(),
                    1_i64,
                    0_i64,
                    state.3.clone(),
                    state.4.clone(),
                    state.5.clone(),
                    state.6.clone(),
                    RefCell::new(None::<PgPinnedClient>),
                    RefCell::new("postgres pool is closed".to_string()),
                    state.9.clone(),
                )) as Rc<dyn Any>;
            }
            match ensure_runtime(state) {
                Err(err) => Rc::new((
                    state.0.clone(),
                    1_i64,
                    0_i64,
                    state.3.clone(),
                    state.4.clone(),
                    state.5.clone(),
                    state.6.clone(),
                    RefCell::new(None::<PgPinnedClient>),
                    RefCell::new(err),
                    state.9.clone(),
                )) as Rc<dyn Any>,
                Ok(rt) => {
                    let url_owned = state.0.clone();
                    let extra_owned = state.9.clone();
                    let idle_timeout_ms = state.2;
                    let idle_pool = state.4.clone();
                    let semaphore = state.5.clone();
                    let driver_rt = rt.clone();
                    let checkout_fut = async move {
                        acquire_pooled_or_fresh(
                            &url_owned,
                            &extra_owned,
                            idle_timeout_ms,
                            &idle_pool,
                            &semaphore,
                            &driver_rt,
                        )
                        .await
                    };
                    match run_on_runtime(&rt, checkout_fut, "postgres checkout channel closed")
                        .await
                    {
                        Ok((client, stmt_cache, permit)) => Rc::new((
                            state.0.clone(),
                            state.1,
                            state.2,
                            state.3.clone(),
                            state.4.clone(),
                            state.5.clone(),
                            state.6.clone(),
                            RefCell::new(Some((client, stmt_cache, Some(permit)))),
                            RefCell::new(String::new()),
                            state.9.clone(),
                        )) as Rc<dyn Any>,
                        Err(err) => Rc::new((
                            state.0.clone(),
                            1_i64,
                            0_i64,
                            state.3.clone(),
                            state.4.clone(),
                            state.5.clone(),
                            state.6.clone(),
                            RefCell::new(None::<PgPinnedClient>),
                            RefCell::new(err),
                            state.9.clone(),
                        )) as Rc<dyn Any>,
                    }
                }
            }
        } else {
            Rc::new((
                String::new(),
                1_i64,
                0_i64,
                Arc::new(Mutex::new(None::<Arc<tokio::runtime::Runtime>>)),
                Arc::new(Mutex::new(Vec::<PgPooledClient>::new())),
                Arc::new(tokio::sync::Semaphore::new(1)),
                Arc::new(AtomicBool::new(true)),
                RefCell::new(None::<PgPinnedClient>),
                RefCell::new("invalid postgres handle".to_string()),
                (String::new(), 0_i64, String::new()),
            )) as Rc<dyn Any>
        }
    }

    pub fn release_client(dock: Rc<dyn Any>) {
        if let Some(state) = dock.downcast_ref::<PgPoolState>() {
            if let Some((client, stmt_cache, permit)) = state.7.borrow_mut().take() {
                let max_idle = if state.1 < 1 { 1_usize } else { state.1 as usize };
                let idle_timeout_ms = state.2;
                if !client.is_closed() && !state.6.load(Ordering::SeqCst) {
                    if let Ok(mut idle_vec) = state.4.lock() {
                        if idle_timeout_ms > 0 {
                            idle_vec.retain(|(c, ts, _)| {
                                !c.is_closed() && (ts.elapsed().as_millis() as i64) < idle_timeout_ms
                            });
                        }
                        if idle_vec.len() < max_idle {
                            idle_vec.push((client, Instant::now(), stmt_cache));
                        }
                    }
                }
                drop(permit);
            }
        }
    }

    pub fn discard_client(dock: Rc<dyn Any>) {
        if let Some(state) = dock.downcast_ref::<PgPoolState>() {
            let _ = state.7.borrow_mut().take();
        }
    }

    pub async fn close(dock: Rc<dyn Any>) {
        if let Some(state) = dock.downcast_ref::<PgPoolState>() {
            state.6.store(true, Ordering::SeqCst);
            state.5.close();
            let _ = state.7.borrow_mut().take();
            if let Ok(mut idle_vec) = state.4.lock() {
                idle_vec.clear();
            }
            let taken_rt = match state.3.lock() {
                Ok(mut guard) => guard.take(),
                Err(_) => None,
            };
            if let Some(arc_rt) = taken_rt {
                if tokio::runtime::Handle::try_current().is_ok() {
                    std::thread::spawn(move || {
                        drop(arc_rt);
                    });
                } else {
                    drop(arc_rt);
                }
            }
        }
    }
}
