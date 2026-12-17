// Node TCP/TLS RESP2 wire helper for `redis/native/node/wire.term`.
// Prepended via `bind redis-wire, name 'global:redis-wire'`.

const redisWire = {
  async sendResp2(
    host: string,
    port: number,
    useTls: boolean,
    wirePayload: string,
    timeoutMs: number,
  ): Promise<string> {
    const fail = (error: string) => JSON.stringify({ ok: false, error })
    const netMod = process.getBuiltinModule(
      'node:net',
    ) as typeof import('node:net')
    const tlsMod = process.getBuiltinModule(
      'node:tls',
    ) as typeof import('node:tls')
    return await new Promise<string>((resolve) => {
      let settled = false
      const done = (out: string) => {
        if (!settled) {
          settled = true
          resolve(out)
        }
      }
      const socket = useTls
        ? tlsMod.connect({ host, port, servername: host })
        : netMod.createConnection({ host, port })
      socket.setTimeout(Math.max(100, Math.floor(timeoutMs)))
      const chunks: Buffer[] = []
      const tryParse = (buf: Buffer): string | null => {
        const text = buf.toString('utf8')
        const nl = text.indexOf('\r\n')
        if (nl < 0) return null
        const prefix = text[0]
        const firstLine = text.slice(1, nl)
        if (prefix === '+' || prefix === ':') {
          return JSON.stringify({ ok: true, value: firstLine })
        }
        if (prefix === '-') {
          return fail(firstLine)
        }
        if (prefix === '$') {
          const len = parseInt(firstLine, 10)
          if (len < 0) return JSON.stringify({ ok: true, value: '' })
          const headerBytes = Buffer.byteLength(
            text.slice(0, nl + 2),
            'utf8',
          )
          if (buf.length < headerBytes + len + 2) return null
          return JSON.stringify({
            ok: true,
            value: buf
              .subarray(headerBytes, headerBytes + len)
              .toString('utf8'),
          })
        }
        return JSON.stringify({ ok: true, value: text })
      }
      socket.on('connect', () => {
        socket.write(wirePayload, 'utf8')
      })
      socket.on('data', (chunk: Buffer) => {
        chunks.push(chunk)
        const parsed = tryParse(Buffer.concat(chunks))
        if (parsed !== null) {
          socket.destroy()
          done(parsed)
        }
      })
      socket.on('timeout', () => {
        socket.destroy()
        done(fail('redis socket timeout'))
      })
      socket.on('error', (err: Error) => {
        socket.destroy()
        done(fail(err.message || 'redis socket error'))
      })
      socket.on('end', () => {
        if (!settled) {
          const parsed = tryParse(Buffer.concat(chunks))
          done(parsed ?? fail('redis connection closed before reply'))
        }
      })
    })
  },
}
