// Runtime SQL parameter boxing, decoding, and row access for node.
// Reached only through `@tree/database/value`.
const databaseValue = {
  errorText: (problem: unknown): string => {
    if (problem && typeof problem === 'object') {
      const record = problem as {
        link?: { thing?: unknown }
        note?: unknown
        message?: unknown
      }
      if (typeof record.link?.thing === 'string' && record.link.thing !== '') {
        return record.link.thing
      }
      if (typeof record.note === 'string' && record.note !== '') {
        return record.note
      }
      if (typeof record.message === 'string' && record.message !== '') {
        return record.message
      }
    }
    return String(problem)
  },

  boxText: (value: string): unknown => value,

  boxNumber: (value: number): unknown => value,

  boxFloat: (value: number): unknown => value,

  boxBooleanInt: (value: boolean): unknown => (value ? 1 : 0),

  boxBooleanNative: (value: boolean): unknown => value,

  boxBytes: (value: Uint8Array): unknown => value,

  boxUuid: (value: string): unknown => value,

  boxJsonb: (value: string): unknown => value,

  boxTimestamp: (value: string): unknown => value,

  boxTextArray: (value: string[]): unknown => value,

  boxUuidArray: (value: string[]): unknown => value,

  boxNull: (): unknown => null,

  sqlKind: (value: unknown): string => {
    if (value === null || value === undefined) return 'null'
    if (typeof value === 'string') return 'text'
    if (typeof value === 'boolean') return 'boolean'
    if (typeof value === 'bigint') return 'number'
    if (typeof value === 'number') {
      return Number.isInteger(value) ? 'number' : 'float'
    }
    if (value instanceof Uint8Array || ArrayBuffer.isView(value)) {
      return 'bytes'
    }
    if (Array.isArray(value)) return 'text-array'
    return 'text'
  },

  sqlAsText: (value: unknown): string => {
    if (value instanceof Date) return value.toISOString()
    if (value !== null && typeof value === 'object') return JSON.stringify(value)
    return String(value)
  },

  sqlAsNumber: (value: unknown): number => Number(value),

  sqlAsFloat: (value: unknown): number => Number(value),

  sqlAsBoolean: (value: unknown): boolean => Boolean(value),

  sqlAsBytes: (value: unknown): Uint8Array =>
    value instanceof Uint8Array
      ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
      : new Uint8Array(),

  sqlAsTextList: (value: unknown): string[] =>
    Array.isArray(value) ? value.map((item) => String(item)) : [],

  rowKeys: (raw: unknown): string[] =>
    raw && typeof raw === 'object' ? Object.keys(raw as Record<string, unknown>) : [],

  rowGet: (raw: unknown, key: string): unknown =>
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>)[key] : null,

  isPresent: (value: unknown): boolean => value !== null && value !== undefined,
}
