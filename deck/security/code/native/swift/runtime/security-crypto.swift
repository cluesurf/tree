// Swift cryptographic and HTML sanitization runtime shim for `@tree/security`.
// Prepended via `bind security-crypto, name 'global:security-crypto'`.
import Foundation
#if canImport(CryptoKit)
import CryptoKit
#endif
#if canImport(Security)
import Security
#endif
#if canImport(CommonCrypto)
import CommonCrypto
#endif

enum securityCrypto {
    private static func decodeBase64Url(_ segment: Substring) -> Data? {
        var b = String(segment)
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        let rem = b.count % 4
        if rem == 1 {
            return nil
        }
        if rem > 0 {
            b += String(repeating: "=", count: 4 - rem)
        }
        return Data(base64Encoded: b)
    }

    private static func decodePemDer(_ publicKeyPem: String) -> Data? {
        guard publicKeyPem.contains("BEGIN") else {
            return nil
        }
        let body = publicKeyPem
            .split(whereSeparator: { $0.isNewline })
            .filter({ !$0.hasPrefix("-----") })
            .joined()
        guard let der = Data(base64Encoded: body), !der.isEmpty else {
            return nil
        }
        return der
    }

    private static func parseJwtSegments(
        _ token: String
    ) -> (parts: [Substring], headerObj: [String: Any], payloadObj: [String: Any], payloadStr: String, sigData: Data)? {
        let parts = token.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3, !parts[0].isEmpty, !parts[1].isEmpty, !parts[2].isEmpty else {
            return nil
        }
        guard
            let hData = decodeBase64Url(parts[0]),
            let pData = decodeBase64Url(parts[1]),
            let sData = decodeBase64Url(parts[2]),
            let hObj = try? JSONSerialization.jsonObject(with: hData) as? [String: Any],
            let pObj = try? JSONSerialization.jsonObject(with: pData) as? [String: Any],
            let pStr = String(data: pData, encoding: .utf8)
        else {
            return nil
        }
        return (parts, hObj, pObj, pStr, sData)
    }

    private static func finishJwtClaims(
        _ payloadObj: [String: Any],
        _ payloadStr: String,
        _ nowSeconds: Int
    ) -> String {
        let now = Double(nowSeconds)
        if let expNum = payloadObj["exp"] as? NSNumber, now >= expNum.doubleValue {
            return "{\"ok\":false,\"error\":\"token-expired\"}"
        }
        if let nbfNum = payloadObj["nbf"] as? NSNumber, now < nbfNum.doubleValue {
            return "{\"ok\":false,\"error\":\"token-not-yet-valid\"}"
        }
        let outObj: [String: Any] = ["ok": true, "payload": payloadStr]
        if let outData = try? JSONSerialization.data(withJSONObject: outObj),
           let outStr = String(data: outData, encoding: .utf8) {
            return outStr
        }
        return "{\"ok\":false,\"error\":\"encode-failed\"}"
    }

    static func timingSafeEqual(_ left: String, _ right: String) -> Bool {
        let a = Array(left.utf8)
        let b = Array(right.utf8)
        let maxLen = a.count > b.count ? a.count : b.count
        var diff: Int = a.count ^ b.count
        for i in 0..<maxLen {
            let av: UInt8 = i < a.count ? a[i] : 0
            let bv: UInt8 = i < b.count ? b[i] : 0
            diff |= Int(av ^ bv)
        }
        return diff == 0
    }

    static func randomBytesHex(_ byteLength: Int) -> String {
        let count = max(1, byteLength)
        var bytes = [UInt8](repeating: 0, count: count)
        #if canImport(Security)
        let status = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
        if status != errSecSuccess {
            fatalError("SecRandomCopyBytes failed")
        }
        #else
        var generator = SystemRandomNumberGenerator()
        for i in 0..<count {
            bytes[i] = UInt8.random(in: 0...255, using: &generator)
        }
        #endif
        return bytes.map({ String(format: "%02x", $0) }).joined()
    }

    static func hmacSha256Hex(_ secret: String, _ payload: String) -> String {
        #if canImport(CryptoKit)
        let key = CryptoKit.SymmetricKey(data: Data(secret.utf8))
        let mac = CryptoKit.HMAC<CryptoKit.SHA256>.authenticationCode(
            for: Data(payload.utf8),
            using: key
        )
        return mac.map({ String(format: "%02x", $0) }).joined()
        #else
        _ = (secret, payload)
        return ""
        #endif
    }

    static func defaultPasswordAlgorithm() -> String {
        "pbkdf2-sha256-210000"
    }

    static func hashPasswordPbkdf2(_ password: String, _ saltHex: String) -> String {
        #if canImport(CommonCrypto)
        let pwdBytes = Array(password.utf8)
        let saltBytes = Array(saltHex.utf8)
        var derived = [UInt8](repeating: 0, count: 32)
        let status = pwdBytes.withUnsafeBufferPointer { pwdPtr in
            saltBytes.withUnsafeBufferPointer { saltPtr in
                CCKeyDerivationPBKDF(
                    CCPBKDFAlgorithm(kCCPBKDF2),
                    pwdPtr.baseAddress?.withMemoryRebound(to: Int8.self, capacity: pwdBytes.count) { $0 },
                    pwdBytes.count,
                    saltPtr.baseAddress,
                    saltBytes.count,
                    CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
                    210000,
                    &derived,
                    32
                )
            }
        }
        if status != kCCSuccess {
            fatalError("CCKeyDerivationPBKDF failed")
        }
        return derived.map({ String(format: "%02x", $0) }).joined()
        #else
        _ = (password, saltHex)
        return ""
        #endif
    }

    static func hashPasswordScrypt(_ password: String, _ saltHex: String) -> String {
        _ = (password, saltHex)
        return ""
    }

    static func verifyJwtHs256(_ token: String, _ secret: String, _ nowSeconds: Int) -> String {
        if secret.isEmpty {
            return "{\"ok\":false,\"error\":\"empty-secret\"}"
        }
        let rawParts = token.split(separator: ".", omittingEmptySubsequences: false)
        if rawParts.count != 3 || rawParts[0].isEmpty || rawParts[1].isEmpty || rawParts[2].isEmpty {
            return "{\"ok\":false,\"error\":\"malformed-jwt-segments\"}"
        }
        guard let parsed = parseJwtSegments(token) else {
            return "{\"ok\":false,\"error\":\"invalid-jwt-json\"}"
        }
        guard (parsed.headerObj["alg"] as? String) == "HS256" else {
            return "{\"ok\":false,\"error\":\"algorithm-mismatch\"}"
        }
        #if canImport(CryptoKit)
        let key = CryptoKit.SymmetricKey(data: Data(secret.utf8))
        let mac = Data(
            CryptoKit.HMAC<CryptoKit.SHA256>.authenticationCode(
                for: Data("\(parsed.parts[0]).\(parsed.parts[1])".utf8),
                using: key
            )
        )
        if mac.count != parsed.sigData.count {
            return "{\"ok\":false,\"error\":\"invalid-signature\"}"
        }
        var diff: UInt8 = 0
        for i in 0..<mac.count {
            diff |= mac[i] ^ parsed.sigData[i]
        }
        if diff != 0 {
            return "{\"ok\":false,\"error\":\"invalid-signature\"}"
        }
        return finishJwtClaims(parsed.payloadObj, parsed.payloadStr, nowSeconds)
        #else
        _ = nowSeconds
        return "{\"ok\":false,\"error\":\"cryptokit-unavailable\"}"
        #endif
    }

    static func verifyJwtRs256Pem(
        _ token: String,
        _ publicKeyPem: String,
        _ nowSeconds: Int
    ) -> String {
        guard let keyDer = decodePemDer(publicKeyPem) else {
            return "{\"ok\":false,\"error\":\"invalid-public-key-pem\"}"
        }
        let rawParts = token.split(separator: ".", omittingEmptySubsequences: false)
        if rawParts.count != 3 || rawParts[0].isEmpty || rawParts[1].isEmpty || rawParts[2].isEmpty {
            return "{\"ok\":false,\"error\":\"malformed-jwt-segments\"}"
        }
        guard let parsed = parseJwtSegments(token) else {
            return "{\"ok\":false,\"error\":\"invalid-jwt-json\"}"
        }
        guard (parsed.headerObj["alg"] as? String) == "RS256" else {
            return "{\"ok\":false,\"error\":\"algorithm-mismatch\"}"
        }
        #if canImport(Security)
        let attrs: [String: Any] = [
            kSecAttrKeyType as String: kSecAttrKeyTypeRSA,
            kSecAttrKeyClass as String: kSecAttrKeyClassPublic,
        ]
        var keyErr: Unmanaged<CFError>?
        guard let secKey = SecKeyCreateWithData(keyDer as CFData, attrs as CFDictionary, &keyErr) else {
            return "{\"ok\":false,\"error\":\"invalid-public-key-pem\"}"
        }
        let signedData = Data("\(parsed.parts[0]).\(parsed.parts[1])".utf8)
        var verifyErr: Unmanaged<CFError>?
        guard SecKeyVerifySignature(
            secKey,
            .rsaSignatureMessagePKCS1v15SHA256,
            signedData as CFData,
            parsed.sigData as CFData,
            &verifyErr
        ) else {
            return "{\"ok\":false,\"error\":\"invalid-signature\"}"
        }
        return finishJwtClaims(parsed.payloadObj, parsed.payloadStr, nowSeconds)
        #else
        _ = (keyDer, nowSeconds)
        return "{\"ok\":false,\"error\":\"security-framework-unavailable\"}"
        #endif
    }

    static func verifyJwtEddsaPem(
        _ token: String,
        _ publicKeyPem: String,
        _ nowSeconds: Int
    ) -> String {
        guard let keyDer = decodePemDer(publicKeyPem) else {
            return "{\"ok\":false,\"error\":\"invalid-public-key-pem\"}"
        }
        let rawParts = token.split(separator: ".", omittingEmptySubsequences: false)
        if rawParts.count != 3 || rawParts[0].isEmpty || rawParts[1].isEmpty || rawParts[2].isEmpty {
            return "{\"ok\":false,\"error\":\"malformed-jwt-segments\"}"
        }
        guard let parsed = parseJwtSegments(token) else {
            return "{\"ok\":false,\"error\":\"invalid-jwt-json\"}"
        }
        guard (parsed.headerObj["alg"] as? String) == "EdDSA" else {
            return "{\"ok\":false,\"error\":\"algorithm-mismatch\"}"
        }
        #if canImport(CryptoKit)
        let spkiPrefix: [UInt8] = [
            0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
        ]
        let rawKey: Data
        if keyDer.count == 44 && Array(keyDer.prefix(12)) == spkiPrefix {
            rawKey = keyDer.suffix(32)
        } else if keyDer.count == 32 {
            rawKey = keyDer
        } else {
            return "{\"ok\":false,\"error\":\"invalid-public-key-pem\"}"
        }
        guard let pubKey = try? CryptoKit.Curve25519.Signing.PublicKey(rawRepresentation: rawKey) else {
            return "{\"ok\":false,\"error\":\"invalid-public-key-pem\"}"
        }
        let signedData = Data("\(parsed.parts[0]).\(parsed.parts[1])".utf8)
        guard pubKey.isValidSignature(parsed.sigData, for: signedData) else {
            return "{\"ok\":false,\"error\":\"invalid-signature\"}"
        }
        return finishJwtClaims(parsed.payloadObj, parsed.payloadStr, nowSeconds)
        #else
        _ = (keyDer, nowSeconds)
        return "{\"ok\":false,\"error\":\"cryptokit-unavailable\"}"
        #endif
    }

    static func verifyJwtHs256Async(
        _ token: String,
        _ secret: String,
        _ nowSeconds: Int
    ) async -> String {
        verifyJwtHs256(token, secret, nowSeconds)
    }

    static func verifyJwtRs256PemAsync(
        _ token: String,
        _ publicKeyPem: String,
        _ nowSeconds: Int
    ) async -> String {
        verifyJwtRs256Pem(token, publicKeyPem, nowSeconds)
    }

    static func verifyJwtEddsaPemAsync(
        _ token: String,
        _ publicKeyPem: String,
        _ nowSeconds: Int
    ) async -> String {
        verifyJwtEddsaPem(token, publicKeyPem, nowSeconds)
    }

    static func sanitizeHtml(_ html: String) -> String {
        let allowedTags: Set<String> = [
            "a", "b", "blockquote", "br", "code", "dd", "del", "div", "dl", "dt",
            "em", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "ins", "li",
            "mark", "ol", "p", "pre", "q", "s", "small", "span", "strong",
            "sub", "sup", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "u", "ul",
        ]
        let voidTags: Set<String> = ["br", "hr"]
        let commentRe = try? NSRegularExpression(
            pattern: "<!--[\\s\\S]*?-->|<!\\[CDATA\\[[\\s\\S]*?\\]\\]>|<\\?[\\s\\S]*?\\?>",
            options: []
        )
        let dropPairedRe = try? NSRegularExpression(
            pattern: "<\\s*(script|style|iframe|svg|math|object|embed|template|noscript|textarea|title|xmp|applet|form|select|meta|link|base)\\b[^>]*>[\\s\\S]*?<\\s*/\\s*\\1\\s*>",
            options: [.caseInsensitive]
        )
        let dropUnclosedRe = try? NSRegularExpression(
            pattern: "<\\s*(script|style|iframe|svg|math|object|embed|template|noscript|textarea|title|xmp|applet|form|select|meta|link|base)\\b[\\s\\S]*$",
            options: [.caseInsensitive]
        )
        let tagRe = try? NSRegularExpression(
            pattern: "</?\\s*([a-zA-Z][a-zA-Z0-9:-]*)([^>]*)>",
            options: []
        )
        let attrRe = try? NSRegularExpression(
            pattern: "([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s\"'=<>`]+)))?",
            options: []
        )
        let hexEntRe = try? NSRegularExpression(
            pattern: "&#x([0-9a-fA-F]+);?",
            options: [.caseInsensitive]
        )
        let decEntRe = try? NSRegularExpression(pattern: "&#([0-9]+);?", options: [])

        func decodeEntities(_ raw: String) -> String {
            var s = raw
            if let re = hexEntRe {
                let matches = re.matches(in: s, range: NSRange(s.startIndex..., in: s)).reversed()
                for m in matches {
                    if let rFull = Range(m.range, in: s),
                       let rHex = Range(m.range(at: 1), in: s),
                       let cp = UInt32(s[rHex], radix: 16),
                       let scalar = UnicodeScalar(cp) {
                        s.replaceSubrange(rFull, with: String(scalar))
                    }
                }
            }
            if let re = decEntRe {
                let matches = re.matches(in: s, range: NSRange(s.startIndex..., in: s)).reversed()
                for m in matches {
                    if let rFull = Range(m.range, in: s),
                       let rDec = Range(m.range(at: 1), in: s),
                       let cp = UInt32(s[rDec], radix: 10),
                       let scalar = UnicodeScalar(cp) {
                        s.replaceSubrange(rFull, with: String(scalar))
                    }
                }
            }
            s = s.replacingOccurrences(of: "&colon;", with: ":", options: .caseInsensitive)
            s = s.replacingOccurrences(of: "&tab;", with: "\t", options: .caseInsensitive)
            s = s.replacingOccurrences(of: "&newline;", with: "\n", options: .caseInsensitive)
            s = s.replacingOccurrences(of: "&amp;", with: "&", options: .caseInsensitive)
            s = s.replacingOccurrences(of: "&lt;", with: "<", options: .caseInsensitive)
            s = s.replacingOccurrences(of: "&gt;", with: ">", options: .caseInsensitive)
            s = s.replacingOccurrences(of: "&quot;", with: "\"", options: .caseInsensitive)
            s = s.replacingOccurrences(of: "&apos;", with: "'", options: .caseInsensitive)
            return s
        }

        func isSafeUrl(_ raw: String) -> Bool {
            let decoded = decodeEntities(raw)
            let cleaned = String(
                decoded.unicodeScalars.filter({ $0.value > 0x20 && $0.value != 0x7f })
            ).lowercased()
            if cleaned.isEmpty { return false }
            if cleaned.hasPrefix("javascript:") || cleaned.hasPrefix("vbscript:") || cleaned.hasPrefix("data:") {
                return false
            }
            if cleaned.hasPrefix("https:") || cleaned.hasPrefix("http:") || cleaned.hasPrefix("mailto:") {
                return true
            }
            if cleaned.hasPrefix("/") && !cleaned.hasPrefix("//") { return true }
            if cleaned.hasPrefix("#") || cleaned.hasPrefix("?") || cleaned.hasPrefix("./") || cleaned.hasPrefix("../") {
                return true
            }
            return !cleaned.contains(":")
        }

        func escapeAttr(_ v: String) -> String {
            v.replacingOccurrences(of: "&", with: "&amp;")
                .replacingOccurrences(of: "\"", with: "&quot;")
                .replacingOccurrences(of: "<", with: "&lt;")
                .replacingOccurrences(of: ">", with: "&gt;")
        }

        var out = html
        for _ in 0..<4 {
            let prev = out
            if let re = commentRe {
                out = re.stringByReplacingMatches(
                    in: out,
                    range: NSRange(out.startIndex..., in: out),
                    withTemplate: ""
                )
            }
            if let re = dropPairedRe {
                out = re.stringByReplacingMatches(
                    in: out,
                    range: NSRange(out.startIndex..., in: out),
                    withTemplate: ""
                )
            }
            if let re = dropUnclosedRe {
                out = re.stringByReplacingMatches(
                    in: out,
                    range: NSRange(out.startIndex..., in: out),
                    withTemplate: ""
                )
            }
            if let re = tagRe {
                let matches = re.matches(in: out, range: NSRange(out.startIndex..., in: out)).reversed()
                for m in matches {
                    guard
                        let rFull = Range(m.range, in: out),
                        let rTag = Range(m.range(at: 1), in: out),
                        let rAttrs = Range(m.range(at: 2), in: out)
                    else { continue }
                    let full = String(out[rFull])
                    let tag = String(out[rTag]).lowercased()
                    if !allowedTags.contains(tag) {
                        out.replaceSubrange(rFull, with: "")
                        continue
                    }
                    if full.hasPrefix("</") {
                        out.replaceSubrange(rFull, with: voidTags.contains(tag) ? "" : "</\(tag)>")
                        continue
                    }
                    let attrsRaw = String(out[rAttrs])
                    var kept: [String] = []
                    if let are = attrRe {
                        for am in are.matches(in: attrsRaw, range: NSRange(attrsRaw.startIndex..., in: attrsRaw)) {
                            guard let rName = Range(am.range(at: 1), in: attrsRaw) else { continue }
                            let name = String(attrsRaw[rName]).lowercased()
                            if name.hasPrefix("on") { continue }
                            var val = ""
                            if am.range(at: 2).location != NSNotFound, let r = Range(am.range(at: 2), in: attrsRaw) {
                                val = String(attrsRaw[r])
                            } else if am.range(at: 3).location != NSNotFound, let r = Range(am.range(at: 3), in: attrsRaw) {
                                val = String(attrsRaw[r])
                            } else if am.range(at: 4).location != NSNotFound, let r = Range(am.range(at: 4), in: attrsRaw) {
                                val = String(attrsRaw[r])
                            }
                            if tag == "a" && name == "href" && isSafeUrl(val) {
                                kept.append("href=\"\(escapeAttr(decodeEntities(val)))\"")
                            } else if name == "title" {
                                kept.append("title=\"\(escapeAttr(decodeEntities(val)))\"")
                            }
                        }
                    }
                    let replacement = kept.isEmpty ? "<\(tag)>" : "<\(tag) \(kept.joined(separator: " "))>"
                    out.replaceSubrange(rFull, with: replacement)
                }
            }
            if out == prev { break }
        }
        return out
    }
}
