// SQLite driver over Rust `rusqlite::Connection` with typed error propagation (zero panics).
// Reached through `native/rust/database/sqlite.term`.
mod sqlite {
    use std::any::Any;
    use std::cell::RefCell;
    use std::rc::Rc;

    type SqliteHandle = (RefCell<Option<rusqlite::Connection>>, RefCell<String>);

    fn bind_params(params: &Rc<RefCell<Vec<Rc<dyn Any>>>>) -> Vec<rusqlite::types::Value> {
        params
            .borrow()
            .iter()
            .map(|item| {
                if let Some(s) = item.downcast_ref::<String>() {
                    rusqlite::types::Value::Text(s.clone())
                } else if let Some(n) = item.downcast_ref::<i64>() {
                    rusqlite::types::Value::Integer(*n)
                } else if let Some(f) = item.downcast_ref::<f64>() {
                    rusqlite::types::Value::Real(*f)
                } else if let Some(b) = item.downcast_ref::<bool>() {
                    rusqlite::types::Value::Integer(if *b { 1 } else { 0 })
                } else if let Some(raw) = item.downcast_ref::<Vec<u8>>() {
                    rusqlite::types::Value::Blob(raw.clone())
                } else {
                    rusqlite::types::Value::Null
                }
            })
            .collect()
    }

    fn decode_row(
        row: &rusqlite::Row<'_>,
        names: &[String],
    ) -> Result<Vec<(String, Rc<dyn Any>)>, String> {
        let mut entries: Vec<(String, Rc<dyn Any>)> = Vec::with_capacity(names.len());
        for (idx, name) in names.iter().enumerate() {
            let val: Rc<dyn Any> = match row.get_ref(idx) {
                Ok(rusqlite::types::ValueRef::Null) => Rc::new(()),
                Ok(rusqlite::types::ValueRef::Integer(n)) => Rc::new(n),
                Ok(rusqlite::types::ValueRef::Real(f)) => Rc::new(f),
                Ok(rusqlite::types::ValueRef::Text(b)) => {
                    Rc::new(String::from_utf8_lossy(b).into_owned())
                }
                Ok(rusqlite::types::ValueRef::Blob(b)) => Rc::new(b.to_vec()),
                Err(err) => return Err(format!("sqlite column '{}' decode failed: {}", name, err)),
            };
            entries.push((name.clone(), val));
        }
        Ok(entries)
    }

    pub fn take_error(dock: Rc<dyn Any>) -> String {
        match dock.downcast_ref::<SqliteHandle>() {
            Some((_, err_slot)) => std::mem::take(&mut *err_slot.borrow_mut()),
            None => "invalid sqlite handle".to_string(),
        }
    }

    pub fn open(path: impl AsRef<str>) -> Rc<dyn Any> {
        let p = path.as_ref();
        let opened = if p == ":memory:" {
            rusqlite::Connection::open_in_memory()
        } else {
            rusqlite::Connection::open(p)
        };
        match opened {
            Ok(conn) => Rc::new((RefCell::new(Some(conn)), RefCell::new(String::new()))) as Rc<dyn Any>,
            Err(err) => Rc::new((
                RefCell::new(None::<rusqlite::Connection>),
                RefCell::new(format!("sqlite open failed: {}", err)),
            )) as Rc<dyn Any>,
        }
    }

    pub fn exec(
        dock: Rc<dyn Any>,
        sql: impl AsRef<str>,
        params: Rc<RefCell<Vec<Rc<dyn Any>>>>,
    ) -> Rc<RefCell<Vec<i64>>> {
        let mut out = vec![0_i64, 0_i64];
        if let Some((slot, err_slot)) = dock.downcast_ref::<SqliteHandle>() {
            err_slot.borrow_mut().clear();
            let guard = slot.borrow();
            if let Some(conn) = guard.as_ref() {
                let bound = bind_params(&params);
                match conn.execute(sql.as_ref(), rusqlite::params_from_iter(bound.iter())) {
                    Ok(changes) => {
                        out[0] = changes as i64;
                        out[1] = conn.last_insert_rowid();
                    }
                    Err(err) => {
                        *err_slot.borrow_mut() = format!("sqlite exec failed: {}", err);
                    }
                }
            } else {
                *err_slot.borrow_mut() = "sqlite connection is closed".to_string();
            }
        }
        Rc::new(RefCell::new(out))
    }

    pub fn query_all(
        dock: Rc<dyn Any>,
        sql: impl AsRef<str>,
        params: Rc<RefCell<Vec<Rc<dyn Any>>>>,
    ) -> Rc<RefCell<Vec<Rc<dyn Any>>>> {
        let mut out: Vec<Rc<dyn Any>> = Vec::new();
        if let Some((slot, err_slot)) = dock.downcast_ref::<SqliteHandle>() {
            err_slot.borrow_mut().clear();
            let guard = slot.borrow();
            if let Some(conn) = guard.as_ref() {
                let bound = bind_params(&params);
                match conn.prepare(sql.as_ref()) {
                    Ok(mut stmt) => {
                        let names: Vec<String> =
                            stmt.column_names().into_iter().map(|c| c.to_string()).collect();
                        match stmt.query(rusqlite::params_from_iter(bound.iter())) {
                            Ok(mut cursor) => loop {
                                match cursor.next() {
                                    Ok(Some(row)) => match decode_row(row, &names) {
                                        Ok(entries) => {
                                            out.push(Rc::new(entries) as Rc<dyn Any>);
                                        }
                                        Err(err) => {
                                            *err_slot.borrow_mut() = err;
                                            out.clear();
                                            break;
                                        }
                                    },
                                    Ok(None) => break,
                                    Err(err) => {
                                        *err_slot.borrow_mut() =
                                            format!("sqlite row step failed: {}", err);
                                        out.clear();
                                        break;
                                    }
                                }
                            },
                            Err(err) => {
                                *err_slot.borrow_mut() = format!("sqlite query failed: {}", err);
                            }
                        }
                    }
                    Err(err) => {
                        *err_slot.borrow_mut() = format!("sqlite prepare failed: {}", err);
                    }
                }
            } else {
                *err_slot.borrow_mut() = "sqlite connection is closed".to_string();
            }
        }
        Rc::new(RefCell::new(out))
    }

    pub fn query_one(
        dock: Rc<dyn Any>,
        sql: impl AsRef<str>,
        params: Rc<RefCell<Vec<Rc<dyn Any>>>>,
    ) -> Rc<dyn Any> {
        let mut answer: Rc<dyn Any> = Rc::new(());
        if let Some((slot, err_slot)) = dock.downcast_ref::<SqliteHandle>() {
            err_slot.borrow_mut().clear();
            let guard = slot.borrow();
            if let Some(conn) = guard.as_ref() {
                let bound = bind_params(&params);
                match conn.prepare(sql.as_ref()) {
                    Ok(mut stmt) => {
                        let names: Vec<String> =
                            stmt.column_names().into_iter().map(|c| c.to_string()).collect();
                        match stmt.query(rusqlite::params_from_iter(bound.iter())) {
                            Ok(mut cursor) => match cursor.next() {
                                Ok(Some(row)) => match decode_row(row, &names) {
                                    Ok(entries) => {
                                        answer = Rc::new(entries) as Rc<dyn Any>;
                                    }
                                    Err(err) => {
                                        *err_slot.borrow_mut() = err;
                                    }
                                },
                                Ok(None) => {}
                                Err(err) => {
                                    *err_slot.borrow_mut() =
                                        format!("sqlite row step failed: {}", err);
                                }
                            },
                            Err(err) => {
                                *err_slot.borrow_mut() = format!("sqlite query failed: {}", err);
                            }
                        }
                    }
                    Err(err) => {
                        *err_slot.borrow_mut() = format!("sqlite prepare failed: {}", err);
                    }
                }
            } else {
                *err_slot.borrow_mut() = "sqlite connection is closed".to_string();
            }
        }
        answer
    }

    pub fn close(dock: Rc<dyn Any>) {
        if let Some((slot, _)) = dock.downcast_ref::<SqliteHandle>() {
            *slot.borrow_mut() = None;
        }
    }
}
