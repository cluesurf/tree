// Cloudflare Workers D1 runtime helper shim for `native/cloudflare/d1.term`.
// Prepended via `bind d1-runtime, name 'global:d1'`.

type D1Prepared = {
  bind(...params: unknown[]): D1Prepared
  all(): Promise<{ results?: unknown[] }>
  run(): Promise<unknown>
}

type D1Binding = {
  prepare(sql: string): D1Prepared
}

type D1Cell = {
  database: D1Binding | null
}

const d1 = {
  setCell(cell: D1Cell, binding: D1Binding): void {
    cell.database = binding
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
}
