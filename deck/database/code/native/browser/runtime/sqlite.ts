// SQLite refusal shim for browser and worker targets where embedded filesystem SQLite is unavailable.
// Reached through `native/browser/database/sqlite.term`.
interface BrowserSqliteDock {
  __termSqliteError?: string
  path?: string
}

const sqlite = {
  takeError: (dock: unknown): string => {
    const d = dock as BrowserSqliteDock | null | undefined
    if (d && typeof d.__termSqliteError === 'string' && d.__termSqliteError.length > 0) {
      const msg = d.__termSqliteError
      d.__termSqliteError = ''
      return msg
    }
    return ''
  },

  open: (path: string): unknown => ({
    __termSqliteError: 'browser-sqlite-requires-opfs-worker',
    path,
  }),

  exec: (dock: unknown, _sql: string, _params: unknown[]): number[] => {
    const d = dock as BrowserSqliteDock | null | undefined
    if (d && typeof d === 'object') {
      d.__termSqliteError = 'browser-sqlite-requires-opfs-worker'
    }
    return [0, 0]
  },

  queryAll: (dock: unknown, _sql: string, _params: unknown[]): unknown[] => {
    const d = dock as BrowserSqliteDock | null | undefined
    if (d && typeof d === 'object') {
      d.__termSqliteError = 'browser-sqlite-requires-opfs-worker'
    }
    return []
  },

  queryOne: (dock: unknown, _sql: string, _params: unknown[]): unknown => {
    const d = dock as BrowserSqliteDock | null | undefined
    if (d && typeof d === 'object') {
      d.__termSqliteError = 'browser-sqlite-requires-opfs-worker'
    }
    return null
  },

  close: (dock: unknown): void => {
    const d = dock as BrowserSqliteDock | null | undefined
    if (d && typeof d === 'object') {
      d.__termSqliteError = 'browser-sqlite-requires-opfs-worker'
    }
  },
}
