// Typed PostgreSQL connection pool runtime over Node.js `pg` (`Pool`, loaded dynamically via `import("pg")`).
// Reached through `native/node/database/postgres.term`.
interface PgQueryResult {
  rows?: unknown[]
  rowCount?: number | null
}

interface PgClientLike {
  query: (sql: string, params: unknown[]) => Promise<PgQueryResult>
  release?: (destroy?: boolean) => void
}

interface PgPoolLike {
  query: (sql: string, params: unknown[]) => Promise<PgQueryResult>
  connect?: () => Promise<PgClientLike>
  end?: () => Promise<void>
  __termDisposed?: boolean
}

interface PgPoolCtor {
  new (options: { connectionString: string; max: number; idleTimeoutMillis: number }): PgPoolLike
}

interface PgModuleLike {
  Pool?: PgPoolCtor
  default?: { Pool?: PgPoolCtor }
}

interface PgPoolDock {
  connectionString: string
  max: number
  idleTimeoutMillis: number
  state: string
  generation: number
  pool: PgPoolLike | null
  openingPromise: Promise<PgPoolLike> | null
  closingPromise: Promise<void> | null
  activeQueries: number
  checkedOutClients: number
  drainWaiters: Array<() => void>
  client: PgClientLike | null
  released?: boolean
  loader: (() => Promise<PgModuleLike>) | null
  notifyDrain?: () => void
  waitForDrain?: () => Promise<void>
  disposePoolOnce?: (target: PgPoolLike | null) => Promise<void>
  ensure: () => Promise<PgPoolLike | PgClientLike>
  runQuery: (sql: string, params: unknown[]) => Promise<PgQueryResult>
  release?: (destroy: boolean) => void
  closePool: () => Promise<void>
}

const postgres = {
  takeError: (_dock: unknown): string => '',

  poolState: (dock: unknown): string => {
    const d = dock as Partial<PgPoolDock> | null | undefined
    return typeof d?.state === 'string' ? d.state : 'closed'
  },

  makePool: (url: string, limit: number, idle: number): PgPoolDock => {
    const dock: PgPoolDock = {
      connectionString: url,
      max: limit,
      idleTimeoutMillis: idle,
      state: 'unopened',
      generation: 0,
      pool: null,
      openingPromise: null,
      closingPromise: null,
      activeQueries: 0,
      checkedOutClients: 0,
      drainWaiters: [],
      client: null,
      loader: null,
      notifyDrain(): void {
        if (this.activeQueries === 0 && this.checkedOutClients === 0 && this.drainWaiters.length > 0) {
          const waiters = this.drainWaiters.splice(0, this.drainWaiters.length)
          for (const wake of waiters) {
            wake()
          }
        }
      },
      waitForDrain(): Promise<void> {
        if (this.activeQueries === 0 && this.checkedOutClients === 0) {
          return Promise.resolve()
        }
        return new Promise<void>(resolve => {
          this.drainWaiters.push(resolve)
        })
      },
      async disposePoolOnce(target: PgPoolLike | null): Promise<void> {
        if (target && typeof target.end === 'function' && !target.__termDisposed) {
          target.__termDisposed = true
          await target.end()
        }
      },
      async ensure(): Promise<PgPoolLike | PgClientLike> {
        if (this.client) {
          if (this.state === 'closed' || this.state === 'closing') {
            throw new Error('PostgreSQL client is closed')
          }
          return this.client
        }
        if (this.state === 'closing' || this.state === 'closed') {
          throw new Error('PostgreSQL pool is closed')
        }
        if (this.state === 'ready' && this.pool) {
          return this.pool
        }
        if (this.state === 'opening' && this.openingPromise) {
          return this.openingPromise
        }
        const myGeneration = this.generation
        this.state = 'opening'
        let opening: Promise<PgPoolLike> | null = null
        opening = (async (): Promise<PgPoolLike> => {
          let pgMod: PgModuleLike
          try {
            const modName = 'pg'
            pgMod = typeof this.loader === 'function'
              ? await this.loader()
              : (await import(modName)) as PgModuleLike
          } catch (loadError) {
            if (this.generation === myGeneration && this.state === 'opening') {
              this.state = 'unopened'
              this.openingPromise = null
            }
            if (typeof this.loader === 'function') {
              throw loadError
            }
            throw new Error("PostgreSQL on Node requires the 'pg' package (install with: pnpm add pg)")
          }
          if (this.generation !== myGeneration || this.state === 'closing' || this.state === 'closed') {
            if (this.openingPromise === opening) {
              this.openingPromise = null
            }
            throw new Error('PostgreSQL pool closed while opening')
          }
          const PoolCtor = pgMod?.Pool ?? pgMod?.default?.Pool
          if (typeof PoolCtor !== 'function') {
            if (this.generation === myGeneration && this.state === 'opening') {
              this.state = 'unopened'
              this.openingPromise = null
            }
            throw new Error("The 'pg' package did not expose Pool")
          }
          let created: PgPoolLike
          try {
            created = new PoolCtor({
              connectionString: this.connectionString,
              max: this.max,
              idleTimeoutMillis: this.idleTimeoutMillis,
            })
          } catch (ctorError) {
            if (this.generation === myGeneration && this.state === 'opening') {
              this.state = 'unopened'
              this.openingPromise = null
            }
            throw ctorError
          }
          if (this.generation !== myGeneration || this.state !== 'opening') {
            await this.disposePoolOnce!(created)
            if (this.openingPromise === opening) {
              this.openingPromise = null
            }
            throw new Error('PostgreSQL pool closed while opening')
          }
          this.pool = created
          this.state = 'ready'
          this.openingPromise = null
          return created
        })()
        this.openingPromise = opening
        return opening
      },
      async runQuery(sql: string, params: unknown[]): Promise<PgQueryResult> {
        const runner = await this.ensure()
        if (!this.client && (this.state === 'closing' || this.state === 'closed')) {
          throw new Error('PostgreSQL pool is closed')
        }
        this.activeQueries += 1
        try {
          return await runner.query(sql, params)
        } finally {
          this.activeQueries -= 1
          this.notifyDrain!()
        }
      },
      async closePool(): Promise<void> {
        if (this.state === 'closed') {
          return
        }
        if (this.state === 'closing' && this.closingPromise) {
          return this.closingPromise
        }
        this.generation += 1
        this.state = 'closing'
        const closing = (async (): Promise<void> => {
          const pendingOpen = this.openingPromise
          this.openingPromise = null
          if (pendingOpen) {
            try {
              const latePool = await pendingOpen
              if (latePool && latePool !== this.pool) {
                await this.disposePoolOnce!(latePool)
              }
            } catch {
              // Expected when close invalidated an in-flight opening generation.
            }
          }
          await this.waitForDrain!()
          const currentPool = this.pool
          this.pool = null
          if (currentPool) {
            await this.disposePoolOnce!(currentPool)
          }
          this.state = 'closed'
          this.closingPromise = null
        })()
        this.closingPromise = closing
        return closing
      },
    }
    return dock
  },

  queryAll: async (dock: unknown, sql: string, params: unknown[]): Promise<unknown[]> => {
    const res = await (dock as PgPoolDock).runQuery(sql, params)
    return Array.isArray(res?.rows) ? res.rows : []
  },

  queryFirst: async (dock: unknown, sql: string, params: unknown[]): Promise<unknown> => {
    const res = await (dock as PgPoolDock).runQuery(sql, params)
    return Array.isArray(res?.rows) && res.rows.length > 0 ? res.rows[0] : null
  },

  execute: async (dock: unknown, sql: string, params: unknown[]): Promise<number> => {
    const res = await (dock as PgPoolDock).runQuery(sql, params)
    return Number(res?.rowCount ?? 0)
  },

  checkoutClient: async (dock: unknown): Promise<PgPoolDock> => {
    const parentDock = dock as PgPoolDock
    const pool = (await parentDock.ensure()) as PgPoolLike
    if (parentDock.state === 'closing' || parentDock.state === 'closed') {
      throw new Error('PostgreSQL pool is closed')
    }
    parentDock.checkedOutClients += 1
    let client: PgClientLike
    try {
      client = typeof pool.connect === 'function' ? await pool.connect() : pool
    } catch (err) {
      parentDock.checkedOutClients -= 1
      parentDock.notifyDrain?.()
      throw err
    }
    const txDock: PgPoolDock = {
      connectionString: parentDock.connectionString,
      max: 1,
      idleTimeoutMillis: 0,
      state: 'ready',
      generation: parentDock.generation,
      pool: null,
      openingPromise: null,
      closingPromise: null,
      activeQueries: 0,
      checkedOutClients: 0,
      drainWaiters: [],
      client,
      released: false,
      loader: null,
      async ensure(): Promise<PgClientLike> {
        if (this.released || this.state === 'closed') {
          throw new Error('PostgreSQL transaction client is already released')
        }
        return client
      },
      async runQuery(sql: string, params: unknown[]): Promise<PgQueryResult> {
        const runner = await this.ensure()
        return await runner.query(sql, params)
      },
      release(destroy: boolean): void {
        if (this.released) {
          return
        }
        this.released = true
        this.state = 'closed'
        try {
          if (typeof client.release === 'function') {
            client.release(destroy)
          }
        } finally {
          parentDock.checkedOutClients -= 1
          parentDock.notifyDrain?.()
        }
      },
      async closePool(): Promise<void> {
        this.release?.(false)
      },
    }
    return txDock
  },

  releaseClient: (dock: unknown): void => {
    const d = dock as Partial<PgPoolDock> | null | undefined
    if (d && typeof d.release === 'function') {
      d.release(false)
    }
  },

  discardClient: (dock: unknown): void => {
    const d = dock as Partial<PgPoolDock> | null | undefined
    if (d && typeof d.release === 'function') {
      d.release(true)
    }
  },

  close: async (dock: unknown): Promise<void> => {
    const d = dock as Partial<PgPoolDock> | null | undefined
    if (d && typeof d.closePool === 'function') {
      await d.closePool()
    }
  },
}
