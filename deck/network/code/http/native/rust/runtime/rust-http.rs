// Native Rust HTTP/1.1 + streaming + WebSocket runtime shim over hyper 1,
// tokio (`LocalSet` on a current-thread runtime), `http_body_util::StreamBody`,
// bounded `tokio::sync::mpsc::channel` + `tokio::sync::Semaphore`
// (`OwnedSemaphorePermit`), `hyper::upgrade::on`, and
// `tokio_tungstenite::WebSocketStream::from_raw_socket`.
// Bound via `bind rust-http, name 'global:rust-http'`.
mod rust_http {
    use super::*;
    use std::any::Any;
    use std::cell::{Cell, RefCell};
    use std::future::Future;
    use std::pin::Pin;
    use std::rc::Rc;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::{Arc, Condvar, Mutex};

    struct TermChunkStream {
        rx: tokio::sync::mpsc::Receiver<(bytes::Bytes, tokio::sync::OwnedSemaphorePermit)>,
        _drop_tx: Option<tokio::sync::oneshot::Sender<()>>,
    }

    impl futures_util::Stream for TermChunkStream {
        type Item = Result<hyper::body::Frame<bytes::Bytes>, std::convert::Infallible>;

        fn poll_next(
            mut self: Pin<&mut Self>,
            cx: &mut std::task::Context<'_>,
        ) -> std::task::Poll<Option<Self::Item>> {
            match self.rx.poll_recv(cx) {
                std::task::Poll::Ready(Some((chunk, _permit))) => {
                    std::task::Poll::Ready(Some(Ok(hyper::body::Frame::data(chunk))))
                }
                std::task::Poll::Ready(None) => std::task::Poll::Ready(None),
                std::task::Poll::Pending => std::task::Poll::Pending,
            }
        }
    }

    struct TermInFlightGuard {
        count: Rc<Cell<usize>>,
        notify: Rc<tokio::sync::Notify>,
    }

    impl Drop for TermInFlightGuard {
        fn drop(&mut self) {
            let next = self.count.get().saturating_sub(1);
            self.count.set(next);
            if next == 0 {
                self.notify.notify_waiters();
            }
        }
    }

    struct ManagedControl {
        bound_port: i64,
        draining: Arc<AtomicBool>,
        force_closed: Arc<AtomicBool>,
        in_flight: Arc<AtomicUsize>,
        stop_slot: Arc<Mutex<Option<tokio::sync::oneshot::Sender<()>>>>,
        idle_cond: Arc<(Mutex<()>, Condvar)>,
    }

    #[allow(clippy::too_many_arguments)]
    pub fn listen<L, H, R, S>(
        host: String,
        port: u16,
        resolve_maximum_wire_bytes: Rc<dyn Fn(String, String) -> i64>,
        dispatch: Rc<
            dyn Fn(
                String,
                String,
                String,
                String,
                String,
                Rc<RefCell<TermMap<String, String>>>,
                Vec<u8>,
            ) -> Pin<Box<dyn Future<Output = WireResponse>>>,
        >,
        start_stream: Rc<
            dyn Fn(
                StreamProducer,
                Rc<dyn Fn(String)>,
                Rc<dyn Fn(String) -> Pin<Box<dyn Future<Output = bool>>>>,
                Rc<dyn Fn()>,
                Rc<dyn Fn()>,
                Rc<dyn Fn(Rc<dyn Fn()>)>,
            ) -> Pin<Box<dyn Future<Output = ()>>>,
        >,
        ws_handlers: L,
        match_ws: Rc<dyn Fn(L, String) -> Maybe<H>>,
        make_ws_req: Rc<dyn Fn(String, String, String, String, String, Rc<RefCell<TermMap<String, String>>>) -> R>,
        ws_check_origin: Rc<dyn Fn(H, R) -> bool>,
        ws_open: Rc<
            dyn Fn(H, R, Rc<dyn Fn(String)>, Rc<dyn Fn(Vec<u8>)>, Rc<dyn Fn(i64, String)>) -> S,
        >,
        ws_text: Rc<dyn Fn(S, String)>,
        ws_bin: Rc<dyn Fn(S, Vec<u8>)>,
        ws_close: Rc<dyn Fn(S, i64, String)>,
        ws_err: Rc<dyn Fn(S, String)>,
    ) where
        L: Clone + 'static,
        H: Clone + 'static,
        R: Clone + 'static,
        S: Clone + 'static,
    {
        if let Ok(rt) = tokio::runtime::Builder::new_current_thread().enable_all().build() {
            let local = tokio::task::LocalSet::new();
            let bind_host = host;
            let bind_port = port;
            let limit_resolver = resolve_maximum_wire_bytes;
            let handler = dispatch;
            let stream_starter = start_stream;
            let ws_list = ws_handlers;
            let ws_matcher = match_ws;
            let ws_req_builder = make_ws_req;
            let ws_origin_checker = ws_check_origin;
            let ws_opener = ws_open;
            let ws_on_text = ws_text;
            let ws_on_bin = ws_bin;
            let ws_on_close = ws_close;
            let ws_on_err = ws_err;
            local.block_on(&rt, async move {
                let listener =
                    match tokio::net::TcpListener::bind((bind_host.as_str(), bind_port)).await {
                        Ok(l) => l,
                        Err(err) => {
                            eprintln!("http bind {}:{} failed: {}", bind_host, bind_port, err);
                            return;
                        }
                    };
                let bound_port = listener.local_addr().map(|addr| addr.port()).unwrap_or(bind_port);
                eprintln!("listening on http://{}:{}", bind_host, bound_port);
                let in_flight = Rc::new(Cell::new(0_usize));
                let idle_notify = Rc::new(tokio::sync::Notify::new());
                let draining = Rc::new(Cell::new(false));
                loop {
                    tokio::select! {
                        _ = tokio::signal::ctrl_c() => {
                            draining.set(true);
                            break;
                        }
                        accepted = listener.accept() => {
                            let (stream, peer_addr) = match accepted {
                                Ok(pair) => pair,
                                Err(_) => continue,
                            };
                            let peer_ip = peer_addr.ip().to_string();
                            let conn_handler = handler.clone();
                            let conn_stream_starter = stream_starter.clone();
                            let conn_ws_list = ws_list.clone();
                            let conn_ws_matcher = ws_matcher.clone();
                            let conn_ws_req_builder = ws_req_builder.clone();
                            let conn_ws_origin_checker = ws_origin_checker.clone();
                            let conn_ws_opener = ws_opener.clone();
                            let conn_ws_on_text = ws_on_text.clone();
                            let conn_ws_on_bin = ws_on_bin.clone();
                            let conn_ws_on_close = ws_on_close.clone();
                            let conn_ws_on_err = ws_on_err.clone();
                            let conn_limit_resolver = limit_resolver.clone();
                            let conn_in_flight = in_flight.clone();
                            let conn_idle_notify = idle_notify.clone();
                            let conn_draining = draining.clone();
                            tokio::task::spawn_local(async move {
                                let io = hyper_util::rt::TokioIo::new(stream);
                                let svc = hyper::service::service_fn(move |req: hyper::Request<hyper::body::Incoming>| {
                                    let req_handler = conn_handler.clone();
                                    let req_stream_starter = conn_stream_starter.clone();
                                    let req_ws_list = conn_ws_list.clone();
                                    let req_ws_matcher = conn_ws_matcher.clone();
                                    let req_ws_req_builder = conn_ws_req_builder.clone();
                                    let req_ws_origin_checker = conn_ws_origin_checker.clone();
                                    let req_ws_opener = conn_ws_opener.clone();
                                    let req_ws_on_text = conn_ws_on_text.clone();
                                    let req_ws_on_bin = conn_ws_on_bin.clone();
                                    let req_ws_on_close = conn_ws_on_close.clone();
                                    let req_ws_on_err = conn_ws_on_err.clone();
                                    let req_limit_resolver = conn_limit_resolver.clone();
                                    let req_in_flight = conn_in_flight.clone();
                                    let req_idle_notify = conn_idle_notify.clone();
                                    let req_draining = conn_draining.clone();
                                    let req_peer_ip = peer_ip.clone();
                                    async move {
                                        if req_draining.get() {
                                            let reply = hyper::Response::builder()
                                                .status(hyper::StatusCode::SERVICE_UNAVAILABLE)
                                                .header(hyper::header::CONTENT_TYPE, "text/plain; charset=utf-8")
                                                .header(hyper::header::CONNECTION, "close")
                                                .body(http_body_util::Either::Left(http_body_util::Full::new(
                                                    bytes::Bytes::from_static(b"Service Unavailable"),
                                                )))
                                                .unwrap_or_else(|_| {
                                                    hyper::Response::new(http_body_util::Either::Left(
                                                        http_body_util::Full::new(bytes::Bytes::new()),
                                                    ))
                                                });
                                            return Ok::<_, std::convert::Infallible>(reply);
                                        }
                                        req_in_flight.set(req_in_flight.get().saturating_add(1));
                                        let _in_flight_guard = TermInFlightGuard {
                                            count: req_in_flight.clone(),
                                            notify: req_idle_notify.clone(),
                                        };
                                        let method = req.method().as_str().to_string();
                                        let path = req.uri().path().to_string();
                                        let raw_query = req.uri().query().unwrap_or("").to_string();
                                        let raw_url = req.uri().to_string();
                                        let mut header_map = TermMap::new();
                                        for (name, value) in req.headers().iter() {
                                            let key = name.as_str().to_ascii_lowercase();
                                            let val = String::from_utf8_lossy(value.as_bytes()).into_owned();
                                            let next_val = match header_map.get(key.as_str()) {
                                                Some(existing) if key == "cookie" => format!("{}; {}", existing, val),
                                                Some(existing) => format!("{}, {}", existing, val),
                                                None => val,
                                            };
                                            header_map.insert(key.as_str().into(), next_val);
                                        }
                                        let is_ws_upgrade = req
                                            .headers()
                                            .get(hyper::header::UPGRADE)
                                            .and_then(|v| v.to_str().ok())
                                            .is_some_and(|v| v.eq_ignore_ascii_case("websocket"));
                                        let ws_key = req
                                            .headers()
                                            .get("sec-websocket-key")
                                            .and_then(|v| v.to_str().ok())
                                            .map(|s| s.to_string());
                                        let header_rc = Rc::new(RefCell::new(header_map));
                                        if is_ws_upgrade {
                                            if let Some(client_key) = ws_key {
                                                if let Maybe::Some { value: ws_upgrade } =
                                                    req_ws_matcher(req_ws_list.clone(), path.clone())
                                                {
                                                    let term_req = req_ws_req_builder(
                                                        method.clone(),
                                                        path.clone(),
                                                        raw_query.clone(),
                                                        req_peer_ip.clone(),
                                                        raw_url.clone(),
                                                        header_rc.clone(),
                                                    );
                                                    if !req_ws_origin_checker(ws_upgrade.clone(), term_req.clone()) {
                                                        let reply = hyper::Response::builder()
                                                            .status(hyper::StatusCode::FORBIDDEN)
                                                            .header(hyper::header::CONTENT_TYPE, "text/plain; charset=utf-8")
                                                            .body(http_body_util::Either::Left(http_body_util::Full::new(
                                                                bytes::Bytes::from_static(b"forbidden websocket origin"),
                                                            )))
                                                            .unwrap_or_else(|_| {
                                                                hyper::Response::new(http_body_util::Either::Left(
                                                                    http_body_util::Full::new(bytes::Bytes::new()),
                                                                ))
                                                            });
                                                        return Ok::<_, std::convert::Infallible>(reply);
                                                    }
                                                    let accept_key =
                                                        tokio_tungstenite::tungstenite::handshake::derive_accept_key(
                                                            client_key.as_bytes(),
                                                        );
                                                    let on_upgrade = hyper::upgrade::on(req);
                                                    tokio::task::spawn_local(async move {
                                                        if let Ok(upgraded) = on_upgrade.await {
                                                            let ws_io = hyper_util::rt::TokioIo::new(upgraded);
                                                            let mut ws_stream =
                                                                tokio_tungstenite::WebSocketStream::from_raw_socket(
                                                                    ws_io,
                                                                    tokio_tungstenite::tungstenite::protocol::Role::Server,
                                                                    None,
                                                                )
                                                                .await;
                                                            let (out_tx, mut out_rx) = tokio::sync::mpsc::channel::<
                                                                tokio_tungstenite::tungstenite::Message,
                                                            >(64);
                                                            let out_slot = Rc::new(RefCell::new(Some(out_tx)));
                                                            let send_text_slot = out_slot.clone();
                                                            let send_text_fn: Rc<dyn Fn(String)> =
                                                                Rc::new(move |data: String| {
                                                                    if let Some(tx) = send_text_slot.borrow().as_ref() {
                                                                        let _ = tx.try_send(
                                                                            tokio_tungstenite::tungstenite::Message::Text(data.into()),
                                                                        );
                                                                    }
                                                                });
                                                            let send_bin_slot = out_slot.clone();
                                                            let send_bin_fn: Rc<dyn Fn(Vec<u8>)> =
                                                                Rc::new(move |data: Vec<u8>| {
                                                                    if let Some(tx) = send_bin_slot.borrow().as_ref() {
                                                                        let _ = tx.try_send(
                                                                            tokio_tungstenite::tungstenite::Message::Binary(
                                                                                data.into(),
                                                                            ),
                                                                        );
                                                                    }
                                                                });
                                                            let close_slot = out_slot.clone();
                                                            let close_fn: Rc<dyn Fn(i64, String)> =
                                                                Rc::new(move |code: i64, reason: String| {
                                                                    if let Some(tx) = close_slot.borrow_mut().take() {
                                                                        let frame =
                                                                            tokio_tungstenite::tungstenite::protocol::CloseFrame {
                                                                                code: (code as u16).into(),
                                                                                reason: reason.into(),
                                                                            };
                                                                        let _ = tx.try_send(
                                                                            tokio_tungstenite::tungstenite::Message::Close(Some(
                                                                                frame,
                                                                            )),
                                                                        );
                                                                    }
                                                                });
                                                            let term_sock = req_ws_opener(
                                                                ws_upgrade,
                                                                term_req,
                                                                send_text_fn,
                                                                send_bin_fn,
                                                                close_fn,
                                                            );
                                                            let mut closed_reported = false;
                                                            loop {
                                                                tokio::select! {
                                                                    outbound = out_rx.recv() => {
                                                                        match outbound {
                                                                            Some(msg) => {
                                                                                let is_close = matches!(
                                                                                    msg,
                                                                                    tokio_tungstenite::tungstenite::Message::Close(_)
                                                                                );
                                                                                if futures_util::SinkExt::send(&mut ws_stream, msg)
                                                                                    .await
                                                                                    .is_err()
                                                                                    || is_close
                                                                                {
                                                                                    break;
                                                                                }
                                                                            }
                                                                            None => break,
                                                                        }
                                                                    }
                                                                    inbound = futures_util::StreamExt::next(&mut ws_stream) => {
                                                                        match inbound {
                                                                            Some(Ok(tokio_tungstenite::tungstenite::Message::Text(txt))) => {
                                                                                req_ws_on_text(term_sock.clone(), txt.to_string());
                                                                            }
                                                                            Some(Ok(tokio_tungstenite::tungstenite::Message::Binary(bin))) => {
                                                                                req_ws_on_bin(term_sock.clone(), bin.to_vec());
                                                                            }
                                                                            Some(Ok(tokio_tungstenite::tungstenite::Message::Ping(payload))) => {
                                                                                let _ = futures_util::SinkExt::send(
                                                                                    &mut ws_stream,
                                                                                    tokio_tungstenite::tungstenite::Message::Pong(payload),
                                                                                )
                                                                                .await;
                                                                            }
                                                                            Some(Ok(tokio_tungstenite::tungstenite::Message::Close(frame))) => {
                                                                                let (code, reason) = match frame {
                                                                                    Some(f) => (u16::from(f.code) as i64, f.reason.to_string()),
                                                                                    None => (1000_i64, String::new()),
                                                                                };
                                                                                closed_reported = true;
                                                                                req_ws_on_close(term_sock.clone(), code, reason);
                                                                                break;
                                                                            }
                                                                            Some(Ok(_)) => {}
                                                                            Some(Err(err)) => {
                                                                                req_ws_on_err(term_sock.clone(), err.to_string());
                                                                                break;
                                                                            }
                                                                            None => break,
                                                                        }
                                                                    }
                                                                }
                                                            }
                                                            if !closed_reported {
                                                                req_ws_on_close(term_sock, 1006_i64, String::new());
                                                            }
                                                        }
                                                    });
                                                    let reply = hyper::Response::builder()
                                                        .status(hyper::StatusCode::SWITCHING_PROTOCOLS)
                                                        .header(hyper::header::UPGRADE, "websocket")
                                                        .header(hyper::header::CONNECTION, "Upgrade")
                                                        .header("sec-websocket-accept", accept_key)
                                                        .body(http_body_util::Either::Left(http_body_util::Full::new(
                                                            bytes::Bytes::new(),
                                                        )))
                                                        .unwrap_or_else(|_| {
                                                            hyper::Response::new(http_body_util::Either::Left(
                                                                http_body_util::Full::new(bytes::Bytes::new()),
                                                            ))
                                                        });
                                                    return Ok::<_, std::convert::Infallible>(reply);
                                                }
                                            }
                                        }
                                        let req_max_wire = (req_limit_resolver(method.clone(), path.clone())) as usize;
                                        let declared_too_large = req_max_wire > 0
                                            && req
                                                .headers()
                                                .get(hyper::header::CONTENT_LENGTH)
                                                .and_then(|v| v.to_str().ok())
                                                .and_then(|s| s.trim().parse::<usize>().ok())
                                                .is_some_and(|n| n > req_max_wire);
                                        if declared_too_large {
                                            let reply = hyper::Response::builder()
                                                .status(hyper::StatusCode::PAYLOAD_TOO_LARGE)
                                                .header(hyper::header::CONTENT_LENGTH, "0")
                                                .body(http_body_util::Either::Left(http_body_util::Full::new(
                                                    bytes::Bytes::new(),
                                                )))
                                                .unwrap_or_else(|_| {
                                                    hyper::Response::new(http_body_util::Either::Left(
                                                        http_body_util::Full::new(bytes::Bytes::new()),
                                                    ))
                                                });
                                            return Ok::<_, std::convert::Infallible>(reply);
                                        }
                                        let mut body_bytes: Vec<u8> = Vec::new();
                                        if method != "GET" && method != "HEAD" {
                                            let mut incoming_body = req.into_body();
                                            let mut too_large = false;
                                            let mut body_read_failed = false;
                                            while let Some(frame_res) =
                                                http_body_util::BodyExt::frame(&mut incoming_body).await
                                            {
                                                match frame_res {
                                                    Ok(frame) => {
                                                        if let Some(data) = frame.data_ref() {
                                                            if req_max_wire > 0
                                                                && body_bytes.len().saturating_add(data.len()) > req_max_wire
                                                            {
                                                                too_large = true;
                                                                break;
                                                            }
                                                            body_bytes.extend_from_slice(data);
                                                        }
                                                    }
                                                    Err(_) => {
                                                        body_read_failed = true;
                                                        break;
                                                    }
                                                }
                                            }
                                            if body_read_failed {
                                                let reply = hyper::Response::builder()
                                                    .status(hyper::StatusCode::BAD_REQUEST)
                                                    .header(hyper::header::CONTENT_TYPE, "text/plain; charset=utf-8")
                                                    .body(http_body_util::Either::Left(http_body_util::Full::new(
                                                        bytes::Bytes::from_static(b"incomplete request body"),
                                                    )))
                                                    .unwrap_or_else(|_| {
                                                        hyper::Response::new(http_body_util::Either::Left(
                                                            http_body_util::Full::new(bytes::Bytes::new()),
                                                        ))
                                                    });
                                                return Ok::<_, std::convert::Infallible>(reply);
                                            }
                                            if too_large {
                                                let reply = hyper::Response::builder()
                                                    .status(hyper::StatusCode::PAYLOAD_TOO_LARGE)
                                                    .header(hyper::header::CONTENT_LENGTH, "0")
                                                    .body(http_body_util::Either::Left(http_body_util::Full::new(
                                                        bytes::Bytes::new(),
                                                    )))
                                                    .unwrap_or_else(|_| {
                                                        hyper::Response::new(http_body_util::Either::Left(
                                                            http_body_util::Full::new(bytes::Bytes::new()),
                                                        ))
                                                    });
                                                return Ok::<_, std::convert::Infallible>(reply);
                                            }
                                        }
                                        let wire = req_handler(method, path, raw_query, req_peer_ip, raw_url, header_rc, body_bytes).await;
                                        let status = hyper::StatusCode::from_u16(wire.status as u16)
                                            .unwrap_or(hyper::StatusCode::INTERNAL_SERVER_ERROR);
                                        let mut builder = hyper::Response::builder().status(status);
                                        let completion_cb = match wire.on_complete {
                                            Maybe::Some { value: cb } => Some(cb),
                                            Maybe::None => None,
                                        };
                                        if let (false, Maybe::Some { value: producer }) = (wire.omit_body, wire.stream) {
                                            for pair in wire.headers.iter() {
                                                if pair.name.eq_ignore_ascii_case("content-length") {
                                                    continue;
                                                }
                                                if let (Ok(hname), Ok(hval)) = (
                                                    hyper::header::HeaderName::from_bytes(pair.name.as_bytes()),
                                                    hyper::header::HeaderValue::from_str(pair.value.as_str()),
                                                ) {
                                                    builder = builder.header(hname, hval);
                                                }
                                            }
                                            const STREAM_BYTE_BUDGET: usize = 65536;
                                            const STREAM_SLOT_BUDGET: usize = 32;
                                            let (tx, rx) = tokio::sync::mpsc::channel::<(
                                                bytes::Bytes,
                                                tokio::sync::OwnedSemaphorePermit,
                                            )>(STREAM_SLOT_BUDGET);
                                            let byte_sem = Arc::new(tokio::sync::Semaphore::new(STREAM_BYTE_BUDGET));
                                            let (drop_tx, drop_rx) = tokio::sync::oneshot::channel::<()>();
                                            let tx_slot = Rc::new(RefCell::new(Some(tx)));
                                            let close_cbs: Rc<RefCell<Vec<Rc<dyn Fn()>>>> =
                                                Rc::new(RefCell::new(Vec::new()));
                                            let notified = Rc::new(Cell::new(false));
                                            let completion_slot = Rc::new(RefCell::new(completion_cb));
                                            let drop_tx_slot = tx_slot.clone();
                                            let drop_cbs = close_cbs.clone();
                                            let drop_notified = notified.clone();
                                            let drop_complete = completion_slot.clone();
                                            tokio::task::spawn_local(async move {
                                                let _ = drop_rx.await;
                                                *drop_tx_slot.borrow_mut() = None;
                                                if !drop_notified.replace(true) {
                                                    let pending = std::mem::take(&mut *drop_cbs.borrow_mut());
                                                    for cb in pending {
                                                        cb();
                                                    }
                                                }
                                                if let Some(done_cb) = drop_complete.borrow_mut().take() {
                                                    done_cb();
                                                }
                                            });
                                            let close_tx_slot = tx_slot.clone();
                                            let close_cbs_ref = close_cbs.clone();
                                            let close_notified = notified.clone();
                                            let close_complete = completion_slot.clone();
                                            let close_fn: Rc<dyn Fn()> = Rc::new(move || {
                                                *close_tx_slot.borrow_mut() = None;
                                                if !close_notified.replace(true) {
                                                    let pending = std::mem::take(&mut *close_cbs_ref.borrow_mut());
                                                    for cb in pending {
                                                        cb();
                                                    }
                                                }
                                                if let Some(done_cb) = close_complete.borrow_mut().take() {
                                                    done_cb();
                                                }
                                            });
                                            let write_slot = tx_slot.clone();
                                            let write_sem = byte_sem.clone();
                                            let write_close = close_fn.clone();
                                            let write_fn: Rc<dyn Fn(String)> = Rc::new(move |chunk: String| {
                                                let data = bytes::Bytes::from(chunk.into_bytes());
                                                let charge = data.len().clamp(1, STREAM_BYTE_BUDGET) as u32;
                                                let sent = if let Some(sender) = write_slot.borrow().as_ref() {
                                                    match write_sem.clone().try_acquire_many_owned(charge) {
                                                        Ok(permit) => sender.try_send((data, permit)).is_ok(),
                                                        Err(_) => false,
                                                    }
                                                } else {
                                                    false
                                                };
                                                if !sent {
                                                    write_close();
                                                }
                                            });
                                            let write_async_slot = tx_slot.clone();
                                            let write_async_sem = byte_sem.clone();
                                            let write_async_fn: Rc<
                                                dyn Fn(String) -> Pin<Box<dyn Future<Output = bool>>>,
                                            > = Rc::new(move |chunk: String| {
                                                let tx_opt = write_async_slot.borrow().clone();
                                                let sem = write_async_sem.clone();
                                                Box::pin(async move {
                                                    let Some(sender) = tx_opt else {
                                                        return false;
                                                    };
                                                    let data = bytes::Bytes::from(chunk.into_bytes());
                                                    let charge = data.len().clamp(1, STREAM_BYTE_BUDGET) as u32;
                                                    let Ok(permit) = sem.acquire_many_owned(charge).await else {
                                                        return false;
                                                    };
                                                    sender.send((data, permit)).await.is_ok()
                                                })
                                            });
                                            let flush_fn: Rc<dyn Fn()> = Rc::new(|| {});
                                            let reg_cbs = close_cbs.clone();
                                            let reg_notified = notified.clone();
                                            let on_close_fn: Rc<dyn Fn(Rc<dyn Fn()>)> =
                                                Rc::new(move |cb: Rc<dyn Fn()>| {
                                                    if reg_notified.get() {
                                                        cb();
                                                    } else {
                                                        reg_cbs.borrow_mut().push(cb);
                                                    }
                                                });
                                            let final_close = close_fn.clone();
                                            req_in_flight.set(req_in_flight.get().saturating_add(1));
                                            let stream_in_flight_guard = TermInFlightGuard {
                                                count: req_in_flight.clone(),
                                                notify: req_idle_notify.clone(),
                                            };
                                            tokio::task::spawn_local(async move {
                                                let _stream_guard = stream_in_flight_guard;
                                                req_stream_starter(
                                                    producer,
                                                    write_fn,
                                                    write_async_fn,
                                                    flush_fn,
                                                    close_fn,
                                                    on_close_fn,
                                                )
                                                .await;
                                                final_close();
                                            });
                                            let stream_body = http_body_util::StreamBody::new(TermChunkStream {
                                                rx,
                                                _drop_tx: Some(drop_tx),
                                            });
                                            let reply = builder
                                                .body(http_body_util::Either::Right(stream_body))
                                                .unwrap_or_else(|_| {
                                                    hyper::Response::new(http_body_util::Either::Left(
                                                        http_body_util::Full::new(bytes::Bytes::new()),
                                                    ))
                                                });
                                            return Ok::<_, std::convert::Infallible>(reply);
                                        }
                                        if let Some(done_cb) = completion_cb {
                                            done_cb();
                                        }
                                        let mut has_content_length = false;
                                        for pair in wire.headers.iter() {
                                            if pair.name.eq_ignore_ascii_case("content-length") {
                                                has_content_length = true;
                                            }
                                            if let (Ok(hname), Ok(hval)) = (
                                                hyper::header::HeaderName::from_bytes(pair.name.as_bytes()),
                                                hyper::header::HeaderValue::from_str(pair.value.as_str()),
                                            ) {
                                                builder = builder.header(hname, hval);
                                            }
                                        }
                                        let out_bytes = if wire.omit_body { Vec::new() } else { wire.body };
                                        if !wire.omit_body && !has_content_length {
                                            if let Ok(len_val) =
                                                hyper::header::HeaderValue::from_str(&out_bytes.len().to_string())
                                            {
                                                builder = builder.header(hyper::header::CONTENT_LENGTH, len_val);
                                            }
                                        }
                                        let reply = builder
                                            .body(http_body_util::Either::Left(http_body_util::Full::new(
                                                bytes::Bytes::from(out_bytes),
                                            )))
                                            .unwrap_or_else(|_| {
                                                hyper::Response::new(http_body_util::Either::Left(
                                                    http_body_util::Full::new(bytes::Bytes::new()),
                                                ))
                                            });
                                        Ok::<_, std::convert::Infallible>(reply)
                                    }
                                });
                                let _ = hyper::server::conn::http1::Builder::new()
                                    .serve_connection(io, svc)
                                    .with_upgrades()
                                    .await;
                            });
                        }
                    }
                }
                drop(listener);
                let _ = tokio::time::timeout(std::time::Duration::from_secs(10), async {
                    while in_flight.get() > 0 {
                        idle_notify.notified().await;
                    }
                })
                .await;
            });
        }
    }

    pub fn spawn_managed<F, D>(
        host: String,
        port: u16,
        _resolve_maximum_wire_bytes: F,
        _dispatch: D,
    ) -> Rc<dyn Any> {
        let std_listener = std::net::TcpListener::bind((host.as_str(), port))
            .expect("rust serve-managed failed to bind TCP listener");
        let _ = std_listener.set_nonblocking(true);
        let actual_port = std_listener.local_addr().map(|a| a.port() as i64).unwrap_or(port as i64);
        let draining = Arc::new(AtomicBool::new(false));
        let force_closed = Arc::new(AtomicBool::new(false));
        let in_flight = Arc::new(AtomicUsize::new(0));
        let idle_cond = Arc::new((Mutex::new(()), Condvar::new()));
        let (stop_tx, stop_rx) = tokio::sync::oneshot::channel::<()>();
        let stop_slot = Arc::new(Mutex::new(Some(stop_tx)));
        let thread_draining = draining.clone();
        let thread_force = force_closed.clone();
        let thread_in_flight = in_flight.clone();
        let thread_idle = idle_cond.clone();
        std::thread::spawn(move || {
            if let Ok(rt) = tokio::runtime::Builder::new_current_thread().enable_all().build() {
                let local = tokio::task::LocalSet::new();
                local.block_on(&rt, async move {
                    let Ok(listener) = tokio::net::TcpListener::from_std(std_listener) else {
                        return;
                    };
                    tokio::pin!(stop_rx);
                    loop {
                        tokio::select! {
                            _ = &mut stop_rx => {
                                thread_draining.store(true, Ordering::SeqCst);
                                break;
                            }
                            accepted = listener.accept() => {
                                let Ok((stream, _)) = accepted else { continue; };
                                if thread_draining.load(Ordering::SeqCst)
                                    || thread_force.load(Ordering::SeqCst)
                                {
                                    drop(stream);
                                    continue;
                                }
                                let req_in_flight = thread_in_flight.clone();
                                let req_idle = thread_idle.clone();
                                tokio::task::spawn_local(async move {
                                    req_in_flight.fetch_add(1, Ordering::SeqCst);
                                    let io = hyper_util::rt::TokioIo::new(stream);
                                    let svc = hyper::service::service_fn(move |_req: hyper::Request<hyper::body::Incoming>| async move {
                                        let reply = hyper::Response::builder()
                                            .status(hyper::StatusCode::OK)
                                            .header(hyper::header::CONTENT_TYPE, "text/plain; charset=utf-8")
                                            .body(http_body_util::Full::new(bytes::Bytes::from_static(b"ok")))
                                            .unwrap_or_else(|_| hyper::Response::new(http_body_util::Full::new(bytes::Bytes::new())));
                                        Ok::<_, std::convert::Infallible>(reply)
                                    });
                                    let _ = hyper::server::conn::http1::Builder::new().serve_connection(io, svc).await;
                                    let prev = req_in_flight.fetch_sub(1, Ordering::SeqCst);
                                    if prev <= 1 {
                                        let _g = req_idle.0.lock().ok();
                                        req_idle.1.notify_all();
                                    }
                                });
                            }
                        }
                    }
                });
            }
        });
        Rc::new(ManagedControl {
            bound_port: actual_port,
            draining,
            force_closed,
            in_flight,
            stop_slot,
            idle_cond,
        }) as Rc<dyn Any>
    }

    pub fn managed_port(control: Rc<dyn Any>) -> i64 {
        control
            .downcast_ref::<ManagedControl>()
            .map(|c| c.bound_port)
            .unwrap_or(0)
    }

    pub fn managed_stop_accepting(control: Rc<dyn Any>) {
        if let Some(ctrl) = control.downcast_ref::<ManagedControl>() {
            ctrl.draining.store(true, Ordering::SeqCst);
            if let Ok(mut guard) = ctrl.stop_slot.lock() {
                if let Some(tx) = guard.take() {
                    let _ = tx.send(());
                }
            }
        }
    }

    pub async fn managed_wait_idle(control: Rc<dyn Any>, deadline_milliseconds: i64) -> bool {
        let timeout_ms = deadline_milliseconds.max(0) as u64;
        if let Some(ctrl) = control.downcast_ref::<ManagedControl>() {
            let start = std::time::Instant::now();
            let limit = std::time::Duration::from_millis(timeout_ms);
            let mut guard = match ctrl.idle_cond.0.lock() {
                Ok(g) => g,
                Err(e) => e.into_inner(),
            };
            while ctrl.in_flight.load(Ordering::SeqCst) > 0 {
                let elapsed = start.elapsed();
                if elapsed >= limit {
                    break;
                }
                let remaining = limit - elapsed;
                let (next_guard, _) = match ctrl.idle_cond.1.wait_timeout(guard, remaining) {
                    Ok(pair) => pair,
                    Err(e) => e.into_inner(),
                };
                guard = next_guard;
            }
            ctrl.in_flight.load(Ordering::SeqCst) == 0
        } else {
            true
        }
    }

    pub fn managed_force_close(control: Rc<dyn Any>) {
        if let Some(ctrl) = control.downcast_ref::<ManagedControl>() {
            ctrl.draining.store(true, Ordering::SeqCst);
            ctrl.force_closed.store(true, Ordering::SeqCst);
            if let Ok(mut guard) = ctrl.stop_slot.lock() {
                if let Some(tx) = guard.take() {
                    let _ = tx.send(());
                }
            }
            let _g = ctrl.idle_cond.0.lock().ok();
            ctrl.idle_cond.1.notify_all();
        }
    }
}
