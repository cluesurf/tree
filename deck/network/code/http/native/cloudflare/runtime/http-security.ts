// Cloudflare Workers HTTP security runtime shim for `@tree/network/http/native/security`.
// Wraps Web `Headers`, `URLSearchParams`, `crypto.subtle.timingSafeEqual`
// (with constant-time XOR fallback), `TextEncoder`/`TextDecoder`, and `btoa`/`atob`.
// Bound via `bind http-security, name 'global:http-security'`.

type CloudflareSubtleTimingSafeEqual = {
  timingSafeEqual?: (left: Uint8Array, right: Uint8Array) => boolean
}

const httpSecurity = (() => {
  const rfc2616Separators = new Set<number>([
    40, 41, 60, 62, 64, 44, 59, 58, 92, 34, 47, 91, 93, 63, 61, 123, 125,
  ])

  const isCookieNameValid = (value: string): boolean => {
    if (value.length === 0) {
      return false
    }
    for (let index = 0; index < value.length; index += 1) {
      const code = value.charCodeAt(index)
      if (code < 33 || code > 126 || rfc2616Separators.has(code)) {
        return false
      }
    }
    return true
  }

  const isParseCookieNameValid = (value: string): boolean => {
    if (value.length === 0) {
      return false
    }
    for (let index = 0; index < value.length; index += 1) {
      const code = value.charCodeAt(index)
      if (code < 33 || code > 126 || code === 34 || code === 59 || code === 61) {
        return false
      }
    }
    return true
  }

  const isParseCookieValueValid = (value: string): boolean => {
    for (let index = 0; index < value.length; index += 1) {
      const code = value.charCodeAt(index)
      if (code < 32 || code > 126 || code === 34 || code === 59 || code === 92) {
        return false
      }
    }
    return true
  }

  const isAttributeValueValid = (value: string): boolean => {
    for (let index = 0; index < value.length; index += 1) {
      const code = value.charCodeAt(index)
      if (code < 32 || code === 59 || code > 126) {
        return false
      }
    }
    return true
  }

  const isDomainValid = (value: string): boolean => {
    for (let index = 0; index < value.length; index += 1) {
      const code = value.charCodeAt(index)
      if (code < 33 || code === 59 || code > 126) {
        return false
      }
    }
    return true
  }

  return {
    parseCookies: (header: string): Map<string, string> => {
      const out = new Map<string, string>()
      for (const part of header.split(';')) {
        const equalsAt = part.indexOf('=')
        if (equalsAt < 0) {
          continue
        }
        const key = part.slice(0, equalsAt).replace(/^[ \t]+|[ \t]+$/g, '')
        if (!isParseCookieNameValid(key) || out.has(key)) {
          continue
        }
        let val = part.slice(equalsAt + 1).replace(/^[ \t]+|[ \t]+$/g, '')
        if (val.length >= 2 && val.charCodeAt(0) === 34 && val.charCodeAt(val.length - 1) === 34) {
          val = val.slice(1, -1)
        }
        if (!isParseCookieValueValid(val)) {
          continue
        }
        try {
          out.set(key, decodeURIComponent(val))
        } catch {
          out.set(key, val)
        }
      }
      return out
    },

    formatCookie: (
      name: string,
      value: string,
      path: string,
      domain: string,
      maxAge: number,
      httpOnly: boolean,
      secure: boolean,
      sameSite: string,
    ): string => {
      if (!isCookieNameValid(name)) {
        return "__ERR__:cookie-name|valid RFC 6265 token without control characters, whitespace, '=' or ';'"
      }
      if (!isAttributeValueValid(value)) {
        return '__ERR__:cookie-value|cookie value without CR, LF, semicolon, or control characters'
      }
      if (!isAttributeValueValid(path)) {
        return '__ERR__:cookie-path|cookie path without CR, LF, semicolon, or control characters'
      }
      if (!isDomainValid(domain)) {
        return '__ERR__:cookie-domain|cookie domain without whitespace, CR, LF, semicolon, control, or non-ASCII characters'
      }
      if (!isAttributeValueValid(sameSite)) {
        return '__ERR__:cookie-same-site|SameSite attribute without CR, LF, semicolon, or control characters'
      }
      let normalizedSameSite = ''
      if (sameSite !== '') {
        const lower = sameSite.toLowerCase()
        if (lower === 'strict') {
          normalizedSameSite = 'Strict'
        } else if (lower === 'lax') {
          normalizedSameSite = 'Lax'
        } else if (lower === 'none') {
          normalizedSameSite = 'None'
        } else {
          return '__ERR__:cookie-same-site|SameSite must be Strict, Lax, None, or empty'
        }
      }
      if (normalizedSameSite === 'None' && !secure) {
        return '__ERR__:cookie-same-site|SameSite=None cookies require Secure=true'
      }
      const lowerName = name.toLowerCase()
      if (lowerName.startsWith('__secure-') && !secure) {
        return '__ERR__:cookie-prefix|__Secure- cookies require Secure=true'
      }
      if (lowerName.startsWith('__host-') && (!secure || path !== '/' || domain !== '')) {
        return '__ERR__:cookie-prefix|__Host- cookies require Secure=true, Path=/, and no Domain'
      }
      let out = `${name}=${value}`
      if (path !== '') out += `; Path=${path}`
      if (domain !== '') out += `; Domain=${domain}`
      if (maxAge >= 0) out += `; Max-Age=${String(Math.trunc(maxAge))}`
      if (httpOnly) out += '; HttpOnly'
      if (secure) out += '; Secure'
      if (normalizedSameSite !== '') out += `; SameSite=${normalizedSameSite}`
      try {
        const headers = new Headers()
        headers.append('Set-Cookie', out)
      } catch {
        return '__ERR__:cookie-header|Set-Cookie header rejected by Web Headers'
      }
      return out
    },

    validateHeaderPair: (name: string, value: string): boolean => {
      if (name.length === 0) {
        return false
      }
      for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index)
        if (code < 32 || code > 126) {
          return false
        }
      }
      try {
        const headers = new Headers()
        headers.set(name, value)
        return true
      } catch {
        return false
      }
    },

    mergeVary: (existing: string, token: string): string => {
      const trimmed = existing.trim()
      if (trimmed === '') {
        return token
      }
      const target = token.toLowerCase()
      for (const part of existing.split(',')) {
        if (part.trim().toLowerCase() === target) {
          return existing
        }
      }
      const merged = `${existing}, ${token}`
      try {
        const headers = new Headers()
        headers.set('Vary', merged)
        return merged
      } catch {
        return existing
      }
    },

    applySecurityHeaders: (given: Map<string, string>): Map<string, string> => {
      const out = new Map<string, string>(given)
      const web = new Headers()
      for (const [key, value] of given) {
        try {
          web.set(key, value)
        } catch {
          // Skip invalid incoming header keys when building the lookup view.
        }
      }
      const defaults: Array<[string, string]> = [
        ['X-Content-Type-Options', 'nosniff'],
        ['X-Frame-Options', 'DENY'],
        ['Referrer-Policy', 'strict-origin-when-cross-origin'],
      ]
      for (const [key, value] of defaults) {
        if (!web.has(key)) {
          web.set(key, value)
          out.set(key, value)
        }
      }
      return out
    },

    parseFormField: (body: string, field: string): string => {
      const params = new URLSearchParams(body)
      return params.has(field) ? `1:${params.get(field) ?? ''}` : ''
    },

    constantTimeEqual: (left: string, right: string): boolean => {
      const encoder = new TextEncoder()
      const leftBytes = encoder.encode(left)
      const rightBytes = encoder.encode(right)
      if (leftBytes.length !== rightBytes.length) {
        return false
      }
      const subtle = (
        globalThis.crypto as { subtle?: CloudflareSubtleTimingSafeEqual } | undefined
      )?.subtle
      if (subtle && typeof subtle.timingSafeEqual === 'function') {
        return subtle.timingSafeEqual(leftBytes, rightBytes)
      }
      let diff = 0
      for (let index = 0; index < leftBytes.length; index += 1) {
        diff |= leftBytes[index]! ^ rightBytes[index]!
      }
      return diff === 0
    },

    toBase64url: (value: string): string => {
      const bytes = new TextEncoder().encode(value)
      let binary = ''
      for (let offset = 0; offset < bytes.length; offset += 32768) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768))
      }
      return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    },

    fromBase64url: (encoded: string): string => {
      if (encoded.length % 4 === 1 || !/^[A-Za-z0-9_-]*$/.test(encoded)) {
        return ''
      }
      try {
        const pad = encoded.length % 4 === 2 ? '==' : encoded.length % 4 === 3 ? '=' : ''
        const binary = atob(encoded.replace(/-/g, '+').replace(/_/g, '/') + pad)
        const out = new Uint8Array(binary.length)
        for (let index = 0; index < binary.length; index += 1) {
          out[index] = binary.charCodeAt(index)
        }
        return `1:${new TextDecoder('utf-8', { fatal: true }).decode(out)}`
      } catch {
        return ''
      }
    },
  }
})()
