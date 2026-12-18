// Native Rust SSR HTML runtime helpers for `@tree/display/dom/native/rust/html`:
// per-request `tokio::task_local!` render scope, environment variable lookup,
// indentation, XSS-safe HTML/JSON escapers, and Suspense `<template>` sanitization.
//
// Bound via `bind rust-html-host, name 'global:rust-html-host'` in `../html.term`.
mod rust_html_host {
    use std::any::Any;
    use std::future::Future;
    use std::pin::Pin;
    use std::rc::Rc;

    tokio::task_local! {
        static __TERM_RUST_HTML_SCOPE: Rc<dyn Any>;
    }

    pub fn make_render_storage() -> Rc<dyn Any> {
        let key: &'static tokio::task::LocalKey<Rc<dyn Any>> = &__TERM_RUST_HTML_SCOPE;
        Rc::new(key) as Rc<dyn Any>
    }

    pub fn storage_stash<T: Clone + 'static>(storage: Rc<dyn Any>, fallback: T) -> T {
        if let Some(key) = storage.downcast_ref::<&'static tokio::task::LocalKey<Rc<dyn Any>>>() {
            if let Ok(Some(val)) = key.try_with(|cell| cell.downcast_ref::<T>().cloned()) {
                return val;
            }
        }
        fallback
    }

    pub async fn run_in_scope<T: 'static, R: 'static>(
        storage: Rc<dyn Any>,
        scope: T,
        work: Rc<dyn Fn() -> Pin<Box<dyn Future<Output = R>>>>,
    ) -> Rc<dyn Any> {
        let fut = work();
        let out = if let Some(key) =
            storage.downcast_ref::<&'static tokio::task::LocalKey<Rc<dyn Any>>>()
        {
            key.scope(Rc::new(scope) as Rc<dyn Any>, fut).await
        } else {
            fut.await
        };
        Rc::new(out) as Rc<dyn Any>
    }

    pub fn env_var(name: String) -> String {
        std::env::var(name.as_str()).unwrap_or_default()
    }

    pub fn indent(depth: i64) -> String {
        "  ".repeat(depth.max(0) as usize)
    }

    pub fn escape_text(value: String) -> String {
        let raw = value.as_str();
        let mut out = String::with_capacity(raw.len());
        for ch in raw.chars() {
            match ch {
                '&' => out.push_str("&amp;"),
                '<' => out.push_str("&lt;"),
                '>' => out.push_str("&gt;"),
                _ => out.push(ch),
            }
        }
        out
    }

    pub fn escape_attribute(value: String) -> String {
        let raw = value.as_str();
        let mut out = String::with_capacity(raw.len());
        for ch in raw.chars() {
            match ch {
                '&' => out.push_str("&amp;"),
                '"' => out.push_str("&quot;"),
                '<' => out.push_str("&lt;"),
                '>' => out.push_str("&gt;"),
                _ => out.push(ch),
            }
        }
        out
    }

    pub fn escape_script_data(value: String) -> String {
        let raw = value.as_str();
        let mut out = String::with_capacity(raw.len());
        for ch in raw.chars() {
            match ch {
                '<' => out.push_str("\\u003c"),
                '>' => out.push_str("\\u003e"),
                '&' => out.push_str("\\u0026"),
                '\u{2028}' => out.push_str("\\u2028"),
                '\u{2029}' => out.push_str("\\u2029"),
                _ => out.push(ch),
            }
        }
        out
    }

    pub fn sanitize_template_markup(value: String) -> String {
        let src = value.as_str();
        let bytes = src.as_bytes();
        let len = bytes.len();
        let mut out = String::with_capacity(len);
        let mut depth: usize = 0;
        let mut i = 0usize;
        while i < len {
            if bytes[i] == b'<' {
                let mut j = i + 1;
                while j < len && bytes[j].is_ascii_whitespace() {
                    j += 1;
                }
                if j < len && bytes[j] == b'/' {
                    let mut k = j + 1;
                    while k < len && bytes[k].is_ascii_whitespace() {
                        k += 1;
                    }
                    if k + 8 <= len && bytes[k..k + 8].eq_ignore_ascii_case(b"template") {
                        if depth > 0 {
                            depth -= 1;
                            out.push_str(&src[i..k + 8]);
                        } else {
                            out.push_str("&lt;/template");
                        }
                        i = k + 8;
                        continue;
                    }
                    if k + 6 <= len && bytes[k..k + 6].eq_ignore_ascii_case(b"script") {
                        out.push_str("&lt;/script");
                        i = k + 6;
                        continue;
                    }
                } else if j + 8 <= len && bytes[j..j + 8].eq_ignore_ascii_case(b"template") {
                    let next_ok = j + 8 == len
                        || bytes[j + 8].is_ascii_whitespace()
                        || bytes[j + 8] == b'>'
                        || bytes[j + 8] == b'/';
                    if next_ok {
                        depth += 1;
                        out.push_str(&src[i..j + 8]);
                        i = j + 8;
                        continue;
                    }
                } else if j + 6 <= len && bytes[j..j + 6].eq_ignore_ascii_case(b"script") {
                    let next_ok = j + 6 == len
                        || bytes[j + 6].is_ascii_whitespace()
                        || bytes[j + 6] == b'>'
                        || bytes[j + 6] == b'/';
                    if next_ok {
                        out.push_str("&lt;script");
                        i = j + 6;
                        continue;
                    }
                }
            }
            let ch = src[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
        }
        for _ in 0..depth {
            out.push_str("</template>");
        }
        out
    }
}
