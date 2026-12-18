// Rust PostgreSQL application client runtime shim wrapping `tokio-postgres` + `tokio-postgres-rustls`.
// Reached through `native/rust/postgres.term` via `bind postgres-client, name 'global:postgres-client'`.
mod postgres_client {
    use std::any::Any;
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::future::Future;
    use std::pin::Pin;
    use std::rc::Rc;
    use std::sync::{Arc, Mutex};

    type PgClientState = (
        Arc<tokio::runtime::Runtime>,
        RefCell<String>,
        RefCell<Option<Arc<tokio_postgres::Client>>>,
        &'static tokio::task::LocalKey<Arc<tokio_postgres::Client>>,
        RefCell<String>,
        Arc<Mutex<Vec<Arc<tokio_postgres::Client>>>>,
    );

    type PgRowMap = HashMap<String, Option<String>>;

    struct PgCell(Option<String>);

    fn days_to_ymd(z_in: i64) -> (i64, u32, u32) {
        let z = z_in + 719468;
        let era = if z >= 0 { z } else { z - 146096 } / 146097;
        let doe = (z - era * 146097) as u64;
        let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
        let y = (yoe as i64) + era * 400;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let d = doy - (153 * mp + 2) / 5 + 1;
        let m = if mp < 10 { mp + 3 } else { mp - 9 };
        let year = if m <= 2 { y + 1 } else { y };
        (year, m as u32, d as u32)
    }

    fn format_numeric(raw: &[u8]) -> String {
        if raw.len() < 8 {
            return String::from_utf8_lossy(raw).into_owned();
        }
        let ndigits = u16::from_be_bytes([raw[0], raw[1]]) as usize;
        let weight = i16::from_be_bytes([raw[2], raw[3]]) as i32;
        let sign = u16::from_be_bytes([raw[4], raw[5]]);
        let dscale = u16::from_be_bytes([raw[6], raw[7]]) as usize;
        if sign == 0xC000 {
            return "NaN".to_string();
        }
        if sign == 0xD000 {
            return "Infinity".to_string();
        }
        if sign == 0xF000 {
            return "-Infinity".to_string();
        }
        let mut groups: Vec<u16> = Vec::with_capacity(ndigits);
        for i in 0..ndigits {
            let off = 8 + i * 2;
            if off + 1 < raw.len() {
                groups.push(u16::from_be_bytes([raw[off], raw[off + 1]]));
            }
        }
        let mut out = String::new();
        if sign == 0x4000 {
            out.push('-');
        }
        if groups.is_empty() {
            out.push('0');
            if dscale > 0 {
                out.push('.');
                for _ in 0..dscale {
                    out.push('0');
                }
            }
            return out;
        }
        if weight < 0 {
            out.push('0');
        } else {
            for idx in 0..=(weight as usize) {
                let d = if idx < groups.len() { groups[idx] } else { 0 };
                if idx == 0 {
                    out.push_str(&d.to_string());
                } else {
                    out.push_str(&format!("{:04}", d));
                }
            }
        }
        if dscale > 0 {
            out.push('.');
            let mut frac = String::new();
            let start_idx: i32 = if weight < 0 { 0 } else { weight + 1 };
            if weight < -1 {
                for _ in (weight + 1)..0 {
                    frac.push_str("0000");
                }
            }
            let mut g_idx = start_idx as usize;
            while frac.len() < dscale {
                let d = if g_idx < groups.len() { groups[g_idx] } else { 0 };
                frac.push_str(&format!("{:04}", d));
                g_idx += 1;
            }
            out.push_str(&frac[..dscale]);
        }
        out
    }

    impl<'a> tokio_postgres::types::FromSql<'a> for PgCell {
        fn from_sql(
            ty: &tokio_postgres::types::Type,
            raw: &'a [u8],
        ) -> Result<Self, Box<dyn std::error::Error + Sync + Send>> {
            let s = match *ty {
                tokio_postgres::types::Type::UUID if raw.len() == 16 => format!(
                    "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
                    raw[0], raw[1], raw[2], raw[3], raw[4], raw[5], raw[6], raw[7],
                    raw[8], raw[9], raw[10], raw[11], raw[12], raw[13], raw[14], raw[15]
                ),
                tokio_postgres::types::Type::JSON => String::from_utf8_lossy(raw).into_owned(),
                tokio_postgres::types::Type::JSONB => {
                    if raw.first() == Some(&1u8) {
                        String::from_utf8_lossy(&raw[1..]).into_owned()
                    } else {
                        String::from_utf8_lossy(raw).into_owned()
                    }
                }
                tokio_postgres::types::Type::DATE if raw.len() == 4 => {
                    let pg_days = i32::from_be_bytes([raw[0], raw[1], raw[2], raw[3]]) as i64;
                    let (y, m, d) = days_to_ymd(pg_days + 10957);
                    format!("{:04}-{:02}-{:02}", y, m, d)
                }
                tokio_postgres::types::Type::TIMESTAMP | tokio_postgres::types::Type::TIMESTAMPTZ
                    if raw.len() == 8 =>
                {
                    let pg_us = i64::from_be_bytes([
                        raw[0], raw[1], raw[2], raw[3], raw[4], raw[5], raw[6], raw[7],
                    ]);
                    let unix_us = pg_us + 946_684_800_000_000_i64;
                    let secs = unix_us.div_euclid(1_000_000);
                    let sub_us = unix_us.rem_euclid(1_000_000) as u32;
                    let days = secs.div_euclid(86_400);
                    let rem_s = secs.rem_euclid(86_400) as u32;
                    let (y, m, d) = days_to_ymd(days);
                    let hh = rem_s / 3600;
                    let mm = (rem_s % 3600) / 60;
                    let ss = rem_s % 60;
                    let suffix = if *ty == tokio_postgres::types::Type::TIMESTAMPTZ {
                        "Z"
                    } else {
                        ""
                    };
                    if sub_us == 0 {
                        format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}{}", y, m, d, hh, mm, ss, suffix)
                    } else {
                        format!(
                            "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:06}{}",
                            y, m, d, hh, mm, ss, sub_us, suffix
                        )
                    }
                }
                tokio_postgres::types::Type::NUMERIC => format_numeric(raw),
                _ => String::from_utf8_lossy(raw).into_owned(),
            };
            Ok(PgCell(Some(s)))
        }

        fn from_sql_null(
            _ty: &tokio_postgres::types::Type,
        ) -> Result<Self, Box<dyn std::error::Error + Sync + Send>> {
            Ok(PgCell(None))
        }

        fn accepts(_ty: &tokio_postgres::types::Type) -> bool {
            true
        }
    }

    fn box_params(
        params: &Rc<RefCell<Vec<Rc<dyn Any>>>>,
    ) -> Vec<Box<dyn tokio_postgres::types::ToSql + Sync + Send>> {
        params
            .borrow()
            .iter()
            .map(|item| -> Box<dyn tokio_postgres::types::ToSql + Sync + Send> {
                if let Some(s) = item.downcast_ref::<String>() {
                    Box::new(s.clone())
                } else if let Some(n) = item.downcast_ref::<i64>() {
                    Box::new(*n)
                } else if let Some(f) = item.downcast_ref::<f64>() {
                    Box::new(*f)
                } else if let Some(b) = item.downcast_ref::<bool>() {
                    Box::new(*b)
                } else if let Some(raw) = item.downcast_ref::<Vec<u8>>() {
                    Box::new(raw.clone())
                } else if let Some(json) = item.downcast_ref::<serde_json::Value>() {
                    match json {
                        serde_json::Value::String(s) => Box::new(s.clone()),
                        serde_json::Value::Bool(b) => Box::new(*b),
                        serde_json::Value::Number(num) => {
                            if let Some(i) = num.as_i64() {
                                Box::new(i)
                            } else if let Some(f) = num.as_f64() {
                                Box::new(f)
                            } else {
                                Box::new(Option::<String>::None)
                            }
                        }
                        serde_json::Value::Null => Box::new(Option::<String>::None),
                        other => Box::new(other.to_string()),
                    }
                } else {
                    Box::new(Option::<String>::None)
                }
            })
            .collect()
    }

    async fn connect_once(
        driver_rt: Arc<tokio::runtime::Runtime>,
        url_str: String,
    ) -> Result<Arc<tokio_postgres::Client>, String> {
        let lower = url_str.to_ascii_lowercase();
        let disable_tls = lower.contains("sslmode=disable");
        let require_tls = lower.contains("sslmode=require")
            || lower.contains("sslmode=verify-ca")
            || lower.contains("sslmode=verify-full");
        if !disable_tls {
            let mut root_store = rustls::RootCertStore::empty();
            for cert in rustls_native_certs::load_native_certs().certs {
                let _ = root_store.add(cert);
            }
            let tls_config = rustls::ClientConfig::builder()
                .with_root_certificates(root_store)
                .with_no_client_auth();
            let tls = tokio_postgres_rustls::MakeRustlsConnect::new(tls_config);
            match tokio_postgres::connect(url_str.as_str(), tls).await {
                Ok((client, connection)) => {
                    driver_rt.spawn(async move {
                        let _ = connection.await;
                    });
                    return Ok(Arc::new(client));
                }
                Err(err) => {
                    if require_tls {
                        return Err(err.to_string());
                    }
                }
            }
        }
        match tokio_postgres::connect(url_str.as_str(), tokio_postgres::NoTls).await {
            Ok((client, connection)) => {
                driver_rt.spawn(async move {
                    let _ = connection.await;
                });
                Ok(Arc::new(client))
            }
            Err(err) => Err(err.to_string()),
        }
    }

    async fn run_on_runtime<T: Send + 'static>(
        rt: &Arc<tokio::runtime::Runtime>,
        fut: impl Future<Output = Result<T, String>> + Send + 'static,
        closed_msg: &str,
    ) -> Result<T, String> {
        if tokio::runtime::Handle::try_current().is_ok() {
            let (tx, rx) = tokio::sync::oneshot::channel();
            rt.spawn(async move {
                let _ = tx.send(fut.await);
            });
            rx.await.unwrap_or_else(|_| Err(closed_msg.to_string()))
        } else {
            rt.block_on(fut)
        }
    }

    pub fn make_state() -> Rc<dyn Any> {
        tokio::task_local! {
            static PG_TX_CLIENT: Arc<tokio_postgres::Client>;
        }
        let rt = Arc::new(
            tokio::runtime::Builder::new_multi_thread()
                .worker_threads(2)
                .enable_all()
                .build()
                .expect("tokio runtime for postgres failed"),
        );
        let key: &'static tokio::task::LocalKey<Arc<tokio_postgres::Client>> = &PG_TX_CLIENT;
        let idle_pool: Arc<Mutex<Vec<Arc<tokio_postgres::Client>>>> = Arc::new(Mutex::new(Vec::new()));
        let state: PgClientState = (
            rt,
            RefCell::new(String::new()),
            RefCell::new(None),
            key,
            RefCell::new(String::new()),
            idle_pool,
        );
        Rc::new(state) as Rc<dyn Any>
    }

    pub fn take_error(state: Rc<dyn Any>) -> String {
        let st = state
            .downcast_ref::<PgClientState>()
            .expect("invalid postgres state");
        let mut slot = st.4.borrow_mut();
        std::mem::take(&mut *slot)
    }

    pub async fn connect(state: Rc<dyn Any>, url: String) {
        let st = state
            .downcast_ref::<PgClientState>()
            .expect("invalid postgres state");
        st.4.borrow_mut().clear();
        if let Ok(mut pool) = st.5.lock() {
            pool.clear();
        }
        let target = if url.is_empty() {
            std::env::var("DATABASE_URL").unwrap_or_default()
        } else {
            url
        };
        *st.1.borrow_mut() = target.clone();
        if target.is_empty() {
            *st.2.borrow_mut() = None;
            *st.4.borrow_mut() = "postgres connect failed: missing connection URL".to_string();
        } else {
            let rt = st.0.clone();
            let driver_rt = rt.clone();
            let connected = run_on_runtime(
                &rt,
                connect_once(driver_rt, target),
                "postgres connect channel closed",
            )
            .await;
            match connected {
                Ok(client) => *st.2.borrow_mut() = Some(client),
                Err(err) => {
                    *st.2.borrow_mut() = None;
                    *st.4.borrow_mut() = format!("postgres connect failed: {}", err);
                }
            }
        }
    }

    pub async fn query_raw(
        state: Rc<dyn Any>,
        sql: String,
        params: Rc<RefCell<Vec<Rc<dyn Any>>>>,
    ) -> Vec<Rc<dyn Any>> {
        let st = state
            .downcast_ref::<PgClientState>()
            .expect("invalid postgres state");
        st.4.borrow_mut().clear();
        let client_opt = st
            .3
            .try_with(|c| c.clone())
            .ok()
            .or_else(|| st.2.borrow().clone());
        let mut out_rows: Vec<Rc<dyn Any>> = Vec::new();
        if let Some(client) = client_opt {
            let boxed_params = box_params(&params);
            let rt = st.0.clone();
            let run_fut = async move {
                let refs: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = boxed_params
                    .iter()
                    .map(|p| p.as_ref() as &(dyn tokio_postgres::types::ToSql + Sync))
                    .collect();
                let rows = client
                    .query(sql.as_str(), &refs)
                    .await
                    .map_err(|e| e.to_string())?;
                let mut decoded: Vec<PgRowMap> = Vec::with_capacity(rows.len());
                for row in rows {
                    let mut map = HashMap::with_capacity(row.columns().len());
                    for (idx, col) in row.columns().iter().enumerate() {
                        let val: Option<String> = match *col.type_() {
                            tokio_postgres::types::Type::BOOL => row
                                .try_get::<_, Option<bool>>(idx)
                                .ok()
                                .flatten()
                                .map(|v| {
                                    if v {
                                        "true".to_string()
                                    } else {
                                        "false".to_string()
                                    }
                                }),
                            tokio_postgres::types::Type::INT2 => row
                                .try_get::<_, Option<i16>>(idx)
                                .ok()
                                .flatten()
                                .map(|v| v.to_string()),
                            tokio_postgres::types::Type::INT4 => row
                                .try_get::<_, Option<i32>>(idx)
                                .ok()
                                .flatten()
                                .map(|v| v.to_string()),
                            tokio_postgres::types::Type::INT8 => row
                                .try_get::<_, Option<i64>>(idx)
                                .ok()
                                .flatten()
                                .map(|v| v.to_string()),
                            tokio_postgres::types::Type::FLOAT4 => row
                                .try_get::<_, Option<f32>>(idx)
                                .ok()
                                .flatten()
                                .map(|v| v.to_string()),
                            tokio_postgres::types::Type::FLOAT8 => row
                                .try_get::<_, Option<f64>>(idx)
                                .ok()
                                .flatten()
                                .map(|v| v.to_string()),
                            tokio_postgres::types::Type::BYTEA => row
                                .try_get::<_, Option<Vec<u8>>>(idx)
                                .ok()
                                .flatten()
                                .map(|v| String::from_utf8_lossy(&v).into_owned()),
                            tokio_postgres::types::Type::UUID
                            | tokio_postgres::types::Type::JSON
                            | tokio_postgres::types::Type::JSONB
                            | tokio_postgres::types::Type::TIMESTAMPTZ
                            | tokio_postgres::types::Type::TIMESTAMP
                            | tokio_postgres::types::Type::DATE
                            | tokio_postgres::types::Type::NUMERIC => {
                                row.try_get::<_, PgCell>(idx).ok().and_then(|c| c.0)
                            }
                            _ => row
                                .try_get::<_, Option<String>>(idx)
                                .ok()
                                .flatten()
                                .or_else(|| row.try_get::<_, PgCell>(idx).ok().and_then(|c| c.0)),
                        };
                        map.insert(col.name().to_string(), val);
                    }
                    decoded.push(map);
                }
                Ok::<_, String>(decoded)
            };
            let fetched = run_on_runtime(&rt, run_fut, "postgres query channel closed").await;
            match fetched {
                Ok(maps) => {
                    for map in maps {
                        out_rows.push(Rc::new(map) as Rc<dyn Any>);
                    }
                }
                Err(err) => *st.4.borrow_mut() = format!("postgres query failed: {}", err),
            }
        } else {
            *st.4.borrow_mut() = "postgres: no connection. Call connect first".to_string();
        }
        out_rows
    }

    pub async fn run(state: Rc<dyn Any>, sql: String, params: Rc<RefCell<Vec<Rc<dyn Any>>>>) {
        let st = state
            .downcast_ref::<PgClientState>()
            .expect("invalid postgres state");
        st.4.borrow_mut().clear();
        let client_opt = st
            .3
            .try_with(|c| c.clone())
            .ok()
            .or_else(|| st.2.borrow().clone());
        if let Some(client) = client_opt {
            let boxed_params = box_params(&params);
            let rt = st.0.clone();
            let exec_fut = async move {
                let refs: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = boxed_params
                    .iter()
                    .map(|p| p.as_ref() as &(dyn tokio_postgres::types::ToSql + Sync))
                    .collect();
                client
                    .execute(sql.as_str(), &refs)
                    .await
                    .map(|_| ())
                    .map_err(|e| e.to_string())
            };
            let result = run_on_runtime(&rt, exec_fut, "postgres execute channel closed").await;
            if let Err(err) = result {
                *st.4.borrow_mut() = format!("postgres run failed: {}", err);
            }
        } else {
            *st.4.borrow_mut() = "postgres: no connection. Call connect first".to_string();
        }
    }

    pub async fn open_tx_client(state: Rc<dyn Any>) -> Rc<dyn Any> {
        let st = state
            .downcast_ref::<PgClientState>()
            .expect("invalid postgres state");
        st.4.borrow_mut().clear();
        let mut reused: Option<Arc<tokio_postgres::Client>> = None;
        if let Ok(mut pool) = st.5.lock() {
            while let Some(candidate) = pool.pop() {
                if !candidate.is_closed() {
                    reused = Some(candidate);
                    break;
                }
            }
        }
        let opened: Option<Arc<tokio_postgres::Client>> = if let Some(client) = reused {
            Some(client)
        } else {
            let url = st.1.borrow().clone();
            let rt = st.0.clone();
            if url.is_empty() {
                *st.4.borrow_mut() =
                    "postgres transaction failed: no connection. Call connect first".to_string();
                None
            } else {
                let driver_rt = rt.clone();
                let connected = run_on_runtime(
                    &rt,
                    connect_once(driver_rt, url),
                    "postgres transaction connect channel closed",
                )
                .await;
                match connected {
                    Ok(client) => Some(client),
                    Err(err) => {
                        *st.4.borrow_mut() =
                            format!("postgres transaction connect failed: {}", err);
                        None
                    }
                }
            }
        };
        Rc::new(opened) as Rc<dyn Any>
    }

    pub async fn in_tx_scope_typed<R: 'static>(
        state: Rc<dyn Any>,
        tx_client: Rc<dyn Any>,
        work: Rc<dyn Fn() -> Pin<Box<dyn Future<Output = R>>>>,
    ) -> R {
        let st = state
            .downcast_ref::<PgClientState>()
            .expect("invalid postgres state");
        let chosen = tx_client
            .downcast_ref::<Option<Arc<tokio_postgres::Client>>>()
            .and_then(|o| o.clone());
        let fut = work();
        if let Some(client) = chosen {
            let res = st.3.scope(client.clone(), fut).await;
            if !client.is_closed() {
                if let Ok(mut pool) = st.5.lock() {
                    if pool.len() < 16 {
                        pool.push(client);
                    }
                }
            }
            res
        } else {
            fut.await
        }
    }

    pub async fn in_tx_scope<R: 'static>(
        state: Rc<dyn Any>,
        tx_client: Rc<dyn Any>,
        work: Rc<dyn Fn() -> Pin<Box<dyn Future<Output = R>>>>,
    ) -> Rc<dyn Any> {
        let out = in_tx_scope_typed(state, tx_client, work).await;
        Rc::new(out) as Rc<dyn Any>
    }

    pub fn row_has(handle: Rc<dyn Any>, name: impl AsRef<str>) -> bool {
        handle
            .downcast_ref::<PgRowMap>()
            .is_some_and(|m| m.get(name.as_ref()).is_some_and(|v| v.is_some()))
    }

    pub fn row_field(handle: Rc<dyn Any>, name: impl AsRef<str>) -> String {
        handle
            .downcast_ref::<PgRowMap>()
            .and_then(|m| m.get(name.as_ref()).and_then(|v| v.clone()))
            .unwrap_or_default()
    }

    pub fn row_is_number(value: impl AsRef<str>) -> bool {
        let t = value.as_ref().trim();
        !t.is_empty() && t.parse::<f64>().is_ok_and(|n| n.is_finite())
    }

    pub fn row_parse_number(value: impl AsRef<str>) -> i64 {
        let t = value.as_ref().trim();
        t.parse::<i64>()
            .unwrap_or_else(|_| t.parse::<f64>().map(|f| f as i64).unwrap_or(0_i64))
    }

    pub fn row_is_boolean(value: impl AsRef<str>) -> bool {
        matches!(
            value.as_ref().trim().to_ascii_lowercase().as_str(),
            "true" | "false" | "t" | "f" | "1" | "0"
        )
    }

    pub fn row_parse_boolean(value: impl AsRef<str>) -> bool {
        matches!(
            value.as_ref().trim().to_ascii_lowercase().as_str(),
            "true" | "t" | "1"
        )
    }
}
