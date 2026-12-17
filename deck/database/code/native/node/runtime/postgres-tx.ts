// Node PostgreSQL transaction helper runtime shim for `native/node/postgres.term`.
// Prepended via `bind postgres-tx, name 'global:postgres-tx'`.

type PostgresCell = {
  pool: {
    connect(): Promise<{
      query(sql: string, params?: unknown[]): Promise<unknown>
      release(): void
    }>
  }
  tx: {
    run<T>(client: unknown, fn: () => Promise<T>): Promise<T>
  }
}

const postgresTx = {
  async withTransaction<T>(
    cell: PostgresCell,
    work: () => Promise<T>,
  ): Promise<T> {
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
