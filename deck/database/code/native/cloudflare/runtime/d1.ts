// Cloudflare Workers D1 runtime helper shim for `native/cloudflare/d1.term`
// and `native/cloudflare/d1-client.term`.
// Prepended via `global:d1`.

type D1Prepared = {
  bind(...params: unknown[]): D1Prepared
  all(): Promise<{ results?: unknown[] }>
  first(): Promise<unknown>
  run(): Promise<{ meta?: { changes?: number; last_row_id?: number } }>
}

type D1Binding = {
  prepare(sql: string): D1Prepared
  batch(statements: unknown[]): Promise<unknown[]>
}

type D1Cell = {
  database: D1Binding | null
}

const d1 = {
  makeCell(): D1Cell {
    return { database: null }
  },

  setCell(cell: D1Cell, binding: D1Binding): void {
    cell.database = binding
  },

  hostField(row: unknown, name: string): unknown {
    return (row as Record<string, unknown> | null | undefined)?.[name]
  },

  isNull(value: unknown): boolean {
    return value == null
  },

  asText(value: unknown): string {
    return String(value)
  },

  isNumber(value: unknown): boolean {
    if (typeof value === 'number') return Number.isFinite(value)
    if (typeof value === 'bigint') return true
    if (typeof value === 'string') {
      return value.trim() !== '' && Number.isFinite(Number(value))
    }
    return false
  },

  asNumber(value: unknown): number {
    return Number(value)
  },

  isBoolean(value: unknown): boolean {
    return (
      typeof value === 'boolean' ||
      value === 1 ||
      value === 0 ||
      value === 'true' ||
      value === 'false' ||
      value === 't' ||
      value === 'f'
    )
  },

  asBoolean(value: unknown): boolean {
    return value === true || value === 1 || value === 'true' || value === 't'
  },

  async query(
    cell: D1Cell,
    sql: string,
    params: unknown[],
  ): Promise<unknown[]> {
    if (!cell.database) {
      throw new Error(
        'D1 database not connected; call connect(env.DB) first',
      )
    }
    const rewritten = sql.replace(/\$(\d+)/g, '?$1')
    const stmt =
      params.length > 0
        ? cell.database.prepare(rewritten).bind(...params)
        : cell.database.prepare(rewritten)
    const res = await stmt.all()
    return Array.isArray(res?.results) ? res.results : []
  },

  async run(
    cell: D1Cell,
    sql: string,
    params: unknown[],
  ): Promise<void> {
    if (!cell.database) {
      throw new Error(
        'D1 database not connected; call connect(env.DB) first',
      )
    }
    const rewritten = sql.replace(/\$(\d+)/g, '?$1')
    const stmt =
      params.length > 0
        ? cell.database.prepare(rewritten).bind(...params)
        : cell.database.prepare(rewritten)
    await stmt.run()
  },

  fromEnv(bindings: unknown, bindingName: string): unknown {
    if (!bindings || typeof bindings !== 'object') return null
    const candidate = (bindings as Record<string, unknown>)[bindingName] as
      | Partial<D1Binding>
      | null
      | undefined
    if (
      candidate &&
      typeof candidate.prepare === 'function' &&
      typeof candidate.batch === 'function'
    ) {
      return candidate
    }
    return null
  },

  async queryAll(
    dock: unknown,
    sql: string,
    params: unknown[],
  ): Promise<unknown[]> {
    const db = dock as D1Binding
    const stmt =
      params.length > 0 ? db.prepare(sql).bind(...params) : db.prepare(sql)
    const res = await stmt.all()
    return Array.isArray(res?.results) ? res.results : []
  },

  async queryOne(
    dock: unknown,
    sql: string,
    params: unknown[],
  ): Promise<unknown> {
    const db = dock as D1Binding
    const stmt =
      params.length > 0 ? db.prepare(sql).bind(...params) : db.prepare(sql)
    return await stmt.first()
  },

  async execute(
    dock: unknown,
    sql: string,
    params: unknown[],
  ): Promise<number[]> {
    const db = dock as D1Binding
    const stmt =
      params.length > 0 ? db.prepare(sql).bind(...params) : db.prepare(sql)
    const res = await stmt.run()
    return [
      Number(res?.meta?.changes ?? 0),
      Number(res?.meta?.last_row_id ?? 0),
    ]
  },

  prepare(dock: unknown, sql: string, params: unknown[]): unknown {
    const db = dock as D1Binding
    return params.length > 0 ? db.prepare(sql).bind(...params) : db.prepare(sql)
  },

  async batch(dock: unknown, prepared: unknown[]): Promise<unknown[][]> {
    const db = dock as D1Binding
    const res = await db.batch(prepared)
    return Array.isArray(res)
      ? res.map((entry: unknown) => {
          const results = (entry as { results?: unknown[] } | null)?.results
          return Array.isArray(results) ? results : []
        })
      : []
  },

  async batchDetailed(dock: unknown, prepared: unknown[]): Promise<unknown[]> {
    const db = dock as D1Binding
    const res = await db.batch(prepared)
    return Array.isArray(res) ? res : []
  },

  entryRows(entry: unknown): unknown[] {
    const results = (entry as { results?: unknown[] } | null)?.results
    return Array.isArray(results) ? results : []
  },

  entryChanges(entry: unknown): number {
    const meta = (entry as { meta?: { changes?: number } } | null)?.meta
    return Number(meta?.changes ?? 0)
  },

  entryLastRowId(entry: unknown): number {
    const meta = (entry as { meta?: { last_row_id?: number } } | null)?.meta
    return Number(meta?.last_row_id ?? 0)
  },
}
