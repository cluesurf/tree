// Swift HTTP security runtime shim for `@tree/network/http/native/security`.
// Wraps Foundation (`Data`, `removingPercentEncoding`, `base64EncodedString`)
// and constant-time UTF-8 comparison.
// Bound via `bind http-security, name 'global:http-security'`.
import Foundation

enum httpSecurity {
    static func parseCookies(_ header: String) -> SeedMap<String, String> {
        let out = SeedMap<String, String>()
        for part in header.split(separator: ";", omittingEmptySubsequences: false) {
            guard let equalsAt = part.firstIndex(of: "=") else { continue }
            let key = String(part[..<equalsAt]).trimmingCharacters(in: CharacterSet(charactersIn: " \t"))
            if key.isEmpty || out.data[key] != nil { continue }
            if !key.utf8.allSatisfy({ $0 >= 33 && $0 <= 126 && $0 != 34 && $0 != 59 && $0 != 61 }) {
                continue
            }
            var val = String(part[part.index(after: equalsAt)...]).trimmingCharacters(in: CharacterSet(charactersIn: " \t"))
            if val.count >= 2 && val.utf8.first == 34 && val.utf8.last == 34 {
                val = String(val.dropFirst().dropLast())
            }
            if !val.utf8.allSatisfy({ $0 >= 32 && $0 <= 126 && $0 != 34 && $0 != 59 && $0 != 92 }) {
                continue
            }
            out.setting(key, val.removingPercentEncoding ?? val)
        }
        return out
    }

    static func formatCookie(
        _ name: String,
        _ value: String,
        _ path: String,
        _ domain: String,
        _ maxAge: Int,
        _ httpOnly: Bool,
        _ secure: Bool,
        _ sameSite: String
    ) -> String {
        let separators: Set<UInt8> = [40, 41, 60, 62, 64, 44, 59, 58, 92, 34, 47, 91, 93, 63, 61, 123, 125]
        let nameOk = !name.isEmpty && name.utf8.allSatisfy({ $0 >= 33 && $0 <= 126 && !separators.contains($0) })
        let valOk: (String) -> Bool = { s in s.utf8.allSatisfy({ $0 >= 32 && $0 <= 126 && $0 != 59 }) }
        let domOk = domain.utf8.allSatisfy({ $0 >= 33 && $0 <= 126 && $0 != 59 })
        if !nameOk {
            return "__ERR__:cookie-name|valid RFC 6265 token without control characters, whitespace, '=' or ';'"
        }
        if !valOk(value) {
            return "__ERR__:cookie-value|cookie value without CR, LF, semicolon, or control characters"
        }
        if !valOk(path) {
            return "__ERR__:cookie-path|cookie path without CR, LF, semicolon, or control characters"
        }
        if !domOk {
            return "__ERR__:cookie-domain|cookie domain without whitespace, CR, LF, semicolon, control, or non-ASCII characters"
        }
        if !valOk(sameSite) {
            return "__ERR__:cookie-same-site|SameSite attribute without CR, LF, semicolon, or control characters"
        }
        var normSameSite = ""
        if !sameSite.isEmpty {
            switch sameSite.lowercased() {
            case "strict": normSameSite = "Strict"
            case "lax": normSameSite = "Lax"
            case "none": normSameSite = "None"
            default: return "__ERR__:cookie-same-site|SameSite must be Strict, Lax, None, or empty"
            }
        }
        if normSameSite == "None" && !secure {
            return "__ERR__:cookie-same-site|SameSite=None cookies require Secure=true"
        }
        let lowerName = name.lowercased()
        if lowerName.hasPrefix("__secure-") && !secure {
            return "__ERR__:cookie-prefix|__Secure- cookies require Secure=true"
        }
        if lowerName.hasPrefix("__host-") && (!secure || path != "/" || !domain.isEmpty) {
            return "__ERR__:cookie-prefix|__Host- cookies require Secure=true, Path=/, and no Domain"
        }
        var out = "\(name)=\(value)"
        if !path.isEmpty { out += "; Path=\(path)" }
        if !domain.isEmpty { out += "; Domain=\(domain)" }
        if maxAge >= 0 { out += "; Max-Age=\(maxAge)" }
        if httpOnly { out += "; HttpOnly" }
        if secure { out += "; Secure" }
        if !normSameSite.isEmpty { out += "; SameSite=\(normSameSite)" }
        return out
    }

    static func validateHeaderPair(_ name: String, _ value: String) -> Bool {
        !name.isEmpty
            && name.utf8.allSatisfy({ $0 >= 33 && $0 <= 126 && $0 != 58 })
            && value.utf8.allSatisfy({ $0 >= 32 && $0 <= 126 })
    }

    static func mergeVary(_ existing: String, _ token: String) -> String {
        if existing.trimmingCharacters(in: .whitespaces).isEmpty {
            return token
        }
        let target = token.lowercased()
        if existing.split(separator: ",").contains(where: { $0.trimmingCharacters(in: .whitespaces).lowercased() == target }) {
            return existing
        }
        return "\(existing), \(token)"
    }

    static func applySecurityHeaders(_ given: SeedMap<String, String>) -> SeedMap<String, String> {
        let out = SeedMap<String, String>()
        var seen = Set<String>()
        for (key, value) in given.data {
            out.setting(key, value)
            seen.insert(key.lowercased())
        }
        let defaults = [
            ("X-Content-Type-Options", "nosniff"),
            ("X-Frame-Options", "DENY"),
            ("Referrer-Policy", "strict-origin-when-cross-origin"),
        ]
        for (key, value) in defaults {
            if !seen.contains(key.lowercased()) {
                out.setting(key, value)
            }
        }
        return out
    }

    static func parseFormField(_ body: String, _ target: String) -> String {
        let decodePart: (String) -> String = { segment in
            let spaced = segment.replacingOccurrences(of: "+", with: " ")
            return spaced.removingPercentEncoding ?? spaced
        }
        for pair in body.split(separator: "&") {
            let text = String(pair)
            if let equalsAt = text.firstIndex(of: "=") {
                let key = decodePart(String(text[..<equalsAt]))
                if key == target {
                    return "1:" + decodePart(String(text[text.index(after: equalsAt)...]))
                }
            } else if decodePart(text) == target {
                return "1:"
            }
        }
        return ""
    }

    static func constantTimeEqual(_ left: String, _ right: String) -> Bool {
        let leftBytes = Array(left.utf8)
        let rightBytes = Array(right.utf8)
        if leftBytes.count != rightBytes.count {
            return false
        }
        var diff: UInt8 = 0
        for index in 0..<leftBytes.count {
            diff |= leftBytes[index] ^ rightBytes[index]
        }
        return diff == 0
    }

    static func toBase64url(_ value: String) -> String {
        Foundation.Data(value.utf8)
            .base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    static func fromBase64url(_ encoded: String) -> String {
        if encoded.count % 4 == 1 {
            return ""
        }
        if !encoded.utf8.allSatisfy({
            ($0 >= 65 && $0 <= 90)
                || ($0 >= 97 && $0 <= 122)
                || ($0 >= 48 && $0 <= 57)
                || $0 == 45
                || $0 == 95
        }) {
            return ""
        }
        let pad = encoded.count % 4 == 2 ? "==" : (encoded.count % 4 == 3 ? "=" : "")
        let standard = encoded.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/") + pad
        guard let data = Foundation.Data(base64Encoded: standard),
              let text = String(data: data, encoding: .utf8)
        else {
            return ""
        }
        return "1:" + text
    }
}
