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
  authKey = '',
): RedisPooledSocket {
  const key = `${useTls ? 'tls' : 'tcp'}://${host}:${port}/${db}#${authKey}`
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

type Resp2Frame =
  | { kind: 'simple' | 'int' | 'bulk'; value: string }
  | { kind: 'error'; value: string }
  | { kind: 'null' }
  | { kind: 'array'; items: unknown[] }

function findCrlf(buf: Buffer, start: number): number {
  for (let i = start; i + 1 < buf.length; i++) {
    if (buf[i] === 0x0d && buf[i + 1] === 0x0a) return i
  }
  return -1
}

function parseResp2Frame(
  buf: Buffer,
  offset: number,
): { frame: Resp2Frame; next: number } | null {
  const crlf = findCrlf(buf, offset)
  if (crlf < 0) return null
  const prefix = buf[offset]
  const header = buf.subarray(offset + 1, crlf).toString('utf8')
  const after = crlf + 2
  if (prefix === 0x2b) return { frame: { kind: 'simple', value: header }, next: after }
  if (prefix === 0x3a) return { frame: { kind: 'int', value: header }, next: after }
  if (prefix === 0x2d) return { frame: { kind: 'error', value: header }, next: after }
  if (prefix === 0x24) {
    const len = parseInt(header, 10)
    if (Number.isNaN(len) || len < 0) return { frame: { kind: 'null' }, next: after }
    const end = after + len + 2
    if (buf.length < end) return null
    return { frame: { kind: 'bulk', value: buf.subarray(after, after + len).toString('utf8') }, next: end }
  }
  if (prefix === 0x2a) {
    const count = parseInt(header, 10)
    if (Number.isNaN(count) || count < 0) return { frame: { kind: 'null' }, next: after }
    const items: unknown[] = []
    let cursor = after
    for (let i = 0; i < count; i++) {
      const parsed = parseResp2Frame(buf, cursor)
      if (!parsed) return null
      cursor = parsed.next
      if (parsed.frame.kind === 'null') items.push(null)
      else if (parsed.frame.kind === 'array') items.push(parsed.frame.items)
      else if (parsed.frame.kind === 'error') items.push({ error: parsed.frame.value })
      else items.push(parsed.frame.value)
    }
    return { frame: { kind: 'array', items }, next: cursor }
  }
  return { frame: { kind: 'simple', value: buf.subarray(offset, crlf).toString('utf8') }, next: after }
}

function encodeResp2ReplyJson(frame: Resp2Frame): { ok: boolean; json: string } {
  if (frame.kind === 'error') {
    return { ok: false, json: JSON.stringify({ ok: false, error: frame.value }) }
  }
  if (frame.kind === 'null') {
    return { ok: true, json: JSON.stringify({ ok: true, value: '' }) }
  }
  if (frame.kind === 'array') {
    return { ok: true, json: JSON.stringify({ ok: true, value: JSON.stringify(frame.items) }) }
  }
  return { ok: true, json: JSON.stringify({ ok: true, value: frame.value }) }
}

function sendFramesOnSocket(
  entry: RedisPooledSocket,
  framesToSend: string[],
  timeoutMs: number,
): Promise<{ ok: boolean; reply?: string; retryable?: boolean }> {
  const fail = (error: string) => JSON.stringify({ ok: false, error })
  const socket = entry.socket
  const wasReused = entry.connected
  return new Promise((resolve) => {
    let settled = false
    let receivedAnyBytes = false
    let buffered: Buffer = Buffer.alloc(0)
    let stepIndex = 0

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
      if (!socket.destroyed) socket.destroy()
      resolve({ ok: false, reply: fail(error), retryable: allowRetry })
    }

    const writeCurrent = () => {
      socket.write(framesToSend[stepIndex]!, 'utf8')
    }

    const onConnect = () => {
      entry.connected = true
      writeCurrent()
    }

    const onData = (chunk: Buffer) => {
      receivedAnyBytes = true
      buffered = buffered.length === 0 ? chunk : Buffer.concat([buffered, chunk])
      while (!settled) {
        const parsed = parseResp2Frame(buffered, 0)
        if (!parsed) return
        buffered = parsed.next < buffered.length ? buffered.subarray(parsed.next) : Buffer.alloc(0)
        const encoded = encodeResp2ReplyJson(parsed.frame)
        if (stepIndex + 1 < framesToSend.length) {
          if (!encoded.ok) {
            finishFail(parsed.frame.kind === 'error' ? parsed.frame.value : 'redis handshake error', false)
            return
          }
          stepIndex += 1
          writeCurrent()
        } else {
          finishOk(encoded.json)
          return
        }
      }
    }

    const onTimeout = () => finishFail('redis socket timeout', false)
    const onError = (err: Error) => finishFail(err.message || 'redis socket error', wasReused && !receivedAnyBytes)
    const onEnd = () => {
      if (!settled) {
        const parsed = parseResp2Frame(buffered, 0)
        if (parsed && stepIndex + 1 >= framesToSend.length) {
          settled = true
          cleanup()
          entry.broken = true
          if (!socket.destroyed) socket.destroy()
          resolve({ ok: true, reply: encodeResp2ReplyJson(parsed.frame).json })
          return
        }
        finishFail('redis connection closed before reply', wasReused && !receivedAnyBytes)
      }
    }
    const onClose = () => {
      if (!settled) finishFail('redis connection closed before reply', wasReused && !receivedAnyBytes)
    }

    socket.removeAllListeners('error')
    socket.setTimeout(Math.max(100, Math.floor(timeoutMs)))
    socket.on('data', onData)
    socket.on('timeout', onTimeout)
    socket.on('error', onError)
    socket.on('end', onEnd)
    socket.on('close', onClose)

    if (entry.connected) {
      writeCurrent()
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
    authWire = '',
    selectWire = '',
  ): Promise<string> {
    const buildFrames = (reused: boolean): string[] => {
      if (reused) return [wirePayload]
      const frames: string[] = []
      if (authWire) frames.push(authWire)
      if (selectWire) frames.push(selectWire)
      else if (db > 0) {
        const dbStr = String(db)
        frames.push(`*2\r\n$6\r\nSELECT\r\n$${dbStr.length}\r\n${dbStr}\r\n`)
      }
      frames.push(wirePayload)
      return frames
    }
    const first = acquireRedisSocket(host, port, useTls, db, authWire)
    const outcome = await sendFramesOnSocket(first, buildFrames(first.connected), timeoutMs)
    if (outcome.ok || !outcome.retryable) return outcome.reply!
    const fresh = acquireRedisSocket(host, port, useTls, db, authWire)
    const retry = await sendFramesOnSocket(fresh, buildFrames(fresh.connected), timeoutMs)
    return retry.reply!
  },
}
