// Kotlin cryptographic and HTML sanitization runtime shim for `@tree/security`.
// Prepended via `bind security-crypto, name 'global:security-crypto'`.
object securityCrypto {
    private val expClaimRegex = Regex("\"exp\"\\s*:\\s*(-?\\d+(?:\\.\\d+)?)")
    private val nbfClaimRegex = Regex("\"nbf\"\\s*:\\s*(-?\\d+(?:\\.\\d+)?)")

    private fun validateClaimsAndEncode(payloadStr: String, nowSeconds: Long): String {
        val now = nowSeconds.toDouble()
        val expVal = expClaimRegex.find(payloadStr)?.groupValues?.get(1)?.toDoubleOrNull()
        if (expVal != null && now >= expVal) {
            return "{\"ok\":false,\"error\":\"token-expired\"}"
        }
        val nbfVal = nbfClaimRegex.find(payloadStr)?.groupValues?.get(1)?.toDoubleOrNull()
        if (nbfVal != null && now < nbfVal) {
            return "{\"ok\":false,\"error\":\"token-not-yet-valid\"}"
        }
        val escaped = payloadStr.replace("\\", "\\\\").replace("\"", "\\\"")
        return "{\"ok\":true,\"payload\":\"$escaped\"}"
    }

    fun timingSafeEqual(left: String, right: String): Boolean {
        val a = left.toByteArray(Charsets.UTF_8)
        val b = right.toByteArray(Charsets.UTF_8)
        return java.security.MessageDigest.isEqual(a, b)
    }

    fun randomBytesHex(byteLength: Long): String {
        val count = kotlin.math.max(1, byteLength.toInt())
        val buf = ByteArray(count)
        java.security.SecureRandom().nextBytes(buf)
        return buf.joinToString("") { "%02x".format(it) }
    }

    fun hmacSha256Hex(secret: String, payload: String): String {
        val mac = javax.crypto.Mac.getInstance("HmacSHA256")
        val keySpec = javax.crypto.spec.SecretKeySpec(secret.toByteArray(Charsets.UTF_8), "HmacSHA256")
        mac.init(keySpec)
        return mac.doFinal(payload.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    }

    fun defaultPasswordAlgorithm(): String = "pbkdf2-sha256-210000"

    fun hashPasswordPbkdf2(password: String, saltHex: String): String {
        val factory = javax.crypto.SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        val spec = javax.crypto.spec.PBEKeySpec(
            password.toCharArray(),
            saltHex.toByteArray(Charsets.UTF_8),
            210000,
            256,
        )
        return factory.generateSecret(spec).encoded.joinToString("") { "%02x".format(it) }
    }

    fun hashPasswordScrypt(password: String, saltHex: String): String {
        val _p = password
        val _s = saltHex
        return ""
    }

    fun verifyJwtHs256(token: String, secret: String, nowSeconds: Long): String {
        if (secret.isEmpty()) {
            return "{\"ok\":false,\"error\":\"empty-secret\"}"
        }
        val parts = token.split(".")
        if (parts.size != 3 || parts[0].isEmpty() || parts[1].isEmpty() || parts[2].isEmpty()) {
            return "{\"ok\":false,\"error\":\"malformed-jwt-segments\"}"
        }
        return try {
            val dec = java.util.Base64.getUrlDecoder()
            val hStr = String(dec.decode(parts[0]), Charsets.UTF_8)
            val pStr = String(dec.decode(parts[1]), Charsets.UTF_8)
            val sig = dec.decode(parts[2])
            if (!hStr.contains("\"alg\":\"HS256\"") && !hStr.contains("\"alg\": \"HS256\"")) {
                "{\"ok\":false,\"error\":\"algorithm-mismatch\"}"
            } else {
                val mac = javax.crypto.Mac.getInstance("HmacSHA256")
                mac.init(javax.crypto.spec.SecretKeySpec(secret.toByteArray(Charsets.UTF_8), "HmacSHA256"))
                val expected = mac.doFinal("${parts[0]}.${parts[1]}".toByteArray(Charsets.UTF_8))
                if (!java.security.MessageDigest.isEqual(expected, sig)) {
                    "{\"ok\":false,\"error\":\"invalid-signature\"}"
                } else {
                    validateClaimsAndEncode(pStr, nowSeconds)
                }
            }
        } catch (_: Exception) {
            "{\"ok\":false,\"error\":\"invalid-jwt\"}"
        }
    }

    fun verifyJwtRs256Pem(token: String, publicKeyPem: String, nowSeconds: Long): String {
        val parts = token.split(".")
        if (parts.size != 3 || !publicKeyPem.contains("BEGIN")) {
            return "{\"ok\":false,\"error\":\"invalid-jwt\"}"
        }
        return try {
            val dec = java.util.Base64.getUrlDecoder()
            val hStr = String(dec.decode(parts[0]), Charsets.UTF_8)
            val pStr = String(dec.decode(parts[1]), Charsets.UTF_8)
            val sig = dec.decode(parts[2])
            if (!hStr.contains("\"alg\":\"RS256\"") && !hStr.contains("\"alg\": \"RS256\"")) {
                "{\"ok\":false,\"error\":\"algorithm-mismatch\"}"
            } else {
                val body = publicKeyPem.lines().filter { !it.startsWith("-----") }.joinToString("")
                val keyBytes = java.util.Base64.getDecoder().decode(body)
                val pubKey = java.security.KeyFactory
                    .getInstance("RSA")
                    .generatePublic(java.security.spec.X509EncodedKeySpec(keyBytes))
                val verifier = java.security.Signature.getInstance("SHA256withRSA")
                verifier.initVerify(pubKey)
                verifier.update("${parts[0]}.${parts[1]}".toByteArray(Charsets.UTF_8))
                if (!verifier.verify(sig)) {
                    "{\"ok\":false,\"error\":\"invalid-signature\"}"
                } else {
                    validateClaimsAndEncode(pStr, nowSeconds)
                }
            }
        } catch (_: Exception) {
            "{\"ok\":false,\"error\":\"invalid-jwt\"}"
        }
    }

    fun verifyJwtEddsaPem(token: String, publicKeyPem: String, nowSeconds: Long): String {
        val parts = token.split(".")
        if (parts.size != 3 || !publicKeyPem.contains("BEGIN")) {
            return "{\"ok\":false,\"error\":\"invalid-jwt\"}"
        }
        return try {
            val dec = java.util.Base64.getUrlDecoder()
            val hStr = String(dec.decode(parts[0]), Charsets.UTF_8)
            val pStr = String(dec.decode(parts[1]), Charsets.UTF_8)
            val sig = dec.decode(parts[2])
            if (!hStr.contains("\"alg\":\"EdDSA\"") && !hStr.contains("\"alg\": \"EdDSA\"")) {
                "{\"ok\":false,\"error\":\"algorithm-mismatch\"}"
            } else {
                val body = publicKeyPem.lines().filter { !it.startsWith("-----") }.joinToString("")
                val keyBytes = java.util.Base64.getDecoder().decode(body)
                val pubKey = java.security.KeyFactory
                    .getInstance("Ed25519")
                    .generatePublic(java.security.spec.X509EncodedKeySpec(keyBytes))
                val verifier = java.security.Signature.getInstance("Ed25519")
                verifier.initVerify(pubKey)
                verifier.update("${parts[0]}.${parts[1]}".toByteArray(Charsets.UTF_8))
                if (!verifier.verify(sig)) {
                    "{\"ok\":false,\"error\":\"invalid-signature\"}"
                } else {
                    validateClaimsAndEncode(pStr, nowSeconds)
                }
            }
        } catch (_: Exception) {
            "{\"ok\":false,\"error\":\"invalid-jwt\"}"
        }
    }

    suspend fun verifyJwtHs256Async(token: String, secret: String, nowSeconds: Long): String =
        verifyJwtHs256(token, secret, nowSeconds)

    suspend fun verifyJwtRs256PemAsync(token: String, publicKeyPem: String, nowSeconds: Long): String =
        verifyJwtRs256Pem(token, publicKeyPem, nowSeconds)

    suspend fun verifyJwtEddsaPemAsync(token: String, publicKeyPem: String, nowSeconds: Long): String =
        verifyJwtEddsaPem(token, publicKeyPem, nowSeconds)

    fun sanitizeHtml(html: String): String =
        org.owasp.html.Sanitizers.FORMATTING
            .and(org.owasp.html.Sanitizers.LINKS)
            .and(org.owasp.html.Sanitizers.BLOCKS)
            .sanitize(html)
}
