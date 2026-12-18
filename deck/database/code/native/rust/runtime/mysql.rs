// Rust MySQL native runtime shim wrapping `sqlx::MySqlPool`.
// Prepended via `bind mysql, name 'global:mysql'`.
mod mysql {
    use std::any::Any;
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::rc::Rc;

    type MysqlState = (
        RefCell<Option<sqlx::MySqlPool>>,
        RefCell<Option<sqlx::pool::PoolConnection<sqlx::MySql>>>,
        RefCell<String>,
        RefCell<String>,
        RefCell<String>,
    );

    type MysqlRowMap = HashMap<String, Option<String>>;

    fn empty_state(error: String, error_code: String, sql_state: String) -> MysqlState {
        (
            RefCell::new(None),
            RefCell::new(None),
            RefCell::new(error),
            RefCell::new(error_code),
            RefCell::new(sql_state),
        )
    }

    fn bind_query_params<'q>(
        mut q: sqlx::query::Query<'q, sqlx::MySql, sqlx::mysql::MySqlArguments>,
        parameters: &Rc<RefCell<Vec<Rc<dyn Any>>>>,
    ) -> sqlx::query::Query<'q, sqlx::MySql, sqlx::mysql::MySqlArguments> {
        for item in parameters.borrow().iter() {
            if let Some(s) = item.downcast_ref::<String>() {
                q = q.bind(s.clone());
            } else if let Some(n) = item.downcast_ref::<i64>() {
                q = q.bind(*n);
            } else if let Some(f) = item.downcast_ref::<f64>() {
                q = q.bind(*f);
            } else if let Some(b) = item.downcast_ref::<bool>() {
                q = q.bind(*b);
            } else {
                q = q.bind(Option::<String>::None);
            }
        }
        q
    }

    pub async fn connect(
        host: String,
        port: i64,
        user: String,
        password: String,
        database: String,
        tls: bool,
        max_connections: i64,
        connect_timeout_milliseconds: i64,
    ) -> Rc<dyn Any> {
        let mut opts = sqlx::mysql::MySqlConnectOptions::new()
            .host(&host)
            .port(port as u16)
            .username(&user)
            .password(&password)
            .ssl_mode(if tls {
                sqlx::mysql::MySqlSslMode::Required
            } else {
                sqlx::mysql::MySqlSslMode::Disabled
            });
        if !database.is_empty() {
            opts = opts.database(&database);
        }
        let pool_res = sqlx::mysql::MySqlPoolOptions::new()
            .max_connections(max_connections.max(1) as u32)
            .acquire_timeout(std::time::Duration::from_millis(
                connect_timeout_milliseconds.max(1) as u64,
            ))
            .connect_with(opts)
            .await;
        let state: MysqlState = match pool_res {
            Ok(pool) => (
                RefCell::new(Some(pool)),
                RefCell::new(None),
                RefCell::new(String::new()),
                RefCell::new(String::new()),
                RefCell::new(String::new()),
            ),
            Err(err) => empty_state(
                err.to_string(),
                "connection_failed".to_string(),
                "08S01".to_string(),
            ),
        };
        Rc::new(state) as Rc<dyn Any>
    }

    pub async fn close(handle: Rc<dyn Any>) {
        if let Some(st) = handle.downcast_ref::<MysqlState>() {
            let _ = st.1.borrow_mut().take();
            if let Some(pool) = st.0.borrow_mut().take() {
                pool.close().await;
            }
        }
    }

    pub async fn query(
        handle: Rc<dyn Any>,
        sql: String,
        parameters: Rc<RefCell<Vec<Rc<dyn Any>>>>,
    ) -> Vec<Rc<dyn Any>> {
        use sqlx::{Column, Row};
        let mut out: Vec<Rc<dyn Any>> = Vec::new();
        if let Some(st) = handle.downcast_ref::<MysqlState>() {
            st.2.borrow_mut().clear();
            st.3.borrow_mut().clear();
            st.4.borrow_mut().clear();
            let q = bind_query_params(sqlx::query(&sql), &parameters);
            let fetched = if let Some(mut conn) = st.1.borrow_mut().take() {
                let res = q.fetch_all(&mut *conn).await;
                *st.1.borrow_mut() = Some(conn);
                res
            } else if let Some(pool) = st.0.borrow().clone() {
                q.fetch_all(&pool).await
            } else {
                Err(sqlx::Error::PoolClosed)
            };
            match fetched {
                Ok(rows) => {
                    for row in rows {
                        let mut map: MysqlRowMap = HashMap::new();
                        for (idx, col) in row.columns().iter().enumerate() {
                            let val: Option<String> = row
                                .try_get::<Option<String>, _>(idx)
                                .ok()
                                .flatten()
                                .or_else(|| {
                                    row.try_get::<Option<i64>, _>(idx)
                                        .ok()
                                        .flatten()
                                        .map(|v| v.to_string())
                                })
                                .or_else(|| {
                                    row.try_get::<Option<f64>, _>(idx)
                                        .ok()
                                        .flatten()
                                        .map(|v| v.to_string())
                                })
                                .or_else(|| {
                                    row.try_get::<Option<bool>, _>(idx).ok().flatten().map(|v| {
                                        if v {
                                            "true".to_string()
                                        } else {
                                            "false".to_string()
                                        }
                                    })
                                });
                            map.insert(col.name().to_string(), val);
                        }
                        out.push(Rc::new(map) as Rc<dyn Any>);
                    }
                }
                Err(err) => {
                    *st.2.borrow_mut() = err.to_string();
                    *st.3.borrow_mut() = "query_failed".to_string();
                    *st.4.borrow_mut() = "HY000".to_string();
                }
            }
        }
        out
    }

    pub async fn execute(
        handle: Rc<dyn Any>,
        sql: String,
        parameters: Rc<RefCell<Vec<Rc<dyn Any>>>>,
    ) -> Rc<dyn Any> {
        let mut summary: (i64, i64, i64) = (0, 0, 0);
        if let Some(st) = handle.downcast_ref::<MysqlState>() {
            st.2.borrow_mut().clear();
            st.3.borrow_mut().clear();
            st.4.borrow_mut().clear();
            let q = bind_query_params(sqlx::query(&sql), &parameters);
            let executed = if let Some(mut conn) = st.1.borrow_mut().take() {
                let res = q.execute(&mut *conn).await;
                *st.1.borrow_mut() = Some(conn);
                res
            } else if let Some(pool) = st.0.borrow().clone() {
                q.execute(&pool).await
            } else {
                Err(sqlx::Error::PoolClosed)
            };
            match executed {
                Ok(res) => {
                    summary = (res.rows_affected() as i64, res.last_insert_id() as i64, 0);
                }
                Err(err) => {
                    *st.2.borrow_mut() = err.to_string();
                    *st.3.borrow_mut() = "execute_failed".to_string();
                    *st.4.borrow_mut() = "HY000".to_string();
                }
            }
        }
        Rc::new(summary) as Rc<dyn Any>
    }

    pub fn result_affected(raw: Rc<dyn Any>) -> i64 {
        raw.downcast_ref::<(i64, i64, i64)>().map(|t| t.0).unwrap_or(0)
    }

    pub fn result_insert_id(raw: Rc<dyn Any>) -> i64 {
        raw.downcast_ref::<(i64, i64, i64)>().map(|t| t.1).unwrap_or(0)
    }

    pub fn result_warnings(raw: Rc<dyn Any>) -> i64 {
        raw.downcast_ref::<(i64, i64, i64)>().map(|t| t.2).unwrap_or(0)
    }

    pub async fn checkout(handle: Rc<dyn Any>) -> Rc<dyn Any> {
        let tx_state: MysqlState = empty_state(String::new(), String::new(), String::new());
        if let Some(st) = handle.downcast_ref::<MysqlState>() {
            if let Some(pool) = st.0.borrow().clone() {
                match pool.acquire().await {
                    Ok(conn) => {
                        *tx_state.0.borrow_mut() = Some(pool);
                        *tx_state.1.borrow_mut() = Some(conn);
                    }
                    Err(err) => {
                        *tx_state.2.borrow_mut() = err.to_string();
                        *tx_state.3.borrow_mut() = "checkout_failed".to_string();
                        *tx_state.4.borrow_mut() = "08001".to_string();
                    }
                }
            } else {
                *tx_state.2.borrow_mut() = "MySQL pool is not connected".to_string();
                *tx_state.3.borrow_mut() = "not_connected".to_string();
                *tx_state.4.borrow_mut() = "08003".to_string();
            }
        }
        Rc::new(tx_state) as Rc<dyn Any>
    }

    pub async fn release(handle: Rc<dyn Any>) {
        if let Some(st) = handle.downcast_ref::<MysqlState>() {
            let _ = st.1.borrow_mut().take();
        }
    }

    async fn run_tx_command(handle: Rc<dyn Any>, cmd: &str, err_code: &str) {
        use sqlx::Executor;
        if let Some(st) = handle.downcast_ref::<MysqlState>() {
            if let Some(mut conn) = st.1.borrow_mut().take() {
                if let Err(err) = conn.execute(cmd).await {
                    *st.2.borrow_mut() = err.to_string();
                    *st.3.borrow_mut() = err_code.to_string();
                    *st.4.borrow_mut() = "25000".to_string();
                }
                *st.1.borrow_mut() = Some(conn);
            }
        }
    }

    pub async fn begin(handle: Rc<dyn Any>) {
        run_tx_command(handle, "BEGIN", "transaction_begin_failed").await;
    }

    pub async fn commit(handle: Rc<dyn Any>) {
        run_tx_command(handle, "COMMIT", "transaction_commit_failed").await;
    }

    pub async fn rollback(handle: Rc<dyn Any>) {
        run_tx_command(handle, "ROLLBACK", "transaction_rollback_failed").await;
    }

    pub fn take_error(handle: Rc<dyn Any>) -> String {
        handle
            .downcast_ref::<MysqlState>()
            .map(|st| std::mem::take(&mut *st.2.borrow_mut()))
            .unwrap_or_default()
    }

    pub fn take_error_code(handle: Rc<dyn Any>) -> String {
        handle
            .downcast_ref::<MysqlState>()
            .map(|st| std::mem::take(&mut *st.3.borrow_mut()))
            .unwrap_or_default()
    }

    pub fn take_sql_state(handle: Rc<dyn Any>) -> String {
        handle
            .downcast_ref::<MysqlState>()
            .map(|st| std::mem::take(&mut *st.4.borrow_mut()))
            .unwrap_or_default()
    }

    pub fn has_field(row: Rc<dyn Any>, name: impl AsRef<str>) -> bool {
        row.downcast_ref::<MysqlRowMap>()
            .is_some_and(|m| m.get(name.as_ref()).is_some_and(|v| v.is_some()))
    }

    pub fn field(row: Rc<dyn Any>, name: impl AsRef<str>) -> String {
        row.downcast_ref::<MysqlRowMap>()
            .and_then(|m| m.get(name.as_ref()).and_then(|v| v.clone()))
            .unwrap_or_default()
    }

    pub fn is_number(row: Rc<dyn Any>, name: impl AsRef<str>) -> bool {
        row.downcast_ref::<MysqlRowMap>()
            .and_then(|m| m.get(name.as_ref()).and_then(|v| v.as_deref()))
            .is_some_and(|s| {
                let t = s.trim();
                !t.is_empty() && t.parse::<f64>().is_ok_and(|n| n.is_finite())
            })
    }

    pub fn to_number(row: Rc<dyn Any>, name: impl AsRef<str>) -> i64 {
        row.downcast_ref::<MysqlRowMap>()
            .and_then(|m| m.get(name.as_ref()).and_then(|v| v.as_deref()))
            .map(|s| {
                let t = s.trim();
                t.parse::<i64>()
                    .unwrap_or_else(|_| t.parse::<f64>().map(|f| f as i64).unwrap_or(0))
            })
            .unwrap_or(0)
    }

    pub fn is_boolean(row: Rc<dyn Any>, name: impl AsRef<str>) -> bool {
        row.downcast_ref::<MysqlRowMap>()
            .and_then(|m| m.get(name.as_ref()).and_then(|v| v.as_deref()))
            .is_some_and(|s| {
                matches!(
                    s.trim().to_ascii_lowercase().as_str(),
                    "true" | "false" | "t" | "f" | "1" | "0"
                )
            })
    }

    pub fn to_boolean(row: Rc<dyn Any>, name: impl AsRef<str>) -> bool {
        row.downcast_ref::<MysqlRowMap>()
            .and_then(|m| m.get(name.as_ref()).and_then(|v| v.as_deref()))
            .is_some_and(|s| matches!(s.trim().to_ascii_lowercase().as_str(), "true" | "t" | "1"))
    }

    pub fn make_row(
        keys: Rc<RefCell<Vec<String>>>,
        values: Rc<RefCell<Vec<String>>>,
        present: Rc<RefCell<Vec<bool>>>,
    ) -> Rc<dyn Any> {
        let mut map: MysqlRowMap = HashMap::new();
        let ks = keys.borrow();
        let vs = values.borrow();
        let ps = present.borrow();
        for idx in 0..ks.len() {
            let val = if ps.get(idx).copied().unwrap_or(false) {
                vs.get(idx).cloned()
            } else {
                None
            };
            map.insert(ks[idx].clone(), val);
        }
        Rc::new(map) as Rc<dyn Any>
    }
}
