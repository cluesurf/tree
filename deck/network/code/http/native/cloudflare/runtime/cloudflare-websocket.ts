// Cloudflare Workers WebSocket server runtime shim wrapping native
// `new WebSocketPair()` (`status: 101`, `webSocket: client`, `server.accept()`).
// Zero hand-rolled RFC 6455 binary framing.
// Bound via `bind cloudflare-websocket, name 'global:cloudflare-websocket'`.

type CloudflareWorkerSocket = {
  accept: () => void
  send: (data: string | Uint8Array) => void
  close: (code?: number, reason?: string) => void
  addEventListener: (event: string, listener: (ev: unknown) => void) => void
}

type CloudflareWebSocketPairConstructor = new () => Record<number, CloudflareWorkerSocket>

type CloudflarePairHandle = {
  client: CloudflareWorkerSocket
  server: CloudflareWorkerSocket
}

const cloudflareWebsocket = {
  makePair: (): CloudflarePairHandle => {
    const PairCtor = (globalThis as unknown as { WebSocketPair?: CloudflareWebSocketPairConstructor })
      .WebSocketPair
    if (typeof PairCtor !== 'function') {
      throw new Error('WebSocketPair is not available in this runtime')
    }
    const pair = new PairCtor()
    const client = pair[0]!
    const server = pair[1]!
    server.accept()
    return { client, server }
  },

  pairServer: (pair: unknown): CloudflareWorkerSocket => {
    return (pair as CloudflarePairHandle).server
  },

  pairResponse: (pair: unknown): Response => {
    const init = {
      status: 101,
      webSocket: (pair as CloudflarePairHandle).client,
    } as ResponseInit
    return new Response(null, init)
  },

  sendText: (socket: unknown, data: string): void => {
    ;(socket as CloudflareWorkerSocket).send(data)
  },

  sendBytes: (socket: unknown, data: Uint8Array): void => {
    ;(socket as CloudflareWorkerSocket).send(data)
  },

  close: (socket: unknown, code: number, reason: string): void => {
    try {
      ;(socket as CloudflareWorkerSocket).close(code, reason)
    } catch {
      // Ignore close errors on already-closed sockets.
    }
  },

  wireEvents: (
    socket: unknown,
    onText: (data: string) => void,
    onBinary: (data: Uint8Array) => void,
    onClosed: (code: number, reason: string) => void,
    onError: (message: string) => void,
  ): void => {
    const ws = socket as CloudflareWorkerSocket
    ws.addEventListener('message', (event: unknown) => {
      const raw = (event as { data?: unknown } | null | undefined)?.data
      if (typeof raw === 'string') {
        onText(raw)
        return
      }
      if (raw instanceof ArrayBuffer) {
        onBinary(new Uint8Array(raw))
        return
      }
      if (ArrayBuffer.isView(raw)) {
        onBinary(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength))
        return
      }
      onText(String(raw ?? ''))
    })
    ws.addEventListener('close', (event: unknown) => {
      const detail = event as { code?: unknown; reason?: unknown } | null | undefined
      onClosed(Number(detail?.code ?? 1000), String(detail?.reason ?? ''))
    })
    ws.addEventListener('error', (event: unknown) => {
      const detail = event as { message?: unknown; error?: { message?: unknown } } | null | undefined
      onError(String(detail?.message ?? detail?.error?.message ?? 'websocket error'))
    })
  },
}
