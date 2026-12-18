// Rust cryptographic and HTML sanitization runtime shim for `@tree/security`.
// Prepended via `bind security-crypto, name 'global:security-crypto'`.
mod security_crypto {
    use subtle::ConstantTimeEq;

    fn encode_hex(bytes: &[u8]) -> String {
        let mut out = String::with_capacity(bytes.len() * 2);
        for b in bytes {
            out.push_str(&format!("{:02x}", b));
        }
        out
    }

    fn verify_jwt_with_key(
        token: &str,
        key: &jsonwebtoken::DecodingKey,
        algorithm: jsonwebtoken::Algorithm,
        now_seconds: i64,
    ) -> String {
        let mut validation = jsonwebtoken::Validation::new(algorithm);
        validation.validate_exp = false;
        validation.validate_nbf = false;
        validation.required_spec_claims.clear();
        match jsonwebtoken::decode::<serde_json::Value>(token, key, &validation) {
            Ok(data) => {
                let now = now_seconds as f64;
                if let Some(exp) = data.claims.get("exp").and_then(|v| v.as_f64()) {
                    if now >= exp {
                        return "{\"ok\":false,\"error\":\"token-expired\"}".to_string();
                    }
                }
                if let Some(nbf) = data.claims.get("nbf").and_then(|v| v.as_f64()) {
                    if now < nbf {
                        return "{\"ok\":false,\"error\":\"token-not-yet-valid\"}".to_string();
                    }
                }
                let payload_str =
                    serde_json::to_string(&data.claims).unwrap_or_else(|_| "{}".to_string());
                serde_json::json!({ "ok": true, "payload": payload_str }).to_string()
            }
            Err(_) => "{\"ok\":false,\"error\":\"invalid-jwt\"}".to_string(),
        }
    }

    pub fn timing_safe_equal(left: impl AsRef<str>, right: impl AsRef<str>) -> bool {
        let a = left.as_ref().as_bytes();
        let b = right.as_ref().as_bytes();
        bool::from(a.ct_eq(b))
    }

    pub fn random_bytes_hex(byte_length: i64) -> String {
        use ring::rand::SecureRandom;
        let count = byte_length.max(1) as usize;
        let rng = ring::rand::SystemRandom::new();
        let mut buf = vec![0u8; count];
        rng.fill(&mut buf).expect("system CSPRNG failure");
        encode_hex(&buf)
    }

    pub fn hmac_sha256_hex(secret: impl AsRef<str>, payload: impl AsRef<str>) -> String {
        let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, secret.as_ref().as_bytes());
        let tag = ring::hmac::sign(&key, payload.as_ref().as_bytes());
        encode_hex(tag.as_ref())
    }

    pub fn default_password_algorithm() -> String {
        "scrypt-n16384-r8-p1".to_string()
    }

    pub fn hash_password_pbkdf2(password: impl AsRef<str>, salt_hex: impl AsRef<str>) -> String {
        use sha2::Sha256;
        let mut derived = [0u8; 32];
        pbkdf2::pbkdf2_hmac::<Sha256>(
            password.as_ref().as_bytes(),
            salt_hex.as_ref().as_bytes(),
            210_000,
            &mut derived,
        );
        encode_hex(&derived)
    }

    pub fn hash_password_scrypt(password: impl AsRef<str>, salt_hex: impl AsRef<str>) -> String {
        let params = scrypt::Params::new(14, 8, 1, 32).expect("valid scrypt params");
        let mut derived = [0u8; 32];
        scrypt::scrypt(
            password.as_ref().as_bytes(),
            salt_hex.as_ref().as_bytes(),
            &params,
            &mut derived,
        )
        .expect("scrypt derivation failed");
        encode_hex(&derived)
    }

    pub fn verify_jwt_hs256(
        token: impl AsRef<str>,
        secret: impl AsRef<str>,
        now_seconds: i64,
    ) -> String {
        let sec = secret.as_ref();
        if sec.is_empty() {
            return "{\"ok\":false,\"error\":\"empty-secret\"}".to_string();
        }
        let key = jsonwebtoken::DecodingKey::from_secret(sec.as_bytes());
        verify_jwt_with_key(token.as_ref(), &key, jsonwebtoken::Algorithm::HS256, now_seconds)
    }

    pub fn verify_jwt_rs256_pem(
        token: impl AsRef<str>,
        public_key_pem: impl AsRef<str>,
        now_seconds: i64,
    ) -> String {
        let key = match jsonwebtoken::DecodingKey::from_rsa_pem(public_key_pem.as_ref().as_bytes())
        {
            Ok(k) => k,
            Err(_) => return "{\"ok\":false,\"error\":\"invalid-public-key-pem\"}".to_string(),
        };
        verify_jwt_with_key(token.as_ref(), &key, jsonwebtoken::Algorithm::RS256, now_seconds)
    }

    pub fn verify_jwt_eddsa_pem(
        token: impl AsRef<str>,
        public_key_pem: impl AsRef<str>,
        now_seconds: i64,
    ) -> String {
        let key = match jsonwebtoken::DecodingKey::from_ed_pem(public_key_pem.as_ref().as_bytes())
        {
            Ok(k) => k,
            Err(_) => return "{\"ok\":false,\"error\":\"invalid-public-key-pem\"}".to_string(),
        };
        verify_jwt_with_key(token.as_ref(), &key, jsonwebtoken::Algorithm::EdDSA, now_seconds)
    }

    pub async fn verify_jwt_hs256_async(
        token: String,
        secret: String,
        now_seconds: i64,
    ) -> String {
        verify_jwt_hs256(token, secret, now_seconds)
    }

    pub async fn verify_jwt_rs256_pem_async(
        token: String,
        public_key_pem: String,
        now_seconds: i64,
    ) -> String {
        verify_jwt_rs256_pem(token, public_key_pem, now_seconds)
    }

    pub async fn verify_jwt_eddsa_pem_async(
        token: String,
        public_key_pem: String,
        now_seconds: i64,
    ) -> String {
        verify_jwt_eddsa_pem(token, public_key_pem, now_seconds)
    }

    pub fn sanitize_html(html: impl AsRef<str>) -> String {
        ammonia::clean(html.as_ref())
    }
}
