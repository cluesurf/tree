// SQLite driver over Node.js built-in `node:sqlite` (`DatabaseSync`, Node 22.5+, zero external dependencies).
// Reached through `native/node/database/sqlite.term`.
interface NodeSqliteStatement {
  run: (...params: unknown[]) => { changes?: number | bigint; lastInsertRowid?: number | bigint } | undefined
  all: (...params: unknown[]) => unknown[]
  get: (...params: unknown[]) => unknown
}

interface NodeSqliteDatabase {
  prepare: (sql: string) => NodeSqliteStatement
  close: () => void
}

interface NodeSqliteModule {
  DatabaseSync?: new (path: string) => NodeSqliteDatabase
}

const sqlite = {
  takeError: (_dock: unknown): string => '',

  open: (path: string): unknown => {
    const proc = process as unknown as { getBuiltinModule?: (name: string) => unknown }
    const mod = (typeof proc.getBuiltinModule === 'function'
      ? proc.getBuiltinModule('node:sqlite')
      : undefined) as NodeSqliteModule | undefined
    if (!mod || typeof mod.DatabaseSync !== 'function') {
      throw new Error('node:sqlite DatabaseSync requires Node 22.5+')
    }
    return new mod.DatabaseSync(path)
  },

  exec: (dock: unknown, sql: string, params: unknown[]): number[] => {
    const db = dock as NodeSqliteDatabase
    const info = db.prepare(sql).run(...params)
    return [Number(info?.changes ?? 0), Number(info?.lastInsertRowid ?? 0)]
  },

  queryAll: (dock: unknown, sql: string, params: unknown[]): unknown[] => {
    const db = dock as NodeSqliteDatabase
    return db.prepare(sql).all(...params)
  },

  queryOne: (dock: unknown, sql: string, params: unknown[]): unknown => {
    const db = dock as NodeSqliteDatabase
    return db.prepare(sql).get(...params)
  },

  close: (dock: unknown): void => {
    const db = dock as NodeSqliteDatabase
    db.close()
  },
}
