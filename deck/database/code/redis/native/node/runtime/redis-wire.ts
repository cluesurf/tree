// Node TCP/TLS RESP2 wire helper for `redis/native/node/wire.term`.
// Prepended via `bind redis-wire, name 'global:redis-wire'`.

interface RedisPooledSocket {
  key: string
  socket: import('node:net').Socket
  connected: boolean
  broken: boolean
  idleTimer: ReturnType<typeof setTimeout> | null
}

const redisWirePool = new Map<string, RedisPooledSocket[]>()
const REDIS_POOL_MAX_PER_KEY = 8
const REDIS_POOL_IDLE_MS = 30_000

function acquireRedisSocket(
  host: string,
  port: number,
  useTls: boolean,
  db = 0,
): RedisPooledSocket {
  const key = `${useTls ? 'tls' : 'tcp'}://${host}:${port}/${db}`
  const bucket = redisWirePool.get(key)
  while (bucket && bucket.length > 0) {
    const entry = bucket.pop()!
    if (entry.idleTimer !== null) {
      clearTimeout(entry.idleTimer)
      entry.idleTimer = null
    }
    if (!entry.broken && !entry.socket.destroyed && entry.socket.writable) {
      entry.socket.ref()
      return entry
    }
    if (!entry.socket.destroyed) {
      entry.socket.destroy()
    }
  }
  const netMod = process.getBuiltinModule(
    'node:net',
  ) as typeof import('node:net')
  const tlsMod = process.getBuiltinModule(
    'node:tls',
  ) as typeof import('node:tls')
  const socket = useTls
    ? tlsMod.connect({ host, port, servername: host })
    : netMod.createConnection({ host, port })
  socket.setNoDelay(true)
  const entry: RedisPooledSocket = {
    key,
    socket,
    connected: false,
    broken: false,
    idleTimer: null,
  }
  const markBroken = () => {
    entry.broken = true
  }
  socket.once('close', markBroken)
  return entry
}

function releaseRedisSocket(entry: RedisPooledSocket): void {
  if (entry.broken || entry.socket.destroyed || !entry.socket.writable) {
    if (!entry.socket.destroyed) {
      entry.socket.destroy()
    }
    return
  }
  entry.socket.setTimeout(0)
  let bucket = redisWirePool.get(entry.key)
  if (!bucket) {
    bucket = []
    redisWirePool.set(entry.key, bucket)
  }
  if (bucket.length >= REDIS_POOL_MAX_PER_KEY) {
    entry.socket.destroy()
    return
  }
  entry.socket.unref()
  const onIdleError = () => {
    entry.broken = true
    if (!entry.socket.destroyed) {
      entry.socket.destroy()
    }
  }
  entry.socket.once('error', onIdleError)
  entry.idleTimer = setTimeout(() => {
    entry.idleTimer = null
    const list = redisWirePool.get(entry.key)
    if (list) {
      const idx = list.indexOf(entry)
      if (idx >= 0) list.splice(idx, 1)
      if (list.length === 0) redisWirePool.delete(entry.key)
    }
    entry.broken = true
    if (!entry.socket.destroyed) {
      entry.socket.destroy()
    }
  }, REDIS_POOL_IDLE_MS)
  if (typeof entry.idleTimer.unref === 'function') {
    entry.idleTimer.unref()
  }
  bucket.push(entry)
}

function findCrlfInChunks(
  chunks: Buffer[],
  searchFromByte: number,
  prevEndedWithCr: boolean,
): { offset: number; endedWithCr: boolean } {
  const lastChunk = chunks[chunks.length - 1]!
  const baseOffset = searchFromByte
  if (prevEndedWithCr && lastChunk.length > 0 && lastChunk[0] === 0x0a) {
    return { offset: baseOffset - 1, endedWithCr: false }
  }
  for (let i = 0; i < lastChunk.length - 1; i++) {
    if (lastChunk[i] === 0x0d && lastChunk[i + 1] === 0x0a) {
      return { offset: baseOffset + i, endedWithCr: false }
    }
  }
  const endedWithCr =
    lastChunk.length > 0 && lastChunk[lastChunk.length - 1] === 0x0d
  return { offset: -1, endedWithCr }
}

function sendOnPooledSocket(
  entry: RedisPooledSocket,
  wirePayload: string,
  timeoutMs: number,
): Promise<{ ok: boolean; reply?: string; retryable?: boolean }> {
  const fail = (error: string) => JSON.stringify({ ok: false, error })
  const socket = entry.socket
  const wasReused = entry.connected
  return new Promise((resolve) => {
    let settled = false
    let receivedAnyBytes = false
    const chunks: Buffer[] = []
    let totalBytes = 0
    let headerEnd = -1
    let endedWithCr = false
    let prefixByte = 0
    let headerLine = ''
    let bulkLength = -2

    const cleanup = () => {
      socket.removeListener('connect', onConnect)
      socket.removeListener('data', onData)
      socket.removeListener('timeout', onTimeout)
      socket.removeListener('error', onError)
      socket.removeListener('end', onEnd)
      socket.removeListener('close', onClose)
    }

    const finishOk = (reply: string) => {
      if (settled) return
      settled = true
      cleanup()
      releaseRedisSocket(entry)
      resolve({ ok: true, reply })
    }

    const finishFail = (error: string, allowRetry: boolean) => {
      if (settled) return
      settled = true
      cleanup()
      entry.broken = true
      if (!socket.destroyed) {
        socket.destroy()
      }
      resolve({ ok: false, reply: fail(error), retryable: allowRetry })
    }

    const assembleBuffer = (): Buffer =>
      chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks, totalBytes)

    const tryCompleteFrame = (): string | null => {
      if (headerEnd < 0) return null
      if (prefixByte === 0x2b || prefixByte === 0x3a) {
        return JSON.stringify({ ok: true, value: headerLine })
      }
      if (prefixByte === 0x2d) {
        return fail(headerLine)
      }
      if (prefixByte === 0x24) {
        if (bulkLength < 0) {
          return JSON.stringify({ ok: true, value: '' })
        }
        const payloadStart = headerEnd + 2
        const frameEnd = payloadStart + bulkLength + 2
        if (totalBytes < frameEnd) return null
        const full = assembleBuffer()
        return JSON.stringify({
          ok: true,
          value: full
            .subarray(payloadStart, payloadStart + bulkLength)
            .toString('utf8'),
        })
      }
      const full = assembleBuffer()
      return JSON.stringify({ ok: true, value: full.toString('utf8') })
    }

    const onConnect = () => {
      entry.connected = true
      socket.write(wirePayload, 'utf8')
    }

    const onData = (chunk: Buffer) => {
      receivedAnyBytes = true
      const prevTotal = totalBytes
      chunks.push(chunk)
      totalBytes += chunk.length
      if (headerEnd < 0) {
        const found = findCrlfInChunks(chunks, prevTotal, endedWithCr)
        endedWithCr = found.endedWithCr
        if (found.offset >= 0) {
          headerEnd = found.offset
          const headerBuf =
            chunks.length === 1
              ? chunks[0]!.subarray(0, headerEnd)
              : Buffer.concat(chunks, totalBytes).subarray(0, headerEnd)
          prefixByte = headerBuf.length > 0 ? headerBuf[0]! : 0
          headerLine =
            headerBuf.length > 1
              ? headerBuf.subarray(1).toString('utf8')
              : ''
          if (prefixByte === 0x24) {
            bulkLength = parseInt(headerLine, 10)
            if (Number.isNaN(bulkLength)) bulkLength = -1
          }
        }
      }
      const parsed = tryCompleteFrame()
      if (parsed !== null) {
        finishOk(parsed)
      }
    }

    const onTimeout = () => {
      finishFail('redis socket timeout', false)
    }

    const onError = (err: Error) => {
      finishFail(
        err.message || 'redis socket error',
        wasReused && !receivedAnyBytes,
      )
    }

    const onEnd = () => {
      if (!settled) {
        const parsed = tryCompleteFrame()
        if (parsed !== null) {
          settled = true
          cleanup()
          entry.broken = true
          if (!socket.destroyed) {
            socket.destroy()
          }
          resolve({ ok: true, reply: parsed })
          return
        }
        finishFail(
          'redis connection closed before reply',
          wasReused && !receivedAnyBytes,
        )
      }
    }

    const onClose = () => {
      if (!settled) {
        finishFail(
          'redis connection closed before reply',
          wasReused && !receivedAnyBytes,
        )
      }
    }

    socket.removeAllListeners('error')
    socket.setTimeout(Math.max(100, Math.floor(timeoutMs)))
    socket.on('data', onData)
    socket.on('timeout', onTimeout)
    socket.on('error', onError)
    socket.on('end', onEnd)
    socket.on('close', onClose)

    if (entry.connected) {
      socket.write(wirePayload, 'utf8')
    } else {
      socket.once('connect', onConnect)
    }
  })
}

const redisWire = {
  async sendResp2(
    host: string,
    port: number,
    useTls: boolean,
    wirePayload: string,
    timeoutMs: number,
    db = 0,
  ): Promise<string> {
    const first = acquireRedisSocket(host, port, useTls, db)
    const outcome = await sendOnPooledSocket(first, wirePayload, timeoutMs)
    if (outcome.ok || !outcome.retryable) {
      return outcome.reply!
    }
    const fresh = acquireRedisSocket(host, port, useTls, db)
    const retry = await sendOnPooledSocket(fresh, wirePayload, timeoutMs)
    return retry.reply!
  },
}
