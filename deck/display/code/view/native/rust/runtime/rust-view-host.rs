// Native Rust view host runtime helpers for `@tree/display/view/native/rust/host`.
//
// Bound via `bind rust-view-host, name 'global:rust-view-host'` in `../host.term`.
mod rust_view_host {
    pub fn host_mode() -> String {
        std::env::var("TERM_RUST_HOST")
            .or_else(|_| std::env::var("TERM_HOST_MODE"))
            .unwrap_or_default()
            .to_ascii_lowercase()
    }
}
