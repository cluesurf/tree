// Kotlin HTTP security runtime shim for `@tree/network/http/native/security`.
// Wraps `java.security.MessageDigest.isEqual`, `java.util.Base64`, and
// `java.net.URLDecoder`.
// Bound via `bind http-security, name 'global:http-security'`.
object httpSecurity {
    fun parseCookies(header: String): MutableMap<String, String> {
        val out = kotlin.collections.mutableMapOf<String, String>()
        for (part in header.split(";")) {
            val equalsAt = part.indexOf('=')
            if (equalsAt < 0) continue
            val key = part.substring(0, equalsAt).trim(' ', '\t')
            if (key.isEmpty() || out.containsKey(key)) continue
            if (!key.all { it.code in 33..126 && it.code != 34 && it.code != 59 && it.code != 61 }) {
                continue
            }
            var value = part.substring(equalsAt + 1).trim(' ', '\t')
            if (value.length >= 2 && value[0].code == 34 && value[value.length - 1].code == 34) {
                value = value.substring(1, value.length - 1)
            }
            if (!value.all { it.code in 32..126 && it.code != 34 && it.code != 59 && it.code != 92 }) {
                continue
            }
            val decoded = try {
                val buf = java.io.ByteArrayOutputStream()
                var index = 0
                var ok = true
                while (index < value.length) {
                    if (value[index] == '%') {
                        if (index + 2 < value.length) {
                            val hi = Character.digit(value[index + 1], 16)
                            val lo = Character.digit(value[index + 2], 16)
                            if (hi >= 0 && lo >= 0) {
                                buf.write((hi shl 4) or lo)
                                index += 3
                                continue
                            }
                        }
                        ok = false
                        break
                    }
                    buf.write(value[index].code)
                    index += 1
                }
                if (ok) String(buf.toByteArray(), Charsets.UTF_8) else value
            } catch (_: Exception) {
                value
            }
            out[key] = decoded
        }
        return out
    }

    fun formatCookie(
        name: String,
        value: String,
        path: String,
        domain: String,
        maxAge: Long,
        httpOnly: Boolean,
        secure: Boolean,
        sameSite: String,
    ): String {
        val separators = intArrayOf(40, 41, 60, 62, 64, 44, 59, 58, 92, 34, 47, 91, 93, 63, 61, 123, 125)
        val nameOk = name.isNotEmpty() && name.all { ch -> ch.code in 33..126 && !separators.contains(ch.code) }
        val valOk: (String) -> Boolean = { s -> s.all { it.code in 32..126 && it.code != 59 } }
        val domOk = domain.all { it.code in 33..126 && it.code != 59 }
        if (!nameOk) {
            return "__ERR__:cookie-name|valid RFC 6265 token without control characters, whitespace, '=' or ';'"
        }
        if (!valOk(value)) {
            return "__ERR__:cookie-value|cookie value without CR, LF, semicolon, or control characters"
        }
        if (!valOk(path)) {
            return "__ERR__:cookie-path|cookie path without CR, LF, semicolon, or control characters"
        }
        if (!domOk) {
            return "__ERR__:cookie-domain|cookie domain without whitespace, CR, LF, semicolon, control, or non-ASCII characters"
        }
        if (!valOk(sameSite)) {
            return "__ERR__:cookie-same-site|SameSite attribute without CR, LF, semicolon, or control characters"
        }
        val normSameSite = when (sameSite.lowercase()) {
            "" -> ""
            "strict" -> "Strict"
            "lax" -> "Lax"
            "none" -> "None"
            else -> "__BAD__"
        }
        val lowerName = name.lowercase()
        if (normSameSite == "__BAD__") {
            return "__ERR__:cookie-same-site|SameSite must be Strict, Lax, None, or empty"
        }
        if (normSameSite == "None" && !secure) {
            return "__ERR__:cookie-same-site|SameSite=None cookies require Secure=true"
        }
        if (lowerName.startsWith("__secure-") && !secure) {
            return "__ERR__:cookie-prefix|__Secure- cookies require Secure=true"
        }
        if (lowerName.startsWith("__host-") && (!secure || path != "/" || domain.isNotEmpty())) {
            return "__ERR__:cookie-prefix|__Host- cookies require Secure=true, Path=/, and no Domain"
        }
        val builder = StringBuilder(name).append('=').append(value)
        if (path.isNotEmpty()) builder.append("; Path=").append(path)
        if (domain.isNotEmpty()) builder.append("; Domain=").append(domain)
        if (maxAge >= 0L) builder.append("; Max-Age=").append(maxAge)
        if (httpOnly) builder.append("; HttpOnly")
        if (secure) builder.append("; Secure")
        if (normSameSite.isNotEmpty()) builder.append("; SameSite=").append(normSameSite)
        return builder.toString()
    }

    fun validateHeaderPair(name: String, value: String): Boolean {
        return name.isNotEmpty() && name.all { it.code in 33..126 && it != ':' } && value.all { it.code in 32..126 }
    }

    fun mergeVary(existing: String, token: String): String {
        if (existing.trim().isEmpty()) {
            return token
        }
        if (existing.split(",").any { it.trim().lowercase() == token.lowercase() }) {
            return existing
        }
        return "$existing, $token"
    }

    fun applySecurityHeaders(given: MutableMap<String, String>): MutableMap<String, String> {
        val out = kotlin.collections.mutableMapOf<String, String>()
        val seen = mutableSetOf<String>()
        for ((key, value) in given) {
            out[key] = value
            seen.add(key.lowercase())
        }
        val defaults = listOf(
            "X-Content-Type-Options" to "nosniff",
            "X-Frame-Options" to "DENY",
            "Referrer-Policy" to "strict-origin-when-cross-origin",
        )
        for ((key, value) in defaults) {
            if (!seen.contains(key.lowercase())) {
                out[key] = value
            }
        }
        return out
    }

    fun parseFormField(body: String, target: String): String {
        for (pair in body.split("&")) {
            if (pair.isEmpty()) continue
            val equalsAt = pair.indexOf('=')
            val rawKey = if (equalsAt >= 0) pair.substring(0, equalsAt) else pair
            val rawValue = if (equalsAt >= 0) pair.substring(equalsAt + 1) else ""
            val decodedKey = try {
                java.net.URLDecoder.decode(rawKey, java.nio.charset.StandardCharsets.UTF_8)
            } catch (_: Exception) {
                rawKey
            }
            if (decodedKey == target) {
                val decodedValue = try {
                    java.net.URLDecoder.decode(rawValue, java.nio.charset.StandardCharsets.UTF_8)
                } catch (_: Exception) {
                    rawValue
                }
                return "1:$decodedValue"
            }
        }
        return ""
    }

    fun constantTimeEqual(left: String, right: String): Boolean {
        return java.security.MessageDigest.isEqual(
            left.toByteArray(Charsets.UTF_8),
            right.toByteArray(Charsets.UTF_8),
        )
    }

    fun toBase64url(value: String): String {
        return java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(value.toByteArray(Charsets.UTF_8))
    }

    fun fromBase64url(encoded: String): String {
        if (encoded.length % 4 == 1 || !encoded.all { it in 'A'..'Z' || it in 'a'..'z' || it in '0'..'9' || it == '-' || it == '_' }) {
            return ""
        }
        return try {
            "1:" + String(java.util.Base64.getUrlDecoder().decode(encoded), Charsets.UTF_8)
        } catch (_: Exception) {
            ""
        }
    }
}
