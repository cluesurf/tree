// Rust HTTP security runtime shim for `@tree/network/http/native/security`.
// Wraps `cookie`, `subtle::ConstantTimeEq`, `base64` (`URL_SAFE_NO_PAD`),
// and `hyper::header::{HeaderName, HeaderValue}`.
// Bound via `bind http-security, name 'global:http-security'`.
mod http_security {
    use base64::Engine;
    use std::cell::RefCell;
    use std::rc::Rc;
    use subtle::ConstantTimeEq;

    pub fn parse_cookies(header: impl AsRef<str>) -> Rc<RefCell<crate::TermMap<String, String>>> {
        let mut out: crate::TermMap<String, String> = crate::TermMap::new();
        for item in cookie::Cookie::split_parse(header.as_ref()) {
            if let Ok(parsed) = item {
                let name = parsed.name();
                if name.is_empty()
                    || !name
                        .bytes()
                        .all(|b| (33..=126).contains(&b) && b != 34 && b != 59 && b != 61)
                {
                    continue;
                }
                let key = name.to_string();
                if out.contains_key(&key) {
                    continue;
                }
                let raw = parsed.value();
                if !raw
                    .bytes()
                    .all(|b| (32..=126).contains(&b) && b != 34 && b != 59 && b != 92)
                {
                    continue;
                }
                let bytes = raw.as_bytes();
                let mut decoded: Vec<u8> = Vec::with_capacity(bytes.len());
                let mut index = 0;
                let mut ok = true;
                while index < bytes.len() {
                    if bytes[index] == b'%' {
                        if index + 2 < bytes.len() {
                            let hi = (bytes[index + 1] as char).to_digit(16);
                            let lo = (bytes[index + 2] as char).to_digit(16);
                            if let (Some(h), Some(l)) = (hi, lo) {
                                decoded.push(((h << 4) | l) as u8);
                                index += 3;
                                continue;
                            }
                        }
                        ok = false;
                        break;
                    }
                    decoded.push(bytes[index]);
                    index += 1;
                }
                let value = if ok {
                    String::from_utf8(decoded).unwrap_or_else(|_| raw.to_string())
                } else {
                    raw.to_string()
                };
                out.insert(key, value);
            }
        }
        Rc::new(RefCell::new(out))
    }

    pub fn format_cookie(
        name: impl AsRef<str>,
        value: impl AsRef<str>,
        path: impl AsRef<str>,
        domain: impl AsRef<str>,
        max_age: i64,
        http_only: bool,
        secure: bool,
        same_site: impl AsRef<str>,
    ) -> String {
        let nm = name.as_ref();
        let val = value.as_ref();
        let pth = path.as_ref();
        let dom = domain.as_ref();
        let ss = same_site.as_ref();
        let name_ok = !nm.is_empty()
            && nm.bytes().all(|b| {
                (33..=126).contains(&b)
                    && !matches!(
                        b,
                        40 | 41 | 60 | 62 | 64 | 44 | 59 | 58 | 92 | 34 | 47 | 91 | 93 | 63 | 61 | 123 | 125
                    )
            });
        let val_ok = |s: &str| s.bytes().all(|b| (32..=126).contains(&b) && b != 59);
        let dom_ok = dom.bytes().all(|b| (33..=126).contains(&b) && b != 59);
        if !name_ok {
            return "__ERR__:cookie-name|valid RFC 6265 token without control characters, whitespace, '=' or ';'".to_string();
        }
        if !val_ok(val) {
            return "__ERR__:cookie-value|cookie value without CR, LF, semicolon, or control characters".to_string();
        }
        if !val_ok(pth) {
            return "__ERR__:cookie-path|cookie path without CR, LF, semicolon, or control characters".to_string();
        }
        if !dom_ok {
            return "__ERR__:cookie-domain|cookie domain without whitespace, CR, LF, semicolon, control, or non-ASCII characters".to_string();
        }
        if !val_ok(ss) {
            return "__ERR__:cookie-same-site|SameSite attribute without CR, LF, semicolon, or control characters".to_string();
        }
        let parsed_ss = if ss.is_empty() {
            Ok(None)
        } else {
            match ss.to_ascii_lowercase().as_str() {
                "strict" => Ok(Some(cookie::SameSite::Strict)),
                "lax" => Ok(Some(cookie::SameSite::Lax)),
                "none" => Ok(Some(cookie::SameSite::None)),
                _ => Err("__ERR__:cookie-same-site|SameSite must be Strict, Lax, None, or empty"),
            }
        };
        let ss_opt = match parsed_ss {
            Err(message) => return message.to_string(),
            Ok(opt) => opt,
        };
        let low = nm.to_ascii_lowercase();
        if matches!(ss_opt, Some(cookie::SameSite::None)) && !secure {
            return "__ERR__:cookie-same-site|SameSite=None cookies require Secure=true".to_string();
        }
        if low.starts_with("__secure-") && !secure {
            return "__ERR__:cookie-prefix|__Secure- cookies require Secure=true".to_string();
        }
        if low.starts_with("__host-") && (!secure || pth != "/" || !dom.is_empty()) {
            return "__ERR__:cookie-prefix|__Host- cookies require Secure=true, Path=/, and no Domain".to_string();
        }
        let mut builder = cookie::Cookie::build((nm.to_string(), val.to_string()));
        if !pth.is_empty() {
            builder = builder.path(pth.to_string());
        }
        if !dom.is_empty() {
            builder = builder.domain(dom.to_string());
        }
        if max_age >= 0 {
            builder = builder.max_age(cookie::time::Duration::seconds(max_age));
        }
        if http_only {
            builder = builder.http_only(true);
        }
        if secure {
            builder = builder.secure(true);
        }
        if let Some(site) = ss_opt {
            builder = builder.same_site(site);
        }
        let built = builder.build();
        let mut out = format!("{}={}", built.name(), built.value());
        if let Some(p) = built.path() {
            out.push_str(&format!("; Path={}", p));
        }
        if let Some(d) = built.domain() {
            out.push_str(&format!("; Domain={}", d));
        }
        if let Some(m) = built.max_age() {
            out.push_str(&format!("; Max-Age={}", m.whole_seconds()));
        }
        if built.http_only() == Some(true) {
            out.push_str("; HttpOnly");
        }
        if built.secure() == Some(true) {
            out.push_str("; Secure");
        }
        if let Some(site) = built.same_site() {
            out.push_str(&format!("; SameSite={}", site));
        }
        if hyper::header::HeaderValue::from_str(&out).is_err() {
            "__ERR__:cookie-header|Set-Cookie header rejected by hyper HeaderValue".to_string()
        } else {
            out
        }
    }

    pub fn validate_header_pair(name: impl AsRef<str>, value: impl AsRef<str>) -> bool {
        let nm = name.as_ref();
        let val = value.as_ref();
        !nm.is_empty()
            && val.bytes().all(|b| (32..=126).contains(&b))
            && hyper::header::HeaderName::from_bytes(nm.as_bytes()).is_ok()
            && hyper::header::HeaderValue::from_str(val).is_ok()
    }

    pub fn merge_vary(existing: impl AsRef<str>, token: impl AsRef<str>) -> String {
        let ex = existing.as_ref();
        let tok = token.as_ref();
        if ex.trim().is_empty() {
            return tok.to_string();
        }
        let target = tok.to_ascii_lowercase();
        if ex.split(',').any(|p| p.trim().to_ascii_lowercase() == target) {
            return ex.to_string();
        }
        let merged = format!("{}, {}", ex, tok);
        if hyper::header::HeaderValue::from_str(&merged).is_ok() {
            merged
        } else {
            ex.to_string()
        }
    }

    pub fn apply_security_headers(
        headers: Rc<RefCell<crate::TermMap<String, String>>>,
    ) -> Rc<RefCell<crate::TermMap<String, String>>> {
        let mut out: crate::TermMap<String, String> = crate::TermMap::new();
        let mut lower_keys: Vec<String> = Vec::new();
        for (key, value) in headers.borrow().iter() {
            out.insert(key.clone(), value.clone());
            lower_keys.push(key.to_ascii_lowercase());
        }
        let defaults: [(&str, &str); 3] = [
            ("X-Content-Type-Options", "nosniff"),
            ("X-Frame-Options", "DENY"),
            ("Referrer-Policy", "strict-origin-when-cross-origin"),
        ];
        for (key, value) in defaults {
            let low = key.to_ascii_lowercase();
            if !lower_keys.iter().any(|existing| existing == &low)
                && hyper::header::HeaderName::from_bytes(key.as_bytes()).is_ok()
                && hyper::header::HeaderValue::from_str(value).is_ok()
            {
                out.insert(key.to_string(), value.to_string());
            }
        }
        Rc::new(RefCell::new(out))
    }

    pub fn parse_form_field(body: impl AsRef<str>, field: impl AsRef<str>) -> String {
        let body_str = body.as_ref();
        let target = field.as_ref();
        let decode_part = |segment: &str| -> String {
            let bytes = segment.as_bytes();
            let mut buffer: Vec<u8> = Vec::with_capacity(bytes.len());
            let mut index = 0;
            while index < bytes.len() {
                if bytes[index] == b'+' {
                    buffer.push(b' ');
                    index += 1;
                } else if bytes[index] == b'%' && index + 2 < bytes.len() {
                    if let (Some(h), Some(l)) = (
                        (bytes[index + 1] as char).to_digit(16),
                        (bytes[index + 2] as char).to_digit(16),
                    ) {
                        buffer.push(((h << 4) | l) as u8);
                        index += 3;
                        continue;
                    }
                    buffer.push(bytes[index]);
                    index += 1;
                } else {
                    buffer.push(bytes[index]);
                    index += 1;
                }
            }
            String::from_utf8_lossy(&buffer).into_owned()
        };
        for pair in body_str.split('&') {
            if pair.is_empty() {
                continue;
            }
            let (raw_key, raw_value) = match pair.find('=') {
                Some(eq) => (&pair[..eq], &pair[eq + 1..]),
                None => (pair, ""),
            };
            if decode_part(raw_key) == target {
                return format!("1:{}", decode_part(raw_value));
            }
        }
        String::new()
    }

    pub fn constant_time_equal(left: impl AsRef<str>, right: impl AsRef<str>) -> bool {
        let left_bytes = left.as_ref().as_bytes();
        let right_bytes = right.as_ref().as_bytes();
        left_bytes.len() == right_bytes.len() && bool::from(left_bytes.ct_eq(right_bytes))
    }

    pub fn to_base64url(value: impl AsRef<str>) -> String {
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(value.as_ref().as_bytes())
    }

    pub fn from_base64url(encoded: impl AsRef<str>) -> String {
        let raw_str = encoded.as_ref();
        if raw_str.len() % 4 == 1 {
            return String::new();
        }
        match base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(raw_str.as_bytes()) {
            Ok(raw) => match String::from_utf8(raw) {
                Ok(text) => format!("1:{}", text),
                Err(_) => String::new(),
            },
            Err(_) => String::new(),
        }
    }
}
