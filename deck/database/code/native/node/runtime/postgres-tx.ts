// Node PostgreSQL connection and transaction runtime shim for `native/node/postgres.term`.
// Prepended via `bind postgres-tx, name 'global:postgres-tx'`.

type PostgresClient = {
  query(sql: string, params?: unknown[]): Promise<{ rows?: unknown[] }>
  release(): void
}

type PostgresPool = {
  query(sql: string, params?: unknown[]): Promise<{ rows?: unknown[] }>
  connect(): Promise<PostgresClient>
}

type PostgresPoolCtor = {
  new (config: Record<string, unknown>): PostgresPool
}

type PostgresDriverModule = {
  Pool: PostgresPoolCtor
}

type PostgresAsyncLocalStorage = {
  getStore(): PostgresClient | undefined
  run<T>(client: PostgresClient, fn: () => Promise<T>): Promise<T>
}

type PostgresCell = {
  pool: PostgresPool | null
  tx: PostgresAsyncLocalStorage
}

const postgresTx = {
  makeCell(): PostgresCell {
    const asyncHooks = process.getBuiltinModule('node:async_hooks') as {
      AsyncLocalStorage: new () => PostgresAsyncLocalStorage
    }
    return {
      pool: null,
      tx: new asyncHooks.AsyncLocalStorage(),
    }
  },

  connect(cell: PostgresCell, url: string): void {
    const nodeModule = process.getBuiltinModule('node:module') as {
      createRequire: (filename: string) => (id: string) => unknown
    }
    const base = typeof import.meta?.url === 'string'
      ? import.meta.url
      : `${process.cwd()}/package.json`
    const requireFn = nodeModule.createRequire(base)
    const driver = requireFn('pg') as PostgresDriverModule
    const config: Record<string, unknown> = url ? { connectionString: url } : {}
    cell.pool = new driver.Pool(config)
  },

  async query(
    cell: PostgresCell,
    sql: string,
    params: unknown[],
  ): Promise<unknown[]> {
    const runner = cell.tx.getStore() ?? cell.pool
    if (!runner) {
      throw new Error('PostgreSQL pool not connected; call connect(url) first')
    }
    const result = await runner.query(sql, params)
    return Array.isArray(result?.rows) ? result.rows : []
  },

  async run(
    cell: PostgresCell,
    sql: string,
    params: unknown[],
  ): Promise<void> {
    const runner = cell.tx.getStore() ?? cell.pool
    if (!runner) {
      throw new Error('PostgreSQL pool not connected; call connect(url) first')
    }
    await runner.query(sql, params)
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

  async withTransaction<T>(
    cell: PostgresCell,
    work: () => Promise<T>,
  ): Promise<T> {
    if (!cell.pool) {
      throw new Error('PostgreSQL pool not connected; call connect(url) first')
    }
    const client = await cell.pool.connect()
    try {
      return await cell.tx.run(client, async () => {
        await client.query('BEGIN')
        try {
          const out = await work()
          await client.query('COMMIT')
          return out
        } catch (err) {
          try {
            await client.query('ROLLBACK')
          } catch (rollbackError) {
            const primary =
              err instanceof Error ? err.message : String(err)
            const secondary =
              rollbackError instanceof Error
                ? rollbackError.message
                : String(rollbackError)
            throw new Error(
              `${primary} (rollback failed: ${secondary})`,
            )
          }
          throw err
        }
      })
    } finally {
      client.release()
    }
  },

  async withTransactionDecision<T>(
    cell: PostgresCell,
    work: () => Promise<T>,
    shouldCommit: (outcome: T) => boolean,
  ): Promise<T> {
    if (!cell.pool) {
      throw new Error('PostgreSQL pool not connected; call connect(url) first')
    }
    const client = await cell.pool.connect()
    try {
      return await cell.tx.run(client, async () => {
        await client.query('BEGIN')
        let outcome: T
        try {
          outcome = await work()
        } catch (err) {
          try {
            await client.query('ROLLBACK')
          } catch (rollbackError) {
            const primary =
              err instanceof Error ? err.message : String(err)
            const secondary =
              rollbackError instanceof Error
                ? rollbackError.message
                : String(rollbackError)
            throw new Error(
              `${primary} (rollback failed: ${secondary})`,
            )
          }
          throw err
        }
        if (shouldCommit(outcome)) {
          await client.query('COMMIT')
        } else {
          await client.query('ROLLBACK')
        }
        return outcome
      })
    } finally {
      client.release()
    }
  },
}
