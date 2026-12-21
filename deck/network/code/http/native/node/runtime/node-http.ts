// Node HTTP transport runtime shim over `node:http`, `node:zlib`, and Fetch API.
// Handles server binding, counted wire-byte body reading, Zstandard compression,
// upstream response streaming with timeout/cancellation, live chunked streaming
// with awaited `drain` backpressure (`flushHeaders`, `incoming.complete`), and
// managed graceful shutdown.
// Bound via `bind node-http, name 'global:node-http'`.

type NodeHttpBuiltinLoader = (moduleName: string) => unknown

type NodeHttpHeaderPair = {
  name: string
  value: string
}

type NodeHttpIncoming = AsyncIterable<Buffer> & {
  url?: string
  method?: string
  complete?: boolean
  headers?: Record<string, string | string[] | undefined>
  rawHeaders?: string[]
  socket?: { remoteAddress?: string }
  on?: (event: string, listener: (...args: unknown[]) => void) => void
}

type NodeHttpOutgoing = {
  req?: { method?: string }
  headersSent?: boolean
  writableEnded?: boolean
  writableFinished?: boolean
  writableLength?: number
  destroyed?: boolean
  writeHead: (status: number, headers: Record<string, string | string[]>) => void
  flushHeaders?: () => void
  flush?: () => void
  write: (chunk: string | Uint8Array) => boolean
  end: (body?: string | Uint8Array) => void
  on?: (event: string, listener: (...args: unknown[]) => void) => void
  once?: (event: string, listener: (...args: unknown[]) => void) => void
  off?: (event: string, listener: (...args: unknown[]) => void) => void
}

type NodeHttpServerHandle = {
  listen: (port: number, host?: string) => NodeHttpServerHandle
  address: () => string | { port?: number } | null
  close: () => void
  closeIdleConnections?: () => void
  closeAllConnections?: () => void
}

type NodeHttpModuleBuiltin = {
  createServer: (
    listener: (incoming: NodeHttpIncoming, outgoing: NodeHttpOutgoing) => void,
  ) => NodeHttpServerHandle
}

type NodeZlibBuiltin = {
  zstdCompressSync?: (plain: Uint8Array) => Buffer
  zstdDecompressSync?: (packed: Uint8Array, options: { maxOutputLength: number }) => Buffer
}

type NodeBodyReadResult = {
  tooLarge: boolean
  bytes: Uint8Array
}

type NodeStreamProducerRunner = (
  writeFn: (chunk: string) => void,
  writeAsyncFn: (chunk: string) => Promise<boolean>,
  flushFn: () => void,
  closeFn: () => void,
  onCloseFn: (handler: () => void) => void,
) => Promise<void> | void

type NodeManagedHandle = {
  server: NodeHttpServerHandle
  readonly port: number
  stopAccepting: () => void
  waitIdle: (deadlineMs: number) => Promise<boolean>
  forceClose: () => void
}

const nodeHttp = (() => {
  const getBuiltin = (name: string): unknown => {
    const loader = (process as unknown as { getBuiltinModule?: NodeHttpBuiltinLoader }).getBuiltinModule
    return typeof loader === 'function' ? loader(name) : undefined
  }

  const pushHeaderEntry = (
    record: Record<string, string | string[]>,
    name: string,
    value: string,
  ): void => {
    const lower = name.toLowerCase()
    const found = Object.keys(record).find((key) => key.toLowerCase() === lower)
    if (found !== undefined) {
      const previous = record[found]!
      record[found] = Array.isArray(previous) ? [...previous, value] : [previous, value]
    } else {
      record[name] = value
    }
  }

  return {
    listen: (
      run: (incoming: unknown, outgoing: unknown) => Promise<void> | void,
      port: number,
      host?: string,
    ): NodeHttpServerHandle => {
      const httpMod = getBuiltin('node:http') as NodeHttpModuleBuiltin
      const server = httpMod.createServer((incoming, outgoing) => {
        void run(incoming, outgoing)
      })
      return host && host.length > 0 ? server.listen(port, host) : server.listen(port)
    },

    incomingRemoteAddress: (incoming: unknown): string => {
      return String((incoming as NodeHttpIncoming).socket?.remoteAddress ?? '')
    },

    incomingRawUrl: (incoming: unknown): string => {
      return String((incoming as NodeHttpIncoming).url ?? '/')
    },

    isProduction: (): boolean => {
      return process.env.NODE_ENV === 'production'
    },

    incomingAddress: (incoming: unknown): URL => {
      const req = incoming as NodeHttpIncoming
      const path = req.url || '/'
      try {
        if (/^https?:\/\//.test(path)) {
          return new URL(path)
        }
        const rawHost = String(req.headers?.host || 'localhost')
        const safeHost = /[\r\n\0\s@\/\\]/.test(rawHost) ? 'localhost' : rawHost
        const safePath = path.startsWith('/') && !path.startsWith('//') ? path : '/'
        return new URL(safePath, `http://${safeHost}`)
      } catch {
        return new URL('http://localhost/')
      }
    },

    addressPath: (address: unknown): string => {
      return (address as URL).pathname
    },

    addressQuery: (address: unknown): Map<string, string> => {
      return new Map<string, string>((address as URL).searchParams)
    },

    addressQueryPairs: (address: unknown): NodeHttpHeaderPair[] => {
      return Array.from((address as URL).searchParams.entries(), ([name, value]) => ({
        name,
        value,
      }))
    },

    incomingMethod: (incoming: unknown): string => {
      return String((incoming as NodeHttpIncoming).method ?? 'GET')
    },

    incomingHeaders: (incoming: unknown): Map<string, string> => {
      const raw = (incoming as NodeHttpIncoming).rawHeaders ?? []
      const out = new Map<string, string>()
      for (let at = 0; at + 1 < raw.length; at += 2) {
        const name = raw[at]!
        if (name.startsWith(':')) {
          continue
        }
        const lower = name.toLowerCase()
        const value = raw[at + 1]!
        const existing = out.get(lower)
        if (existing !== undefined) {
          out.set(lower, lower === 'cookie' ? `${existing}; ${value}` : `${existing}, ${value}`)
        } else {
          out.set(lower, value)
        }
      }
      return out
    },

    readBodyBounded: async (incoming: unknown, limit: number): Promise<NodeBodyReadResult> => {
      const req = incoming as NodeHttpIncoming
      const rawLength = req.headers?.['content-length']
      const declared = typeof rawLength === 'string' ? Number(rawLength) : Number.NaN
      if (limit > 0 && Number.isFinite(declared) && declared > limit) {
        return { tooLarge: true, bytes: new Uint8Array(0) }
      }
      const parts: Buffer[] = []
      let total = 0
      for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        total += buf.byteLength
        if (limit > 0 && total > limit) {
          return { tooLarge: true, bytes: new Uint8Array(0) }
        }
        parts.push(buf)
      }
      const merged = Buffer.concat(parts, total)
      return {
        tooLarge: false,
        bytes: new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength),
      }
    },

    bodyTooLarge: (readResult: unknown): boolean => {
      return Boolean((readResult as NodeBodyReadResult).tooLarge)
    },

    bodyResultBytes: (readResult: unknown): Uint8Array => {
      return (readResult as NodeBodyReadResult).bytes
    },

    bytesText: (bytes: Uint8Array): string => {
      return new TextDecoder().decode(bytes)
    },

    bytesBase64: (bytes: Uint8Array): string => {
      return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
    },

    base64Bytes: (text: string): Uint8Array => {
      return Buffer.from(text, 'base64')
    },

    bytesLength: (bytes: unknown): number => {
      return (bytes as Uint8Array).byteLength
    },

    encodingWord: (value: string): string => {
      return value.toLowerCase().trim()
    },

    hasZstd: (): boolean => {
      const zlib = getBuiltin('node:zlib') as NodeZlibBuiltin | undefined
      return typeof zlib?.zstdCompressSync === 'function'
    },

    zstdUnpack: (bytes: Uint8Array, limit: number): Uint8Array | undefined => {
      try {
        const zlib = getBuiltin('node:zlib') as NodeZlibBuiltin | undefined
        if (typeof zlib?.zstdDecompressSync !== 'function') {
          return undefined
        }
        const out = zlib.zstdDecompressSync(bytes, { maxOutputLength: limit })
        return new Uint8Array(out.buffer, out.byteOffset, out.byteLength)
      } catch {
        return undefined
      }
    },

    asBytes: (value: unknown): Uint8Array => {
      return value as Uint8Array
    },

    zstdPack: (bytes: unknown): Uint8Array => {
      const zlib = getBuiltin('node:zlib') as NodeZlibBuiltin
      return zlib.zstdCompressSync!(bytes as Uint8Array)
    },

    settle: async <T>(answer: T | Promise<T>): Promise<T> => {
      return await Promise.resolve(answer)
    },

    isAbsent: (value: unknown): boolean => {
      return value == null
    },

    acceptsZstd: (accept: string): boolean => {
      return accept
        .toLowerCase()
        .split(',')
        .some((part) => {
          const trimmed = part.trim()
          return trimmed.split(';')[0] === 'zstd' && !/;\s*q=0(\.0*)?\s*$/.test(trimmed)
        })
    },

    writeUpstream: async (
      incoming: unknown,
      outgoing: unknown,
      targetUrl: string,
      method: string,
      timeoutMs: number,
      given: Map<string, string>,
      extra: NodeHttpHeaderPair[],
    ): Promise<number> => {
      const req = incoming as NodeHttpIncoming
      const res = outgoing as NodeHttpOutgoing
      const isHead = String(req?.method ?? '').toUpperCase() === 'HEAD'
      const controller = new AbortController()
      let timedOut = false
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              timedOut = true
              controller.abort()
            }, timeoutMs)
          : null
      const onClientClose = (): void => {
        if (!res.writableFinished) {
          controller.abort()
        }
      }
      res.on?.('close', onClientClose)
      try {
        const upstream = await fetch(targetUrl, {
          method: isHead ? 'HEAD' : method || 'GET',
          redirect: 'manual',
          signal: controller.signal,
        })
        const record: Record<string, string | string[]> = {}
        const safeHeaders = [
          'content-type',
          'etag',
          'cache-control',
          'last-modified',
          'vary',
          'content-disposition',
          'accept-ranges',
          'content-range',
          'expires',
        ]
        for (const headerName of safeHeaders) {
          const headerValue = upstream.headers.get(headerName)
          if (headerValue !== null) {
            record[headerName] = headerValue
          }
        }
        if (record['content-type'] === undefined) {
          record['content-type'] = 'application/octet-stream'
        }
        for (const [name, value] of given) {
          record[name] = value
        }
        for (const pair of extra) {
          pushHeaderEntry(record, pair.name, pair.value)
        }
        res.writeHead(upstream.status, record)
        if (isHead || !upstream.body) {
          try {
            await upstream.body?.cancel()
          } catch {
            // Ignore body cancel errors.
          }
          res.end()
          return upstream.status
        }
        const reader = upstream.body.getReader()
        try {
          while (!res.writableEnded && !res.destroyed) {
            const { done, value } = await reader.read()
            if (done) {
              break
            }
            if (value && value.byteLength > 0) {
              const ok = res.write(value)
              if (!ok) {
                await new Promise<void>((resolve) => {
                  const cleanup = (): void => {
                    res.off?.('drain', onEvent)
                    res.off?.('close', onEvent)
                    res.off?.('error', onEvent)
                  }
                  const onEvent = (): void => {
                    cleanup()
                    resolve()
                  }
                  res.on?.('drain', onEvent)
                  res.on?.('close', onEvent)
                  res.on?.('error', onEvent)
                })
              }
            }
          }
        } finally {
          try {
            reader.releaseLock()
          } catch {
            // Ignore reader release errors.
          }
        }
        if (!res.writableEnded) {
          res.end()
        }
        return upstream.status
      } catch {
        const status = timedOut ? 504 : 502
        const message = timedOut ? 'Gateway Timeout' : 'Bad Gateway'
        if (!res.headersSent) {
          res.writeHead(status, { 'content-type': 'text/plain; charset=UTF-8' })
        }
        if (!res.writableEnded) {
          res.end(message)
        }
        return status
      } finally {
        if (timer !== null) {
          clearTimeout(timer)
        }
        res.off?.('close', onClientClose)
      }
    },

    textBody: (text: string): string => text,

    noBody: (): null => null,

    headersOver: (
      first: Map<string, string>,
      second: Map<string, string>,
    ): Map<string, string> => {
      return new Map<string, string>([...first, ...second])
    },

    write: (
      outgoing: unknown,
      status: number,
      headers: Map<string, string>,
      extra: NodeHttpHeaderPair[],
      given: unknown,
    ): void => {
      const res = outgoing as NodeHttpOutgoing
      if (res.headersSent || res.writableEnded || res.destroyed) {
        return
      }
      const body =
        res.req?.method === 'HEAD' ? null : (given as string | Uint8Array | null)
      const record: Record<string, string | string[]> = {}
      for (const [name, value] of headers) {
        record[name] = value
      }
      for (const pair of extra) {
        pushHeaderEntry(record, pair.name, pair.value)
      }
      if (
        body !== null &&
        !Object.keys(record).some((name) => name.toLowerCase() === 'content-length')
      ) {
        record['content-length'] = String(
          typeof body === 'string' ? Buffer.byteLength(body) : body.byteLength,
        )
      }
      res.writeHead(status, record)
      if (body === null) {
        res.end()
      } else {
        res.end(body)
      }
    },

    writeStream: (
      incoming: unknown,
      outgoing: unknown,
      status: number,
      headers: Map<string, string>,
      extra: NodeHttpHeaderPair[],
      runProducer: NodeStreamProducerRunner,
      onComplete: () => void,
    ): void => {
      const req = incoming as NodeHttpIncoming
      const res = outgoing as NodeHttpOutgoing
      const record: Record<string, string | string[]> = {}
      for (const [name, value] of headers) {
        if (name.toLowerCase() !== 'content-length') {
          record[name] = value
        }
      }
      for (const pair of extra) {
        if (pair.name.toLowerCase() !== 'content-length') {
          pushHeaderEntry(record, pair.name, pair.value)
        }
      }
      const contentTypeKey = Object.keys(record).find(
        (key) => key.toLowerCase() === 'content-type',
      )
      const contentTypeValue = contentTypeKey
        ? String(record[contentTypeKey]).toLowerCase()
        : ''
      if (contentTypeValue.includes('text/event-stream')) {
        if (!Object.keys(record).some((key) => key.toLowerCase() === 'cache-control')) {
          record['Cache-Control'] = 'no-cache, no-transform'
        }
        if (!Object.keys(record).some((key) => key.toLowerCase() === 'connection')) {
          record['Connection'] = 'keep-alive'
        }
      }
      res.writeHead(status, record)
      if (typeof res.flushHeaders === 'function') {
        res.flushHeaders()
      }
      let completed = false
      const finishOnce = (): void => {
        if (completed) {
          return
        }
        completed = true
        try {
          onComplete()
        } catch {
          // Ignore completion hook errors.
        }
      }
      if (String(req?.method ?? '').toUpperCase() === 'HEAD') {
        res.end()
        finishOnce()
        return
      }
      let closed = false
      let notified = false
      let syncBufferedBytes = 0
      const maxSyncBufferedBytes = 262144
      const closeHandlers: Array<() => void> = []
      const drainWaiters: Array<(ok: boolean) => void> = []
      const wakeDrainWaiters = (ok: boolean): void => {
        for (const resolve of drainWaiters.splice(0)) {
          resolve(ok)
        }
      }
      const notifyClose = (): void => {
        if (notified) {
          return
        }
        notified = true
        closed = true
        wakeDrainWaiters(false)
        for (const handler of closeHandlers.splice(0)) {
          try {
            handler()
          } catch {
            // Ignore close handler errors.
          }
        }
      }
      req.on?.('aborted', notifyClose)
      req.on?.('close', () => {
        if (!req.complete) {
          notifyClose()
        }
      })
      res.on?.('drain', () => {
        syncBufferedBytes = 0
        wakeDrainWaiters(true)
      })
      res.on?.('finish', () => {
        finishOnce()
      })
      res.on?.('close', () => {
        if (!res.writableFinished) {
          notifyClose()
        }
        finishOnce()
      })
      res.on?.('error', () => {
        notifyClose()
        finishOnce()
      })
      const writeFn = (chunk: string): void => {
        if (closed || res.writableEnded) {
          return
        }
        const chunkBytes = Buffer.byteLength(chunk)
        const buffered =
          typeof res.writableLength === 'number' ? res.writableLength : syncBufferedBytes
        if (buffered + chunkBytes > maxSyncBufferedBytes) {
          notifyClose()
          if (!res.writableEnded) {
            try {
              res.end()
            } catch {
              // Ignore end errors after abort.
            }
          }
          return
        }
        try {
          const accepted = res.write(chunk)
          if (accepted === false) {
            syncBufferedBytes += chunkBytes
          } else {
            syncBufferedBytes = 0
          }
        } catch {
          notifyClose()
        }
      }
      const writeAsyncFn = async (chunk: string): Promise<boolean> => {
        if (closed || res.writableEnded) {
          return false
        }
        let accepted = false
        try {
          accepted = res.write(chunk) !== false
        } catch {
          notifyClose()
          return false
        }
        if (accepted) {
          return true
        }
        return await new Promise<boolean>((resolve) => {
          if (closed || res.writableEnded) {
            resolve(false)
            return
          }
          let settled = false
          const done = (ok: boolean): void => {
            if (settled) {
              return
            }
            settled = true
            res.off?.('drain', onDrain)
            res.off?.('close', onAbort)
            res.off?.('error', onAbort)
            resolve(ok)
          }
          const onDrain = (): void => done(true)
          const onAbort = (): void => done(false)
          drainWaiters.push(done)
          res.on?.('drain', onDrain)
          res.on?.('close', onAbort)
          res.on?.('error', onAbort)
        })
      }
      const flushFn = (): void => {
        if (!closed && !res.writableEnded) {
          if (typeof res.flush === 'function') {
            res.flush()
          } else if (typeof res.flushHeaders === 'function') {
            res.flushHeaders()
          }
        }
      }
      const closeFn = (): void => {
        closed = true
        notifyClose()
        if (!res.writableEnded) {
          try {
            res.end()
          } catch {
            // Ignore end errors.
          }
        }
        finishOnce()
      }
      const onCloseFn = (handler: () => void): void => {
        if (notified) {
          try {
            handler()
          } catch {
            // Ignore handler errors.
          }
        } else {
          closeHandlers.push(handler)
        }
      }
      Promise.resolve()
        .then(() => runProducer(writeFn, writeAsyncFn, flushFn, closeFn, onCloseFn))
        .catch(() => closeFn())
        .finally(() => {
          if (res.writableEnded || closed) {
            finishOnce()
          }
        })
    },

    listenManaged: (
      run: (incoming: unknown, outgoing: unknown) => Promise<void> | void,
      port: number,
      onBegin: () => void,
      onEnd: () => void,
      onReject: () => void,
      host?: string,
    ): NodeManagedHandle => {
      const httpMod = getBuiltin('node:http') as NodeHttpModuleBuiltin
      let draining = false
      let inFlight = 0
      const idleWaiters: Array<() => void> = []
      const wakeIdle = (): void => {
        if (inFlight === 0) {
          for (const resolve of idleWaiters.splice(0)) {
            resolve()
          }
        }
      }
      const server = httpMod.createServer((incoming, outgoing) => {
        if (draining) {
          onReject()
          outgoing.writeHead(503, {
            'content-type': 'text/plain; charset=utf-8',
            connection: 'close',
          })
          outgoing.end('Service Unavailable')
          return
        }
        inFlight += 1
        onBegin()
        let finished = false
        const completeOnce = (): void => {
          if (finished) {
            return
          }
          finished = true
          inFlight = Math.max(0, inFlight - 1)
          onEnd()
          wakeIdle()
        }
        outgoing.once?.('finish', completeOnce)
        outgoing.once?.('close', completeOnce)
        void Promise.resolve()
          .then(() => run(incoming, outgoing))
          .catch(() => undefined)
          .finally(() => {
            if (outgoing.writableEnded || outgoing.destroyed) {
              completeOnce()
            }
          })
      })
      if (host && host.length > 0) {
        server.listen(port, host)
      } else {
        server.listen(port)
      }
      const currentPort = (): number => {
        const address = server.address()
        return address !== null && typeof address === 'object' && typeof address.port === 'number'
          ? address.port
          : port
      }
      return {
        server,
        get port(): number {
          return currentPort()
        },
        stopAccepting: (): void => {
          draining = true
          try {
            server.close()
          } catch {
            // Ignore close errors.
          }
          if (typeof server.closeIdleConnections === 'function') {
            try {
              server.closeIdleConnections()
            } catch {
              // Ignore closeIdleConnections errors.
            }
          }
        },
        waitIdle: async (deadlineMs: number): Promise<boolean> => {
          if (inFlight === 0) {
            return true
          }
          const waitLimit = Math.max(0, deadlineMs)
          if (waitLimit === 0) {
            return inFlight === 0
          }
          return await new Promise<boolean>((resolve) => {
            let settled = false
            const timer = setTimeout(() => {
              if (!settled) {
                settled = true
                resolve(inFlight === 0)
              }
            }, waitLimit)
            const onIdle = (): void => {
              if (!settled) {
                settled = true
                clearTimeout(timer)
                resolve(true)
              }
            }
            idleWaiters.push(onIdle)
          })
        },
        forceClose: (): void => {
          draining = true
          if (typeof server.closeAllConnections === 'function') {
            try {
              server.closeAllConnections()
            } catch {
              // Ignore closeAllConnections errors.
            }
          }
          try {
            server.close()
          } catch {
            // Ignore close errors.
          }
        },
      }
    },

    managedServer: (managed: unknown): NodeHttpServerHandle => {
      return (managed as NodeManagedHandle).server
    },

    managedPort: (managed: unknown): number => {
      return (managed as NodeManagedHandle).port
    },

    managedStopAccepting: (managed: unknown): void => {
      ;(managed as NodeManagedHandle).stopAccepting()
    },

    managedWaitIdle: async (managed: unknown, deadlineMs: number): Promise<boolean> => {
      return await (managed as NodeManagedHandle).waitIdle(deadlineMs)
    },

    managedForceClose: (managed: unknown): void => {
      ;(managed as NodeManagedHandle).forceClose()
    },
  }
})()
