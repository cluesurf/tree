// cloudflare cryptographic and HTML sanitization runtime shim for `@tree/security`.
// Prepended via `bind security-crypto, name 'global:security-crypto'`.

const securityCrypto = {
  timingSafeEqual: (left: string, right: string): boolean => {
  const enc = new TextEncoder();
  const a = enc.encode(left);
  const b = enc.encode(right);
  const maxLen = a.length > b.length ? a.length : b.length;
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    const av = i < a.length ? a[i]! : 0;
    const bv = i < b.length ? b[i]! : 0;
    diff |= av ^ bv;
  }
  return diff === 0;
},
  randomBytesHex: (byteLength: number): string => {
  const count = Math.max(1, Math.floor(byteLength));
  const bytes = new Uint8Array(count);
  globalThis.crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
},
  hmacSha256Hex: (secret: string, payload: string): string => {
  const sha256 = (data: Uint8Array): Uint8Array => {
    const K = new Uint32Array([
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ]);
    const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
    const len = data.length;
    const bitLen = len * 8;
    const padLen = ((len + 9 + 63) >> 6) << 6;
    const buf = new Uint8Array(padLen);
    buf.set(data);
    buf[len] = 0x80;
    const view = new DataView(buf.buffer);
    view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
    view.setUint32(padLen - 4, bitLen >>> 0, false);
    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const w = new Uint32Array(64);
    for (let off = 0; off < padLen; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
        const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
        w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K[i]! + w[i]!) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    const digest = new Uint8Array(32);
    const dv = new DataView(digest.buffer);
    dv.setUint32(0, h0, false); dv.setUint32(4, h1, false);
    dv.setUint32(8, h2, false); dv.setUint32(12, h3, false);
    dv.setUint32(16, h4, false); dv.setUint32(20, h5, false);
    dv.setUint32(24, h6, false); dv.setUint32(28, h7, false);
    return digest;
  };
  const enc = new TextEncoder();
  let key = enc.encode(secret);
  if (key.length > 64) key = sha256(key);
  const keyBlock = new Uint8Array(64);
  keyBlock.set(key);
  const ipad = new Uint8Array(64);
  const opad = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    ipad[i] = keyBlock[i]! ^ 0x36;
    opad[i] = keyBlock[i]! ^ 0x5c;
  }
  const msg = enc.encode(payload);
  const inner = new Uint8Array(64 + msg.length);
  inner.set(ipad);
  inner.set(msg, 64);
  const innerHash = sha256(inner);
  const outer = new Uint8Array(96);
  outer.set(opad);
  outer.set(innerHash, 64);
  const mac = sha256(outer);
  let out = "";
  for (let i = 0; i < mac.length; i++) out += mac[i]!.toString(16).padStart(2, "0");
  return out;
},
  defaultPasswordAlgorithm(): string {
    return "pbkdf2-sha256-210000"
  },
  hashPasswordPbkdf2: (password: string, saltHex: string): string => {
  const enc = new TextEncoder();
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const w = new Uint32Array(64);
  const compress = (st: Uint32Array, block: Uint8Array, off: number) => {
    for (let i = 0; i < 16; i++) {
      const p = off + i * 4;
      w[i] = ((block[p]! << 24) | (block[p + 1]! << 16) | (block[p + 2]! << 8) | block[p + 3]!) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15]!;
      const y = w[i - 2]!;
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = st[0]!, b = st[1]!, c = st[2]!, d = st[3]!, e = st[4]!, f = st[5]!, g = st[6]!, h = st[7]!;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i]! + w[i]!) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    st[0] = (st[0]! + a) >>> 0; st[1] = (st[1]! + b) >>> 0; st[2] = (st[2]! + c) >>> 0; st[3] = (st[3]! + d) >>> 0;
    st[4] = (st[4]! + e) >>> 0; st[5] = (st[5]! + f) >>> 0; st[6] = (st[6]! + g) >>> 0; st[7] = (st[7]! + h) >>> 0;
  };
  const sha256 = (data: Uint8Array): Uint8Array => {
    const st = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const len = data.length;
    const padLen = ((len + 9 + 63) >> 6) << 6;
    const buf = new Uint8Array(padLen);
    buf.set(data);
    buf[len] = 0x80;
    const bitLen = len * 8;
    const dv = new DataView(buf.buffer);
    dv.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
    dv.setUint32(padLen - 4, bitLen >>> 0, false);
    for (let off = 0; off < padLen; off += 64) compress(st, buf, off);
    const out = new Uint8Array(32);
    const odv = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) odv.setUint32(i * 4, st[i]!, false);
    return out;
  };
  let key = enc.encode(password);
  if (key.length > 64) key = sha256(key);
  const ipad = new Uint8Array(64);
  const opad = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    const kb = i < key.length ? key[i]! : 0;
    ipad[i] = kb ^ 0x36;
    opad[i] = kb ^ 0x5c;
  }
  const ist = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const ost = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  compress(ist, ipad, 0);
  compress(ost, opad, 0);
  const saltBytes = enc.encode(saltHex);
  const firstMsg = new Uint8Array(64 + saltBytes.length + 4);
  firstMsg.set(ipad);
  firstMsg.set(saltBytes, 64);
  firstMsg[64 + saltBytes.length + 3] = 1;
  const innerFirst = sha256(firstMsg);
  const outerFirst = new Uint8Array(96);
  outerFirst.set(opad);
  outerFirst.set(innerFirst, 64);
  const u = sha256(outerFirst);
  const dk = new Uint8Array(u);
  const block64 = new Uint8Array(64);
  block64[32] = 0x80;
  block64[62] = 0x03;
  block64[63] = 0x00;
  const st = new Uint32Array(8);
  for (let iter = 1; iter < 210000; iter++) {
    block64.set(u, 0);
    st.set(ist);
    compress(st, block64, 0);
    for (let j = 0; j < 8; j++) {
      const v = st[j]!;
      block64[j * 4] = (v >>> 24) & 0xff;
      block64[j * 4 + 1] = (v >>> 16) & 0xff;
      block64[j * 4 + 2] = (v >>> 8) & 0xff;
      block64[j * 4 + 3] = v & 0xff;
    }
    st.set(ost);
    compress(st, block64, 0);
    for (let j = 0; j < 8; j++) {
      const v = st[j]!;
      const b0 = (v >>> 24) & 0xff;
      const b1 = (v >>> 16) & 0xff;
      const b2 = (v >>> 8) & 0xff;
      const b3 = v & 0xff;
      u[j * 4] = b0; u[j * 4 + 1] = b1; u[j * 4 + 2] = b2; u[j * 4 + 3] = b3;
      dk[j * 4] ^= b0; dk[j * 4 + 1] ^= b1; dk[j * 4 + 2] ^= b2; dk[j * 4 + 3] ^= b3;
    }
  }
  let out = "";
  for (let i = 0; i < 32; i++) out += dk[i]!.toString(16).padStart(2, "0");
  return out;
},
  hashPasswordScrypt: (_password: string, _saltHex: string): string => "",
  verifyJwtHs256: (token: string, _secret: string, _nowSeconds: number): string => {
  if (!token) return JSON.stringify({ ok: false, error: "malformed-jwt-segments" });
  return JSON.stringify({ ok: false, error: "cloudflare-sync-jwt-unsupported" });
},
  verifyJwtRs256Pem: (token: string, _publicKeyPem: string, _nowSeconds: number): string => {
  if (!token) return JSON.stringify({ ok: false, error: "malformed-jwt-segments" });
  return JSON.stringify({ ok: false, error: "cloudflare-sync-rs256-unsupported" });
},
  verifyJwtEddsaPem: (token: string, _publicKeyPem: string, _nowSeconds: number): string => {
  if (!token) return JSON.stringify({ ok: false, error: "malformed-jwt-segments" });
  return JSON.stringify({ ok: false, error: "cloudflare-sync-eddsa-unsupported" });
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
  const decodeEntities = (raw: string): string =>
    raw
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
  const isSafeUrl = (raw: string): boolean => {
    const cleaned = decodeEntities(raw).replace(/[\u0000-\u0020\u007f]+/g, "").toLowerCase();
    if (!cleaned) return false;
    if (cleaned.startsWith("https:") || cleaned.startsWith("http:") || cleaned.startsWith("mailto:")) return true;
    if (cleaned.startsWith("/") && !cleaned.startsWith("//")) return true;
    if (cleaned.startsWith("#") || cleaned.startsWith("?") || cleaned.startsWith("./") || cleaned.startsWith("../")) return true;
    return !cleaned.includes(":");
  };
  const escapeAttr = (v: string): string =>
    v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  let out = html;
  for (let pass = 0; pass < 4; pass++) {
    const prev = out;
    out = out.replace(commentRe, "").replace(dropContentRe, "").replace(dropUnclosedRe, "");
    out = out.replace(/<\/?\s*([a-zA-Z][a-zA-Z0-9:-]*)([^>]*)>/g, (full: string, tagRaw: string, attrsRaw: string) => {
      const tag = tagRaw.toLowerCase();
      if (!allowedTags.has(tag)) return "";
      if (full.startsWith("</")) return voidTags.has(tag) ? "" : "</" + tag + ">";
      const kept: string[] = [];
      const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|\x27([^\x27]*)\x27|([^\s"\x27=<>\\x60]+)))?/g;
      let m: RegExpExecArray | null;
      while ((m = attrRe.exec(attrsRaw)) !== null) {
        const name = m[1]!.toLowerCase();
        const val = m[2] ?? m[3] ?? m[4] ?? "";
        if (name.startsWith("on")) continue;
        if (tag === "a" && name === "href" && isSafeUrl(val)) {
          kept.push("href=\"" + escapeAttr(decodeEntities(val)) + "\"");
        } else if (name === "title") {
          kept.push("title=\"" + escapeAttr(decodeEntities(val)) + "\"");
        }
      }
      return kept.length > 0 ? "<" + tag + " " + kept.join(" ") + ">" : "<" + tag + ">";
    });
    if (out === prev) break;
  }
  return out;
},
}
