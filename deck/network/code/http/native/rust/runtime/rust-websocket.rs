// Native Rust WebSocket server runtime shim wrapping `tokio-tungstenite`.
// Zero hand-rolled RFC 6455 binary framing.
// Bound via `bind rust-websocket, name 'global:rust-websocket'`.
mod rust_websocket {
    pub fn accept_key(client_key: impl AsRef<str>) -> String {
        tokio_tungstenite::tungstenite::handshake::derive_accept_key(client_key.as_ref().as_bytes())
    }
}
