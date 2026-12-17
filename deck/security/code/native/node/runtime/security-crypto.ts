// node cryptographic and HTML sanitization runtime shim for `@tree/security`.
// Prepended via `bind security-crypto, name 'global:security-crypto'`.

const securityCrypto = {
  timingSafeEqual: (left: string, right: string): boolean => {
  const cryptoMod = process.getBuiltinModule("node:crypto") as {
    timingSafeEqual: (a: Uint8Array, b: Uint8Array) => boolean;
  };
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  if (a.length !== b.length) {
    cryptoMod.timingSafeEqual(a, a);
    return false;
  }
  return cryptoMod.timingSafeEqual(a, b);
},
  randomBytesHex: (byteLength: number): string => {
  const cryptoMod = process.getBuiltinModule("node:crypto") as {
    randomBytes: (size: number) => Buffer;
  };
  const count = Math.max(1, Math.floor(byteLength));
  return cryptoMod.randomBytes(count).toString("hex");
},
  hmacSha256Hex: (secret: string, payload: string): string => {
  const cryptoMod = process.getBuiltinModule("node:crypto") as {
    createHmac: (alg: string, key: string) => {
      update: (data: string, enc: string) => {
        digest: (enc: string) => string;
      };
    };
  };
  return cryptoMod.createHmac("sha256", secret).update(payload, "utf8").digest("hex");
},
  defaultPasswordAlgorithm(): string {
    return "scrypt-n16384-r8-p1"
  },
  hashPasswordPbkdf2: (password: string, saltHex: string): string => {
  const cryptoMod = process.getBuiltinModule("node:crypto") as {
    pbkdf2Sync: (
      pwd: string,
      salt: string,
      iterations: number,
      keylen: number,
      digest: string,
    ) => Buffer;
  };
  return cryptoMod.pbkdf2Sync(password, saltHex, 210000, 32, "sha256").toString("hex");
},
  hashPasswordScrypt: (password: string, saltHex: string): string => {
  const cryptoMod = process.getBuiltinModule("node:crypto") as {
    scryptSync: (
      pwd: string,
      salt: string,
      keylen: number,
      opts: { N: number; r: number; p: number },
    ) => Buffer;
  };
  return cryptoMod.scryptSync(password, saltHex, 32, { N: 16384, r: 8, p: 1 }).toString("hex");
},
  verifyJwtHs256: (token: string, secret: string, nowSeconds: number): string => {
  const fail = (error: string) => JSON.stringify({ ok: false, error });
  if (!secret) {
    return fail("empty-secret");
  }
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return fail("malformed-jwt-segments");
  }
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];
  const b64UrlRe = /^[A-Za-z0-9_-]+$/;
  if (!b64UrlRe.test(headerB64) || !b64UrlRe.test(payloadB64) || !b64UrlRe.test(sigB64)) {
    return fail("invalid-base64url-encoding");
  }
  let header: Record<string, unknown>;
  let payloadStr: string;
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8")) as Record<string, unknown>;
    payloadStr = Buffer.from(payloadB64, "base64url").toString("utf8");
    payload = JSON.parse(payloadStr) as Record<string, unknown>;
  } catch {
    return fail("invalid-jwt-json");
  }
  if (!header || typeof header !== "object" || header.alg !== "HS256") {
    return fail("algorithm-mismatch");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return fail("invalid-jwt-payload");
  }
  const cryptoMod = process.getBuiltinModule("node:crypto") as {
    createHmac: (alg: string, key: string) => {
      update: (data: string, enc: string) => { digest: () => Buffer };
    };
    timingSafeEqual: (a: Uint8Array, b: Uint8Array) => boolean;
  };
  const expected = cryptoMod.createHmac("sha256", secret).update(headerB64 + "." + payloadB64, "utf8").digest();
  const actual = Buffer.from(sigB64, "base64url");
  if (expected.length !== actual.length || !cryptoMod.timingSafeEqual(expected, actual)) {
    return fail("invalid-signature");
  }
  if (payload.exp !== undefined) {
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || nowSeconds >= payload.exp) {
      return fail("token-expired");
    }
  }
  if (payload.nbf !== undefined) {
    if (typeof payload.nbf !== "number" || !Number.isFinite(payload.nbf) || nowSeconds < payload.nbf) {
      return fail("token-not-yet-valid");
    }
  }
  return JSON.stringify({ ok: true, payload: payloadStr });
},
  verifyJwtRs256Pem: (token: string, publicKeyPem: string, nowSeconds: number): string => {
  const fail = (error: string) => JSON.stringify({ ok: false, error });
  if (!publicKeyPem || !publicKeyPem.includes("BEGIN")) {
    return fail("invalid-public-key-pem");
  }
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return fail("malformed-jwt-segments");
  }
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];
  const b64UrlRe = /^[A-Za-z0-9_-]+$/;
  if (!b64UrlRe.test(headerB64) || !b64UrlRe.test(payloadB64) || !b64UrlRe.test(sigB64)) {
    return fail("invalid-base64url-encoding");
  }
  let header: Record<string, unknown>;
  let payloadStr: string;
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8")) as Record<string, unknown>;
    payloadStr = Buffer.from(payloadB64, "base64url").toString("utf8");
    payload = JSON.parse(payloadStr) as Record<string, unknown>;
  } catch {
    return fail("invalid-jwt-json");
  }
  if (!header || typeof header !== "object" || header.alg !== "RS256") {
    return fail("algorithm-mismatch");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return fail("invalid-jwt-payload");
  }
  const cryptoMod = process.getBuiltinModule("node:crypto") as {
    verify: (alg: string | null, data: Uint8Array, key: string, sig: Uint8Array) => boolean;
  };
  let verified = false;
  try {
    verified = cryptoMod.verify(
      "RSA-SHA256",
      Buffer.from(headerB64 + "." + payloadB64, "utf8"),
      publicKeyPem,
      Buffer.from(sigB64, "base64url"),
    );
  } catch {
    return fail("invalid-signature");
  }
  if (!verified) {
    return fail("invalid-signature");
  }
  if (payload.exp !== undefined) {
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || nowSeconds >= payload.exp) {
      return fail("token-expired");
    }
  }
  if (payload.nbf !== undefined) {
    if (typeof payload.nbf !== "number" || !Number.isFinite(payload.nbf) || nowSeconds < payload.nbf) {
      return fail("token-not-yet-valid");
    }
  }
  return JSON.stringify({ ok: true, payload: payloadStr });
},
  verifyJwtEddsaPem: (token: string, publicKeyPem: string, nowSeconds: number): string => {
  const fail = (error: string) => JSON.stringify({ ok: false, error });
  if (!publicKeyPem || !publicKeyPem.includes("BEGIN")) {
    return fail("invalid-public-key-pem");
  }
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return fail("malformed-jwt-segments");
  }
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];
  const b64UrlRe = /^[A-Za-z0-9_-]+$/;
  if (!b64UrlRe.test(headerB64) || !b64UrlRe.test(payloadB64) || !b64UrlRe.test(sigB64)) {
    return fail("invalid-base64url-encoding");
  }
  let header: Record<string, unknown>;
  let payloadStr: string;
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8")) as Record<string, unknown>;
    payloadStr = Buffer.from(payloadB64, "base64url").toString("utf8");
    payload = JSON.parse(payloadStr) as Record<string, unknown>;
  } catch {
    return fail("invalid-jwt-json");
  }
  if (!header || typeof header !== "object" || header.alg !== "EdDSA") {
    return fail("algorithm-mismatch");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return fail("invalid-jwt-payload");
  }
  const cryptoMod = process.getBuiltinModule("node:crypto") as {
    verify: (alg: string | null, data: Uint8Array, key: string, sig: Uint8Array) => boolean;
  };
  let verified = false;
  try {
    verified = cryptoMod.verify(
      null,
      Buffer.from(headerB64 + "." + payloadB64, "utf8"),
      publicKeyPem,
      Buffer.from(sigB64, "base64url"),
    );
  } catch {
    return fail("invalid-signature");
  }
  if (!verified) {
    return fail("invalid-signature");
  }
  if (payload.exp !== undefined) {
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || nowSeconds >= payload.exp) {
      return fail("token-expired");
    }
  }
  if (payload.nbf !== undefined) {
    if (typeof payload.nbf !== "number" || !Number.isFinite(payload.nbf) || nowSeconds < payload.nbf) {
      return fail("token-not-yet-valid");
    }
  }
  return JSON.stringify({ ok: true, payload: payloadStr });
},
  verifyJwtHs256Async: async (token: string, secret: string, nowSeconds: number): Promise<string> => {
  const fail = (error: string) => JSON.stringify({ ok: false, error });
  if (!secret) {
    return fail("empty-secret");
  }
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return fail("malformed-jwt-segments");
  }
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];
  const b64UrlRe = /^[A-Za-z0-9_-]+$/;
  if (!b64UrlRe.test(headerB64) || !b64UrlRe.test(payloadB64) || !b64UrlRe.test(sigB64)) {
    return fail("invalid-base64url-encoding");
  }
  const decodeBase64Url = (s: string): Uint8Array<ArrayBuffer> => {
    let b64 = s.replace(/-/g, "+").replace(/_/g, "/");
    const rem = b64.length % 4;
    if (rem === 2) b64 += "==";
    else if (rem === 3) b64 += "=";
    else if (rem === 1) throw new Error("invalid-base64url");
    const bin = atob(b64);
    const out = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  let header: Record<string, unknown>;
  let payloadStr: string;
  let payload: Record<string, unknown>;
  let sigBytes: Uint8Array<ArrayBuffer>;
  try {
    const dec = new TextDecoder();
    header = JSON.parse(dec.decode(decodeBase64Url(headerB64))) as Record<string, unknown>;
    payloadStr = dec.decode(decodeBase64Url(payloadB64));
    payload = JSON.parse(payloadStr) as Record<string, unknown>;
    sigBytes = decodeBase64Url(sigB64);
  } catch {
    return fail("invalid-jwt-json");
  }
  if (!header || typeof header !== "object" || header.alg !== "HS256") {
    return fail("algorithm-mismatch");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return fail("invalid-jwt-payload");
  }
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    return fail("webcrypto-unavailable");
  }
  try {
    const enc = new TextEncoder();
    const key = await subtle.importKey(
      "raw",
      enc.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const verified = await subtle.verify(
      "HMAC",
      key,
      sigBytes,
      enc.encode(headerB64 + "." + payloadB64),
    );
    if (!verified) {
      return fail("invalid-signature");
    }
  } catch {
    return fail("invalid-signature");
  }
  if (payload.exp !== undefined) {
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || nowSeconds >= payload.exp) {
      return fail("token-expired");
    }
  }
  if (payload.nbf !== undefined) {
    if (typeof payload.nbf !== "number" || !Number.isFinite(payload.nbf) || nowSeconds < payload.nbf) {
      return fail("token-not-yet-valid");
    }
  }
  return JSON.stringify({ ok: true, payload: payloadStr });
},
  verifyJwtRs256PemAsync: async (token: string, publicKeyPem: string, nowSeconds: number): Promise<string> => {
  const fail = (error: string) => JSON.stringify({ ok: false, error });
  if (!publicKeyPem || !publicKeyPem.includes("BEGIN")) {
    return fail("invalid-public-key-pem");
  }
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return fail("malformed-jwt-segments");
  }
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];
  const b64UrlRe = /^[A-Za-z0-9_-]+$/;
  if (!b64UrlRe.test(headerB64) || !b64UrlRe.test(payloadB64) || !b64UrlRe.test(sigB64)) {
    return fail("invalid-base64url-encoding");
  }
  const decodeBase64 = (b64: string): Uint8Array<ArrayBuffer> => {
    const bin = atob(b64);
    const out = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  const decodeBase64Url = (s: string): Uint8Array<ArrayBuffer> => {
    let b64 = s.replace(/-/g, "+").replace(/_/g, "/");
    const rem = b64.length % 4;
    if (rem === 2) b64 += "==";
    else if (rem === 3) b64 += "=";
    else if (rem === 1) throw new Error("invalid-base64url");
    return decodeBase64(b64);
  };
  let header: Record<string, unknown>;
  let payloadStr: string;
  let payload: Record<string, unknown>;
  let sigBytes: Uint8Array<ArrayBuffer>;
  try {
    const dec = new TextDecoder();
    header = JSON.parse(dec.decode(decodeBase64Url(headerB64))) as Record<string, unknown>;
    payloadStr = dec.decode(decodeBase64Url(payloadB64));
    payload = JSON.parse(payloadStr) as Record<string, unknown>;
    sigBytes = decodeBase64Url(sigB64);
  } catch {
    return fail("invalid-jwt-json");
  }
  if (!header || typeof header !== "object" || header.alg !== "RS256") {
    return fail("algorithm-mismatch");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return fail("invalid-jwt-payload");
  }
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    return fail("webcrypto-unavailable");
  }
  let spkiBytes: Uint8Array<ArrayBuffer>;
  try {
    const pemBody = publicKeyPem
      .replace(/-----BEGIN [^-]+-----/g, "")
      .replace(/-----END [^-]+-----/g, "")
      .replace(/\s+/g, "");
    if (!pemBody) return fail("invalid-public-key-pem");
    spkiBytes = decodeBase64(pemBody);
  } catch {
    return fail("invalid-public-key-pem");
  }
  let key: CryptoKey;
  try {
    key = await subtle.importKey(
      "spki",
      spkiBytes,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
  } catch {
    return fail("invalid-public-key-pem");
  }
  try {
    const enc = new TextEncoder();
    const verified = await subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      sigBytes,
      enc.encode(headerB64 + "." + payloadB64),
    );
    if (!verified) {
      return fail("invalid-signature");
    }
  } catch {
    return fail("invalid-signature");
  }
  if (payload.exp !== undefined) {
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || nowSeconds >= payload.exp) {
      return fail("token-expired");
    }
  }
  if (payload.nbf !== undefined) {
    if (typeof payload.nbf !== "number" || !Number.isFinite(payload.nbf) || nowSeconds < payload.nbf) {
      return fail("token-not-yet-valid");
    }
  }
  return JSON.stringify({ ok: true, payload: payloadStr });
},
  verifyJwtEddsaPemAsync: async (token: string, publicKeyPem: string, nowSeconds: number): Promise<string> => {
  const fail = (error: string) => JSON.stringify({ ok: false, error });
  if (!publicKeyPem || !publicKeyPem.includes("BEGIN")) {
    return fail("invalid-public-key-pem");
  }
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return fail("malformed-jwt-segments");
  }
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];
  const b64UrlRe = /^[A-Za-z0-9_-]+$/;
  if (!b64UrlRe.test(headerB64) || !b64UrlRe.test(payloadB64) || !b64UrlRe.test(sigB64)) {
    return fail("invalid-base64url-encoding");
  }
  const decodeBase64 = (b64: string): Uint8Array<ArrayBuffer> => {
    const bin = atob(b64);
    const out = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  const decodeBase64Url = (s: string): Uint8Array<ArrayBuffer> => {
    let b64 = s.replace(/-/g, "+").replace(/_/g, "/");
    const rem = b64.length % 4;
    if (rem === 2) b64 += "==";
    else if (rem === 3) b64 += "=";
    else if (rem === 1) throw new Error("invalid-base64url");
    return decodeBase64(b64);
  };
  let header: Record<string, unknown>;
  let payloadStr: string;
  let payload: Record<string, unknown>;
  let sigBytes: Uint8Array<ArrayBuffer>;
  try {
    const dec = new TextDecoder();
    header = JSON.parse(dec.decode(decodeBase64Url(headerB64))) as Record<string, unknown>;
    payloadStr = dec.decode(decodeBase64Url(payloadB64));
    payload = JSON.parse(payloadStr) as Record<string, unknown>;
    sigBytes = decodeBase64Url(sigB64);
  } catch {
    return fail("invalid-jwt-json");
  }
  if (!header || typeof header !== "object" || header.alg !== "EdDSA") {
    return fail("algorithm-mismatch");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return fail("invalid-jwt-payload");
  }
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    return fail("webcrypto-unavailable");
  }
  let spkiBytes: Uint8Array<ArrayBuffer>;
  try {
    const pemBody = publicKeyPem
      .replace(/-----BEGIN [^-]+-----/g, "")
      .replace(/-----END [^-]+-----/g, "")
      .replace(/\s+/g, "");
    if (!pemBody) return fail("invalid-public-key-pem");
    spkiBytes = decodeBase64(pemBody);
  } catch {
    return fail("invalid-public-key-pem");
  }
  let key: CryptoKey;
  try {
    key = await subtle.importKey(
      "spki",
      spkiBytes,
      { name: "Ed25519" },
      false,
      ["verify"],
    );
  } catch {
    return fail("invalid-public-key-pem");
  }
  try {
    const enc = new TextEncoder();
    const verified = await subtle.verify(
      "Ed25519",
      key,
      sigBytes,
      enc.encode(headerB64 + "." + payloadB64),
    );
    if (!verified) {
      return fail("invalid-signature");
    }
  } catch {
    return fail("invalid-signature");
  }
  if (payload.exp !== undefined) {
    if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || nowSeconds >= payload.exp) {
      return fail("token-expired");
    }
  }
  if (payload.nbf !== undefined) {
    if (typeof payload.nbf !== "number" || !Number.isFinite(payload.nbf) || nowSeconds < payload.nbf) {
      return fail("token-not-yet-valid");
    }
  }
  return JSON.stringify({ ok: true, payload: payloadStr });
},
  sanitizeHtml: (html: string): string => {
  const g = globalThis as Record<string, unknown>;
  if (g.__termHtmlSanitizer === undefined) {
    g.__termHtmlSanitizer = null;
    try {
      const mod = process.getBuiltinModule("node:module") as {
        createRequire: (u: string) => (id: string) => unknown;
      };
      const req = mod.createRequire(import.meta.url);
      try {
        const dp = req("isomorphic-dompurify") as { sanitize?: (s: string) => string };
        if (dp && typeof dp.sanitize === "function") {
          g.__termHtmlSanitizer = (s: string) => dp.sanitize!(s);
        }
      } catch {
        try {
          const sh = req("sanitize-html") as (s: string) => string;
          if (typeof sh === "function") {
            g.__termHtmlSanitizer = (s: string) => sh(s);
          }
        } catch {
          g.__termHtmlSanitizer = null;
        }
      }
    } catch {
      g.__termHtmlSanitizer = null;
    }
  }
  const ext = g.__termHtmlSanitizer as ((s: string) => string) | null;
  if (ext) return ext(html);

  const allowedTags = new Set([
    "a", "b", "blockquote", "br", "code", "dd", "del", "div", "dl", "dt",
    "em", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "ins", "li",
    "mark", "ol", "p", "pre", "q", "s", "small", "span", "strong",
    "sub", "sup", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "u", "ul",
  ]);
  const voidTags = new Set(["br", "hr"]);
  const dropContentRe = /<\s*(script|style|iframe|svg|math|object|embed|template|noscript|textarea|title|xmp|applet|form|select|meta|link|base)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi;
  const dropUnclosedRe = /<\s*(script|style|iframe|svg|math|object|embed|template|noscript|textarea|title|xmp|applet|form|select|meta|link|base)\b[\s\S]*$/gi;
  const commentRe = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>/g;
  const decodeEntities = (raw: string): string => {
    return raw
      .replace(/&#x([0-9a-fA-F]+);?/g, (_, hex: string) => {
        const cp = parseInt(hex, 16);
        return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
      })
      .replace(/&#([0-9]+);?/g, (_, dec: string) => {
        const cp = parseInt(dec, 10);
        return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
      })
      .replace(/&colon;/gi, ":")
      .replace(/&tab;/gi, "\t")
      .replace(/&newline;/gi, "\n")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, "\"")
      .replace(/&apos;/gi, "\x27");
  };
  const isSafeUrl = (raw: string): boolean => {
    const decoded = decodeEntities(raw);
    const cleaned = decoded.replace(/[\u0000-\u0020\u007f]+/g, "").toLowerCase();
    if (cleaned.length === 0) return false;
    if (cleaned.startsWith("https:") || cleaned.startsWith("http:") || cleaned.startsWith("mailto:")) {
      return true;
    }
    if (cleaned.startsWith("/") && !cleaned.startsWith("//")) return true;
    if (cleaned.startsWith("#") || cleaned.startsWith("?") || cleaned.startsWith("./") || cleaned.startsWith("../")) {
      return true;
    }
    const colon = cleaned.indexOf(":");
    if (colon >= 0) return false;
    return true;
  };
  const escapeAttr = (v: string): string =>
    v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  let out = html;
  for (let pass = 0; pass < 4; pass++) {
    const prev = out;
    out = out.replace(commentRe, "");
    out = out.replace(dropContentRe, "");
    out = out.replace(dropUnclosedRe, "");
    out = out.replace(/<\/?\s*([a-zA-Z][a-zA-Z0-9:-]*)([^>]*)>/g, (full: string, tagRaw: string, attrsRaw: string) => {
      const tag = tagRaw.toLowerCase();
      if (!allowedTags.has(tag)) return "";
      const isClosing = full.startsWith("</");
      if (isClosing) return voidTags.has(tag) ? "" : "</" + tag + ">";
      const kept: string[] = [];
      const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|\x27([^\x27]*)\x27|([^\s"\x27=<>\\x60]+)))?/g;
      let m: RegExpExecArray | null;
      while ((m = attrRe.exec(attrsRaw)) !== null) {
        const name = m[1]!.toLowerCase();
        const val = m[2] ?? m[3] ?? m[4] ?? "";
        if (name.startsWith("on")) continue;
        if (tag === "a" && name === "href") {
          if (isSafeUrl(val)) {
            kept.push("href=\"" + escapeAttr(decodeEntities(val)) + "\"");
          }
        } else if (name === "title") {
          kept.push("title=\"" + escapeAttr(decodeEntities(val)) + "\"");
        }
      }
      const attrPart = kept.length > 0 ? " " + kept.join(" ") : "";
      return "<" + tag + attrPart + ">";
    });
    if (out === prev) break;
  }
  return out;
},
}
