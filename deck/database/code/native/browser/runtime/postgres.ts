// PostgreSQL refusal shim for browser and worker targets where direct TCP sockets are unavailable.
// Reached through `native/browser/database/postgres.term`.
interface BrowserPgDock {
  state: string
  url?: string
  max?: number
  idle?: number
  __termPgError?: string
}

const postgres = {
  takeError: (dock: unknown): string => {
    const d = dock as BrowserPgDock | null | undefined
    if (d && typeof d.__termPgError === 'string' && d.__termPgError.length > 0) {
      const msg = d.__termPgError
      d.__termPgError = ''
      return msg
    }
    return ''
  },

  poolState: (_dock: unknown): string => 'closed',

  makePool: (url: string, limit: number, idle: number): BrowserPgDock => ({
    state: 'closed',
    url,
    max: limit,
    idle,
    __termPgError: 'browser-postgres-requires-http-proxy',
  }),

  queryAll: async (dock: unknown, _sql: string, _params: unknown[]): Promise<unknown[]> => {
    const d = dock as BrowserPgDock | null | undefined
    if (d && typeof d === 'object') {
      d.__termPgError = 'browser-postgres-requires-http-proxy'
    }
    return []
  },

  queryFirst: async (dock: unknown, _sql: string, _params: unknown[]): Promise<unknown> => {
    const d = dock as BrowserPgDock | null | undefined
    if (d && typeof d === 'object') {
      d.__termPgError = 'browser-postgres-requires-http-proxy'
    }
    return null
  },

  execute: async (dock: unknown, _sql: string, _params: unknown[]): Promise<number> => {
    const d = dock as BrowserPgDock | null | undefined
    if (d && typeof d === 'object') {
      d.__termPgError = 'browser-postgres-requires-http-proxy'
    }
    return 0
  },

  checkoutClient: async (_dock: unknown): Promise<BrowserPgDock> => ({
    state: 'closed',
    __termPgError: 'browser-postgres-requires-http-proxy',
  }),

  releaseClient: (dock: unknown): void => {
    const d = dock as BrowserPgDock | null | undefined
    if (d && typeof d === 'object') {
      d.state = 'closed'
    }
  },

  discardClient: (dock: unknown): void => {
    const d = dock as BrowserPgDock | null | undefined
    if (d && typeof d === 'object') {
      d.state = 'closed'
    }
  },

  close: async (dock: unknown): Promise<void> => {
    const d = dock as BrowserPgDock | null | undefined
    if (d && typeof d === 'object') {
      d.state = 'closed'
    }
  },
}
