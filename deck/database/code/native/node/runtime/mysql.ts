// Node MySQL native runtime shim wrapping `mysql2/promise`.
// Prepended via `bind mysql, name 'global:mysql'`.

type MysqlExecuteResult = [unknown, unknown?]

type MysqlConnectionLike = {
  execute(sql: string, parameters: unknown[]): Promise<MysqlExecuteResult>
  beginTransaction(): Promise<void>
  commit(): Promise<void>
  rollback(): Promise<void>
  release(): void
}

type MysqlPoolLike = {
  execute(sql: string, parameters: unknown[]): Promise<MysqlExecuteResult>
  getConnection(): Promise<MysqlConnectionLike>
  end(): Promise<void>
}

type MysqlDriverModule = {
  createPool(options: {
    host: string
    port: number
    user: string
    password: string
    database?: string
    ssl?: { rejectUnauthorized: boolean }
    connectionLimit: number
    connectTimeout: number
    waitForConnections: boolean
  }): MysqlPoolLike
}

type MysqlState = {
  pool: MysqlPoolLike | null
  conn: MysqlConnectionLike | null
  error: string
  errorCode: string
  sqlState: string
  closed: boolean
}

type MysqlExecSummary = {
  affectedRows: number
  insertId: number
  warningCount: number
}

function mysqlErrorMessage(err: unknown): string {
  const e = err as { message?: unknown } | null | undefined
  return e?.message ? String(e.message) : String(err)
}

function mysqlErrorCode(err: unknown, fallback: string): string {
  const e = err as { code?: unknown } | null | undefined
  return e?.code ? String(e.code) : fallback
}

function mysqlSqlState(err: unknown, fallback: string): string {
  const e = err as { sqlState?: unknown } | null | undefined
  return e?.sqlState ? String(e.sqlState) : fallback
}

const mysql = {
  async connect(
    host: string,
    port: number,
    user: string,
    password: string,
    database: string,
    tls: boolean,
    maxConnections: number,
    connectTimeoutMilliseconds: number,
  ): Promise<MysqlState> {
    const state: MysqlState = {
      pool: null,
      conn: null,
      error: '',
      errorCode: '',
      sqlState: '',
      closed: false,
    }
    let driver: MysqlDriverModule | null = null
    try {
      const nodeModule = process.getBuiltinModule('node:module') as {
        createRequire: (filename: string) => (id: string) => unknown
      }
      const base =
        typeof import.meta?.url === 'string'
          ? import.meta.url
          : `${process.cwd()}/package.json`
      const requireFn = nodeModule.createRequire(base)
      driver = requireFn('mysql2/promise') as MysqlDriverModule
    } catch {
      state.error =
        'mysql2/promise is not installed; install mysql2 to connect to MySQL'
      state.errorCode = 'driver_unavailable'
      state.sqlState = '08001'
      return state
    }
    try {
      const pool = driver.createPool({
        host,
        port,
        user,
        password,
        database: database || undefined,
        ssl: tls ? { rejectUnauthorized: true } : undefined,
        connectionLimit: maxConnections,
        connectTimeout: connectTimeoutMilliseconds,
        waitForConnections: true,
      })
      const probe = await pool.getConnection()
      probe.release()
      state.pool = pool
    } catch (err: unknown) {
      state.error = mysqlErrorMessage(err)
      state.errorCode = mysqlErrorCode(err, 'connection_failed')
      state.sqlState = mysqlSqlState(err, '08S01')
    }
    return state
  },

  async close(handle: unknown): Promise<void> {
    const h = handle as MysqlState | null | undefined
    if (!h) return
    h.error = ''
    h.errorCode = ''
    h.sqlState = ''
    if (h.closed) return
    h.closed = true
    try {
      if (h.conn) {
        h.conn.release()
        h.conn = null
      }
      if (h.pool) {
        await h.pool.end()
        h.pool = null
      }
    } catch (err: unknown) {
      h.error = mysqlErrorMessage(err)
      h.errorCode = mysqlErrorCode(err, 'close_failed')
      h.sqlState = mysqlSqlState(err, '08006')
    }
  },

  async query(
    handle: unknown,
    sql: string,
    parameters: unknown[],
  ): Promise<unknown[]> {
    const h = handle as MysqlState | null | undefined
    if (!h) return []
    h.error = ''
    h.errorCode = ''
    h.sqlState = ''
    const runner = h.conn ?? h.pool
    if (!runner || h.closed) {
      h.error = 'MySQL pool is not connected'
      h.errorCode = 'not_connected'
      h.sqlState = '08003'
      return []
    }
    try {
      const [rows] = await runner.execute(sql, parameters)
      return Array.isArray(rows) ? rows : []
    } catch (err: unknown) {
      h.error = mysqlErrorMessage(err)
      h.errorCode = mysqlErrorCode(err, 'query_failed')
      h.sqlState = mysqlSqlState(err, 'HY000')
      return []
    }
  },

  async execute(
    handle: unknown,
    sql: string,
    parameters: unknown[],
  ): Promise<MysqlExecSummary> {
    const empty: MysqlExecSummary = {
      affectedRows: 0,
      insertId: 0,
      warningCount: 0,
    }
    const h = handle as MysqlState | null | undefined
    if (!h) return empty
    h.error = ''
    h.errorCode = ''
    h.sqlState = ''
    const runner = h.conn ?? h.pool
    if (!runner || h.closed) {
      h.error = 'MySQL pool is not connected'
      h.errorCode = 'not_connected'
      h.sqlState = '08003'
      return empty
    }
    try {
      const [header] = await runner.execute(sql, parameters)
      const hdr = header as
        | {
            affectedRows?: unknown
            insertId?: unknown
            warningStatus?: unknown
            warningCount?: unknown
          }
        | null
        | undefined
      return {
        affectedRows: Number(hdr?.affectedRows ?? 0),
        insertId: Number(hdr?.insertId ?? 0),
        warningCount: Number(hdr?.warningStatus ?? hdr?.warningCount ?? 0),
      }
    } catch (err: unknown) {
      h.error = mysqlErrorMessage(err)
      h.errorCode = mysqlErrorCode(err, 'execute_failed')
      h.sqlState = mysqlSqlState(err, 'HY000')
      return empty
    }
  },

  resultAffected(raw: unknown): number {
    return Number((raw as Partial<MysqlExecSummary> | null)?.affectedRows ?? 0)
  },

  resultInsertId(raw: unknown): number {
    return Number((raw as Partial<MysqlExecSummary> | null)?.insertId ?? 0)
  },

  resultWarnings(raw: unknown): number {
    return Number((raw as Partial<MysqlExecSummary> | null)?.warningCount ?? 0)
  },

  async checkout(handle: unknown): Promise<MysqlState> {
    const h = handle as MysqlState | null | undefined
    const tx: MysqlState = {
      pool: h?.pool ?? null,
      conn: null,
      error: '',
      errorCode: '',
      sqlState: '',
      closed: false,
    }
    if (!h?.pool || h.closed) {
      tx.error = 'MySQL pool is not connected'
      tx.errorCode = 'not_connected'
      tx.sqlState = '08003'
      return tx
    }
    try {
      tx.conn = await h.pool.getConnection()
    } catch (err: unknown) {
      tx.error = mysqlErrorMessage(err)
      tx.errorCode = mysqlErrorCode(err, 'checkout_failed')
      tx.sqlState = mysqlSqlState(err, '08001')
    }
    return tx
  },

  async release(handle: unknown): Promise<void> {
    const h = handle as MysqlState | null | undefined
    if (!h) return
    if (h.conn) {
      try {
        h.conn.release()
      } catch {
        // ignore release error
      }
      h.conn = null
    }
    h.closed = true
  },

  async begin(handle: unknown): Promise<void> {
    const h = handle as MysqlState | null | undefined
    if (!h) return
    h.error = ''
    h.errorCode = ''
    h.sqlState = ''
    if (!h.conn) {
      h.error = 'MySQL transaction has no checked-out connection'
      h.errorCode = 'not_connected'
      h.sqlState = '08003'
      return
    }
    try {
      await h.conn.beginTransaction()
    } catch (err: unknown) {
      h.error = mysqlErrorMessage(err)
      h.errorCode = mysqlErrorCode(err, 'transaction_begin_failed')
      h.sqlState = mysqlSqlState(err, '25000')
    }
  },

  async commit(handle: unknown): Promise<void> {
    const h = handle as MysqlState | null | undefined
    if (!h) return
    h.error = ''
    h.errorCode = ''
    h.sqlState = ''
    if (!h.conn) {
      h.error = 'MySQL transaction has no checked-out connection'
      h.errorCode = 'not_connected'
      h.sqlState = '08003'
      return
    }
    try {
      await h.conn.commit()
    } catch (err: unknown) {
      h.error = mysqlErrorMessage(err)
      h.errorCode = mysqlErrorCode(err, 'transaction_commit_failed')
      h.sqlState = mysqlSqlState(err, '25000')
    }
  },

  async rollback(handle: unknown): Promise<void> {
    const h = handle as MysqlState | null | undefined
    if (!h) return
    h.error = ''
    h.errorCode = ''
    h.sqlState = ''
    if (!h.conn) return
    try {
      await h.conn.rollback()
    } catch (err: unknown) {
      h.error = mysqlErrorMessage(err)
      h.errorCode = mysqlErrorCode(err, 'transaction_rollback_failed')
      h.sqlState = mysqlSqlState(err, '25000')
    }
  },

  takeError(handle: unknown): string {
    const h = handle as MysqlState | null | undefined
    const msg = h?.error ? String(h.error) : ''
    if (h) h.error = ''
    return msg
  },

  takeErrorCode(handle: unknown): string {
    const h = handle as MysqlState | null | undefined
    const code = h?.errorCode ? String(h.errorCode) : ''
    if (h) h.errorCode = ''
    return code
  },

  takeSqlState(handle: unknown): string {
    const h = handle as MysqlState | null | undefined
    const st = h?.sqlState ? String(h.sqlState) : ''
    if (h) h.sqlState = ''
    return st
  },

  hasField(row: unknown, name: string): boolean {
    if (row == null || typeof row !== 'object') return false
    const record = row as Record<string, unknown>
    return Object.prototype.hasOwnProperty.call(record, name) && record[name] != null
  },

  field(row: unknown, name: string): string {
    const v = (row as Record<string, unknown> | null | undefined)?.[name]
    return v == null ? '' : String(v)
  },

  isNumber(row: unknown, name: string): boolean {
    const v = (row as Record<string, unknown> | null | undefined)?.[name]
    if (v == null) return false
    if (typeof v === 'number') return Number.isFinite(v)
    if (typeof v === 'bigint') return true
    if (typeof v === 'string') {
      return v.trim() !== '' && Number.isFinite(Number(v))
    }
    return false
  },

  toNumber(row: unknown, name: string): number {
    return Number((row as Record<string, unknown> | null | undefined)?.[name])
  },

  isBoolean(row: unknown, name: string): boolean {
    const v = (row as Record<string, unknown> | null | undefined)?.[name]
    if (v == null) return false
    if (typeof v === 'boolean' || v === 1 || v === 0) return true
    if (typeof v === 'string') {
      const s = v.trim().toLowerCase()
      return (
        s === 'true' ||
        s === 'false' ||
        s === 't' ||
        s === 'f' ||
        s === '1' ||
        s === '0'
      )
    }
    return false
  },

  toBoolean(row: unknown, name: string): boolean {
    const v = (row as Record<string, unknown> | null | undefined)?.[name]
    if (v === true || v === 1) return true
    if (typeof v === 'string') {
      const s = v.trim().toLowerCase()
      return s === 'true' || s === 't' || s === '1'
    }
    return false
  },

  makeRow(
    keys: string[],
    values: string[],
    present: boolean[],
  ): Record<string, string | null> {
    const out: Record<string, string | null> = {}
    for (let i = 0; i < keys.length; i++) {
      out[keys[i]!] = present[i] ? (values[i] ?? null) : null
    }
    return out
  },
}
