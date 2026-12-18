// Node fallback host helper for `@tree/display/view/native/rust/host` (used when
// cross-env route compilation tests run under Node).
//
// Bound via `bind rust-view-host, name 'global:rust-view-host'` in `../host.term`.
const rustViewHost = {
  hostMode(): string {
    return String(
      (typeof process !== 'undefined' && process.env
        ? process.env.TERM_RUST_HOST ?? process.env.TERM_HOST_MODE
        : undefined) ?? '',
    ).toLowerCase()
  },
}
