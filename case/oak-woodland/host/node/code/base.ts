;
// Floating-point math over the Node.js host (`Math` and `Number`). Reached through `native/node/float.term`.
const fmath = {
  sqrt: (v: number): number => Math.sqrt(v),
  floor: (v: number): number => Math.floor(v),
  ceil: (v: number): number => Math.ceil(v),
  round: (v: number): number => Math.round(v),
  pow: (base: number, exponent: number): number => Math.pow(base, exponent),
  abs: (v: number): number => Math.abs(v),
  sin: (v: number): number => Math.sin(v),
  cos: (v: number): number => Math.cos(v),
  tan: (v: number): number => Math.tan(v),
  asin: (v: number): number => Math.asin(v),
  acos: (v: number): number => Math.acos(v),
  atan: (v: number): number => Math.atan(v),
  atan2: (y: number, x: number): number => Math.atan2(y, x),
  toDecimal: (v: number): number => v,
  toNumber: (v: number): number => Math.trunc(v),
  exp: (v: number): number => Math.exp(v),
  log: (v: number): number => Math.log(v),
  log2: (v: number): number => Math.log2(v),
  log10: (v: number): number => Math.log10(v),
  sinh: (v: number): number => Math.sinh(v),
  cosh: (v: number): number => Math.cosh(v),
  tanh: (v: number): number => Math.tanh(v),
  trunc: (v: number): number => Math.trunc(v),
  isNan: (v: number): boolean => Number.isNaN(v),
  isInfinite: (v: number): boolean => v === Infinity || v === -Infinity,
  isFinite: (v: number): boolean => Number.isFinite(v),
  hypot: (x: number, y: number): number => Math.hypot(x, y),
}

;
// Runtime shape checks. The type system cannot answer these, so they are a platform capability like any other:
// the host is asked what a value actually is. Reached only through the public shape API.
//
// `typeOf` answers in Term's words, the same on every backend: `null`, `list`, `text`, `boolean`, `number` or
// `object` (item term-self-host-001-1089). JavaScript's own `typeof` said `string`, `undefined`, `bigint` and
// `function`, which no other backend answers.
const shape = {
  isList: (value: unknown): boolean => Array.isArray(value),
  // the same answer as typeOf's `number`, on every backend (item term-self-host-001-1091)
  isNumber: (value: unknown): boolean =>
    typeof value === 'number' || typeof value === 'bigint',
  isText: (value: unknown): boolean => typeof value === 'string',
  isNull: (value: unknown): boolean =>
    value === null || value === undefined,
  typeOf: (value: unknown): string =>
    value === null || value === undefined
      ? 'null'
      : Array.isArray(value)
        ? 'list'
        : typeof value === 'string'
          ? 'text'
          : typeof value === 'boolean'
            ? 'boolean'
            : typeof value === 'number' || typeof value === 'bigint'
              ? 'number'
              : 'object',
  isPresent: (value: unknown): boolean =>
    value !== null && value !== undefined,
  hashLookup: <K, V, R>(
    map: Map<K, V>,
    key: K,
    onFound: (value: V) => R,
    missing: R,
  ): R => {
    const found = map.get(key)
    if (found !== undefined || map.has(key)) {
      return onFound(found as V)
    }
    return missing
  },
  hashLookupOr: <K, V>(map: Map<K, V>, key: K, fallback: V): V => {
    const found = map.get(key)
    if (found !== undefined || map.has(key)) {
      return found as V
    }
    return fallback
  },
  hashClear: <K, V>(map: Map<K, V>): Map<K, V> => {
    map.clear()
    return map
  },
  hashMapValues: <K, V, W>(
    source: Map<K, V>,
    target: Map<K, W>,
    transform: (value: V) => W,
  ): Map<K, W> => {
    for (const [entryKey, entryValue] of source) {
      target.set(entryKey, transform(entryValue))
    }
    return target
  },
  hashFoldEntries: <K, V, S>(
    map: Map<K, V>,
    initial: S,
    combine: (state: S, key: K, value: V) => S,
  ): S => {
    let state = initial
    for (const [entryKey, entryValue] of map) {
      state = combine(state, entryKey, entryValue)
    }
    return state
  },
}

;
// Bitwise integer operations over the node host, 64-bit like the compiled backends: the answer is the signed
// 64-bit one, so a mask such as 0xffffffff is a mask and not the JavaScript 32-bit coercion to -1. The result rides a
// plain number, so it is exact within the 53-bit safe-integer range (the same bound every number on this host lives
// under). Reached only through the public bit API.
//
// Each op takes JavaScript's own operator where that IS the 64-bit answer, and goes through BigInt only past it:
//   - two values in the signed 32-bit range sign-extend to 64 bits, and and, or, xor and not on sign-extended values are
//     the sign extension of the 32-bit result, which is what `a & b` gives
//   - two values in the unsigned 32-bit range have zero upper bits, so the 64-bit result is the 32-bit one read
//     unsigned, which is what `(a & b) >>> 0` gives
//   - a shift of a safe integer whose result is still safe is multiplication or floored division by a power of two
// Every BigInt allocated three objects per operation, and hash and digest loops spent most of their time there
// (note/project/term/compiler/codegen/browser.md, B4).
const __bitSigned32 = (x: number): boolean => (x | 0) === x
const __bitUnsigned32 = (x: number): boolean => x >>> 0 === x
const __bitWide = (
  op: (a: bigint, b: bigint) => bigint,
  left: number,
  right: number,
): number =>
  Number(
    BigInt.asIntN(
      64,
      op(BigInt(Math.trunc(left)), BigInt(Math.trunc(right))),
    ),
  )
const bit = {
  and: (left: number, right: number): number => {
    if (__bitSigned32(left) && __bitSigned32(right)) {
      return left & right
    }
    if (
      (__bitUnsigned32(left) || __bitUnsigned32(right)) &&
      Number.isFinite(left) &&
      Number.isFinite(right)
    ) {
      return (left & right) >>> 0
    }
    return __bitWide((a, b) => a & b, left, right)
  },
  or: (left: number, right: number): number => {
    if (__bitSigned32(left) && __bitSigned32(right)) {
      return left | right
    }
    if (__bitUnsigned32(left) && __bitUnsigned32(right)) {
      return (left | right) >>> 0
    }
    return __bitWide((a, b) => a | b, left, right)
  },
  exclusiveOr: (left: number, right: number): number => {
    if (__bitSigned32(left) && __bitSigned32(right)) {
      return left ^ right
    }
    if (__bitUnsigned32(left) && __bitUnsigned32(right)) {
      return (left ^ right) >>> 0
    }
    return __bitWide((a, b) => a ^ b, left, right)
  },
  not: (value: number): number =>
    __bitSigned32(value)
      ? ~value
      : Number(BigInt.asIntN(64, ~BigInt(Math.trunc(value)))),
  shiftLeft: (value: number, count: number): number => {
    if (count < 0 || count >= 64) {
      return 0
    }
    const shiftCount = Math.trunc(count)
    if (Number.isSafeInteger(value) && Number.isFinite(count)) {
      const shifted = value * 2 ** shiftCount
      if (Number.isSafeInteger(shifted)) {
        return shifted + 0
      }
    }
    return Number(
      BigInt.asIntN(64, BigInt(Math.trunc(value)) << BigInt(shiftCount)),
    )
  },
  // arithmetic (sign-preserving), matching the compiled backends
  shiftRight: (value: number, count: number): number => {
    if (count < 0) {
      return 0
    }
    if (count >= 64) {
      return value < 0 ? -1 : 0
    }
    const shiftCount = Math.trunc(count)
    if (Number.isSafeInteger(value) && Number.isFinite(count)) {
      return Math.floor(value / 2 ** shiftCount) + 0
    }
    return Number(
      BigInt.asIntN(64, BigInt(Math.trunc(value)) >> BigInt(shiftCount)),
    )
  },
  shiftRightUnsigned: (value: number, count: number): number => {
    if (count < 0 || count >= 64) {
      return 0
    }
    const shiftCount = Math.trunc(count)
    if (Number.isSafeInteger(value) && value >= 0 && Number.isFinite(count)) {
      return Math.floor(value / 2 ** shiftCount) + 0
    }
    return Number(
      BigInt.asUintN(64, BigInt(Math.trunc(value))) >> BigInt(shiftCount),
    )
  },
  // A SIGNED 32-BIT MULTIPLY WITH WRAPAROUND. `Math.imul` exactly: the high bits are DISCARDED, which is what
  // the classic string hashes are defined in terms of. The other ops here are 64-bit; this one is deliberately not,
  // because a 64-bit product would give a different number and cyrb53 would stop being cyrb53.
  multiply32: (left: number, right: number): number =>
    Math.imul(Math.trunc(left), Math.trunc(right)),
}

;
// Raw byte buffers over the node host. The currency value is a Uint8Array.
// Uses zero-copy Buffer views over Uint8Array backing memory, strict cross-backend hex/base64
// validation, clamped slicing, single-allocation join, and a geometric ByteBuilder.
type SeedByteBuilder = {
  buffer: Uint8Array
  length: number
}

const octets = (() => {
  const utf8Encoder = new TextEncoder()
  const utf8Decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true })
  const utf8StrictDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

  const base64Table = new Uint8Array(128).fill(255)
  const base64Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  for (let i = 0; i < base64Alphabet.length; i++) {
    base64Table[base64Alphabet.charCodeAt(i)] = i
  }

  const isHexCode = (code: number): boolean =>
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 70) ||
    (code >= 97 && code <= 102)

  const isValidHex = (text: string): boolean => {
    const len = text.length
    if ((len & 1) !== 0) {
      return false
    }
    for (let i = 0; i < len; i++) {
      if (!isHexCode(text.charCodeAt(i))) {
        return false
      }
    }
    return true
  }

  const isValidBase64 = (text: string): boolean => {
    const len = text.length
    if (len === 0) {
      return true
    }
    if ((len & 3) !== 0) {
      return false
    }
    let pad = 0
    if (text.charCodeAt(len - 1) === 61) {
      pad = 1
      if (text.charCodeAt(len - 2) === 61) {
        pad = 2
      }
    }
    const dataEnd = len - pad
    for (let i = 0; i < dataEnd; i++) {
      const code = text.charCodeAt(i)
      if (code >= 128 || base64Table[code] === 255) {
        return false
      }
    }
    if (pad === 2) {
      const v1 = base64Table[text.charCodeAt(len - 3)]!
      if ((v1 & 0x0f) !== 0) {
        return false
      }
    } else if (pad === 1) {
      const v2 = base64Table[text.charCodeAt(len - 2)]!
      if ((v2 & 0x03) !== 0) {
        return false
      }
    }
    return true
  }

  const tryDecodeUtf8 = (value: Uint8Array): string | null => {
    try {
      return utf8StrictDecoder.decode(value)
    } catch {
      return null
    }
  }

  const isValidText = (value: Uint8Array): boolean => tryDecodeUtf8(value) !== null

  const tryFromHex = (text: string): Uint8Array | null => {
    if (text.length === 0) {
      return new Uint8Array(0)
    }
    if (!isValidHex(text)) {
      return null
    }
    const buf = Buffer.from(text, 'hex')
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  }

  const tryFromBase64 = (text: string): Uint8Array | null => {
    if (text.length === 0) {
      return new Uint8Array(0)
    }
    if (!isValidBase64(text)) {
      return null
    }
    const buf = Buffer.from(text, 'base64')
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  }

  const ensureCapacity = (handle: SeedByteBuilder, additional: number): void => {
    if (additional <= 0) {
      return
    }
    const needed = handle.length + additional
    if (needed <= handle.buffer.length) {
      return
    }
    let capacity = handle.buffer.length < 256 ? 256 : handle.buffer.length
    while (capacity < needed) {
      capacity *= 2
    }
    const grown = new Uint8Array(capacity)
    grown.set(handle.buffer.subarray(0, handle.length), 0)
    handle.buffer = grown
  }

  return {
    fromText: (text: string): Uint8Array => utf8Encoder.encode(text),

    toText: (value: Uint8Array): string => utf8Decoder.decode(value),

    isValidText,

    tryDecodeUtf8,

    toHex: (value: Uint8Array): string =>
      Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('hex'),

    fromHex: (text: string): Uint8Array => tryFromHex(text) ?? new Uint8Array(0),

    tryFromHex,

    isValidHex,

    toBase64: (value: Uint8Array): string =>
      Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64'),

    fromBase64: (text: string): Uint8Array => tryFromBase64(text) ?? new Uint8Array(0),

    tryFromBase64,

    isValidBase64,

    length: (value: Uint8Array): number => value.length,

    concat: (left: Uint8Array, right: Uint8Array): Uint8Array => {
      const out = new Uint8Array(left.length + right.length)
      out.set(left, 0)
      out.set(right, left.length)
      return out
    },

    join: (chunks: Uint8Array[]): Uint8Array => {
      let total = 0
      for (let i = 0; i < chunks.length; i++) {
        total += chunks[i]!.length
      }
      const out = new Uint8Array(total)
      let offset = 0
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i]!
        out.set(chunk, offset)
        offset += chunk.length
      }
      return out
    },

    slice: (value: Uint8Array, start: number, end: number): Uint8Array => {
      const len = value.length
      const lo = start < 0 ? 0 : start > len ? len : Math.trunc(start)
      const hi = end < lo ? lo : end > len ? len : Math.trunc(end)
      return value.slice(lo, hi)
    },

    builderMake: (): SeedByteBuilder => ({
      buffer: new Uint8Array(256),
      length: 0,
    }),

    builderReserve: (handle: SeedByteBuilder, additional: number): void => {
      ensureCapacity(handle, Math.trunc(additional))
    },

    builderAppend: (handle: SeedByteBuilder, chunk: Uint8Array): void => {
      ensureCapacity(handle, chunk.length)
      handle.buffer.set(chunk, handle.length)
      handle.length += chunk.length
    },

    builderAppendByte: (handle: SeedByteBuilder, byte: number): void => {
      ensureCapacity(handle, 1)
      handle.buffer[handle.length] = byte & 0xff
      handle.length += 1
    },

    builderSetByte: (
      handle: SeedByteBuilder,
      offset: number,
      byte: number,
    ): void => {
      const index = Math.trunc(offset)
      if (index >= 0 && index < handle.length) {
        handle.buffer[index] = byte & 0xff
      }
    },

    builderAppendText: (handle: SeedByteBuilder, text: string): void => {
      if (text.length === 0) {
        return
      }
      const byteLength = Buffer.byteLength(text, 'utf8')
      ensureCapacity(handle, byteLength)
      const view = Buffer.from(
        handle.buffer.buffer,
        handle.buffer.byteOffset,
        handle.buffer.byteLength,
      )
      handle.length += view.write(text, handle.length, byteLength, 'utf8')
    },

    builderLength: (handle: SeedByteBuilder): number => handle.length,

    builderClear: (handle: SeedByteBuilder): void => {
      handle.length = 0
    },

    builderFinish: (handle: SeedByteBuilder): Uint8Array =>
      handle.buffer.slice(0, handle.length),

    tryDecodeTextBox: (value: Uint8Array): string | null =>
      tryDecodeUtf8(value),

    tryFromHexBox: (text: string): Uint8Array | null => tryFromHex(text),

    tryFromBase64Box: (text: string): Uint8Array | null =>
      tryFromBase64(text),

    tryIsPresent: (value: unknown): boolean =>
      value !== null && value !== undefined,

    tryAsText: (value: unknown): string => String(value),

    tryAsBytes: (value: unknown): Uint8Array =>
      value instanceof Uint8Array ? value : new Uint8Array(0),

    allocate: (count: number): Uint8Array =>
      new Uint8Array(Math.max(0, Math.trunc(count))),

    byteAt: (value: Uint8Array, index: number): number => {
      const at = Math.trunc(index)
      return at >= 0 && at < value.length ? value[at]! : -1
    },

    toByteList: (value: Uint8Array): number[] => Array.from(value),

    fromByteList: (values: number[]): Uint8Array =>
      Uint8Array.from(values, (item) => item & 255),

    utf8ByteLength: (value: string): number =>
      Buffer.byteLength(value, 'utf8'),
  }
})()

;
// Unicode scalar counting, UTF-8 byte counting, normalization, and scalar conversion over Node.
const unicode = {
  runeCount: (value: string): number => {
    const units = value.length
    let count = 0
    for (let index = 0; index < units; index++) {
      const code = value.charCodeAt(index)
      if (code >= 0xd800 && code <= 0xdbff && index + 1 < units) {
        const next = value.charCodeAt(index + 1)
        if (next >= 0xdc00 && next <= 0xdfff) {
          index++
        }
      }
      count++
    }
    return count
  },

  byteCount: (value: string): number => Buffer.byteLength(value, 'utf8'),

  toNfc: (value: string): string => value.normalize('NFC'),

  toNfd: (value: string): string => value.normalize('NFD'),

  toNfkc: (value: string): string => value.normalize('NFKC'),

  toNfkd: (value: string): string => value.normalize('NFKD'),

  toRunes: (value: string): number[] => {
    const units = value.length
    const out: number[] = []
    for (let index = 0; index < units; index++) {
      const code = value.codePointAt(index)!
      out.push(code)
      if (code > 0xffff) {
        index++
      }
    }
    return out
  },

  runeToText: (code: number): string => {
    if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) {
      return ''
    }
    if (code >= 0xd800 && code <= 0xdfff) {
      return '\uFFFD'
    }
    return String.fromCodePoint(code)
  },
}

;
// Runtime text helpers for node. Reached only through the public text API.
const text = {
  codePointCount: (input: string): number => {
    const units = input.length
    let count = 0
    for (let index = 0; index < units; index++) {
      const code = input.charCodeAt(index)
      if (code >= 0xd800 && code <= 0xdbff && index + 1 < units) {
        const next = input.charCodeAt(index + 1)
        if (next >= 0xdc00 && next <= 0xdfff) {
          index++
        }
      }
      count++
    }
    return count
  },

  formatNumber: (
    value: number,
    language: string,
    fewest: number,
    most: number,
  ): string => {
    const options: Intl.NumberFormatOptions & { roundingMode?: string } = {
      minimumFractionDigits: fewest,
      maximumFractionDigits: most,
      roundingMode: 'halfEven',
    }
    return new Intl.NumberFormat(language, options).format(value)
  },

  formatCurrency: (
    value: number,
    currency: string,
    language: string,
  ): string => {
    const options: Intl.NumberFormatOptions & { roundingMode?: string } = {
      style: 'currency',
      currency,
      roundingMode: 'halfEven',
    }
    return new Intl.NumberFormat(language, options).format(value)
  },

  upperCaseIn: (value: string, language: string): string =>
    value.toLocaleUpperCase(language),

  lowerCaseIn: (value: string, language: string): string =>
    value.toLocaleLowerCase(language),
}

;
// IEEE 754 float64 word-level bit extraction and reconstruction over Node.js.
const floatBits = (() => {
  const floatBuffer = new Float64Array(1)
  const wordBuffer = new Uint32Array(floatBuffer.buffer)
  return {
    highWord: (value: number): number => {
      floatBuffer[0] = value
      return wordBuffer[1]!
    },

    lowWord: (value: number): number => {
      floatBuffer[0] = value
      return wordBuffer[0]!
    },

    fromWords: (high: number, low: number): number => {
      wordBuffer[1] = high
      wordBuffer[0] = low
      return floatBuffer[0]!
    },
  }
})()

declare const console: any
const console_: any = typeof console === "undefined" ? undefined : console
declare const process: any
const process_: any = typeof process === "undefined" ? undefined : process

export class TermException extends Error {
  host!: string
  form!: string
  note!: string
  code!: string
  time!: number
  mark?: number
  link!: unknown
  base?: unknown
  // the raised form's identity, its declaring file's portable name and its written name, never enumerated, so no
  // printer or json face sees it: what a fork case's arm compares beside form ("" for a raise of no declared form)
  declare kind: string
  // the whole record a raise builds (host, form, code, time, note, link, base, site, flow), every field copied onto
  // the exception; typed as that record so code checked with tsc takes the fields a raise passes (TS2353 otherwise)
  constructor(base: { note: string; form: string; [field: string]: unknown }, kind?: string) {
    const noteDescriptor = Object.getOwnPropertyDescriptor(base, "note")
    super(noteDescriptor?.get ? "" : base.note)
    Object.defineProperties(this, Object.getOwnPropertyDescriptors(base))
    if (noteDescriptor?.get) Object.defineProperty(
      this,
      "message",
      { get() { return this.note }, enumerable: false, configurable: true },
    )
    Object.defineProperty(
      this,
      "kind",
      { value: kind ?? "", enumerable: false, writable: true, configurable: true },
    )
    this.name = "TermException"
    // the Term frames the raise passes, innermost first, which the raise and every call it leaves through append
    // Never the platform stack: `capture-trace` gives that, on request
    if (
      !Array.isArray((this as { flow?: unknown }).flow)
    ) (this as { flow?: unknown }).flow = []
    // the hive hears every raise, once wakeHive has hooked it in
    const hive = (globalThis as { __termRaise?: (e: unknown) => void }).__termRaise
    if (hive) hive(this)
  }
}
export function __termFrame(raised: unknown, site: string): void {
  if (site === "") return
  const sites = typeof raised === "object" && raised !== null ? Reflect.get(
    raised,
    Symbol.for("term.caught.sites"),
  ) : undefined
  if (Array.isArray(sites)) {
    for (
      const frame of site.split(String.fromCharCode(10))
    ) if (sites.length < 64) sites.push(frame)
    return
  }
  const flow = (raised as { flow?: unknown } | null)?.flow
  if (site === "" || !Array.isArray(flow)) return
  if (site.indexOf(String.fromCharCode(10)) < 0) {
    if (flow.length < 64) flow.push(site)
    return
  }
  for (
    const frame of site.split(String.fromCharCode(10))
  ) if (flow.length < 64) flow.push(frame)
}
export function __termRaised<T>(raised: T, site: string, _cleared?: string): T {
  __termFrame(raised, site)
  return raised
}
export function __termTop<T>(site: string, call: () => T): T {
  try { return call() } catch (raised) { __termFrame(raised, site); throw raised }
}
export function __termCaught(raised: unknown): unknown {
  if (raised instanceof TermException) return raised
  const mark = Symbol.for("term.caught")
  const held = (typeof raised === "object" && raised !== null) || typeof raised === "function"
  if (held) {
    const seen = raised as object
    if (Reflect.get(seen, mark) === true) return raised
    if (
      typeof Object.getOwnPropertyDescriptor(seen, "form")?.value === "string"
        && typeof Object.getOwnPropertyDescriptor(seen, "note")?.value === "string"
    ) return raised
  }
  const box = held ? (raised as object) : undefined
  const kinds = [TypeError, ReferenceError, RangeError, SyntaxError, EvalError, URIError]
  const form = box !== undefined
    && Reflect.get(box, "expected") !== true
    && kinds.some(kind => raised instanceof kind)
    ? "defect"
    : "failure"
  const message = box !== undefined ? Reflect.get(box, "message") : undefined
  let note = ""
  try { note = typeof message === "string" ? message : String(raised) } catch { note = Object.prototype.toString.call(raised) }
  const frames = (): string[] => {
    const found: string[] = []
    const stack = box !== undefined ? Reflect.get(box, "stack") : undefined
    if (typeof stack === "string") for (
      const line of stack.split(String.fromCharCode(10))
    ) if (line.startsWith("    at ") && found.length < 64) found.push(line.slice(7))
    return found
  }
  if (
    box !== undefined
      && Object.isExtensible(box)
      && !("form" in box)
      && !("note" in box)
      && !("flow" in box)
  ) {
    try {
      // flow is a real list once read: the stack's frames, then the frames the raise gained since (__termFrame)
      const sitesKey = Symbol.for("term.caught.sites")
      const sites: string[] = []
      const settle = (flow: unknown): void => {
        Object.defineProperty(
          box,
          "flow",
          { value: flow, writable: true, configurable: true, enumerable: false },
        )
        Object.defineProperty(
          box,
          sitesKey,
          { value: undefined, writable: true, configurable: true, enumerable: false },
        )
      }
      Object.defineProperty(
        box,
        "form",
        { value: form, writable: true, configurable: true, enumerable: false },
      )
      Object.defineProperty(
        box,
        "note",
        { value: note, writable: true, configurable: true, enumerable: false },
      )
      Object.defineProperty(
        box,
        sitesKey,
        { value: sites, writable: true, configurable: true, enumerable: false },
      )
      Object.defineProperty(
        box,
        "flow",
        { get: (): string[] => {
          const flow = frames()
          for (const site of sites) if (flow.length < 64) flow.push(site)
          settle(flow)
          return flow
        }, set: (flow: unknown): void => settle(flow), configurable: true, enumerable: false },
      )
      Object.defineProperty(
        box,
        mark,
        { value: true, writable: false, configurable: true, enumerable: false },
      )
      return raised
    } catch {
      // an exotic object (a proxy) that refused a property: wrapped below
    }
  }
  const code = box !== undefined && typeof Reflect.get(box, "code") === "string"
    ? String(Reflect.get(box, "code"))
    : ""
  const wrapped = Object.create(TermException.prototype) as TermException
  Object.assign(
    wrapped,
    {
      host: "",
      form,
      note,
      code,
      time: Date.now(),
      link: {},
      base: raised,
      flow: frames(),
      name: "TermException",
    },
  )
  Object.defineProperty(
    wrapped,
    "message",
    { value: note, writable: true, configurable: true, enumerable: false },
  )
  Object.defineProperty(
    wrapped,
    mark,
    { value: true, writable: false, configurable: true, enumerable: false },
  )
  return wrapped
}
export function __termUnhandled(raised: unknown): void {
  const e = raised as { name?: unknown; form?: unknown; note?: unknown; flow?: unknown } | null
  const host = (
    globalThis as { process?: {
      stderr: { write(text: string): unknown }
      exit(code: number): never
    } }
  ).process
  if (!host || !e || e.name !== "TermException") return
  let text = String(e.form) + ": " + String(e.note) + String.fromCharCode(10)
  for (
    const frame of Array.isArray(e.flow) ? e.flow : []
  ) text += "  at " + String(frame) + String.fromCharCode(10)
  host.stderr.write(text)
  host.exit(1)
}

function __termInt(x: number): number {
  if (!Number.isSafeInteger(x)) __termIntStop(x)
  return x === 0 ? 0 : x
}
function __termDiv(a: number, b: number): number {
  if (b === 0) __termIntStop(0, true)
  const r = Math.trunc(a / b)
  if (!Number.isSafeInteger(r)) __termIntStop(r)
  return r === 0 ? 0 : r
}
function __termMod(a: number, b: number): number {
  if (b === 0) __termIntStop(0, true)
  const r = a % b
  if (!Number.isSafeInteger(r)) __termIntStop(r)
  return r === 0 ? 0 : r
}
class __TermStop extends Error {
  constructor(note: string) {
    super(note)
    this.name = "__TermStop"
  }
}
function __termIntStop(x: number, divByZero = false): never {
  if (
    !divByZero
      && typeof x === "number"
      && !Number.isNaN(x)
      && (!Number.isFinite(x) || Number.isInteger(x))
  ) throw new __TermStop(
    x > 0
      ? "excess: a number past 9007199254740991"
      : "shortage: a number past -9007199254740991"
  )
  const base = divByZero
    ? {
      host: "@term/base",
      form: "defect",
      note: "Invalid",
      code: "",
      time: Date.now(),
      link: { thing: "a division or remainder by zero" },
    }
    : typeof x !== "number"
    ? {
      host: "@term/base",
      form: "mismatch",
      note: "Mismatch",
      code: "",
      time: Date.now(),
      link: {
        thing: "an arithmetic operand",
        expected: "number",
        actual: typeof x === "string" ? "text" : typeof x,
      },
    }
    : Number.isNaN(x)
    ? {
      host: "@term/base",
      form: "defect",
      note: "Invalid",
      code: "",
      time: Date.now(),
      link: { thing: "a non-numeric arithmetic result (NaN)" },
    }
    : {
      host: "@term/base",
      form: "mismatch",
      note: "Mismatch",
      code: "",
      time: Date.now(),
      link: { thing: "an arithmetic operand", expected: "integer", actual: "float" },
    }
  throw new TermException(base)
}

const __termShared = /* @__PURE__ */ Symbol.for('term.shared')
function __termShare<T extends object>(value: T): T {
  Object.defineProperty(value, __termShared, { value: true })
  return value
}
function __termEqual(a: unknown, b: unknown, seen?: WeakMap<object, Set<object>>): boolean {
  if (a === b) return true
  if (a == null || b == null) return a == b
  if (typeof a !== 'object' || typeof b !== 'object') return false
  if (__termShared in (a as object) || __termShared in (b as object)) return false
  const active = seen ?? new WeakMap<object, Set<object>>()
  const prior = active.get(a as object)
  if (prior !== undefined && prior.has(b as object)) return true
  if (prior !== undefined) prior.add(b as object)
  else active.set(a as object, new Set([b as object]))
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!__termEqual(a[i], b[i], active)) return false
    return true
  }
  if (a instanceof Map) {
    if (!(b instanceof Map) || a.size !== b.size) return false
    let fallback = false
    for (const [k, v] of a) {
      if (b.has(k)) {
        if (!__termEqual(v, b.get(k), active)) return false
      } else {
        fallback = true
        break
      }
    }
    if (!fallback) return true
    const buckets = new Map<string, unknown[]>()
    for (const [kb, vb] of b) {
      const kt = __termKeyText(kb)
      let bucket = buckets.get(kt)
      if (bucket === undefined) { bucket = []; buckets.set(kt, bucket) }
      bucket.push(vb)
    }
    for (const [ka, va] of a) {
      const bucket = buckets.get(__termKeyText(ka))
      if (bucket === undefined || bucket.length === 0) return false
      let matched = -1
      for (let i = 0; i < bucket.length; i++) {
        if (__termEqual(va, bucket[i], active)) { matched = i; break }
      }
      if (matched < 0) return false
      bucket.splice(matched, 1)
    }
    return true
  }
  if (a instanceof Uint8Array) {
    if (!(b instanceof Uint8Array) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
    return true
  }
  if (
    Object.getPrototypeOf(a) !== Object.prototype
      || Object.getPrototypeOf(b) !== Object.prototype
  ) return false
  const oa = a as Record<string, unknown>
  const ob = b as Record<string, unknown>
  const ka = Object.keys(oa)
  const kb = Object.keys(ob)
  for (const k of ka) {
    const va = oa[k]
    if (!Object.prototype.hasOwnProperty.call(ob, k)) {
      if (va !== undefined) return false
      continue
    }
    if (!__termEqual(va, ob[k], active)) return false
  }
  for (const k of kb) {
    if (!Object.prototype.hasOwnProperty.call(oa, k) && ob[k] !== undefined) return false
  }
  return true
}
function __termKeyText(v: unknown, seen?: WeakSet<object>): string {
  if (v === undefined || v === null) return 'u'
  switch (typeof v) {
    case 'number': return 'n' + (Object.is(v, -0) ? '0' : String(v))
    case 'string': return 's' + JSON.stringify(v)
    case 'boolean': return v ? 't' : 'f'
    case 'bigint': return 'b' + String(v)
    case 'symbol': {
      const reg = Symbol.keyFor(v)
      return reg !== undefined ? 'g' + JSON.stringify(reg) : 'i' + __termIdentity(v)
    }
    case 'object': break
    default: return 'i' + __termIdentity(v)
  }
  if (__termShared in (v as object)) return 'i' + __termIdentity(v)
  const active = seen ?? new WeakSet<object>()
  if (active.has(v as object)) return 'c'
  active.add(v as object)
  let out: string
  if (Array.isArray(v)) out = '[' + v.map(x => __termKeyText(x, active)).join(',') + ']'
  else if (v instanceof Map) out = '{' + Array.from(
    v,
    ([k, x]) => __termKeyText(k, active) + ':' + __termKeyText(x, active),
  ).sort().join(',') + '}'
  else if (v instanceof Uint8Array) out = 'y' + Array.from(v).join('.')
  else if (Object.getPrototypeOf(v) !== Object.prototype) out = 'i' + __termIdentity(v)
  else {
    const o = v as Record<string, unknown>
    out = '(' + Object.keys(o).sort().map(k =>
      JSON.stringify(k) + ':' + __termKeyText(o[k], active)
    ).join(',') + ')'
  }
  active.delete(v as object)
  return out
}
const __termIdentities = new WeakMap<any, number>()
const __termSymbolIdentities = new Map<string, number>()
let __termIdentityNext = 0
function __termIdentity(v: unknown): number {
  if (typeof v === 'symbol') {
    const reg = Symbol.keyFor(v)
    if (reg !== undefined) {
      let sid = __termSymbolIdentities.get(reg)
      if (sid === undefined) {
        sid = ++__termIdentityNext
        __termSymbolIdentities.set(reg, sid)
      }
      return sid
    }
  }
  let id = __termIdentities.get(v)
  if (id === undefined) { id = ++__termIdentityNext; __termIdentities.set(v, id) }
  return id
}
const __termKeys = new Map<string, WeakRef<object>>()
const __termKeysGone =
  typeof FinalizationRegistry === 'function' ? new FinalizationRegistry<string>(text => {
  if (__termKeys.get(text)?.deref() === undefined) __termKeys.delete(text)
}) : null
function __termFreezeKey(v: unknown, seen?: WeakMap<object, unknown>): unknown {
  if (typeof v !== 'object' || v === null) return v
  if (__termShared in (v as object)) return v
  const active = seen ?? new WeakMap<object, unknown>()
  if (active.has(v as object)) return active.get(v as object)
  if (Array.isArray(v)) {
    const copy: unknown[] = []
    active.set(v as object, copy)
    for (let i = 0; i < v.length; i++) copy.push(__termFreezeKey(v[i], active))
    return Object.freeze(copy)
  }
  if (v instanceof Uint8Array) {
    const copy = new Uint8Array(v)
    const deny = () => { throw new TypeError('cannot mutate an interned map key') }
    Object.defineProperty(copy, 'set', { value: deny })
    Object.defineProperty(copy, 'fill', { value: deny })
    Object.defineProperty(copy, 'copyWithin', { value: deny })
    Object.defineProperty(copy, 'reverse', { value: deny })
    Object.defineProperty(copy, 'sort', { value: deny })
    return copy
  }
  if (v instanceof Map) {
    const copy = new Map<unknown, unknown>()
    active.set(v as object, copy)
    for (const [mk, mv] of v) copy.set(__termFreezeKey(mk, active), __termFreezeKey(mv, active))
    const deny = () => { throw new TypeError('cannot mutate an interned map key') }
    Object.defineProperty(copy, 'set', { value: deny })
    Object.defineProperty(copy, 'delete', { value: deny })
    Object.defineProperty(copy, 'clear', { value: deny })
    return Object.freeze(copy)
  }
  if (Object.getPrototypeOf(v) !== Object.prototype) return v
  const o = v as Record<string, unknown>
  const copy: Record<string, unknown> = {}
  active.set(v as object, copy)
  for (const k of Object.keys(o)) Object.defineProperty(
    copy,
    k,
    {
      value: __termFreezeKey(o[k], active),
      enumerable: true,
      writable: true,
      configurable: true,
    },
  )
  return Object.freeze(copy)
}
function __termKey<T>(k: T): T {
  if (typeof k !== 'object' || k === null) return k
  if (__termShared in (k as object)) return k
  if (
    !Array.isArray(k)
      && !(k instanceof Map)
      && !(k instanceof Uint8Array)
      && Object.getPrototypeOf(k) !== Object.prototype
  ) return k
  const text = __termKeyText(k)
  const seen = __termKeys.get(text)?.deref()
  if (seen !== undefined) return seen as T
  const snap = __termFreezeKey(k) as object
  if (typeof WeakRef === 'function') {
    __termKeys.set(text, new WeakRef(snap))
    __termKeysGone?.register(snap, text)
  }
  return snap as T
}

const __termSurrogate = {
  keys: ["", "", "", ""],
  has: [false, false, false, false],
  sizes: [0, 0, 0, 0],
  cursors: [[0, 0], [0, 0], [0, 0], [0, 0]],
  next: 0,
  last: 0,
  slot(s: string): number {
    const m = this.last
    if (this.keys[m] === s) {
      this.keys[m] = s
      return m
    }
    for (let k = 0; k < 4; k++) {
      if (k !== m && this.keys[k] === s) {
        this.keys[k] = s
        this.last = k
        return k
      }
    }
    let has = false
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i)
      if (c >= 55296 && c <= 57343) {
        has = true
        break
      }
    }
    const at = this.next
    this.next = (at + 1) & 3
    this.keys[at] = s
    this.has[at] = has
    this.sizes[at] = has ? -1 : s.length
    this.cursors[at] = [0, 0]
    this.last = at
    return at
  },
  test(s: string): boolean {
    if (s.length < 64) {
      for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i)
        if (c >= 55296 && c <= 57343) return true
      }
      return false
    }
    return this.has[this.slot(s)]!
  },
  size(s: string): number {
    const at = this.slot(s)
    if (this.sizes[at]! < 0) {
      let n = 0
      for (const _ of s) n++
      this.sizes[at] = n
    }
    return this.sizes[at]!
  },
}
function __termText_length(s: string): number {
  if (!__termSurrogate.test(s)) return s.length
  return s.length < 64 ? __termText_count(s, s.length) : __termSurrogate.size(s)
}
// the code points in the first `to` units of a text: each unit but the low half of a pair
function __termText_count(s: string, to: number): number {
  let n = to
  for (let i = 1; i < to; i++) {
    const c = s.charCodeAt(i)
    if (c >= 56320 && c <= 57343) {
      const p = s.charCodeAt(i - 1)
      if (p >= 55296 && p <= 56319) n--
    }
  }
  return n
}
// the UTF-16 offset of code point i, for a text with surrogates
function __termText_offset(s: string, i: number): number {
  if (s.length >= 64) return __termText_cursorTo(
    s,
    i,
    __termSurrogate.cursors[__termSurrogate.slot(s)]!,
  )
  let at = 0
  let n = 0
  for (const c of s) {
    if (n === i) return at
    at += c.length
    n++
  }
  return s.length
}
// a code point read through a cursor, [code-point index, unit offset] of the last read, stepped forward or back
// from, or restarted at the start when that is nearer. A text with no surrogates is read by unit
// the unit offset of code point i, the end past the last, for a text with surrogates
function __termText_cursorTo(s: string, i: number, c: number[]): number {
  let k = c[0]!
  let u = c[1]!
  if (i < k) {
    if (i <= k - i) {
      k = 0
      u = 0
    } else {
      while (k > i) {
        u--
        const x = s.charCodeAt(u)
        if (
          u > 0
            && x >= 56320
            && x <= 57343
            && s.charCodeAt(u - 1) >= 55296
            && s.charCodeAt(u - 1) <= 56319
        ) u--
        k--
      }
    }
  }
  while (k < i && u < s.length) {
    u += s.codePointAt(u)! > 65535 ? 2 : 1
    k++
  }
  c[0] = k
  c[1] = u
  return u
}
function __termText_lastIndexOf(s: string, n: string): number {
  const found = s.lastIndexOf(n)
  if (found < 0) return -1
  return __termSurrogate.test(s) ? __termText_count(s, found) : found
}
function __termText_substring(s: string, a: number, b?: number): string {
  const plain = !__termSurrogate.test(s)
  const size = plain ? s.length : __termText_length(s)
  let x = Math.min(Math.max(a, 0), size)
  let y = Math.min(Math.max(b === undefined ? size : b, 0), size)
  if (x > y) [x, y] = [y, x]
  if (plain) return s.slice(x, y)
  const from = __termText_offset(s, x)
  return s.slice(from, from + __termText_offset(s.slice(from), y - x))
}

function __termStop(thing: string): never {
  const base = {
    host: "@term/base",
    form: "defect",
    note: "Invalid",
    code: "",
    time: Date.now(),
    link: { thing },
  }
  throw new TermException(base)
}
function __termAt<T>(a: T[], i: number): T {
  if (
    !(Number.isInteger(i) && i >= 0 && i < a.length)
  ) __termStop("a list read at " + i + " of " + a.length)
  return a[i]!
}
function __termReadPast(a: unknown[], i: number): never {
  return __termStop("a list read at " + i + " of " + a.length)
}
function __termWritePast(a: unknown[], i: number): never {
  return __termStop("a list write at " + i + " of " + a.length)
}
function __termPut<T>(a: T[], i: number, v: T): T {
  if (
    !(Number.isInteger(i) && i >= 0 && i < a.length)
  ) __termStop("a list write at " + i + " of " + a.length)
  return (a[i] = v)
}
function __termPop<T>(a: T[]): T {
  if (a.length === 0) __termStop("a pop of an empty list")
  return a.pop()!
}
function __termShift<T>(a: T[]): T {
  if (a.length === 0) __termStop("a shift of an empty list")
  return a.shift()!
}
function __termSlice<T>(a: T[], s: number, e?: number): T[] {
  const n = a.length
  const x = Math.min(Math.max(s, 0), n)
  const y = Math.min(Math.max(e === undefined ? n : e, 0), n)
  return x < y ? a.slice(x, y) : []
}
function __termSplice<T>(a: T[], s: number, d: number, ...items: T[]): T[] {
  const x = Math.min(Math.max(s, 0), a.length)
  return a.splice(x, Math.min(Math.max(d, 0), a.length - x), ...items)
}

const __termVariantNone = Object.freeze({ form: "none" as const })

const __termVariantBedrock = Object.freeze({ form: "bedrock" as const })

const __termVariantSoil = Object.freeze({ form: "soil" as const })

const __termVariantLitter = Object.freeze({ form: "litter" as const })

const __termVariantEarthSurfaceResponseBark = Object.freeze({ form: "bark" as const })

const __termVariantLichen = Object.freeze({ form: "lichen" as const })

const __termVariantEarthSurfaceResponseFoliage = Object.freeze({ form: "foliage" as const })

const __termVariantGrass = Object.freeze({ form: "grass" as const })

const __termVariantMoss = Object.freeze({ form: "moss" as const })

const __termVariantEarthSurfaceResponseWater = Object.freeze({ form: "water" as const })

const __termVariantSnow = Object.freeze({ form: "snow" as const })

const __termVariantEarthSurfaceResponseWood = Object.freeze({ form: "wood" as const })

const __termVariantVolcanicAndesite = Object.freeze({ form: "volcanic-andesite" as const })

const __termVariantFranciscanShale = Object.freeze({ form: "franciscan-shale" as const })

const __termVariantGranite = Object.freeze({ form: "granite" as const })

const __termVariantSandstone = Object.freeze({ form: "sandstone" as const })

const __termVariantLimestone = Object.freeze({ form: "limestone" as const })

const __termVariantAlluvialClay = Object.freeze({ form: "alluvial-clay" as const })

const __termVariantCanopy = Object.freeze({ form: "canopy" as const })

const __termVariantSubcanopy = Object.freeze({ form: "subcanopy" as const })

const __termVariantShrub = Object.freeze({ form: "shrub" as const })

const __termVariantUnderstory = Object.freeze({ form: "understory" as const })

const __termVariantGeology = Object.freeze({ form: "geology" as const })

function __termIsBedrock(
  value: { form: string }
): value is { form: "bedrock" } { return value === __termVariantBedrock || (value != null && value.form === "bedrock") }

function __termIsSoil(
  value: { form: string }
): value is { form: "soil" } { return value === __termVariantSoil || (value != null && value.form === "soil") }

function __termIsLitter(
  value: { form: string }
): value is { form: "litter" } { return value === __termVariantLitter || (value != null && value.form === "litter") }

function __termIsEarthSurfaceResponseBark(
  value: { form: string }
): value is { form: "bark" } { return value === __termVariantEarthSurfaceResponseBark || (value != null && value.form === "bark") }

function __termIsLichen(
  value: { form: string }
): value is { form: "lichen" } { return value === __termVariantLichen || (value != null && value.form === "lichen") }

function __termIsEarthSurfaceResponseFoliage(
  value: { form: string }
): value is { form: "foliage" } { return value === __termVariantEarthSurfaceResponseFoliage || (value != null && value.form === "foliage") }

function __termIsGrass(
  value: { form: string }
): value is { form: "grass" } { return value === __termVariantGrass || (value != null && value.form === "grass") }

function __termIsMoss(
  value: { form: string }
): value is { form: "moss" } { return value === __termVariantMoss || (value != null && value.form === "moss") }

function __termIsEarthSurfaceResponseWater(
  value: { form: string }
): value is { form: "water" } { return value === __termVariantEarthSurfaceResponseWater || (value != null && value.form === "water") }

function __termIsSnow(
  value: { form: string }
): value is { form: "snow" } { return value === __termVariantSnow || (value != null && value.form === "snow") }

function __termIsEarthSurfaceResponseWood(
  value: { form: string }
): value is { form: "wood" } { return value === __termVariantEarthSurfaceResponseWood || (value != null && value.form === "wood") }

function __termIsVolcanicAndesite(
  value: { form: string }
): value is { form: "volcanic-andesite" } { return value === __termVariantVolcanicAndesite || (value != null && value.form === "volcanic-andesite") }

function __termIsFranciscanShale(
  value: { form: string }
): value is { form: "franciscan-shale" } { return value === __termVariantFranciscanShale || (value != null && value.form === "franciscan-shale") }

function __termIsGranite(
  value: { form: string }
): value is { form: "granite" } { return value === __termVariantGranite || (value != null && value.form === "granite") }

function __termIsSandstone(
  value: { form: string }
): value is { form: "sandstone" } { return value === __termVariantSandstone || (value != null && value.form === "sandstone") }

function __termIsLimestone(
  value: { form: string }
): value is { form: "limestone" } { return value === __termVariantLimestone || (value != null && value.form === "limestone") }

function __termIsAlluvialClay(
  value: { form: string }
): value is { form: "alluvial-clay" } { return value === __termVariantAlluvialClay || (value != null && value.form === "alluvial-clay") }

export function writeLineIn01(message: string): void {
  console_.log(message)
}

export function writeError(message: string): void {
  console_.error(message)
}

export function log(message: string): void {
  writeLineIn01(message)
}

export function error(message: string): void {
  writeError(message)
}

export type Maybe<T = any> =
  | { form: "some"; value: T }
  | { form: "none" }

export function nativeHashLookup<K, V, R>(
  map: Map<K, V>,
  key: K,
  onFound: (a0: V) => R,
  missing: R,
): R {
  const result: any = shape.hashLookup(map, key, onFound, missing)
  return result
}

export function hashValues<K, V>(self: Map<K, V>): V[] {
  return Array.from(self.values())
}

export function listMap<T, S>(self: T[], call: (a0: T) => S): S[] {
  return self.map(call)
}

export function listFirst<T>(self: T[]): Maybe<T> {
  if (self.length > 0) {
    return { form: "some", value: self[0]! }
  } else {
    return __termVariantNone
  }
}

export function clampFloat(value: number, minimumValue: number, maximumValue: number): number {
  if (value < minimumValue) {
    return minimumValue
  }
  if (value > maximumValue) {
    return maximumValue
  }
  return value
}

export interface Vector2 {
  x: number
  y: number
}

export function vector2Scale(self: Vector2, factor: number): Vector2 {
  return { x: self.x * factor, y: self.y * factor }
}

export function vector2Normalize(self: Vector2): Vector2 {
  const magnitude: number = fmath.sqrt(self.x * self.x + self.y * self.y)
  if (magnitude <= 1e-10) {
    return { x: 0, y: 0 }
  }
  return vector2Scale(self, 1 / magnitude)
}

export interface Vector3 {
  x: number
  y: number
  z: number
}

export function vector3Scale(self: Vector3, factor: number): Vector3 {
  return { x: self.x * factor, y: self.y * factor, z: self.z * factor }
}

export function vector3Dot(self: Vector3, other: Vector3): number {
  const first: number = self.x * other.x
  const second: number = self.y * other.y
  const third: number = self.z * other.z
  return first + second + third
}

export function vector3Normalize(self: Vector3): Vector3 {
  const magnitude: number = fmath.sqrt(vector3Dot(self, self))
  if (magnitude <= 1e-10) {
    return { x: 0, y: 0, z: 0 }
  }
  return vector3Scale(self, 1 / magnitude)
}

export function makeVector3(x: number, y: number, z: number): Vector3 {
  return { x, y, z }
}

export interface Vector4 {
  x: number
  y: number
  z: number
  w: number
}

export function vector4Scale(self: Vector4, factor: number): Vector4 {
  return { x: self.x * factor, y: self.y * factor, z: self.z * factor, w: self.w * factor }
}

export function vector4Dot(self: Vector4, other: Vector4): number {
  const xy: number = self.x * other.x + self.y * other.y
  const zw: number = self.z * other.z + self.w * other.w
  return xy + zw
}

export function vector4Normalize(self: Vector4): Vector4 {
  const magnitude: number = fmath.sqrt(vector4Dot(self, self))
  if (magnitude <= 1e-10) {
    return { x: 0, y: 0, z: 0, w: 0 }
  }
  return vector4Scale(self, 1 / magnitude)
}

export interface Quaternion {
  x: number
  y: number
  z: number
  w: number
}

export function quaternionLength(self: Quaternion): number {
  const xy: number = self.x * self.x + self.y * self.y
  const zw: number = self.z * self.z + self.w * self.w
  return fmath.sqrt(xy + zw)
}

export function quaternionNormalize(self: Quaternion): Quaternion {
  const magnitude: number = quaternionLength(self)
  if (magnitude <= 1e-10) {
    return { x: 0, y: 0, z: 0, w: 1 }
  }
  const inv: number = 1 / magnitude
  return { x: self.x * inv, y: self.y * inv, z: self.z * inv, w: self.w * inv }
}

export interface FloatingOrigin64 {
  sectorX: number
  sectorY: number
  sectorZ: number
  localX: number
  localY: number
  localZ: number
  sectorSizeMeters: number
}

export type EarthSurfaceResponse =
  | { form: "bedrock" }
  | { form: "soil" }
  | { form: "litter" }
  | { form: "bark" }
  | { form: "lichen" }
  | { form: "foliage" }
  | { form: "grass" }
  | { form: "moss" }
  | { form: "water" }
  | { form: "snow" }
  | { form: "wood" }

export type EarthEcologicalStratum =
  | { form: "canopy" }
  | { form: "subcanopy" }
  | { form: "shrub" }
  | { form: "understory" }
  | { form: "ground-litter" }
  | { form: "geology" }
  | { form: "waterbed" }

export type EarthLithologyKind =
  | { form: "volcanic-andesite" }
  | { form: "franciscan-shale" }
  | { form: "granite" }
  | { form: "sandstone" }
  | { form: "limestone" }
  | { form: "alluvial-clay" }

export interface EarthMaterialEntry {
  identifier: string
  materialCode: number
  response: EarthSurfaceResponse
  baseAlbedo: Vector3
  cavityAlbedo: Vector3
  roughnessMinimum: number
  roughnessMaximum: number
  dielectricF0: number
  subsurfaceTransmittance: number
  subsurfaceTint: Vector3
  sheenStrength: number
  wetnessDarkening: number
  atlasLayer: number
  detailScaleMeters: number
}

export interface EarthStratumRule {
  identifier: string
  stratum: EarthEcologicalStratum
  archetypeIndex: number
  elevationMinimumMeters: number
  elevationMaximumMeters: number
  slopeMaximumDegrees: number
  moistureMinimum: number
  moistureMaximum: number
  northAspectPreference: number
  spacingMeters: number
  crownRadiusMinimumMeters: number
  crownRadiusMaximumMeters: number
  heightMinimumMeters: number
  heightMaximumMeters: number
  leanMaximumRadians: number
  densityProbability: number
  primaryMaterialCode: number
  secondaryMaterialCode: number
}

export interface EarthMotionSpectrum {
  prevailingWindX: number
  prevailingWindZ: number
  gustPeriodSeconds: number
  trunkSwayHz: number
  branchSwayHz: number
  leafFlutterHz: number
  grassWaveSpeedMps: number
  waterRippleSpeedMps: number
  dampingRatio: number
}

export interface EarthHydrologyDescriptor {
  waterLevelMeters: number
  hasLakeBasin: boolean
  basinCenterX: number
  basinCenterZ: number
  basinRadiusX: number
  basinRadiusZ: number
  hasFlowingChannel: boolean
  channelWidthMeters: number
  channelDepthMeters: number
  flowSpeedMps: number
  turbidity: number
  absorptionRgb: Vector3
}

export interface EarthAtmosphereState {
  name: string
  sunDirection: Vector3
  sunRadiance: number
  sunColor: Vector3
  zenithSkyColor: Vector3
  horizonSkyColor: Vector3
  groundBounceColor: Vector3
  cloudCoverage: number
  cloudBaseMeters: number
  cloudTopMeters: number
  rayleighStrength: number
  mieStrength: number
  aerialFogDensity: number
  exposure: number
}

export interface EarthBiomeDescriptor {
  slug: string
  title: string
  latitudeDegrees: number
  longitudeDegrees: number
  worldSeed: number
  baseElevationMeters: number
  reliefAmplitudeMeters: number
  ridgeFrequency: number
  lithology: EarthLithologyKind
  snowlineElevationMeters: number
  treelineElevationMeters: number
  origin: FloatingOrigin64
  hydrology: EarthHydrologyDescriptor
  atmosphere: EarthAtmosphereState
  motion: EarthMotionSpectrum
  materials: EarthMaterialEntry[]
  stratumRules: EarthStratumRule[]
}

export function earthSurfaceResponseCode(response: EarthSurfaceResponse): number {
  if (__termIsBedrock(response)) {
    return 0
  } else if (__termIsSoil(response)) {
    return 1
  } else if (__termIsLitter(response)) {
    return 2
  } else if (__termIsEarthSurfaceResponseBark(response)) {
    return 3
  } else if (__termIsLichen(response)) {
    return 4
  } else if (__termIsEarthSurfaceResponseFoliage(response)) {
    return 5
  } else if (__termIsGrass(response)) {
    return 6
  } else if (__termIsMoss(response)) {
    return 7
  } else if (__termIsEarthSurfaceResponseWater(response)) {
    return 8
  } else if (__termIsSnow(response)) {
    return 9
  } else {
    return 10
  }
}

export function earthLithologyCode(lithology: EarthLithologyKind): number {
  if (__termIsVolcanicAndesite(lithology)) {
    return 0
  } else if (__termIsFranciscanShale(lithology)) {
    return 1
  } else if (__termIsGranite(lithology)) {
    return 2
  } else if (__termIsSandstone(lithology)) {
    return 3
  } else if (__termIsLimestone(lithology)) {
    return 4
  } else {
    return 5
  }
}

export function packEarthMaterialTable(materials: EarthMaterialEntry[]): number[] {
  const words: number[] = ([] as number[])
  for (const entry of materials) {
    words.push(entry.baseAlbedo.x)
    words.push(entry.baseAlbedo.y)
    words.push(entry.baseAlbedo.z)
    words.push(entry.roughnessMinimum)
    words.push(entry.cavityAlbedo.x)
    words.push(entry.cavityAlbedo.y)
    words.push(entry.cavityAlbedo.z)
    words.push(entry.roughnessMaximum)
    words.push(entry.subsurfaceTint.x)
    words.push(entry.subsurfaceTint.y)
    words.push(entry.subsurfaceTint.z)
    words.push(entry.subsurfaceTransmittance)
    words.push(fmath.toDecimal(earthSurfaceResponseCode(entry.response)))
    words.push(entry.dielectricF0)
    words.push(entry.sheenStrength)
    words.push(entry.detailScaleMeters)
  }
  return words
}

export function makeOakWoodlandMaterials(): EarthMaterialEntry[] {
  const items: EarthMaterialEntry[] = ([] as EarthMaterialEntry[])
  items.push({
    identifier: "oak-woodland-loam-trail",
    materialCode: 0,
    response: __termVariantSoil,
    baseAlbedo: { x: 0.24, y: 0.21, z: 0.17 },
    cavityAlbedo: { x: 0.08, y: 0.068, z: 0.055 },
    roughnessMinimum: 0.84,
    roughnessMaximum: 0.96,
    dielectricF0: 0.035,
    subsurfaceTransmittance: 0,
    subsurfaceTint: { x: 0, y: 0, z: 0 },
    sheenStrength: 0.08,
    wetnessDarkening: 0.55,
    atlasLayer: 0,
    detailScaleMeters: 0.65,
  })
  items.push({
    identifier: "oak-leaf-litter-mat",
    materialCode: 1,
    response: __termVariantLitter,
    baseAlbedo: { x: 0.22, y: 0.16, z: 0.11 },
    cavityAlbedo: { x: 0.038, y: 0.03, z: 0.024 },
    roughnessMinimum: 0.68,
    roughnessMaximum: 0.94,
    dielectricF0: 0.04,
    subsurfaceTransmittance: 0.05,
    subsurfaceTint: { x: 0.24, y: 0.16, z: 0.08 },
    sheenStrength: 0.14,
    wetnessDarkening: 0.52,
    atlasLayer: 1,
    detailScaleMeters: 0.35,
  })
  items.push({
    identifier: "coast-live-oak-bark",
    materialCode: 2,
    response: __termVariantEarthSurfaceResponseBark,
    baseAlbedo: { x: 0.26, y: 0.25, z: 0.23 },
    cavityAlbedo: { x: 0.055, y: 0.05, z: 0.044 },
    roughnessMinimum: 0.82,
    roughnessMaximum: 0.96,
    dielectricF0: 0.035,
    subsurfaceTransmittance: 0,
    subsurfaceTint: { x: 0, y: 0, z: 0 },
    sheenStrength: 0.06,
    wetnessDarkening: 0.48,
    atlasLayer: 2,
    detailScaleMeters: 0.45,
  })
  items.push({
    identifier: "oak-foliose-lichen",
    materialCode: 3,
    response: __termVariantLichen,
    baseAlbedo: { x: 0.46, y: 0.52, z: 0.43 },
    cavityAlbedo: { x: 0.18, y: 0.21, z: 0.17 },
    roughnessMinimum: 0.86,
    roughnessMaximum: 0.98,
    dielectricF0: 0.03,
    subsurfaceTransmittance: 0.06,
    subsurfaceTint: { x: 0.42, y: 0.48, z: 0.38 },
    sheenStrength: 0.26,
    wetnessDarkening: 0.32,
    atlasLayer: 3,
    detailScaleMeters: 0.18,
  })
  items.push({
    identifier: "coast-live-oak-foliage",
    materialCode: 4,
    response: __termVariantEarthSurfaceResponseFoliage,
    baseAlbedo: { x: 0.095, y: 0.145, z: 0.072 },
    cavityAlbedo: { x: 0.022, y: 0.036, z: 0.018 },
    roughnessMinimum: 0.34,
    roughnessMaximum: 0.62,
    dielectricF0: 0.045,
    subsurfaceTransmittance: 0.55,
    subsurfaceTint: { x: 0.28, y: 0.36, z: 0.11 },
    sheenStrength: 0.1,
    wetnessDarkening: 0.28,
    atlasLayer: 4,
    detailScaleMeters: 0.08,
  })
  items.push({
    identifier: "franciscan-fractured-shale",
    materialCode: 5,
    response: __termVariantBedrock,
    baseAlbedo: { x: 0.28, y: 0.24, z: 0.19 },
    cavityAlbedo: { x: 0.06, y: 0.052, z: 0.045 },
    roughnessMinimum: 0.72,
    roughnessMaximum: 0.94,
    dielectricF0: 0.045,
    subsurfaceTransmittance: 0,
    subsurfaceTint: { x: 0, y: 0, z: 0 },
    sheenStrength: 0.04,
    wetnessDarkening: 0.52,
    atlasLayer: 5,
    detailScaleMeters: 0.55,
  })
  items.push({
    identifier: "oak-woodland-winter-grass",
    materialCode: 6,
    response: __termVariantGrass,
    baseAlbedo: { x: 0.16, y: 0.24, z: 0.085 },
    cavityAlbedo: { x: 0.045, y: 0.065, z: 0.028 },
    roughnessMinimum: 0.52,
    roughnessMaximum: 0.78,
    dielectricF0: 0.04,
    subsurfaceTransmittance: 0.72,
    subsurfaceTint: { x: 0.32, y: 0.44, z: 0.12 },
    sheenStrength: 0.24,
    wetnessDarkening: 0.35,
    atlasLayer: 6,
    detailScaleMeters: 0.25,
  })
  items.push({
    identifier: "embankment-moss-fern",
    materialCode: 7,
    response: __termVariantMoss,
    baseAlbedo: { x: 0.18, y: 0.32, z: 0.09 },
    cavityAlbedo: { x: 0.04, y: 0.08, z: 0.025 },
    roughnessMinimum: 0.64,
    roughnessMaximum: 0.88,
    dielectricF0: 0.035,
    subsurfaceTransmittance: 0.82,
    subsurfaceTint: { x: 0.36, y: 0.52, z: 0.14 },
    sheenStrength: 0.34,
    wetnessDarkening: 0.3,
    atlasLayer: 7,
    detailScaleMeters: 0.15,
  })
  items.push({
    identifier: "oak-woodland-lake-water",
    materialCode: 8,
    response: __termVariantEarthSurfaceResponseWater,
    baseAlbedo: { x: 0.055, y: 0.088, z: 0.078 },
    cavityAlbedo: { x: 0.015, y: 0.028, z: 0.026 },
    roughnessMinimum: 0.02,
    roughnessMaximum: 0.12,
    dielectricF0: 0.02,
    subsurfaceTransmittance: 0.3,
    subsurfaceTint: { x: 0.08, y: 0.14, z: 0.12 },
    sheenStrength: 0,
    wetnessDarkening: 0,
    atlasLayer: 8,
    detailScaleMeters: 2,
  })
  items.push({
    identifier: "coastal-sagebrush-foliage",
    materialCode: 9,
    response: __termVariantEarthSurfaceResponseFoliage,
    baseAlbedo: { x: 0.28, y: 0.32, z: 0.26 },
    cavityAlbedo: { x: 0.09, y: 0.1, z: 0.08 },
    roughnessMinimum: 0.72,
    roughnessMaximum: 0.9,
    dielectricF0: 0.03,
    subsurfaceTransmittance: 0.32,
    subsurfaceTint: { x: 0.34, y: 0.38, z: 0.3 },
    sheenStrength: 0.38,
    wetnessDarkening: 0.35,
    atlasLayer: 9,
    detailScaleMeters: 0.12,
  })
  return items
}

export function makeOakWoodlandBiome(): EarthBiomeDescriptor {
  const rules: EarthStratumRule[] = ([] as EarthStratumRule[])
  rules.push({
    identifier: "coast-live-oak-veteran",
    stratum: __termVariantCanopy,
    archetypeIndex: 0,
    elevationMinimumMeters: 72,
    elevationMaximumMeters: 380,
    slopeMaximumDegrees: 42,
    moistureMinimum: 0.22,
    moistureMaximum: 0.92,
    northAspectPreference: 0.45,
    spacingMeters: 11,
    crownRadiusMinimumMeters: 4.2,
    crownRadiusMaximumMeters: 7.6,
    heightMinimumMeters: 9.5,
    heightMaximumMeters: 16.5,
    leanMaximumRadians: 0.24,
    densityProbability: 0.56,
    primaryMaterialCode: 2,
    secondaryMaterialCode: 4,
  })
  rules.push({
    identifier: "woodland-subcanopy-oak",
    stratum: __termVariantSubcanopy,
    archetypeIndex: 1,
    elevationMinimumMeters: 71,
    elevationMaximumMeters: 360,
    slopeMaximumDegrees: 48,
    moistureMinimum: 0.3,
    moistureMaximum: 0.95,
    northAspectPreference: 0.6,
    spacingMeters: 6.5,
    crownRadiusMinimumMeters: 2.2,
    crownRadiusMaximumMeters: 4,
    heightMinimumMeters: 5,
    heightMaximumMeters: 9.5,
    leanMaximumRadians: 0.32,
    densityProbability: 0.44,
    primaryMaterialCode: 2,
    secondaryMaterialCode: 4,
  })
  rules.push({
    identifier: "coastal-sage-scrub",
    stratum: __termVariantShrub,
    archetypeIndex: 2,
    elevationMinimumMeters: 74,
    elevationMaximumMeters: 420,
    slopeMaximumDegrees: 54,
    moistureMinimum: 0.08,
    moistureMaximum: 0.52,
    northAspectPreference: -0.55,
    spacingMeters: 3.8,
    crownRadiusMinimumMeters: 0.85,
    crownRadiusMaximumMeters: 1.65,
    heightMinimumMeters: 0.9,
    heightMaximumMeters: 1.9,
    leanMaximumRadians: 0.18,
    densityProbability: 0.52,
    primaryMaterialCode: 9,
    secondaryMaterialCode: 9,
  })
  rules.push({
    identifier: "woodland-embankment-fern",
    stratum: __termVariantUnderstory,
    archetypeIndex: 3,
    elevationMinimumMeters: 70.5,
    elevationMaximumMeters: 340,
    slopeMaximumDegrees: 58,
    moistureMinimum: 0.4,
    moistureMaximum: 0.98,
    northAspectPreference: 0.7,
    spacingMeters: 2.4,
    crownRadiusMinimumMeters: 0.45,
    crownRadiusMaximumMeters: 0.95,
    heightMinimumMeters: 0.35,
    heightMaximumMeters: 0.85,
    leanMaximumRadians: 0.14,
    densityProbability: 0.62,
    primaryMaterialCode: 7,
    secondaryMaterialCode: 7,
  })
  rules.push({
    identifier: "fractured-shale-outcrop",
    stratum: __termVariantGeology,
    archetypeIndex: 4,
    elevationMinimumMeters: 70,
    elevationMaximumMeters: 450,
    slopeMaximumDegrees: 82,
    moistureMinimum: 0.05,
    moistureMaximum: 0.95,
    northAspectPreference: 0,
    spacingMeters: 7.5,
    crownRadiusMinimumMeters: 0.9,
    crownRadiusMaximumMeters: 2.4,
    heightMinimumMeters: 0.6,
    heightMaximumMeters: 2.1,
    leanMaximumRadians: 0.22,
    densityProbability: 0.36,
    primaryMaterialCode: 5,
    secondaryMaterialCode: 3,
  })
  const sunRaw: Vector3 = { x: 0.42, y: 0.66, z: -0.62 }
  return {
slug: "oak-woodland",
title: "Coastal Foothill Oak Woodland",
latitudeDegrees: 38,
longitudeDegrees: -122,
worldSeed: 20260101,
baseElevationMeters: 82,
reliefAmplitudeMeters: 38,
ridgeFrequency: 0.0082,
lithology: __termVariantFranciscanShale,
snowlineElevationMeters: 2400,
treelineElevationMeters: 1800,
origin: {
  sectorX: 0,
  sectorY: 0,
  sectorZ: 0,
  localX: 0,
  localY: 82,
  localZ: 0,
  sectorSizeMeters: 256,
},
hydrology: {
  waterLevelMeters: 70,
  hasLakeBasin: true,
  basinCenterX: 45,
  basinCenterZ: -140,
  basinRadiusX: 125,
  basinRadiusZ: 95,
  hasFlowingChannel: false,
  channelWidthMeters: 0,
  channelDepthMeters: 0,
  flowSpeedMps: 0.08,
  turbidity: 0.24,
  absorptionRgb: { x: 0.42, y: 0.24, z: 0.3 },
},
atmosphere: {
  name: "coastal-winter-partly-overcast",
  sunDirection: vector3Normalize(sunRaw),
  sunRadiance: 3.6,
  sunColor: { x: 0.98, y: 0.95, z: 0.9 },
  zenithSkyColor: { x: 0.3, y: 0.42, z: 0.62 },
  horizonSkyColor: { x: 0.66, y: 0.72, z: 0.78 },
  groundBounceColor: { x: 0.14, y: 0.13, z: 0.1 },
  cloudCoverage: 0.62,
  cloudBaseMeters: 1100,
  cloudTopMeters: 2400,
  rayleighStrength: 1.05,
  mieStrength: 1.15,
  aerialFogDensity: 0.0014,
  exposure: 1.02,
},
motion: {
  prevailingWindX: 1.8,
  prevailingWindZ: 0.7,
  gustPeriodSeconds: 7.5,
  trunkSwayHz: 0.22,
  branchSwayHz: 0.78,
  leafFlutterHz: 3.4,
  grassWaveSpeedMps: 2.2,
  waterRippleSpeedMps: 0.35,
  dampingRatio: 0.24,
},
materials: makeOakWoodlandMaterials(),
stratumRules: rules
}
}

export interface EarthTerrainSample {
  elevationMeters: number
  waterSurfaceMeters: number
  waterDepthMeters: number
  slopeDegrees: number
  northAspect: number
  soilMoisture: number
  rockExposure: number
  litterDepthMeters: number
  normal: Vector3
}

function fractFloat(value: number): number {
  return value - fmath.floor(value)
}

function smoothstepFloat(low: number, high: number, value: number): number {
  const span: number = high - low
  if (fmath.abs(span) < 0.000001) {
    return 0
  }
  const t: number = clampFloat((value - low) / span, 0, 1)
  return t * t * (3 - 2 * t)
}

function hash2d(px: number, pz: number): number {
  const a: number = fractFloat(px * 0.1031)
  const b: number = fractFloat(pz * 0.1031)
  const d: number = a * (b + 33.33) + b * (a + 33.33) + a * (a + 33.33)
  return fractFloat((a + d + (b + d)) * (a + d))
}

function valueNoise2d(px: number, pz: number): number {
  const ix: number = fmath.floor(px)
  const iz: number = fmath.floor(pz)
  const fx: number = px - ix
  const fz: number = pz - iz
  const ux: number = fx * fx * (3 - 2 * fx)
  const uz: number = fz * fz * (3 - 2 * fz)
  const n00: number = hash2d(ix, iz)
  const n10: number = hash2d(ix + 1, iz)
  const n01: number = hash2d(ix, iz + 1)
  const n11: number = hash2d(ix + 1, iz + 1)
  const top: number = n00 + (n10 - n00) * ux
  const bot: number = n01 + (n11 - n01) * ux
  return top + (bot - top) * uz
}

function fractalNoise2d(pxIn: number, pzIn: number, octaves: number): number {
  let px: number = pxIn
  let pz: number = pzIn
  let total: number = 0
  let amplitude: number = 0.5
  let weightSum: number = 0
  let step: number = 0
  while (step < octaves) {
    total = total + amplitude * valueNoise2d(px, pz)
    weightSum = weightSum + amplitude
    const nextX: number = (0.8 * px - 0.6 * pz) * 2.02 + 13.7
    const nextZ: number = (0.6 * px + 0.8 * pz) * 2.02 + 29.3
    px = nextX
    pz = nextZ
    amplitude = amplitude * 0.5
    step += 1
  }
  if (weightSum < 0.0001) {
    return 0.5
  }
  return total / weightSum
}

function ridgedNoise2d(pxIn: number, pzIn: number, octaves: number): number {
  let px: number = pxIn
  let pz: number = pzIn
  let total: number = 0
  let amplitude: number = 0.55
  let weightSum: number = 0
  let step: number = 0
  while (step < octaves) {
    const raw: number = valueNoise2d(px, pz)
    const signedV: number = raw * 2 - 1
    const smoothAbs: number = fmath.sqrt(signedV * signedV + 0.18)
    const ridge: number = 1 - smoothAbs
    const sharp: number = ridge * ridge
    total = total + amplitude * sharp
    weightSum = weightSum + amplitude
    const nextX: number = (0.8 * px - 0.6 * pz) * 2.07 + 7.1
    const nextZ: number = (0.6 * px + 0.8 * pz) * 2.07 + 19.9
    px = nextX
    pz = nextZ
    amplitude = amplitude * 0.48
    step += 1
  }
  if (weightSum < 0.0001) {
    return 0.5
  }
  return total / weightSum
}

export function evaluateEarthElevation(
  biome: EarthBiomeDescriptor,
  x: number,
  z: number,
): number {
  const seedShift: number = biome.ridgeFrequency * 173
  const freq: number = biome.ridgeFrequency
  const lithologyId: number = earthLithologyCode(biome.lithology)
  const macroHills: number = (fractalNoise2d(
    x * freq + seedShift,
    z * freq + 11.3,
    4,
  ) - 0.48) * biome.reliefAmplitudeMeters
  let ridgeWeight: number = 0.16
  if (lithologyId === 0 || lithologyId === 2) {
    ridgeWeight = 0.3
  }
  const ridgeDetail: number = (ridgedNoise2d(
    x * (freq * 1.85) + 4.7,
    z * (freq * 1.85) + 8.9,
    3,
  ) - 0.36) * (biome.reliefAmplitudeMeters * ridgeWeight)
  const microHummock: number = (valueNoise2d(x * 0.32 + 5.1, z * 0.32 + 14.3) - 0.5) * 0.16
  let elevation: number = biome.baseElevationMeters + macroHills + ridgeDetail + microHummock
  if (lithologyId === 1 || lithologyId === 3) {
    const strataPhase: number = fmath.sin(elevation * 0.55 + x * 0.06)
    elevation = elevation + strataPhase * 0.12
  }
  const hydro: EarthHydrologyDescriptor = biome.hydrology
  if (hydro.hasLakeBasin) {
    const dx: number = (x - hydro.basinCenterX) / hydro.basinRadiusX
    const dz: number = (z - hydro.basinCenterZ) / hydro.basinRadiusZ
    const radial: number = fmath.sqrt(dx * dx + dz * dz)
    const shorelineWarp: number = (fractalNoise2d(x * 0.015, z * 0.015, 3) - 0.5) * 0.32
    const basinMask: number = 1 - smoothstepFloat(0.62, 1.18, radial + shorelineWarp)
    const targetBed: number = hydro.waterLevelMeters - 6.5
    elevation = elevation * (1 - basinMask) + targetBed * basinMask
  }
  if (hydro.hasFlowingChannel) {
    const meanderX: number = 3.2 * fmath.sin(z * 0.055 + 0.35) + 1.4 * fmath.sin(z * 0.13 - 0.6)
    const distX: number = fmath.abs(x - meanderX)
    const halfWidth: number = hydro.channelWidthMeters * 0.5
    const carveMask: number = 1 - smoothstepFloat(halfWidth * 0.45, halfWidth * 1.85, distX)
    elevation = elevation - carveMask * hydro.channelDepthMeters
  }
  return elevation
}

export function sampleEarthTerrain(
  biome: EarthBiomeDescriptor,
  x: number,
  z: number,
): EarthTerrainSample {
  const centerY: number = evaluateEarthElevation(biome, x, z)
  const leftY: number = evaluateEarthElevation(biome, x - 0.5, z)
  const rightY: number = evaluateEarthElevation(biome, x + 0.5, z)
  const backY: number = evaluateEarthElevation(biome, x, z - 0.5)
  const frontY: number = evaluateEarthElevation(biome, x, z + 0.5)
  const gradX: number = (rightY - leftY) / (0.5 * 2)
  const gradZ: number = (frontY - backY) / (0.5 * 2)
  const rawNormal: Vector3 = makeVector3(0 - gradX, 1, 0 - gradZ)
  const unitNormal: Vector3 = vector3Normalize(rawNormal)
  const gradMag: number = fmath.sqrt(gradX * gradX + gradZ * gradZ)
  const slopeDegrees: number = clampFloat(gradMag * 48, 0, 89)
  const northAspect: number = clampFloat(0 - unitNormal.z, -1, 1)
  const hydro: EarthHydrologyDescriptor = biome.hydrology
  let waterSurface: number = hydro.waterLevelMeters
  if (hydro.hasFlowingChannel && !hydro.hasLakeBasin) {
    waterSurface = centerY + 0
  }
  let waterDepth: number = waterSurface - centerY
  if (waterDepth < 0) {
    waterDepth = 0
  }
  const shorelineWetness: number = 1 - smoothstepFloat(
    0,
    4.5,
    fmath.abs(centerY - waterSurface),
  )
  const slopeDrainage: number = smoothstepFloat(8, 42, slopeDegrees)
  const aspectMoisture: number = (northAspect + 1) * 0.18
  const soilMoisture: number = clampFloat(
    0.32 + aspectMoisture + shorelineWetness * 0.55 - slopeDrainage * 0.34,
    0.05,
    1,
  )
  const rockExposure: number = clampFloat(
    smoothstepFloat(
      26,
      52,
      slopeDegrees,
    ) + (fractalNoise2d(x * 0.09, z * 0.09, 3) - 0.55) * 0.5,
    0,
    1,
  )
  const litterDepthMeters: number = clampFloat(
    1 - (rockExposure * 0.85 + shorelineWetness * 0.6),
    0,
    1,
  ) * 0.12
  return {
    elevationMeters: centerY,
    waterSurfaceMeters: waterSurface,
    waterDepthMeters: waterDepth,
    slopeDegrees,
    northAspect,
    soilMoisture,
    rockExposure,
    litterDepthMeters,
    normal: unitNormal,
  }
}

export interface EarthPlacedInstance {
  entityHash: number
  ruleIdentifier: string
  archetypeIndex: number
  x: number
  y: number
  z: number
  radiusMeters: number
  heightMeters: number
  yawRadians: number
  leanXRadians: number
  leanZRadians: number
  primaryMaterialCode: number
  secondaryMaterialCode: number
  seed: number
}

export interface EarthChunkDelta {
  entityHash: number
  removed: boolean
}

function hashCell(
  worldSeed: number,
  ruleIndex: number,
  cellX: number,
  cellZ: number,
  channel: number,
): number {
  const a: number = fmath.toDecimal(cellX) * 0.1031 + fmath.toDecimal(worldSeed) * 0.0073
  const b: number = fmath.toDecimal(cellZ) * 0.11369 + fmath.toDecimal(ruleIndex) * 0.0317
  const c: number = fmath.toDecimal(channel) * 0.13787 + 0.419
  const fx: number = a - fmath.floor(a)
  const fz: number = b - fmath.floor(b)
  const fc: number = c - fmath.floor(c)
  const dotTerm: number = fx * (fz + 33.33) + fz * (fc + 33.33) + fc * (fx + 33.33)
  const combined: number = (fx + dotTerm + (fz + dotTerm)) * (fc + dotTerm)
  return combined - fmath.floor(combined)
}

function makeEntityHash(
  worldSeed: number,
  ruleIndex: number,
  cellX: number,
  cellZ: number,
): number {
  const __n0Raw = worldSeed * 1315423 + __termInt(ruleIndex * 265443); if (
    !Number.isSafeInteger(__n0Raw)
  ) __termIntStop(__n0Raw); const __n0 = __n0Raw === 0
    ? 0
    : __n0Raw; const h0: number = __n0
  const __n1Raw = __termInt(cellX * 7385609) + __termInt(cellZ * 1934966); if (
    !Number.isSafeInteger(__n1Raw)
  ) __termIntStop(__n1Raw); const __n1 = __n1Raw === 0
    ? 0
    : __n1Raw; const h1: number = __n1
  const __n2Raw = h0 + h1; if (
    !Number.isSafeInteger(__n2Raw)
  ) __termIntStop(__n2Raw); const __n2 = __n2Raw === 0
    ? 0
    : __n2Raw; const total: number = __n2
  if (total < 0) {
    const __n3Raw = 0 - total; if (
      !Number.isSafeInteger(__n3Raw)
    ) __termIntStop(__n3Raw); const __n3 = __n3Raw === 0
      ? 0
      : __n3Raw; return __n3
  }
  return total
}

function evaluateCandidateInCell(
  biome: EarthBiomeDescriptor,
  rule: EarthStratumRule,
  ruleIndex: number,
  cellX: number,
  cellZ: number,
): EarthPlacedInstance {
  const spacing: number = rule.spacingMeters
  const jitterX: number = hashCell(biome.worldSeed, ruleIndex, cellX, cellZ, 1)
  const jitterZ: number = hashCell(biome.worldSeed, ruleIndex, cellX, cellZ, 2)
  const rollDensity: number = hashCell(biome.worldSeed, ruleIndex, cellX, cellZ, 3)
  const rollHeight: number = hashCell(biome.worldSeed, ruleIndex, cellX, cellZ, 4)
  const rollCrown: number = hashCell(biome.worldSeed, ruleIndex, cellX, cellZ, 5)
  const rollYaw: number = hashCell(biome.worldSeed, ruleIndex, cellX, cellZ, 6)
  const rollLeanX: number = hashCell(biome.worldSeed, ruleIndex, cellX, cellZ, 7)
  const rollLeanZ: number = hashCell(biome.worldSeed, ruleIndex, cellX, cellZ, 8)
  const wx: number = (fmath.toDecimal(cellX) + (0.15 + jitterX * 0.7)) * spacing
  const wz: number = (fmath.toDecimal(cellZ) + (0.15 + jitterZ * 0.7)) * spacing
  const site: EarthTerrainSample = sampleEarthTerrain(biome, wx, wz)
  let viable: boolean = true
  if (site.waterDepthMeters > 0.05) {
    viable = false
  }
  if (site.elevationMeters < rule.elevationMinimumMeters) {
    viable = false
  }
  if (site.elevationMeters > rule.elevationMaximumMeters) {
    viable = false
  }
  if (site.slopeDegrees > rule.slopeMaximumDegrees) {
    viable = false
  }
  if (site.soilMoisture < rule.moistureMinimum) {
    viable = false
  }
  if (site.soilMoisture > rule.moistureMaximum) {
    viable = false
  }
  const aspectBonus: number = site.northAspect * rule.northAspectPreference
  const effectiveDensity: number = rule.densityProbability + aspectBonus * 0.25
  if (rollDensity > effectiveDensity) {
    viable = false
  }
  const heightSpan: number = rule.heightMaximumMeters - rule.heightMinimumMeters
  const crownSpan: number = rule.crownRadiusMaximumMeters - rule.crownRadiusMinimumMeters
  let heightValue: number = rule.heightMinimumMeters + rollHeight * heightSpan
  let radiusValue: number = rule.crownRadiusMinimumMeters + rollCrown * crownSpan
  if (!viable) {
    heightValue = 0
    radiusValue = 0
  }
  return {
    entityHash: makeEntityHash(biome.worldSeed, ruleIndex, cellX, cellZ),
    ruleIdentifier: rule.identifier,
    archetypeIndex: rule.archetypeIndex,
    x: wx,
    y: site.elevationMeters - 0.14,
    z: wz,
    radiusMeters: radiusValue,
    heightMeters: heightValue,
    yawRadians: rollYaw * 6.2831853,
    leanXRadians: (rollLeanX * 2 - 1) * rule.leanMaximumRadians,
    leanZRadians: (rollLeanZ * 2 - 1) * rule.leanMaximumRadians,
    primaryMaterialCode: rule.primaryMaterialCode,
    secondaryMaterialCode: rule.secondaryMaterialCode,
    seed: rollYaw,
  }
}

function isRemovedByDelta(entityHash: number, deltas: EarthChunkDelta[]): boolean {
  for (const delta of deltas) {
    if (delta.entityHash === entityHash && delta.removed) {
      return true
    }
  }
  return false
}

export function generateEarthRegionInstances(
  biome: EarthBiomeDescriptor,
  minimumX: number,
  maximumX: number,
  minimumZ: number,
  maximumZ: number,
  deltas: EarthChunkDelta[],
): EarthPlacedInstance[] {
  const placed: EarthPlacedInstance[] = ([] as EarthPlacedInstance[])
  let ruleIndex: number = 0
  for (const rule of biome.stratumRules) {
    const spacing: number = rule.spacingMeters
    const startCx: number = fmath.toNumber(fmath.floor(minimumX / spacing))
    const endCx: number = fmath.toNumber(fmath.floor(maximumX / spacing))
    const startCz: number = fmath.toNumber(fmath.floor(minimumZ / spacing))
    const endCz: number = fmath.toNumber(fmath.floor(maximumZ / spacing))
    let cx: number = startCx
    while (cx <= endCx) {
      let cz: number = startCz
      while (cz <= endCz) {
        const candidate: EarthPlacedInstance = evaluateCandidateInCell(
          biome,
          rule,
          ruleIndex,
          cx,
          cz,
        )
        if (candidate.heightMeters > 0.001) {
          if (!isRemovedByDelta(candidate.entityHash, deltas)) {
            const selfPriority: number = hashCell(biome.worldSeed, ruleIndex, cx, cz, 9)
            let crowded: boolean = false
            let dx: number = -1
            while (dx <= 1) {
              let dz: number = -1
              while (dz <= 1) {
                if (dx !== 0 || dz !== 0) {
                  const __n4Raw = cx + dx; if (
                    !Number.isSafeInteger(__n4Raw)
                  ) __termIntStop(__n4Raw); const __n4 = __n4Raw === 0
                    ? 0
                    : __n4Raw; const neighborCx: number = __n4
                  const __n5Raw = cz + dz; if (
                    !Number.isSafeInteger(__n5Raw)
                  ) __termIntStop(__n5Raw); const __n5 = __n5Raw === 0
                    ? 0
                    : __n5Raw; const neighborCz: number = __n5
                  const neighbor: EarthPlacedInstance = evaluateCandidateInCell(
                    biome,
                    rule,
                    ruleIndex,
                    neighborCx,
                    neighborCz,
                  )
                  if (neighbor.heightMeters > 0.001) {
                    const neighborPriority: number = hashCell(
                      biome.worldSeed,
                      ruleIndex,
                      neighborCx,
                      neighborCz,
                      9,
                    )
                    if (neighborPriority > selfPriority) {
                      const sepX: number = candidate.x - neighbor.x
                      const sepZ: number = candidate.z - neighbor.z
                      const distance: number = fmath.sqrt(sepX * sepX + sepZ * sepZ)
                      const minClearance: number = (
                        candidate.radiusMeters + neighbor.radiusMeters
                      ) * 0.72
                      if (distance < minClearance) {
                        crowded = true
                      }
                    }
                  }
                }
                dz += 1
              }
              dx += 1
            }
            if (!crowded) {
              placed.push(candidate)
            }
          }
        }
        const __n6Raw = cz + 1; if (
          !Number.isSafeInteger(__n6Raw)
        ) __termIntStop(__n6Raw); const __n6 = __n6Raw === 0
          ? 0
          : __n6Raw; cz = __n6
      }
      const __n7Raw = cx + 1; if (
        !Number.isSafeInteger(__n7Raw)
      ) __termIntStop(__n7Raw); const __n7 = __n7Raw === 0
        ? 0
        : __n7Raw; cx = __n7
    }
    const __n8Raw = ruleIndex + 1; if (
      !Number.isSafeInteger(__n8Raw)
    ) __termIntStop(__n8Raw); const __n8 = __n8Raw === 0
      ? 0
      : __n8Raw; ruleIndex = __n8
  }
  return placed
}

export interface Exception<P = any> {
  host: string
  form: string
  note: string
  code: string
  time: number
  mark?: number
  link: P
  base: Maybe
  site: Maybe
  flow: any[]
}

export interface Failure {
  host: string
  form: string
  note: string
  code: string
  time: number
  mark?: number
  link: FailureLink
  base: Maybe
  site: Maybe
  flow: any[]
}

export type Result<T = any, E = any> =
  | { form: "okay"; value: T }
  | { form: "error"; value: E }

export interface ByteBuilder {
  dock: any
}

export interface ByteWindow {
  source: Uint8Array
  offset: number
  count: number
}

export type UnicodeGraphemeClass =
  | { form: "carriage-return" }
  | { form: "line-feed" }
  | { form: "control" }
  | { form: "extend" }
  | { form: "zero-width-joiner" }
  | { form: "regional-indicator" }
  | { form: "hangul-lead" }
  | { form: "hangul-vowel" }
  | { form: "hangul-trail" }
  | { form: "hangul-lv" }
  | { form: "hangul-lvt" }
  | { form: "extended-pictographic" }
  | { form: "other" }

export type NormalForm =
  | { form: "nfc" }
  | { form: "nfd" }
  | { form: "nfkc" }
  | { form: "nfkd" }

export type ReplaceScope =
  | { form: "all" }
  | { form: "first" }

export type SinkSegment =
  | { form: "text-segment"; content: string }
  | { form: "byte-segment"; octets: number[] }

export interface TextSink {
  chunks: string[]
  segments: SinkSegment[]
  hasRawBytes: boolean
  offset: number
  indentLevel: number
  indentUnit: string
  indentUnitBytes: number
  indentUnitRunes: number
  isDefaultIndent: boolean
  column: number
  atLineStart: boolean
}

const newlineIndentCache: string[] = [
"\n",
"\n  ",
"\n    ",
"\n      ",
"\n        ",
"\n          ",
"\n            ",
"\n              ",
"\n                ",
"\n                  ",
"\n                    ",
"\n                      ",
"\n                        ",
"\n                          ",
"\n                            ",
"\n                              ",
"\n                                ",
"\n                                  ",
"\n                                    ",
"\n                                      ",
"\n                                        ",
"\n                                          ",
"\n                                            ",
"\n                                              ",
"\n                                                ",
"\n                                                  ",
"\n                                                    ",
"\n                                                      ",
"\n                                                        ",
"\n                                                          ",
"\n                                                            ",
"\n                                                              ",
"\n                                                                "
]

function repeatText(unit: string, count: number): string {
  if (count <= 0 || unit === "") {
    return ""
  }
  const pieces: string[] = ([] as string[])
  let index: number = 0
  while (index < count) {
    pieces.push(unit)
    index += 1
  }
  return pieces.join("")
}

function textRuneCount(value: string): number {
  if (value === "") {
    return 0
  }
  return text.codePointCount(value)
}

export function utf8ByteLength(value: string): number {
  if (value === "") {
    return 0
  }
  return octets.utf8ByteLength(value)
}

export function makeTextSink(): TextSink {
  const chunks: string[] = ([] as string[])
  const segments: SinkSegment[] = ([] as SinkSegment[])
  return __termShare({
    chunks,
    segments,
    hasRawBytes: false,
    offset: 0,
    indentLevel: 0,
    indentUnit: "  ",
    indentUnitBytes: 2,
    indentUnitRunes: 2,
    isDefaultIndent: true,
    column: 0,
    atLineStart: true,
  })
}

export function writeTextIn00(sink: TextSink, value: string): TextSink {
  if (value === "") {
    return sink
  }
  sink.chunks.push(value)
  if (sink.hasRawBytes) {
    sink.segments.push({ form: "text-segment", content: value })
  }
  sink.offset = __termInt(sink.offset + octets.utf8ByteLength(value))
  const newlineIndex: number = __termText_lastIndexOf(value, "\n")
  if (newlineIndex < 0) {
    sink.column = __termInt(sink.column + text.codePointCount(value))
    sink.atLineStart = false
  } else {
    const tail: string = __termText_substring(
      value,
      __termInt(newlineIndex + 1),
      9007199254740991,
    )
    sink.column = textRuneCount(tail)
    sink.atLineStart = tail === ""
  }
  return sink
}

export function writeLineIn00(sink: TextSink): TextSink {
  const depth: number = sink.indentLevel
  let lineText: string = ""
  if (sink.isDefaultIndent && depth >= 0 && depth <= 32) {
    lineText = (depth >= 0 && depth < newlineIndentCache.length ? newlineIndentCache[depth]! : __termReadPast(
      newlineIndentCache,
      depth,
    ))
  } else {
    const prefix: string = repeatText(sink.indentUnit, depth)
    lineText = `
${prefix}`
  }
  sink.chunks.push(lineText)
  if (sink.hasRawBytes) {
    sink.segments.push({ form: "text-segment", content: lineText })
  }
  const positiveDepth: number = depth > 0 ? depth : 0
  sink.offset = __termInt(sink.offset + (1 + positiveDepth * sink.indentUnitBytes))
  sink.column = positiveDepth * sink.indentUnitRunes
  sink.atLineStart = true
  return sink
}

export interface EarthWgslBundle {
  beam: string
  primaryGbuffer: string
  deferredLighting: string
  denoiseTaa: string
  composite: string
}

function emitLine(sink: TextSink, content: string): TextSink {
  writeTextIn00(sink, content)
  writeLineIn00(sink)
  return sink
}

function emitEarthSharedStructs(sink: TextSink): TextSink {
  emitLine(sink, "// Generated by @tree/graphics/3d/voxel/earth-wgsl.term")
  emitLine(sink, "struct EarthUniforms {")
  emitLine(sink, "  cameraPosTime: vec4<f32>,")
  emitLine(sink, "  cameraForwardFov: vec4<f32>,")
  emitLine(sink, "  cameraRightAspect: vec4<f32>,")
  emitLine(sink, "  cameraUpJitterX: vec4<f32>,")
  emitLine(sink, "  resolutionAccum: vec4<f32>,")
  emitLine(sink, "  sunDirRadiance: vec4<f32>,")
  emitLine(sink, "  sunColorExposure: vec4<f32>,")
  emitLine(sink, "  zenithSkyRayleigh: vec4<f32>,")
  emitLine(sink, "  horizonSkyMie: vec4<f32>,")
  emitLine(sink, "  groundBounceFog: vec4<f32>,")
  emitLine(sink, "  terrainParams: vec4<f32>,")
  emitLine(sink, "  hydrologyBasin: vec4<f32>,")
  emitLine(sink, "  hydrologyFlow: vec4<f32>,")
  emitLine(sink, "  cloudParams: vec4<f32>,")
  emitLine(sink, "  motionParams: vec4<f32>,")
  emitLine(sink, "  countsMeta: vec4<f32>,")
  emitLine(sink, "  prevCamPosFov: vec4<f32>,")
  emitLine(sink, "  prevCamForward: vec4<f32>,")
  emitLine(sink, "  prevCamRight: vec4<f32>,")
  emitLine(sink, "  prevCamUp: vec4<f32>,")
  emitLine(sink, "};")
  emitLine(sink, "")
  emitLine(sink, "struct EarthMaterialGpu {")
  emitLine(sink, "  baseAlbedoRoughMin: vec4<f32>,")
  emitLine(sink, "  cavityAlbedoRoughMax: vec4<f32>,")
  emitLine(sink, "  subsurfaceTintTrans: vec4<f32>,")
  emitLine(sink, "  responseF0SheenScale: vec4<f32>,")
  emitLine(sink, "};")
  emitLine(sink, "")
  emitLine(sink, "struct EarthInstanceGpu {")
  emitLine(sink, "  posRadius: vec4<f32>,")
  emitLine(sink, "  heightYawLeanXZ: vec4<f32>,")
  emitLine(sink, "  archetypeMaterialsSeed: vec4<f32>,")
  emitLine(sink, "};")
  emitLine(sink, "")
  emitLine(sink, "struct Tree64ArchetypeGpu {")
  emitLine(sink, "  rootNode: u32,")
  emitLine(sink, "  voxelDim: u32,")
  emitLine(sink, "  speciesFlags: u32,")
  emitLine(sink, "  rootScaleExp: u32,")
  emitLine(sink, "  bboxMinSpan: vec4<f32>,")
  emitLine(sink, "  bboxMaxTrunk: vec4<f32>,")
  emitLine(sink, "};")
  emitLine(sink, "")
  emitLine(sink, "struct Tree64MetaGpu {")
  emitLine(sink, "  counts: vec4<u32>,")
  emitLine(sink, "  archetypes: array<Tree64ArchetypeGpu, 16>,")
  emitLine(sink, "  palette: array<vec4<f32>, 256>,")
  emitLine(sink, "};")
  emitLine(sink, "")
  emitLine(sink, "const PI: f32 = 3.14159265;")
  emitLine(sink, "const INV_PI: f32 = 0.31830989;")
  emitLine(sink, "")
  emitLine(sink, "fn earthHash21(p: vec2<f32>) -> f32 {")
  emitLine(sink, "  var p3 = fract(vec3<f32>(p.xyx) * 0.1031);")
  emitLine(sink, "  p3 += dot(p3, p3.yzx + 33.33);")
  emitLine(sink, "  return fract((p3.x + p3.y) * p3.z);")
  emitLine(sink, "}")
  emitLine(sink, "")
  emitLine(sink, "fn earthHash22(p: vec2<f32>) -> vec2<f32> {")
  emitLine(sink, "  return vec2<f32>(earthHash21(p), earthHash21(p + vec2<f32>(17.3, 41.9)));")
  emitLine(sink, "}")
  emitLine(sink, "")
  emitLine(sink, "fn earthHash31(pIn: vec3<f32>) -> f32 {")
  emitLine(sink, "  var p3 = fract(pIn * 0.1031);")
  emitLine(sink, "  p3 += dot(p3, p3.zyx + 31.32);")
  emitLine(sink, "  return fract((p3.x + p3.y) * p3.z);")
  emitLine(sink, "}")
  emitLine(sink, "")
  emitLine(sink, "fn earthNoise2(p: vec2<f32>) -> f32 {")
  emitLine(sink, "  let i = floor(p);")
  emitLine(sink, "  let f = fract(p);")
  emitLine(sink, "  let u = f * f * (3.0 - 2.0 * f);")
  emitLine(sink, "  let a = earthHash21(i);")
  emitLine(sink, "  let b = earthHash21(i + vec2<f32>(1.0, 0.0));")
  emitLine(sink, "  let c = earthHash21(i + vec2<f32>(0.0, 1.0));")
  emitLine(sink, "  let d = earthHash21(i + vec2<f32>(1.0, 1.0));")
  emitLine(sink, "  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);")
  emitLine(sink, "}")
  emitLine(sink, "")
  emitLine(sink, "fn earthNoise3(p: vec3<f32>) -> f32 {")
  emitLine(sink, "  let i = floor(p);")
  emitLine(sink, "  let f = fract(p);")
  emitLine(sink, "  let u = f * f * (3.0 - 2.0 * f);")
  emitLine(sink, "  let n000 = earthHash31(i);")
  emitLine(sink, "  let n100 = earthHash31(i + vec3<f32>(1.0, 0.0, 0.0));")
  emitLine(sink, "  let n010 = earthHash31(i + vec3<f32>(0.0, 1.0, 0.0));")
  emitLine(sink, "  let n110 = earthHash31(i + vec3<f32>(1.0, 1.0, 0.0));")
  emitLine(sink, "  let n001 = earthHash31(i + vec3<f32>(0.0, 0.0, 1.0));")
  emitLine(sink, "  let n101 = earthHash31(i + vec3<f32>(1.0, 0.0, 1.0));")
  emitLine(sink, "  let n011 = earthHash31(i + vec3<f32>(0.0, 1.0, 1.0));")
  emitLine(sink, "  let n111 = earthHash31(i + vec3<f32>(1.0, 1.0, 1.0));")
  emitLine(sink, "  let nx00 = mix(n000, n100, u.x);")
  emitLine(sink, "  let nx10 = mix(n010, n110, u.x);")
  emitLine(sink, "  let nx01 = mix(n001, n101, u.x);")
  emitLine(sink, "  let nx11 = mix(n011, n111, u.x);")
  emitLine(sink, "  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);")
  emitLine(sink, "}")
  emitLine(sink, "")
  emitLine(sink, "fn earthFbm2(pIn: vec2<f32>) -> f32 {")
  emitLine(sink, "  var p = pIn;")
  emitLine(sink, "  var sum = 0.0;")
  emitLine(sink, "  var amp = 0.5;")
  emitLine(sink, "  var norm = 0.0;")
  emitLine(sink, "  for (var i = 0u; i < 4u; i = i + 1u) {")
  emitLine(sink, "    sum += amp * earthNoise2(p);")
  emitLine(sink, "    norm += amp;")
  emitLine(
    sink,
    "    p = vec2<f32>(p.x * 0.8 - p.y * 0.6, p.x * 0.6 + p.y * 0.8) * 2.02 + vec2<f32>(13.7, 29.3);",
  )
  emitLine(sink, "    amp *= 0.5;")
  emitLine(sink, "  }")
  emitLine(sink, "  return sum / max(norm, 1e-4);")
  emitLine(sink, "}")
  emitLine(sink, "")
  emitLine(sink, "fn earthRidged2(pIn: vec2<f32>) -> f32 {")
  emitLine(sink, "  var p = pIn;")
  emitLine(sink, "  var sum = 0.0;")
  emitLine(sink, "  var amp = 0.55;")
  emitLine(sink, "  var norm = 0.0;")
  emitLine(sink, "  for (var i = 0u; i < 3u; i = i + 1u) {")
  emitLine(sink, "    let d = earthNoise2(p) * 2.0 - 1.0;")
  emitLine(sink, "    let r = 1.0 - sqrt(d * d + 0.18);")
  emitLine(sink, "    sum += amp * r * r;")
  emitLine(sink, "    norm += amp;")
  emitLine(
    sink,
    "    p = vec2<f32>(p.x * 0.8 - p.y * 0.6, p.x * 0.6 + p.y * 0.8) * 2.07 + vec2<f32>(7.1, 19.9);",
  )
  emitLine(sink, "    amp *= 0.48;")
  emitLine(sink, "  }")
  emitLine(sink, "  return sum / max(norm, 1e-4);")
  emitLine(sink, "}")
  emitLine(sink, "")
  emitLine(sink, "fn evalEarthElevation(u: EarthUniforms, xz: vec2<f32>) -> f32 {")
  emitLine(sink, "  let baseElev = u.terrainParams.x;")
  emitLine(sink, "  let relief = u.terrainParams.y;")
  emitLine(sink, "  let freq = u.terrainParams.z;")
  emitLine(sink, "  let lithology = u.terrainParams.w;")
  emitLine(sink, "  let seedShift = freq * 173.0;")
  emitLine(
    sink,
    "  let macroH = (earthFbm2(xz * freq + vec2<f32>(seedShift, 11.3)) - 0.48) * relief;",
  )
  emitLine(
    sink,
    "  let ridgeWeight = select(0.16, 0.30, lithology < 0.25 || abs(lithology - 2.0) < 0.25);",
  )
  emitLine(
    sink,
    "  let ridgeH = (earthRidged2(xz * freq * 1.85 + vec2<f32>(4.7, 8.9)) - 0.36) * relief * ridgeWeight;",
  )
  emitLine(sink, "  let microH = (earthNoise2(xz * 0.32 + vec2<f32>(5.1, 14.3)) - 0.5) * 0.16;")
  emitLine(sink, "  var h = baseElev + macroH + ridgeH + microH;")
  emitLine(sink, "  if (abs(lithology - 1.0) < 0.25 || abs(lithology - 3.0) < 0.25) {")
  emitLine(sink, "    h += sin(h * 0.55 + xz.x * 0.06) * 0.12;")
  emitLine(sink, "  }")
  emitLine(sink, "  if (u.hydrologyBasin.z > 0.5) {")
  emitLine(
    sink,
    "    let d = (xz - u.hydrologyBasin.xy) / max(vec2<f32>(u.hydrologyBasin.z, u.hydrologyBasin.w), vec2<f32>(1.0));",
  )
  emitLine(sink, "    let warp = (earthFbm2(xz * 0.015) - 0.5) * 0.32;")
  emitLine(sink, "    let mask = 1.0 - smoothstep(0.62, 1.18, length(d) + warp);")
  emitLine(sink, "    h = mix(h, u.hydrologyFlow.x - 6.5, mask);")
  emitLine(sink, "  }")
  emitLine(sink, "  if (u.hydrologyFlow.y > 0.05) {")
  emitLine(sink, "    let mx = 3.2 * sin(xz.y * 0.055 + 0.35) + 1.4 * sin(xz.y * 0.13 - 0.6);")
  emitLine(sink, "    let hw = u.hydrologyFlow.y * 0.5;")
  emitLine(sink, "    let cmask = 1.0 - smoothstep(hw * 0.45, hw * 1.85, abs(xz.x - mx));")
  emitLine(sink, "    h -= cmask * u.hydrologyFlow.z;")
  emitLine(sink, "  }")
  emitLine(sink, "  return h;")
  emitLine(sink, "}")
  emitLine(sink, "")
  emitLine(sink, "fn tree64HasBit(lo: u32, hi: u32, idx: u32) -> bool {")
  emitLine(sink, "  if (idx < 32u) { return ((lo >> idx) & 1u) != 0u; }")
  emitLine(sink, "  return ((hi >> (idx - 32u)) & 1u) != 0u;")
  emitLine(sink, "}")
  emitLine(sink, "")
  emitLine(sink, "fn tree64PrefixPop(lo: u32, hi: u32, idx: u32) -> u32 {")
  emitLine(sink, "  if (idx < 32u) {")
  emitLine(sink, "    let mask = select((1u << idx) - 1u, 0u, idx == 0u);")
  emitLine(sink, "    return countOneBits(lo & mask);")
  emitLine(sink, "  }")
  emitLine(sink, "  let sub = idx - 32u;")
  emitLine(sink, "  let mask = select((1u << sub) - 1u, 0u, sub == 0u);")
  emitLine(sink, "  return countOneBits(lo) + countOneBits(hi & mask);")
  emitLine(sink, "}")
  emitLine(sink, "")
  return sink
}

function buildEarthBeamWgsl(): string {
  const sink: TextSink = makeTextSink()
  emitEarthSharedStructs(sink)
  emitLine(sink, "@group(0) @binding(0) var<uniform> u: EarthUniforms;")
  emitLine(sink, "@group(0) @binding(1) var beamDepthTex: texture_storage_2d<r32float, write>;")
  emitLine(sink, "")
  emitLine(sink, "@compute @workgroup_size(8, 8, 1)")
  emitLine(sink, "fn mainEarthBeam(@builtin(global_invocation_id) gid: vec3<u32>) {")
  emitLine(sink, "  let dims = textureDimensions(beamDepthTex);")
  emitLine(sink, "  if (gid.x >= dims.x || gid.y >= dims.y) { return; }")
  emitLine(sink, "  let uv = (vec2<f32>(gid.xy) + 0.5) / vec2<f32>(dims);")
  emitLine(sink, "  let ndc = vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);")
  emitLine(sink, "  let tanHalf = tan(u.cameraForwardFov.w * 0.5);")
  emitLine(sink, "  let ro = u.cameraPosTime.xyz;")
  emitLine(
    sink,
    "  let rd = normalize(u.cameraForwardFov.xyz + u.cameraRightAspect.xyz * (ndc.x * u.cameraRightAspect.w * tanHalf) + u.cameraUpJitterX.xyz * (ndc.y * tanHalf));",
  )
  emitLine(sink, "  var t = 0.25;")
  emitLine(sink, "  var hitT = 1800.0;")
  emitLine(sink, "  for (var i = 0u; i < 40u; i = i + 1u) {")
  emitLine(sink, "    let p = ro + rd * t;")
  emitLine(sink, "    let h = max(evalEarthElevation(u, p.xz), u.hydrologyFlow.x);")
  emitLine(sink, "    let gap = p.y - h;")
  emitLine(
    sink,
    "    if (gap < 0.14 * max(1.0, t * 0.04)) { hitT = max(0.08, t - 4.0); break; }",
  )
  emitLine(sink, "    t += max(0.45, gap * 0.58);")
  emitLine(sink, "    if (t > 1800.0) { break; }")
  emitLine(sink, "  }")
  emitLine(
    sink,
    "  textureStore(beamDepthTex, vec2<i32>(gid.xy), vec4<f32>(hitT, 0.0, 0.0, 1.0));",
  )
  emitLine(sink, "}")
  return sink.chunks.join("")
}

function buildEarthGbufferWgsl(): string {
  const sink: TextSink = makeTextSink()
  emitEarthSharedStructs(sink)
  emitLine(sink, "@group(0) @binding(0) var<uniform> u: EarthUniforms;")
  emitLine(sink, "@group(0) @binding(1) var<storage, read> materials: array<EarthMaterialGpu>;")
  emitLine(sink, "@group(0) @binding(2) var<storage, read> instances: array<EarthInstanceGpu>;")
  emitLine(sink, "@group(0) @binding(3) var beamDepthTex: texture_2d<f32>;")
  emitLine(
    sink,
    "@group(0) @binding(4) var gbPosMatTex: texture_storage_2d<rgba32float, write>;",
  )
  emitLine(
    sink,
    "@group(0) @binding(5) var gbNormRoughTex: texture_storage_2d<rgba16float, write>;",
  )
  emitLine(
    sink,
    "@group(0) @binding(6) var gbAlbedoAoTex: texture_storage_2d<rgba16float, write>;",
  )
  emitLine(sink, "@group(0) @binding(7) var<uniform> tree64Meta: Tree64MetaGpu;")
  emitLine(sink, "@group(0) @binding(8) var<storage, read> tree64Nodes: array<u32>;")
  emitLine(sink, "@group(0) @binding(9) var<storage, read> tree64Voxels: array<u32>;")
  emitLine(sink, "@group(0) @binding(10) var pbrAlbedoTex: texture_2d_array<f32>;")
  emitLine(sink, "@group(0) @binding(11) var pbrNormalTex: texture_2d_array<f32>;")
  emitLine(sink, "@group(0) @binding(12) var pbrOrmTex: texture_2d_array<f32>;")
  emitLine(sink, "@group(0) @binding(13) var pbrSampler: sampler;")
  emitLine(sink, "")
  emitLine(
    sink,
    "fn evalEarthGroundNormal(uIn: EarthUniforms, xz: vec2<f32>, eps: f32) -> vec3<f32> {",
  )
  emitLine(
    sink,
    "  let hx = evalEarthElevation(uIn, xz + vec2<f32>(eps, 0.0)) - evalEarthElevation(uIn, xz - vec2<f32>(eps, 0.0));",
  )
  emitLine(
    sink,
    "  let hz = evalEarthElevation(uIn, xz + vec2<f32>(0.0, eps)) - evalEarthElevation(uIn, xz - vec2<f32>(0.0, eps));",
  )
  emitLine(sink, "  return normalize(vec3<f32>(-hx, 2.0 * eps, -hz));")
  emitLine(sink, "}")
  emitLine(sink, "")
  emitLine(sink, "fn decodeOctNormal6(oct12: u32) -> vec3<f32> {")
  emitLine(sink, "  let ox = (f32(oct12 & 63u) / 63.0) * 2.0 - 1.0;")
  emitLine(sink, "  let oy = (f32((oct12 >> 6u) & 63u) / 63.0) * 2.0 - 1.0;")
  emitLine(sink, "  var n = vec3<f32>(ox, oy, 1.0 - abs(ox) - abs(oy));")
  emitLine(sink, "  if (n.z < 0.0) {")
  emitLine(sink, "    let sx = select(-1.0, 1.0, n.x >= 0.0);")
  emitLine(sink, "    let sy = select(-1.0, 1.0, n.y >= 0.0);")
  emitLine(sink, "    n = vec3<f32>((1.0 - abs(n.y)) * sx, (1.0 - abs(n.x)) * sy, n.z);")
  emitLine(sink, "  }")
  emitLine(sink, "  return normalize(n);")
  emitLine(sink, "}")
  emitLine(sink, "")
  emitLine(sink, "struct PbrSample {")
  emitLine(sink, "  albedo: vec3<f32>,")
  emitLine(sink, "  normalTs: vec3<f32>,")
  emitLine(sink, "  ao: f32,")
  emitLine(sink, "  rough: f32,")
  emitLine(sink, "};")
  emitLine(sink, "")
  emitLine(
    sink,
    "// Dual-offset stochastic photographic PBR sampling (eliminates repeating tile patterns!)",
  )
  emitLine(
    sink,
    "fn samplePbrLayer(uv: vec2<f32>, layer: i32, viewDirTs: vec3<f32>, distM: f32) -> PbrSample {",
  )
  emitLine(sink, "  let cell = floor(uv * 0.5);")
  emitLine(sink, "  let h = earthHash22(cell + vec2<f32>(f32(layer) * 7.1, 3.3));")
  emitLine(sink, "  var uvA = uv + h;")
  emitLine(
    sink,
    "  let uvB = vec2<f32>(uv.x * 0.6 - uv.y * 0.8, uv.x * 0.8 + uv.y * 0.6) * 0.78 + vec2<f32>(0.37, 0.71);",
  )
  emitLine(
    sink,
    "  // Close-range Parallax Occlusion Mapping for real 3D oak leaf & stone micro-relief",
  )
  emitLine(sink, "  if (distM < 18.0) {")
  emitLine(sink, "    let pomAmt = (1.0 - smoothstep(4.0, 18.0, distM)) * 0.045;")
  emitLine(sink, "    let h0 = textureSampleLevel(pbrOrmTex, pbrSampler, uvA, layer, 0.0).z;")
  emitLine(
    sink,
    "    let shift = (viewDirTs.xy / max(viewDirTs.z, 0.35)) * ((0.5 - h0) * pomAmt);",
  )
  emitLine(sink, "    uvA = uvA + shift;")
  emitLine(sink, "  }")
  emitLine(
    sink,
    "  let blend = smoothstep(0.25, 0.75, earthNoise2(uv * 0.45 + vec2<f32>(f32(layer) * 3.1, 9.7)));",
  )
  emitLine(
    sink,
    "  let aA = textureSampleLevel(pbrAlbedoTex, pbrSampler, uvA, layer, 0.0).xyz;",
  )
  emitLine(
    sink,
    "  let aB = textureSampleLevel(pbrAlbedoTex, pbrSampler, uvB, layer, 0.0).xyz;",
  )
  emitLine(sink, "  let srgbAlb = mix(aA, aB, blend * 0.42);")
  emitLine(sink, "  let linAlb = pow(max(srgbAlb, vec3<f32>(0.002)), vec3<f32>(2.2));")
  emitLine(
    sink,
    "  let nA = textureSampleLevel(pbrNormalTex, pbrSampler, uvA, layer, 0.0).xyz * 2.0 - 1.0;",
  )
  emitLine(
    sink,
    "  let nB = textureSampleLevel(pbrNormalTex, pbrSampler, uvB, layer, 0.0).xyz * 2.0 - 1.0;",
  )
  emitLine(sink, "  let ormA = textureSampleLevel(pbrOrmTex, pbrSampler, uvA, layer, 0.0);")
  emitLine(sink, "  let ormB = textureSampleLevel(pbrOrmTex, pbrSampler, uvB, layer, 0.0);")
  emitLine(sink, "  let orm = mix(ormA, ormB, blend * 0.42);")
  emitLine(sink, "  var out: PbrSample;")
  emitLine(sink, "  out.albedo = linAlb;")
  emitLine(sink, "  out.normalTs = normalize(mix(nA, nB, blend * 0.42));")
  emitLine(sink, "  out.ao = orm.x;")
  emitLine(sink, "  out.rough = orm.y;")
  emitLine(sink, "  return out;")
  emitLine(sink, "}")
  emitLine(sink, "")
  emitLine(sink, "struct Tree64Hit {")
  emitLine(sink, "  hit: bool,")
  emitLine(sink, "  t: f32,")
  emitLine(sink, "  normal: vec3<f32>,")
  emitLine(sink, "  albedo: vec3<f32>,")
  emitLine(sink, "  ao: f32,")
  emitLine(sink, "  rough: f32,")
  emitLine(sink, "};")
  emitLine(sink, "")
  emitLine(
    sink,
    "fn traceTree64Instance(ro: vec3<f32>, rd: vec3<f32>, inst: EarthInstanceGpu, tMax: f32) -> Tree64Hit {",
  )
  emitLine(sink, "  var out: Tree64Hit;")
  emitLine(sink, "  out.hit = false;")
  emitLine(sink, "  out.t = 1e20;")
  emitLine(sink, "  let archCount = tree64Meta.counts.x;")
  emitLine(sink, "  if (archCount == 0u) { return out; }")
  emitLine(
    sink,
    "  let archIdx = min(u32(inst.archetypeMaterialsSeed.x + 0.5), archCount - 1u);",
  )
  emitLine(sink, "  let arch = tree64Meta.archetypes[archIdx];")
  emitLine(sink, "  let bMin = arch.bboxMinSpan.xyz;")
  emitLine(sink, "  let bMax = arch.bboxMaxTrunk.xyz;")
  emitLine(sink, "  let span = max(arch.bboxMinSpan.w, 0.01);")
  emitLine(sink, "  let bExt = max(bMax - bMin, vec3<f32>(0.05));")
  emitLine(sink, "  // Scale naturally to match ecological height/radius per instance")
  emitLine(sink, "  let scale = clamp(inst.heightYawLeanXZ.x / max(bExt.y, 0.25), 0.35, 2.2);")
  emitLine(sink, "  let yaw = inst.heightYawLeanXZ.y;")
  emitLine(sink, "  let cy = cos(-yaw);")
  emitLine(sink, "  let sy = sin(-yaw);")
  emitLine(
    sink,
    "  let bAnchor = vec3<f32>((bMin.x + bMax.x) * 0.5, bMin.y, (bMin.z + bMax.z) * 0.5);",
  )
  emitLine(sink, "  let relRo = ro - inst.posRadius.xyz;")
  emitLine(
    sink,
    "  let roObj = vec3<f32>(relRo.x * cy - relRo.z * sy, relRo.y, relRo.x * sy + relRo.z * cy) / scale + bAnchor;",
  )
  emitLine(
    sink,
    "  let rdObj = vec3<f32>(rd.x * cy - rd.z * sy, rd.y, rd.x * sy + rd.z * cy) / scale;",
  )
  emitLine(sink, "  let dim = arch.voxelDim;")
  emitLine(sink, "  let dimF = f32(dim);")
  emitLine(sink, "  let invSpanDim = dimF / span;")
  emitLine(sink, "  let roVox = (roObj - bMin) * invSpanDim;")
  emitLine(sink, "  let rdVox = rdObj * invSpanDim;")
  emitLine(sink, "  let vMax = min(vec3<f32>(dimF), bExt * invSpanDim + vec3<f32>(1.0));")
  emitLine(sink, "  let safeRd = select(rdVox, vec3<f32>(1e-6), abs(rdVox) < vec3<f32>(1e-6));")
  emitLine(sink, "  let invRd = 1.0 / safeRd;")
  emitLine(sink, "  let t0 = (vec3<f32>(0.0) - roVox) * invRd;")
  emitLine(sink, "  let t1 = (vMax - roVox) * invRd;")
  emitLine(sink, "  let tNear = max(max(min(t0.x, t1.x), min(t0.y, t1.y)), min(t0.z, t1.z));")
  emitLine(sink, "  let tFar = min(min(max(t0.x, t1.x), max(t0.y, t1.y)), max(t0.z, t1.z));")
  emitLine(sink, "  if (tFar < max(0.05, tNear) || tNear >= tMax) { return out; }")
  emitLine(sink, "  let depth = select(select(3u, 4u, dim == 256u), 5u, dim == 1024u);")
  emitLine(sink, "  var t = max(0.05, tNear) + 1e-4;")
  emitLine(sink, "  let tEnd = min(tFar, tMax);")
  emitLine(
    sink,
    "  let rdPos = vec3<f32>(select(0.0, 1.0, rdVox.x > 0.0), select(0.0, 1.0, rdVox.y > 0.0), select(0.0, 1.0, rdVox.z > 0.0));",
  )
  emitLine(sink, "  let maxDda = select(72u, 112u, tNear < 26.0);")
  emitLine(sink, "  for (var s = 0u; s < maxDda; s = s + 1u) {")
  emitLine(sink, "    if (t >= tEnd) { break; }")
  emitLine(sink, "    let p = roVox + rdVox * t;")
  emitLine(
    sink,
    "    if (p.x < 0.0 || p.y < 0.0 || p.z < 0.0 || p.x >= dimF || p.y >= dimF || p.z >= dimF) { break; }",
  )
  emitLine(sink, "    let gx = u32(p.x);")
  emitLine(sink, "    let gy = u32(p.y);")
  emitLine(sink, "    let gz = u32(p.z);")
  emitLine(sink, "    var nodeIdx = arch.rootNode;")
  emitLine(sink, "    var emptyShift = 0u;")
  emitLine(sink, "    var hitVoxel = 0u;")
  emitLine(sink, "    for (var lv = 0u; lv < depth; lv = lv + 1u) {")
  emitLine(sink, "      let shift = (depth - 1u - lv) * 2u;")
  emitLine(
    sink,
    "      let bit = ((gx >> shift) & 3u) | (((gy >> shift) & 3u) << 2u) | (((gz >> shift) & 3u) << 4u);",
  )
  emitLine(sink, "      let w0 = tree64Nodes[nodeIdx * 3u];")
  emitLine(sink, "      let lo = tree64Nodes[nodeIdx * 3u + 1u];")
  emitLine(sink, "      let hi = tree64Nodes[nodeIdx * 3u + 2u];")
  emitLine(sink, "      if (!tree64HasBit(lo, hi, bit)) {")
  emitLine(sink, "        emptyShift = shift;")
  emitLine(sink, "        break;")
  emitLine(sink, "      }")
  emitLine(sink, "      let rank = tree64PrefixPop(lo, hi, bit);")
  emitLine(sink, "      let ptr = w0 >> 2u;")
  emitLine(sink, "      if ((w0 & 1u) != 0u) {")
  emitLine(sink, "        hitVoxel = tree64Voxels[ptr + rank] | 0x80000000u;")
  emitLine(sink, "        break;")
  emitLine(sink, "      }")
  emitLine(sink, "      nodeIdx = ptr + rank;")
  emitLine(sink, "    }")
  emitLine(sink, "    if (hitVoxel != 0u) {")
  emitLine(sink, "      let ver = tree64Meta.counts.w;")
  emitLine(sink, "      var col = vec3<f32>(0.12, 0.14, 0.08);")
  emitLine(sink, "      var ao = 0.8;")
  emitLine(sink, "      var oct = 0u;")
  emitLine(sink, "      if (ver == 3u) {")
  emitLine(sink, "        let r5 = f32(hitVoxel & 31u) / 31.0;")
  emitLine(sink, "        let g5 = f32((hitVoxel >> 5u) & 31u) / 31.0;")
  emitLine(sink, "        let b5 = f32((hitVoxel >> 10u) & 31u) / 31.0;")
  emitLine(sink, "        col = vec3<f32>(r5 * r5, g5 * g5, b5 * b5);")
  emitLine(sink, "        ao = f32((hitVoxel >> 15u) & 31u) / 31.0;")
  emitLine(sink, "        oct = (hitVoxel >> 20u) & 4095u;")
  emitLine(sink, "      } else {")
  emitLine(sink, "        col = tree64Meta.palette[hitVoxel & 127u].xyz;")
  emitLine(sink, "        ao = f32((hitVoxel >> 7u) & 31u) / 31.0;")
  emitLine(sink, "        oct = (hitVoxel >> 12u) & 4095u;")
  emitLine(sink, "      }")
  emitLine(sink, "      let nLoc = decodeOctNormal6(oct);")
  emitLine(sink, "      let cyW = cos(yaw);")
  emitLine(sink, "      let syW = sin(yaw);")
  emitLine(
    sink,
    "      let nWorld = normalize(vec3<f32>(nLoc.x * cyW - nLoc.z * syW, nLoc.y, nLoc.x * syW + nLoc.z * cyW));",
  )
  emitLine(sink, "      let hpW = ro + rd * t;")
  emitLine(sink, "      let micro = earthNoise3(hpW * 28.0);")
  emitLine(sink, "      // Subtle organic hue variation per tree/plant instance")
  emitLine(sink, "      let tint = mix(0.88, 1.12, inst.archetypeMaterialsSeed.w);")
  emitLine(sink, "      out.hit = true;")
  emitLine(sink, "      out.t = t;")
  emitLine(sink, "      out.normal = normalize(nWorld + vec3<f32>((micro - 0.5) * 0.14));")
  emitLine(sink, "      out.albedo = col * tint * mix(0.90, 1.10, micro);")
  emitLine(sink, "      out.ao = mix(0.22, 1.0, ao);")
  emitLine(sink, "      out.rough = select(0.84, 0.92, archIdx >= 3u && archIdx <= 4u);")
  emitLine(sink, "      return out;")
  emitLine(sink, "    }")
  emitLine(sink, "    // Exact hierarchical empty-space skip to exit of current 4^k empty cube")
  emitLine(sink, "    let cellF = f32(1u << emptyShift);")
  emitLine(sink, "    let blk = floor(p / cellF) * cellF;")
  emitLine(sink, "    let bound = blk + rdPos * cellF;")
  emitLine(sink, "    let dt = (bound - roVox) * invRd;")
  emitLine(sink, "    let tExit = min(min(dt.x, dt.y), dt.z);")
  emitLine(sink, "    t = max(t + 0.0005, tExit + 0.0004);")
  emitLine(sink, "  }")
  emitLine(sink, "  return out;")
  emitLine(sink, "}")
  emitLine(sink, "")
  emitLine(sink, "@compute @workgroup_size(8, 8, 1)")
  emitLine(sink, "fn mainEarthGBuffer(@builtin(global_invocation_id) gid: vec3<u32>) {")
  emitLine(sink, "  let dims = textureDimensions(gbPosMatTex);")
  emitLine(sink, "  if (gid.x >= dims.x || gid.y >= dims.y) { return; }")
  emitLine(
    sink,
    "  let uv = (vec2<f32>(gid.xy) + vec2<f32>(u.cameraUpJitterX.w, u.resolutionAccum.z)) / vec2<f32>(dims);",
  )
  emitLine(sink, "  let ndc = vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);")
  emitLine(sink, "  let tanHalf = tan(u.cameraForwardFov.w * 0.5);")
  emitLine(sink, "  let ro = u.cameraPosTime.xyz;")
  emitLine(
    sink,
    "  let rd = normalize(u.cameraForwardFov.xyz + u.cameraRightAspect.xyz * (ndc.x * u.cameraRightAspect.w * tanHalf) + u.cameraUpJitterX.xyz * (ndc.y * tanHalf));",
  )
  emitLine(sink, "  let beamDims = vec2<i32>(textureDimensions(beamDepthTex));")
  emitLine(sink, "  let bCenter = vec2<i32>(gid.xy / vec2<u32>(8u));")
  emitLine(sink, "  var beamT = 1800.0;")
  emitLine(sink, "  for (var by = -1; by <= 1; by = by + 1) {")
  emitLine(sink, "    for (var bx = -1; bx <= 1; bx = bx + 1) {")
  emitLine(
    sink,
    "      let bc = clamp(bCenter + vec2<i32>(bx, by), vec2<i32>(0), beamDims - vec2<i32>(1));",
  )
  emitLine(sink, "      beamT = min(beamT, textureLoad(beamDepthTex, bc, 0).x);")
  emitLine(sink, "    }")
  emitLine(sink, "  }")
  emitLine(sink, "  beamT = select(max(0.08, beamT - 18.0), 0.25, beamT > 1500.0);")
  emitLine(sink, "  var bestT = 1e20;")
  emitLine(sink, "  var bestMat = 0u;")
  emitLine(sink, "  var bestNorm = vec3<f32>(0.0, 1.0, 0.0);")
  emitLine(sink, "  var bestAlbedo = vec3<f32>(0.14, 0.12, 0.09);")
  emitLine(sink, "  var bestRough = 0.88;")
  emitLine(sink, "  var bestAo = 1.0;")
  emitLine(sink, "  let matCount = max(1u, u32(u.countsMeta.x));")
  emitLine(
    sink,
    "  // 1. Bisected terrain with real 8-layer photographic PBR texture array + POM",
  )
  emitLine(sink, "  var prevT = max(0.08, beamT);")
  emitLine(sink, "  var marchT = prevT;")
  emitLine(sink, "  for (var s = 0u; s < 84u; s = s + 1u) {")
  emitLine(sink, "    let p = ro + rd * marchT;")
  emitLine(sink, "    let gap = p.y - evalEarthElevation(u, p.xz);")
  emitLine(sink, "    if (gap < 0.008 * max(1.0, marchT * 0.04)) {")
  emitLine(sink, "      var lo = prevT;")
  emitLine(sink, "      var hi = marchT;")
  emitLine(sink, "      for (var bi = 0u; bi < 5u; bi = bi + 1u) {")
  emitLine(sink, "        let mid = 0.5 * (lo + hi);")
  emitLine(sink, "        let mp = ro + rd * mid;")
  emitLine(
    sink,
    "        if (mp.y - evalEarthElevation(u, mp.xz) > 0.0) { lo = mid; } else { hi = mid; }",
  )
  emitLine(sink, "      }")
  emitLine(sink, "      bestT = 0.5 * (lo + hi);")
  emitLine(sink, "      let hp = ro + rd * bestT;")
  emitLine(sink, "      let n = evalEarthGroundNormal(u, hp.xz, max(0.05, bestT * 0.005));")
  emitLine(sink, "      let slope = 1.0 - n.y;")
  emitLine(sink, "      let tVec = normalize(vec3<f32>(1.0, -n.x / max(n.y, 0.2), 0.0));")
  emitLine(sink, "      let bVec = normalize(cross(n, tVec));")
  emitLine(
    sink,
    "      let vTs = vec3<f32>(dot(-rd, tVec), dot(-rd, bVec), max(dot(-rd, n), 0.1));",
  )
  emitLine(sink, "      let patchN = earthFbm2(hp.xz * 0.09 + vec2<f32>(1.7, 4.3));")
  emitLine(sink, "      let trailD = abs(hp.x - sin(hp.z * 0.07) * 4.0);")
  emitLine(
    sink,
    "      let wTrail = (1.0 - smoothstep(0.80, 1.95, trailD)) * (1.0 - smoothstep(0.18, 0.34, slope));",
  )
  emitLine(
    sink,
    "      let wGrass = smoothstep(0.46, 0.68, patchN) * (1.0 - smoothstep(0.20, 0.36, slope));",
  )
  emitLine(
    sink,
    "      let wMoss = smoothstep(0.12, 0.28, slope) * (1.0 - smoothstep(0.32, 0.48, slope)) * (1.0 - wGrass * 0.6);",
  )
  emitLine(sink, "      let wRock = smoothstep(0.28, 0.46, slope);")
  emitLine(sink, "      // Sample real 4K-video photographic PBR layers")
  emitLine(sink, "      let pLitter = samplePbrLayer(hp.xz * 0.65, 1, vTs, bestT);")
  emitLine(sink, "      var col = pLitter.albedo;")
  emitLine(sink, "      var nTs = pLitter.normalTs;")
  emitLine(sink, "      var ao = pLitter.ao;")
  emitLine(sink, "      var rough = pLitter.rough;")
  emitLine(sink, "      if (wGrass > 0.02) {")
  emitLine(sink, "        let pGrass = samplePbrLayer(hp.xz * 0.55, 5, vTs, bestT);")
  emitLine(sink, "        col = mix(col, pGrass.albedo * vec3<f32>(0.88, 0.92, 0.78), wGrass);")
  emitLine(sink, "        nTs = normalize(mix(nTs, pGrass.normalTs, wGrass));")
  emitLine(sink, "        ao = mix(ao, pGrass.ao, wGrass);")
  emitLine(sink, "        rough = mix(rough, pGrass.rough, wGrass);")
  emitLine(sink, "      }")
  emitLine(sink, "      if (wMoss > 0.02) {")
  emitLine(sink, "        let pMoss = samplePbrLayer(hp.xz * 0.62, 3, vTs, bestT);")
  emitLine(sink, "        col = mix(col, pMoss.albedo, wMoss);")
  emitLine(sink, "        nTs = normalize(mix(nTs, pMoss.normalTs, wMoss));")
  emitLine(sink, "        ao = mix(ao, pMoss.ao, wMoss);")
  emitLine(sink, "        rough = mix(rough, pMoss.rough, wMoss);")
  emitLine(sink, "      }")
  emitLine(sink, "      if (wRock > 0.02) {")
  emitLine(sink, "        let pRock = samplePbrLayer(hp.xz * 0.48, 4, vTs, bestT);")
  emitLine(sink, "        col = mix(col, pRock.albedo, wRock);")
  emitLine(sink, "        nTs = normalize(mix(nTs, pRock.normalTs, wRock));")
  emitLine(sink, "        ao = mix(ao, pRock.ao, wRock);")
  emitLine(sink, "        rough = mix(rough, pRock.rough, wRock);")
  emitLine(sink, "      }")
  emitLine(sink, "      if (wTrail > 0.02) {")
  emitLine(sink, "        let pTrail = samplePbrLayer(hp.xz * 0.52, 0, vTs, bestT);")
  emitLine(sink, "        col = mix(col, pTrail.albedo, wTrail);")
  emitLine(sink, "        nTs = normalize(mix(nTs, pTrail.normalTs, wTrail));")
  emitLine(sink, "        ao = mix(ao, pTrail.ao, wTrail);")
  emitLine(sink, "        rough = mix(rough, pTrail.rough, wTrail);")
  emitLine(sink, "      }")
  emitLine(
    sink,
    "      // Far-field densely forested oak woodland hillside canopy beyond 42 m (matching IMG_5424)",
  )
  emitLine(
    sink,
    "      let farW = smoothstep(38.0, 92.0, bestT) * smoothstep(u.hydrologyFlow.x + 1.0, u.hydrologyFlow.x + 5.5, hp.y);",
  )
  emitLine(sink, "      if (farW > 0.01) {")
  emitLine(sink, "        let grove = earthFbm2(hp.xz * 0.032 + vec2<f32>(3.1, 7.9));")
  emitLine(sink, "        let dome = earthNoise2(hp.xz * 0.18 + vec2<f32>(11.2, 5.4));")
  emitLine(
    sink,
    "        let oakCov = smoothstep(0.24, 0.54, grove) * smoothstep(0.22, 0.62, dome);",
  )
  emitLine(sink, "        let pCan = samplePbrLayer(hp.xz * 0.14, 7, vTs, bestT);")
  emitLine(
    sink,
    "        col = mix(col, pCan.albedo * vec3<f32>(0.68, 0.78, 0.58), oakCov * farW * 0.92);",
  )
  emitLine(sink, "        nTs = normalize(mix(nTs, pCan.normalTs, oakCov * farW * 0.75));")
  emitLine(sink, "        ao = mix(ao, mix(0.40, 0.92, pCan.ao), oakCov * farW);")
  emitLine(sink, "      }")
  emitLine(sink, "      let wetBand = 1.0 - smoothstep(0.0, 1.35, hp.y - u.hydrologyFlow.x);")
  emitLine(sink, "      col *= mix(1.0, 0.52, wetBand);")
  emitLine(sink, "      let nBlend = mix(0.85, 0.45, smoothstep(8.0, 65.0, bestT));")
  emitLine(
    sink,
    "      bestNorm = normalize(n * (1.0 - nBlend * 0.35) + (tVec * nTs.x + bVec * nTs.y + n * nTs.z) * nBlend);",
  )
  emitLine(sink, "      bestAlbedo = col;")
  emitLine(sink, "      bestRough = clamp(rough * mix(1.0, 0.32, wetBand), 0.12, 0.98);")
  emitLine(sink, "      bestAo = clamp(ao, 0.25, 1.0);")
  emitLine(sink, "      bestMat = 1u;")
  emitLine(sink, "      break;")
  emitLine(sink, "    }")
  emitLine(sink, "    prevT = marchT;")
  emitLine(sink, "    marchT += max(0.08, gap * 0.48 + marchT * 0.008);")
  emitLine(sink, "    if (marchT > 1800.0) { break; }")
  emitLine(sink, "  }")
  emitLine(sink, "  // 2. Exact analytical water plane intersection (zero shoreline gaps)")
  emitLine(
    sink,
    "  if ((u.hydrologyBasin.z > 0.5 || u.hydrologyFlow.y > 0.05) && abs(rd.y) > 1e-4) {",
  )
  emitLine(sink, "    let tW = (u.hydrologyFlow.x - ro.y) / rd.y;")
  emitLine(sink, "    if (tW > 0.05 && tW < bestT && tW < 1800.0) {")
  emitLine(sink, "      let wp = ro + rd * tW;")
  emitLine(sink, "      let bedY = evalEarthElevation(u, wp.xz);")
  emitLine(sink, "      if (bedY < u.hydrologyFlow.x) {")
  emitLine(sink, "        bestT = tW;")
  emitLine(sink, "        bestMat = min(u32(u.countsMeta.z), matCount - 1u);")
  emitLine(sink, "        let tm = u.cameraPosTime.w * u.motionParams.w;")
  emitLine(
    sink,
    "        let windPatch = smoothstep(0.32, 0.72, earthFbm2(wp.xz * 0.06 + vec2<f32>(tm * 0.08, 0.0)));",
  )
  emitLine(
    sink,
    "        let r1 = earthNoise2(wp.xz * vec2<f32>(3.2, 7.8) + vec2<f32>(tm, -tm * 0.4));",
  )
  emitLine(
    sink,
    "        let r2 = earthNoise2(wp.xz * vec2<f32>(9.5, 19.0) - vec2<f32>(tm * 0.7, tm * 1.1));",
  )
  emitLine(sink, "        let amp = mix(0.014, 0.052, windPatch);")
  emitLine(
    sink,
    "        bestNorm = normalize(vec3<f32>((r1 - 0.5) * amp + (r2 - 0.5) * amp * 0.5, 1.0, (r2 - 0.5) * amp * 1.4));",
  )
  emitLine(sink, "        let depthM = clamp(u.hydrologyFlow.x - bedY, 0.0, 6.0);")
  emitLine(sink, "        let wm = materials[bestMat];")
  emitLine(
    sink,
    "        bestAlbedo = mix(wm.baseAlbedoRoughMin.xyz * 1.25, wm.cavityAlbedoRoughMax.xyz, clamp(depthM * 0.35, 0.0, 1.0));",
  )
  emitLine(sink, "        bestRough = mix(0.035, 0.11, windPatch);")
  emitLine(sink, "        bestAo = 1.0;")
  emitLine(sink, "      }")
  emitLine(sink, "    }")
  emitLine(sink, "  }")
  emitLine(
    sink,
    "  // 3. 100% Real Hierarchical Tree64 Voxel Instances (ZERO analytical SDF blobs!)",
  )
  emitLine(sink, "  let instCount = min(u32(u.countsMeta.y), 128u);")
  emitLine(sink, "  for (var i = 0u; i < instCount; i = i + 1u) {")
  emitLine(sink, "    let inst = instances[i];")
  emitLine(sink, "    let toI = inst.posRadius.xyz - ro;")
  emitLine(sink, "    let maxRange = select(68.0, 26.0, inst.archetypeMaterialsSeed.x > 4.5);")
  emitLine(sink, "    if (dot(toI, toI) > maxRange * maxRange) { continue; }")
  emitLine(sink, "    let vHit = traceTree64Instance(ro, rd, inst, bestT);")
  emitLine(sink, "    if (vHit.hit && vHit.t < bestT) {")
  emitLine(sink, "      bestT = vHit.t;")
  emitLine(sink, "      bestNorm = vHit.normal;")
  emitLine(sink, "      bestAlbedo = vHit.albedo;")
  emitLine(sink, "      bestRough = vHit.rough;")
  emitLine(sink, "      bestAo = vHit.ao;")
  emitLine(sink, "      bestMat = min(u32(inst.archetypeMaterialsSeed.y), matCount - 1u);")
  emitLine(sink, "    }")
  emitLine(sink, "  }")
  emitLine(sink, "  let hitPos = ro + rd * bestT;")
  emitLine(sink, "  if (bestT > 1e19) {")
  emitLine(
    sink,
    "    textureStore(gbPosMatTex, vec2<i32>(gid.xy), vec4<f32>(0.0, 0.0, 0.0, -1.0));",
  )
  emitLine(sink, "    textureStore(gbNormRoughTex, vec2<i32>(gid.xy), vec4<f32>(rd, 1.0));")
  emitLine(
    sink,
    "    textureStore(gbAlbedoAoTex, vec2<i32>(gid.xy), vec4<f32>(0.0, 0.0, 0.0, 1.0));",
  )
  emitLine(sink, "  } else {")
  emitLine(
    sink,
    "    textureStore(gbPosMatTex, vec2<i32>(gid.xy), vec4<f32>(hitPos, f32(bestMat)));",
  )
  emitLine(
    sink,
    "    textureStore(gbNormRoughTex, vec2<i32>(gid.xy), vec4<f32>(bestNorm, bestRough));",
  )
  emitLine(
    sink,
    "    textureStore(gbAlbedoAoTex, vec2<i32>(gid.xy), vec4<f32>(bestAlbedo, bestAo));",
  )
  emitLine(sink, "  }")
  emitLine(sink, "}")
  return sink.chunks.join("")
}

function buildEarthLightingWgsl(): string {
  const sink: TextSink = makeTextSink()
  emitEarthSharedStructs(sink)
  emitLine(sink, "@group(0) @binding(0) var<uniform> u: EarthUniforms;")
  emitLine(sink, "@group(0) @binding(1) var<storage, read> materials: array<EarthMaterialGpu>;")
  emitLine(sink, "@group(0) @binding(2) var gbPosMatTex: texture_2d<f32>;")
  emitLine(sink, "@group(0) @binding(3) var gbNormRoughTex: texture_2d<f32>;")
  emitLine(sink, "@group(0) @binding(4) var gbAlbedoAoTex: texture_2d<f32>;")
  emitLine(sink, "@group(0) @binding(5) var litHdrTex: texture_storage_2d<rgba16float, write>;")
  emitLine(sink, "@group(0) @binding(6) var<storage, read> instances: array<EarthInstanceGpu>;")
  emitLine(sink, "@group(0) @binding(7) var<uniform> tree64Meta: Tree64MetaGpu;")
  emitLine(sink, "@group(0) @binding(8) var<storage, read> tree64Nodes: array<u32>;")
  emitLine(sink, "@group(0) @binding(9) var pbrAlbedoTex: texture_2d_array<f32>;")
  emitLine(sink, "@group(0) @binding(10) var pbrSampler: sampler;")
  emitLine(sink, "")
  emitLine(sink, "fn evalEarthSky(uIn: EarthUniforms, rd: vec3<f32>) -> vec3<f32> {")
  emitLine(sink, "  let upT = pow(clamp(rd.y, 0.0, 1.0), 0.50);")
  emitLine(sink, "  var sky = mix(uIn.horizonSkyMie.xyz, uIn.zenithSkyRayleigh.xyz, upT);")
  emitLine(sink, "  let sunDir = normalize(uIn.sunDirRadiance.xyz);")
  emitLine(sink, "  let sunDot = max(dot(rd, sunDir), 0.0);")
  emitLine(
    sink,
    "  sky += uIn.sunColorExposure.xyz * (pow(sunDot, 12.0) * 0.24 * uIn.horizonSkyMie.w + pow(sunDot, 280.0) * uIn.sunDirRadiance.w * 0.65);",
  )
  emitLine(sink, "  if (rd.y > 0.015 && uIn.cloudParams.x > 0.01) {")
  emitLine(
    sink,
    "    let cloudPlane = (uIn.cloudParams.y / max(rd.y, 0.055)) * rd.xz * 0.00042;",
  )
  emitLine(
    sink,
    "    let c1 = earthFbm2(cloudPlane + vec2<f32>(uIn.cameraPosTime.w * 0.004, 0.0));",
  )
  emitLine(
    sink,
    "    let c2 = earthFbm2(cloudPlane * 2.7 - vec2<f32>(0.0, uIn.cameraPosTime.w * 0.003));",
  )
  emitLine(sink, "    let cloudDens = c1 * 0.68 + c2 * 0.32;")
  emitLine(
    sink,
    "    let cloudMask = smoothstep(1.0 - uIn.cloudParams.x, 1.0 - uIn.cloudParams.x * 0.18, cloudDens);",
  )
  emitLine(sink, "    let silver = pow(sunDot, 3.0) * 0.35 + (1.0 - cloudDens) * 0.28;")
  emitLine(sink, "    let cloudShade = mix(0.56, 1.08, clamp(c2 * 0.65 + silver, 0.0, 1.0));")
  emitLine(
    sink,
    "    let cloudCol = mix(uIn.horizonSkyMie.xyz * 0.78, vec3<f32>(0.96, 0.97, 0.99), 0.58) * cloudShade;",
  )
  emitLine(
    sink,
    "    sky = mix(sky, cloudCol, cloudMask * smoothstep(0.015, 0.16, rd.y) * 0.94);",
  )
  emitLine(sink, "  }")
  emitLine(sink, "  return sky;")
  emitLine(sink, "}")
  emitLine(sink, "")
  emitLine(
    sink,
    "fn evalTerrainSoftShadow(uIn: EarthUniforms, p: vec3<f32>, sunDir: vec3<f32>) -> f32 {",
  )
  emitLine(sink, "  var sh = 1.0;")
  emitLine(sink, "  var t = 1.6;")
  emitLine(sink, "  for (var i = 0u; i < 9u; i = i + 1u) {")
  emitLine(sink, "    let sp = p + sunDir * t;")
  emitLine(sink, "    let h = evalEarthElevation(uIn, sp.xz);")
  emitLine(sink, "    let clearance = sp.y - h;")
  emitLine(sink, "    sh = min(sh, clamp(clearance * 3.2 / max(t, 1.0), 0.16, 1.0));")
  emitLine(sink, "    t *= 1.65;")
  emitLine(sink, "  }")
  emitLine(sink, "  return sh;")
  emitLine(sink, "}")
  emitLine(sink, "")
  emitLine(
    sink,
    "// Real dappled Tree64 canopy sun shadows + grounded trunk/rock contact AO puddles",
  )
  emitLine(
    sink,
    "fn evalInstanceShadowsAndContactAo(p: vec3<f32>, sunDir: vec3<f32>) -> vec2<f32> {",
  )
  emitLine(sink, "  let archCount = tree64Meta.counts.x;")
  emitLine(sink, "  if (archCount == 0u) { return vec2<f32>(1.0, 1.0); }")
  emitLine(sink, "  let instCount = min(u32(u.countsMeta.y), 64u);")
  emitLine(sink, "  var sunTrans = 1.0;")
  emitLine(sink, "  var contactAo = 1.0;")
  emitLine(sink, "  for (var i = 0u; i < instCount; i = i + 1u) {")
  emitLine(sink, "    let inst = instances[i];")
  emitLine(sink, "    let dxz = p.xz - inst.posRadius.xz;")
  emitLine(sink, "    let distSq = dot(dxz, dxz);")
  emitLine(sink, "    let crownR = max(inst.posRadius.w * 1.15, 1.2);")
  emitLine(sink, "    // Contact AO puddle directly under oak canopy / root base / rock")
  emitLine(sink, "    if (distSq < crownR * crownR) {")
  emitLine(sink, "      let d = sqrt(distSq);")
  emitLine(sink, "      let hGap = p.y - inst.posRadius.y;")
  emitLine(sink, "      if (hGap > -0.6 && hGap < 2.2) {")
  emitLine(sink, "        let underCanopy = 1.0 - smoothstep(0.15 * crownR, crownR, d);")
  emitLine(sink, "        contactAo = min(contactAo, mix(1.0, 0.42, underCanopy));")
  emitLine(sink, "      }")
  emitLine(sink, "    }")
  emitLine(sink, "    // Fast coarse Tree64 sun-ray transmittance check")
  emitLine(
    sink,
    "    let archIdx = min(u32(inst.archetypeMaterialsSeed.x + 0.5), archCount - 1u);",
  )
  emitLine(sink, "    if (archIdx > 4u || distSq > 480.0) { continue; }")
  emitLine(sink, "    let arch = tree64Meta.archetypes[archIdx];")
  emitLine(sink, "    let bMin = arch.bboxMinSpan.xyz;")
  emitLine(sink, "    let bMax = arch.bboxMaxTrunk.xyz;")
  emitLine(sink, "    let span = max(arch.bboxMinSpan.w, 0.01);")
  emitLine(sink, "    let bExt = max(bMax - bMin, vec3<f32>(0.05));")
  emitLine(
    sink,
    "    let scale = clamp(inst.heightYawLeanXZ.x / max(bExt.y, 0.25), 0.35, 2.2);",
  )
  emitLine(sink, "    let yaw = inst.heightYawLeanXZ.y;")
  emitLine(sink, "    let cy = cos(-yaw);")
  emitLine(sink, "    let sy = sin(-yaw);")
  emitLine(
    sink,
    "    let bAnchor = vec3<f32>((bMin.x + bMax.x) * 0.5, bMin.y, (bMin.z + bMax.z) * 0.5);",
  )
  emitLine(sink, "    let relP = (p + sunDir * 0.22) - inst.posRadius.xyz;")
  emitLine(
    sink,
    "    let roObj = vec3<f32>(relP.x * cy - relP.z * sy, relP.y, relP.x * sy + relP.z * cy) / scale + bAnchor;",
  )
  emitLine(
    sink,
    "    let rdObj = vec3<f32>(sunDir.x * cy - sunDir.z * sy, sunDir.y, sunDir.x * sy + sunDir.z * cy) / scale;",
  )
  emitLine(sink, "    let dim = arch.voxelDim;")
  emitLine(sink, "    let dimF = f32(dim);")
  emitLine(sink, "    let invSpanDim = dimF / span;")
  emitLine(sink, "    let roVox = (roObj - bMin) * invSpanDim;")
  emitLine(sink, "    let rdVox = rdObj * invSpanDim;")
  emitLine(sink, "    let vMax = min(vec3<f32>(dimF), bExt * invSpanDim + vec3<f32>(1.0));")
  emitLine(
    sink,
    "    let invRd = 1.0 / select(rdVox, vec3<f32>(1e-6), abs(rdVox) < vec3<f32>(1e-6));",
  )
  emitLine(sink, "    let t0 = (vec3<f32>(0.0) - roVox) * invRd;")
  emitLine(sink, "    let t1 = (vMax - roVox) * invRd;")
  emitLine(sink, "    let tNear = max(max(min(t0.x, t1.x), min(t0.y, t1.y)), min(t0.z, t1.z));")
  emitLine(sink, "    let tFar = min(min(max(t0.x, t1.x), max(t0.y, t1.y)), max(t0.z, t1.z));")
  emitLine(sink, "    if (tFar < max(0.05, tNear)) { continue; }")
  emitLine(sink, "    let depth = select(select(3u, 4u, dim == 256u), 5u, dim == 1024u);")
  emitLine(sink, "    let sampleDepth = max(2u, depth - 1u);")
  emitLine(sink, "    let tStart = max(0.05, tNear);")
  emitLine(sink, "    let stepT = (tFar - tStart) / 6.0;")
  emitLine(sink, "    for (var s = 0u; s < 6u; s = s + 1u) {")
  emitLine(sink, "      let sp = roVox + rdVox * (tStart + (f32(s) + 0.5) * stepT);")
  emitLine(
    sink,
    "      if (sp.x < 0.0 || sp.y < 0.0 || sp.z < 0.0 || sp.x >= dimF || sp.y >= dimF || sp.z >= dimF) { continue; }",
  )
  emitLine(sink, "      let gx = u32(sp.x);")
  emitLine(sink, "      let gy = u32(sp.y);")
  emitLine(sink, "      let gz = u32(sp.z);")
  emitLine(sink, "      var nodeIdx = arch.rootNode;")
  emitLine(sink, "      var occ = true;")
  emitLine(sink, "      for (var lv = 0u; lv < sampleDepth; lv = lv + 1u) {")
  emitLine(sink, "        let shift = (depth - 1u - lv) * 2u;")
  emitLine(
    sink,
    "        let bit = ((gx >> shift) & 3u) | (((gy >> shift) & 3u) << 2u) | (((gz >> shift) & 3u) << 4u);",
  )
  emitLine(sink, "        let w0 = tree64Nodes[nodeIdx * 3u];")
  emitLine(sink, "        let lo = tree64Nodes[nodeIdx * 3u + 1u];")
  emitLine(sink, "        let hi = tree64Nodes[nodeIdx * 3u + 2u];")
  emitLine(sink, "        if (!tree64HasBit(lo, hi, bit)) { occ = false; break; }")
  emitLine(sink, "        let rank = tree64PrefixPop(lo, hi, bit);")
  emitLine(sink, "        let ptr = w0 >> 2u;")
  emitLine(sink, "        if ((w0 & 1u) != 0u) { break; }")
  emitLine(sink, "        nodeIdx = ptr + rank;")
  emitLine(sink, "      }")
  emitLine(sink, "      if (occ) { sunTrans *= 0.56; }")
  emitLine(sink, "    }")
  emitLine(sink, "    if (sunTrans < 0.14) { break; }")
  emitLine(sink, "  }")
  emitLine(sink, "  return vec2<f32>(max(sunTrans, 0.12), contactAo);")
  emitLine(sink, "}")
  emitLine(sink, "")
  emitLine(
    sink,
    "// Trace reflected water ray against wooded coastal hills before falling back to sky (matching IMG_5424)",
  )
  emitLine(
    sink,
    "fn traceWaterReflection(uIn: EarthUniforms, ro: vec3<f32>, rd: vec3<f32>) -> vec3<f32> {",
  )
  emitLine(sink, "  let sky = evalEarthSky(uIn, vec3<f32>(rd.x, max(rd.y, 0.015), rd.z));")
  emitLine(sink, "  if (rd.y > 0.35) { return sky; }")
  emitLine(sink, "  var t = 4.0;")
  emitLine(sink, "  for (var i = 0u; i < 16u; i = i + 1u) {")
  emitLine(sink, "    let p = ro + rd * t;")
  emitLine(sink, "    let h = evalEarthElevation(uIn, p.xz);")
  emitLine(sink, "    if (p.y < h + 4.5) {")
  emitLine(
    sink,
    "      let canSrgb = textureSampleLevel(pbrAlbedoTex, pbrSampler, p.xz * 0.12, 7, 0.0).xyz;",
  )
  emitLine(
    sink,
    "      let hillCol = pow(max(canSrgb, vec3<f32>(0.01)), vec3<f32>(2.2)) * vec3<f32>(0.42, 0.52, 0.36);",
  )
  emitLine(sink, "      let fogT = 1.0 - exp(-t * uIn.groundBounceFog.w * 0.9);")
  emitLine(sink, "      return mix(hillCol, sky, clamp(fogT, 0.0, 0.72));")
  emitLine(sink, "    }")
  emitLine(sink, "    t *= 1.38;")
  emitLine(sink, "    if (t > 600.0) { break; }")
  emitLine(sink, "  }")
  emitLine(sink, "  return sky;")
  emitLine(sink, "}")
  emitLine(sink, "")
  emitLine(sink, "@compute @workgroup_size(8, 8, 1)")
  emitLine(sink, "fn mainEarthLighting(@builtin(global_invocation_id) gid: vec3<u32>) {")
  emitLine(sink, "  let dims = textureDimensions(litHdrTex);")
  emitLine(sink, "  if (gid.x >= dims.x || gid.y >= dims.y) { return; }")
  emitLine(sink, "  let coord = vec2<i32>(gid.xy);")
  emitLine(sink, "  let posMat = textureLoad(gbPosMatTex, coord, 0);")
  emitLine(sink, "  let normRough = textureLoad(gbNormRoughTex, coord, 0);")
  emitLine(sink, "  let albAo = textureLoad(gbAlbedoAoTex, coord, 0);")
  emitLine(sink, "  if (posMat.w < -0.5) {")
  emitLine(
    sink,
    "    textureStore(litHdrTex, coord, vec4<f32>(evalEarthSky(u, normalize(normRough.xyz)), 1.0));",
  )
  emitLine(sink, "    return;")
  emitLine(sink, "  }")
  emitLine(sink, "  let matCount = max(1u, u32(u.countsMeta.x));")
  emitLine(sink, "  let mat = materials[min(u32(posMat.w), matCount - 1u)];")
  emitLine(sink, "  let p = posMat.xyz;")
  emitLine(sink, "  let n = normalize(normRough.xyz);")
  emitLine(sink, "  let rough = clamp(normRough.w, 0.03, 0.99);")
  emitLine(sink, "  let v = normalize(u.cameraPosTime.xyz - p);")
  emitLine(sink, "  let l = normalize(u.sunDirRadiance.xyz);")
  emitLine(sink, "  let ndotl = max(dot(n, l), 0.0);")
  emitLine(sink, "  let ndotv = max(dot(n, v), 0.001);")
  emitLine(sink, "  let h = normalize(l + v);")
  emitLine(sink, "  let ndoth = max(dot(n, h), 0.0);")
  emitLine(sink, "  let vdoth = max(dot(v, h), 0.0);")
  emitLine(sink, "  let f0 = mat.responseF0SheenScale.y;")
  emitLine(sink, "  let fresnel = f0 + (1.0 - f0) * pow(1.0 - vdoth, 5.0);")
  emitLine(sink, "  let a2 = rough * rough * rough * rough;")
  emitLine(sink, "  let denom = ndoth * ndoth * (a2 - 1.0) + 1.0;")
  emitLine(sink, "  let specD = a2 / max(PI * denom * denom, 1e-4);")
  emitLine(sink, "  let isWater = abs(mat.responseF0SheenScale.x - 8.0) < 0.25;")
  emitLine(sink, "  var sh = evalTerrainSoftShadow(u, p + n * 0.08, l);")
  emitLine(sink, "  var totalAo = albAo.w;")
  emitLine(sink, "  if (!isWater) {")
  emitLine(sink, "    let instSh = evalInstanceShadowsAndContactAo(p, l);")
  emitLine(sink, "    sh *= instSh.x;")
  emitLine(sink, "    totalAo *= instSh.y;")
  emitLine(sink, "  }")
  emitLine(sink, "  let specScale = select(0.14, 0.035, rough > 0.68);")
  emitLine(
    sink,
    "  let direct = (albAo.xyz * INV_PI * (1.0 - fresnel) + vec3<f32>(specD * fresnel * specScale)) * ndotl * sh * u.sunColorExposure.xyz * u.sunDirRadiance.w;",
  )
  emitLine(
    sink,
    "  let backLight = pow(clamp(dot(-l, v), 0.0, 1.0), 4.0) * mat.subsurfaceTintTrans.w * 0.26 * totalAo * mat.subsurfaceTintTrans.xyz * u.sunColorExposure.xyz * (0.25 + 0.75 * sh);",
  )
  emitLine(
    sink,
    "  let skyIrrad = mix(u.groundBounceFog.xyz, u.horizonSkyMie.xyz * 0.72 + u.zenithSkyRayleigh.xyz * 0.28, n.y * 0.5 + 0.5);",
  )
  emitLine(sink, "  let sheen = pow(1.0 - ndotv, 4.0) * mat.responseF0SheenScale.z * skyIrrad;")
  emitLine(sink, "  var color = direct + backLight + (albAo.xyz * skyIrrad + sheen) * totalAo;")
  emitLine(sink, "  if (isWater) {")
  emitLine(sink, "    let reflDir = reflect(-v, n);")
  emitLine(sink, "    let waterF = 0.02 + 0.98 * pow(1.0 - ndotv, 5.0);")
  emitLine(
    sink,
    "    let reflCol = traceWaterReflection(u, p + vec3<f32>(0.0, 0.12, 0.0), reflDir);",
  )
  emitLine(sink, "    color = mix(color * 0.55, reflCol, clamp(waterF, 0.24, 0.94));")
  emitLine(sink, "  }")
  emitLine(sink, "  let dist = length(p - u.cameraPosTime.xyz);")
  emitLine(sink, "  let fogT = 1.0 - exp(-dist * u.groundBounceFog.w);")
  emitLine(sink, "  color = mix(color, evalEarthSky(u, -v), clamp(fogT, 0.0, 0.86));")
  emitLine(sink, "  textureStore(litHdrTex, coord, vec4<f32>(color, 1.0));")
  emitLine(sink, "}")
  return sink.chunks.join("")
}

function buildEarthTaaWgsl(): string {
  const sink: TextSink = makeTextSink()
  emitEarthSharedStructs(sink)
  emitLine(sink, "@group(0) @binding(0) var<uniform> u: EarthUniforms;")
  emitLine(sink, "@group(0) @binding(1) var currLitTex: texture_2d<f32>;")
  emitLine(sink, "@group(0) @binding(2) var prevHistoryTex: texture_2d<f32>;")
  emitLine(
    sink,
    "@group(0) @binding(3) var nextHistoryTex: texture_storage_2d<rgba16float, write>;",
  )
  emitLine(sink, "")
  emitLine(sink, "@compute @workgroup_size(8, 8, 1)")
  emitLine(sink, "fn mainEarthTaa(@builtin(global_invocation_id) gid: vec3<u32>) {")
  emitLine(sink, "  let dims = textureDimensions(nextHistoryTex);")
  emitLine(sink, "  if (gid.x >= dims.x || gid.y >= dims.y) { return; }")
  emitLine(sink, "  let coord = vec2<i32>(gid.xy);")
  emitLine(sink, "  let curr = textureLoad(currLitTex, coord, 0).xyz;")
  emitLine(sink, "  let prev = textureLoad(prevHistoryTex, coord, 0).xyz;")
  emitLine(sink, "  let alpha = select(0.18, 1.0, u.resolutionAccum.w < 1.5);")
  emitLine(
    sink,
    "  textureStore(nextHistoryTex, coord, vec4<f32>(mix(prev, curr, alpha), 1.0));",
  )
  emitLine(sink, "}")
  return sink.chunks.join("")
}

function buildEarthCompositeWgsl(): string {
  const sink: TextSink = makeTextSink()
  emitEarthSharedStructs(sink)
  emitLine(sink, "@group(0) @binding(0) var<uniform> u: EarthUniforms;")
  emitLine(sink, "@group(0) @binding(1) var historyTex: texture_2d<f32>;")
  emitLine(sink, "@group(0) @binding(2) var linSampler: sampler;")
  emitLine(sink, "")
  emitLine(sink, "fn agxToneMap(x: vec3<f32>) -> vec3<f32> {")
  emitLine(sink, "  let exposed = max(x * u.sunColorExposure.w, vec3<f32>(0.0));")
  emitLine(
    sink,
    "  let mapped = (exposed * (2.51 * exposed + 0.03)) / (exposed * (2.43 * exposed + 0.59) + 0.14);",
  )
  emitLine(
    sink,
    "  return pow(clamp(mapped, vec3<f32>(0.0), vec3<f32>(1.0)), vec3<f32>(1.0 / 2.2));",
  )
  emitLine(sink, "}")
  emitLine(sink, "")
  emitLine(sink, "@vertex")
  emitLine(
    sink,
    "fn vsEarthComposite(@builtin(vertex_index) vid: u32) -> @builtin(position) vec4<f32> {",
  )
  emitLine(sink, "  let x = f32((vid << 1u) & 2u) * 2.0 - 1.0;")
  emitLine(sink, "  let y = f32(vid & 2u) * 2.0 - 1.0;")
  emitLine(sink, "  return vec4<f32>(x, y, 0.0, 1.0);")
  emitLine(sink, "}")
  emitLine(sink, "")
  emitLine(sink, "@fragment")
  emitLine(
    sink,
    "fn mainEarthComposite(@builtin(position) fragPos: vec4<f32>) -> @location(0) vec4<f32> {",
  )
  emitLine(sink, "  let uv = fragPos.xy / max(u.resolutionAccum.xy, vec2<f32>(1.0));")
  emitLine(sink, "  let texel = 1.0 / vec2<f32>(textureDimensions(historyTex));")
  emitLine(sink, "  let center = textureSampleLevel(historyTex, linSampler, uv, 0.0).xyz;")
  emitLine(
    sink,
    "  let n = textureSampleLevel(historyTex, linSampler, uv + vec2<f32>(0.0, -texel.y), 0.0).xyz;",
  )
  emitLine(
    sink,
    "  let s = textureSampleLevel(historyTex, linSampler, uv + vec2<f32>(0.0, texel.y), 0.0).xyz;",
  )
  emitLine(
    sink,
    "  let e = textureSampleLevel(historyTex, linSampler, uv + vec2<f32>(texel.x, 0.0), 0.0).xyz;",
  )
  emitLine(
    sink,
    "  let w = textureSampleLevel(historyTex, linSampler, uv + vec2<f32>(-texel.x, 0.0), 0.0).xyz;",
  )
  emitLine(
    sink,
    "  let sharp = clamp(center + (center - (n + s + e + w) * 0.25) * 0.24, vec3<f32>(0.0), vec3<f32>(32.0));",
  )
  emitLine(sink, "  return vec4<f32>(agxToneMap(sharp), 1.0);")
  emitLine(sink, "}")
  return sink.chunks.join("")
}

export function hostLaunchEarthExplorer(
  title: string,
  beamWgsl: string,
  primaryGbufferWgsl: string,
  deferredLightingWgsl: string,
  denoiseTaaWgsl: string,
  compositeWgsl: string,
  biomeUniformFloats: number[],
  materialFloats: number[],
  instanceFloats: number[],
  cameraLabels: string[],
  cameraFloats: number[],
): boolean {
  return false
}

export type GpuUnaryOp =
  | { form: "neg" }
  | { form: "sin" }
  | { form: "cos" }
  | { form: "sqrt" }
  | { form: "exp" }
  | { form: "floor" }
  | { form: "abs" }
  | { form: "u32-to-f32" }
  | { form: "i32-to-f32" }
  | { form: "f32-to-u32" }
  | { form: "f32-to-i32" }
  | { form: "u32-to-i32" }
  | { form: "i32-to-u32" }
  | { form: "not-bool" }

const spirvMagicNumber: number = 119734787

const spirvVersion16: number = 67072

const spirvGeneratorCluesurf: number = 0

const spirvSchemaZero: number = 0

const opName: number = 5

const opExtInstImport: number = 11

const opExtInst: number = 12

const opMemoryModel: number = 14

const opEntryPoint: number = 15

const opExecutionMode: number = 16

const opCapability: number = 17

const opTypeVoid: number = 19

const opTypeBool: number = 20

const opTypeInt: number = 21

const opTypeFloat: number = 22

const opTypeVector: number = 23

const opTypeRuntimeArray: number = 29

const opTypeStruct: number = 30

const opTypePointer: number = 32

const opTypeFunction: number = 33

const opConstantTrue: number = 41

const opConstantFalse: number = 42

const opConstant: number = 43

const opFunction: number = 54

const opFunctionEnd: number = 56

const opVariable: number = 59

const opLoad: number = 61

const opStore: number = 62

const opAccessChain: number = 65

const opDecorate: number = 71

const opMemberDecorate: number = 72

const opCompositeConstruct: number = 80

const opCompositeExtract: number = 81

const opConvertFToU: number = 109

const opConvertFToS: number = 110

const opConvertSToF: number = 111

const opConvertUToF: number = 112

const opBitcast: number = 124

const opSNegate: number = 126

const opFNegate: number = 127

const opIAdd: number = 128

const opFAdd: number = 129

const opISub: number = 130

const opFSub: number = 131

const opIMul: number = 132

const opFMul: number = 133

const opUDiv: number = 134

const opSDiv: number = 135

const opFDiv: number = 136

const opUMod: number = 137

const opSRem: number = 138

const opLogicalOr: number = 166

const opLogicalAnd: number = 167

const opLogicalNot: number = 168

const opSelect: number = 169

const opIEqual: number = 170

const opINotEqual: number = 171

const opUGreaterThan: number = 172

const opSGreaterThan: number = 173

const opUGreaterThanEqual: number = 174

const opSGreaterThanEqual: number = 175

const opULessThan: number = 176

const opSLessThan: number = 177

const opULessThanEqual: number = 178

const opSLessThanEqual: number = 179

const opFOrdEqual: number = 180

const opFUnordNotEqual: number = 183

const opFOrdLessThan: number = 184

const opFOrdGreaterThan: number = 186

const opFOrdLessThanEqual: number = 188

const opFOrdGreaterThanEqual: number = 190

const opShiftRightLogical: number = 194

const opShiftRightArithmetic: number = 195

const opShiftLeftLogical: number = 196

const opBitwiseOr: number = 197

const opBitwiseAnd: number = 199

const opControlBarrier: number = 224

const opLoopMerge: number = 246

const opSelectionMerge: number = 247

const opLabel: number = 248

const opBranch: number = 249

const opBranchConditional: number = 250

const opReturn: number = 253

const capShader: number = 1

const addrModelLogical: number = 0

const memModelGlsl450: number = 1

const execModelGlCompute: number = 5

const execModeLocalSize: number = 17

const storageClassInput: number = 1

const storageClassFunction: number = 7

const storageClassStorageBuffer: number = 12

const decoBlock: number = 2

const decoBufferBlock: number = 3

const decoArrayStride: number = 6

const decoBuiltIn: number = 11

const decoNonWritable: number = 24

const decoBinding: number = 33

const decoDescriptorSet: number = 34

const decoOffset: number = 35

const builtinWorkgroupId: number = 26

const builtinLocalInvocationId: number = 27

const builtinGlobalInvocationId: number = 28

const scopeWorkgroup: number = 2

const memSemAcqRelWorkgroup: number = 264

const glslFAbs: number = 4

const glslSAbs: number = 5

const glslFloor: number = 8

const glslSin: number = 13

const glslCos: number = 14

const glslExp: number = 27

const glslSqrt: number = 31

const glslFMin: number = 37

const glslUMin: number = 38

const glslSMin: number = 39

const glslFMax: number = 40

const glslUMax: number = 41

const glslSMax: number = 42

const glslFClamp: number = 43

const glslUClamp: number = 44

const glslSClamp: number = 45

const glslFma: number = 50

export type VoxelSurfaceKind =
  | { form: "terrain" }
  | { form: "bark" }
  | { form: "needle" }
  | { form: "foliage" }
  | { form: "stone" }
  | { form: "water" }
  | { form: "wood" }
  | { form: "glass" }

export interface WoodlandCamera {
  label: string
  eyeX: number
  eyeY: number
  eyeZ: number
  targetX: number
  targetY: number
  targetZ: number
  fovDegrees: number
}

function makeCamera(
  biome: EarthBiomeDescriptor,
  label: string,
  ex: number,
  eyOffset: number,
  ez: number,
  tx: number,
  tyOffset: number,
  tz: number,
  fovDegrees: number,
): WoodlandCamera {
  const ey: number = evaluateEarthElevation(biome, ex, ez) + eyOffset
  const ty: number = evaluateEarthElevation(biome, tx, tz) + tyOffset
  return {
    label,
    eyeX: ex,
    eyeY: ey,
    eyeZ: ez,
    targetX: tx,
    targetY: ty,
    targetZ: tz,
    fovDegrees,
  }
}

function packBiomeUniforms(biome: EarthBiomeDescriptor, instanceCount: number): number[] {
  const values: number[] = ([] as number[])
  const atm: EarthAtmosphereState = biome.atmosphere
  const hydro: EarthHydrologyDescriptor = biome.hydrology
  const mot: EarthMotionSpectrum = biome.motion
  values.push(atm.sunDirection.x)
  values.push(atm.sunDirection.y)
  values.push(atm.sunDirection.z)
  values.push(atm.sunRadiance)
  values.push(atm.sunColor.x)
  values.push(atm.sunColor.y)
  values.push(atm.sunColor.z)
  values.push(atm.exposure)
  values.push(atm.zenithSkyColor.x)
  values.push(atm.zenithSkyColor.y)
  values.push(atm.zenithSkyColor.z)
  values.push(atm.rayleighStrength)
  values.push(atm.horizonSkyColor.x)
  values.push(atm.horizonSkyColor.y)
  values.push(atm.horizonSkyColor.z)
  values.push(atm.mieStrength)
  values.push(atm.groundBounceColor.x)
  values.push(atm.groundBounceColor.y)
  values.push(atm.groundBounceColor.z)
  values.push(atm.aerialFogDensity)
  values.push(biome.baseElevationMeters)
  values.push(biome.reliefAmplitudeMeters)
  values.push(biome.ridgeFrequency)
  values.push(fmath.toDecimal(earthLithologyCode(biome.lithology)))
  let basinRx: number = 0
  let basinRz: number = 0
  if (hydro.hasLakeBasin) {
    basinRx = hydro.basinRadiusX
    basinRz = hydro.basinRadiusZ
  }
  values.push(hydro.basinCenterX)
  values.push(hydro.basinCenterZ)
  values.push(basinRx)
  values.push(basinRz)
  let chanW: number = 0
  if (hydro.hasFlowingChannel) {
    chanW = hydro.channelWidthMeters
  }
  values.push(hydro.waterLevelMeters)
  values.push(chanW)
  values.push(hydro.channelDepthMeters)
  values.push(hydro.turbidity)
  values.push(atm.cloudCoverage)
  values.push(atm.cloudBaseMeters)
  values.push(atm.cloudTopMeters)
  values.push(0)
  values.push(mot.trunkSwayHz)
  values.push(mot.branchSwayHz)
  values.push(mot.leafFlutterHz)
  values.push(mot.waterRippleSpeedMps)
  values.push(fmath.toDecimal(biome.materials.length))
  values.push(fmath.toDecimal(instanceCount))
  values.push(8)
  values.push(0)
  return values
}

function packInstanceFloats(instances: EarthPlacedInstance[]): number[] {
  const values: number[] = ([] as number[])
  for (const item of instances) {
    values.push(item.x)
    values.push(item.y)
    values.push(item.z)
    values.push(item.radiusMeters)
    values.push(item.heightMeters)
    values.push(item.yawRadians)
    values.push(item.leanXRadians)
    values.push(item.leanZRadians)
    values.push(fmath.toDecimal(item.archetypeIndex))
    values.push(fmath.toDecimal(item.primaryMaterialCode))
    values.push(fmath.toDecimal(item.secondaryMaterialCode))
    values.push(item.seed)
  }
  return values
}

function buildWoodlandCameras(
  biome: EarthBiomeDescriptor,
  instances: EarthPlacedInstance[],
): WoodlandCamera[] {
  const cameras: WoodlandCamera[] = ([] as WoodlandCamera[])
  cameras.push(makeCamera(biome, "Woodland Ridge & Lake Vista", -8, 2.4, 24, 28, -4, -90, 56))
  let heroOakX: number = -4
  let heroOakZ: number = 6
  let heroRockX: number = 8
  let heroRockZ: number = 4
  let foundOak: boolean = false
  let foundRock: boolean = false
  for (const item of instances) {
    if (!foundOak && item.archetypeIndex === 0) {
      heroOakX = item.x
      heroOakZ = item.z
      foundOak = true
    }
    if (!foundRock && item.archetypeIndex === 4) {
      heroRockX = item.x
      heroRockZ = item.z
      foundRock = true
    }
  }
  cameras.push(makeCamera(
    biome,
    "Gnarled Oak Canopy Lookup",
    heroOakX + 2.8,
    1.6,
    heroOakZ + 3.2,
    heroOakX,
    8.5,
    heroOakZ,
    64,
  ))
  cameras.push(makeCamera(
    biome,
    "Oak Bark & Foliose Lichen",
    heroOakX + 2.1,
    1.4,
    heroOakZ + 2.4,
    heroOakX,
    1.8,
    heroOakZ,
    44,
  ))
  cameras.push(makeCamera(
    biome,
    "Oak Leaf Litter & Understory",
    -2.5,
    0.85,
    14,
    2,
    0.25,
    4,
    52,
  ))
  cameras.push(makeCamera(
    biome,
    "Fractured Shale Outcrop",
    heroRockX + 2.4,
    1.4,
    heroRockZ + 2.6,
    heroRockX,
    1,
    heroRockZ,
    50,
  ))
  cameras.push(makeCamera(biome, "Lakeshore Water & Hills", -6, 4.5, -36, 42, 0, -135, 56))
  return cameras
}

function remapArchetypeToPack(item: EarthPlacedInstance): EarthPlacedInstance {
  let packArch: number = item.archetypeIndex
  if (item.archetypeIndex === 0) {
    if (item.seed > 0.48) {
      packArch = 1
    }
  }
  if (item.archetypeIndex === 1) {
    packArch = 2
  }
  if (item.archetypeIndex === 2) {
    packArch = 6
  }
  if (item.archetypeIndex === 3) {
    packArch = 5
  }
  return {
    entityHash: item.entityHash,
    ruleIdentifier: item.ruleIdentifier,
    archetypeIndex: packArch,
    x: item.x,
    y: item.y,
    z: item.z,
    radiusMeters: item.radiusMeters,
    heightMeters: item.heightMeters,
    yawRadians: item.yawRadians,
    leanXRadians: item.leanXRadians,
    leanZRadians: item.leanZRadians,
    primaryMaterialCode: item.primaryMaterialCode,
    secondaryMaterialCode: item.secondaryMaterialCode,
    seed: item.seed,
  }
}

function prioritizeForegroundInstances(
  biome: EarthBiomeDescriptor,
  instances: EarthPlacedInstance[],
): EarthPlacedInstance[] {
  const ordered: EarthPlacedInstance[] = ([] as EarthPlacedInstance[])
  const logY: number = evaluateEarthElevation(biome, 1.6, 8.2) - 0.1
  ordered.push({
    entityHash: 90001,
    ruleIdentifier: "fallen-mossy-oak-log",
    archetypeIndex: 7,
    x: 1.6,
    y: logY,
    z: 8.2,
    radiusMeters: 2,
    heightMeters: 0.85,
    yawRadians: 0.42,
    leanXRadians: 0,
    leanZRadians: 0,
    primaryMaterialCode: 2,
    secondaryMaterialCode: 7,
    seed: 0.51,
  })
  const trunkY: number = evaluateEarthElevation(biome, -5.2, 11.4) - 0.16
  ordered.push({
    entityHash: 90002,
    ruleIdentifier: "scanned-oak-root-flare",
    archetypeIndex: 3,
    x: -5.2,
    y: trunkY,
    z: 11.4,
    radiusMeters: 0.9,
    heightMeters: 1.9,
    yawRadians: 1.1,
    leanXRadians: 0,
    leanZRadians: 0,
    primaryMaterialCode: 2,
    secondaryMaterialCode: 3,
    seed: 0.44,
  })
  let rockCount: number = 0
  for (const item of instances) {
    if (
      rockCount < 14
        && (
          item.archetypeIndex === 4
            && (item.x >= -42 && (item.x <= 42 && (item.z >= -42 && item.z <= 42)))
        )
    ) {
      ordered.push(remapArchetypeToPack(item))
      rockCount += 1
    }
  }
  let oakCount: number = 0
  for (const item of instances) {
    if (
      oakCount < 64
        && (
          item.archetypeIndex <= 1
            && (item.x >= -46 && (item.x <= 46 && (item.z >= -46 && item.z <= 46)))
        )
    ) {
      ordered.push(remapArchetypeToPack(item))
      oakCount += 1
    }
  }
  let shrubCount: number = 0
  for (const item of instances) {
    if (
      shrubCount < 48
        && (
          item.archetypeIndex >= 2
            && item.archetypeIndex <= 3
            && (item.x >= -30 && (item.x <= 30 && (item.z >= -24 && item.z <= 34)))
        )
    ) {
      ordered.push(remapArchetypeToPack(item))
      shrubCount += 1
    }
  }
  return ordered
}

export function main(): void {
  const biome: EarthBiomeDescriptor = makeOakWoodlandBiome()
  const emptyDeltas: EarthChunkDelta[] = ([] as EarthChunkDelta[])
  const rawInstances: EarthPlacedInstance[] = generateEarthRegionInstances(
    biome,
    -48,
    48,
    -48,
    48,
    emptyDeltas,
  )
  const instances: EarthPlacedInstance[] = prioritizeForegroundInstances(biome, rawInstances)
  const wgsl: EarthWgslBundle = {
    beam: buildEarthBeamWgsl(),
    primaryGbuffer: buildEarthGbufferWgsl(),
    deferredLighting: buildEarthLightingWgsl(),
    denoiseTaa: buildEarthTaaWgsl(),
    composite: buildEarthCompositeWgsl(),
  }
  const materialFloats: number[] = packEarthMaterialTable(biome.materials)
  const instanceFloats: number[] = packInstanceFloats(instances)
  const biomeFloats: number[] = packBiomeUniforms(biome, instances.length)
  const cameras: WoodlandCamera[] = buildWoodlandCameras(biome, instances)
  const camLabels: string[] = ([] as string[])
  const camFloats: number[] = ([] as number[])
  for (const cam of cameras) {
    camLabels.push(cam.label)
    camFloats.push(cam.eyeX)
    camFloats.push(cam.eyeY)
    camFloats.push(cam.eyeZ)
    camFloats.push(cam.targetX)
    camFloats.push(cam.targetY)
    camFloats.push(cam.targetZ)
    camFloats.push(cam.fovDegrees)
  }
  const live: boolean = hostLaunchEarthExplorer(
    biome.title,
    wgsl.beam,
    wgsl.primaryGbuffer,
    wgsl.deferredLighting,
    wgsl.denoiseTaa,
    wgsl.composite,
    biomeFloats,
    materialFloats,
    instanceFloats,
    camLabels,
    camFloats,
  )
  if (live) {
    log(
      `Oak Woodland Earth Voxel Explorer booted: ${instances.length} ecological instances, ${biome.materials.length} materials, ${cameras.length} views`
    )
    return
  }
  log(
    `Oak Woodland Earth Voxel Explorer ready (headless): ${instances.length} ecological instances, ${biome.materials.length} materials, ${cameras.length} views`
  )
}

export function boot(): void {
  main()
}

export interface FailureLink {
  thing: string
}
