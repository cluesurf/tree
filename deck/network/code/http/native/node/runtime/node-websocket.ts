// Node WebSocket server runtime shim wrapping `ws` (`WebSocketServer({ noServer: true })`)
// hooked onto `node:http`'s `'upgrade'` event. Zero hand-rolled RFC 6455 binary framing.
// Bound via `bind node-websocket, name 'global:node-websocket'`.

type NodeWebsocketBuiltinLoader = (moduleName: string) => unknown

type NodeWebsocketModuleBuiltin = {
  createRequire: (url: string) => (id: string) => unknown
}

type NodeWebsocketIncoming = {
  url?: string
  headers?: { host?: string }
  rawHeaders?: string[]
}

type NodeWebsocketRawSocket = {
  write: (chunk: string) => void
  destroy: () => void
}

type NodeWebsocketHttpServer = {
  on: (
    event: 'upgrade',
    listener: (incoming: NodeWebsocketIncoming, socket: NodeWebsocketRawSocket, head: unknown) => void,
  ) => void
}

type NodeWebsocketInstance = {
  binaryType: string
  readyState: number
  send: (data: string | Uint8Array) => void
  close: (code?: number, reason?: string) => void
  on: (event: string, listener: (...args: unknown[]) => void) => void
}

type NodeWebsocketServerInstance = {
  handleUpgrade: (
    incoming: NodeWebsocketIncoming,
    socket: NodeWebsocketRawSocket,
    head: unknown,
    callback: (ws: NodeWebsocketInstance) => void,
  ) => void
}

type NodeWebsocketServerConstructor = new (options: { noServer: boolean }) => NodeWebsocketServerInstance

type NodeWebsocketPackage = {
  WebSocketServer?: NodeWebsocketServerConstructor
  default?: { WebSocketServer?: NodeWebsocketServerConstructor }
}

const nodeWebsocket = (() => {
  const getBuiltin = (name: string): unknown => {
    const loader = (process as unknown as { getBuiltinModule?: NodeWebsocketBuiltinLoader }).getBuiltinModule
    return typeof loader === 'function' ? loader(name) : undefined
  }

  return {
    attachUpgrade: (
      server: unknown,
      onUpgrade: (
        incoming: unknown,
        rawSocket: unknown,
        head: unknown,
        wss: unknown,
      ) => void,
    ): void => {
      const httpServer = server as NodeWebsocketHttpServer
      let wss: NodeWebsocketServerInstance | null = null
      const ensureServer = (): NodeWebsocketServerInstance => {
        if (wss !== null) {
          return wss
        }
        const mod = getBuiltin('node:module') as NodeWebsocketModuleBuiltin
        const requireFn = mod.createRequire(import.meta.url)
        let wsPackage: NodeWebsocketPackage
        try {
          wsPackage = requireFn('ws') as NodeWebsocketPackage
        } catch {
          throw new Error("WebSocket server on Node requires the 'ws' package (install with: pnpm add ws)")
        }
        const ServerCtor = wsPackage.WebSocketServer ?? wsPackage.default?.WebSocketServer
        if (typeof ServerCtor !== 'function') {
          throw new Error("The 'ws' package did not expose WebSocketServer")
        }
        wss = new ServerCtor({ noServer: true })
        return wss
      }
      httpServer.on('upgrade', (incoming, socket, head) => {
        try {
          onUpgrade(incoming, socket, head, ensureServer())
        } catch {
          try {
            socket.write('HTTP/1.1 500 Internal Server Error\r\nConnection: close\r\n\r\n')
            socket.destroy()
          } catch {
            // Socket already closed.
          }
        }
      })
    },

    rejectUpgrade: (rawSocket: unknown, status: number, reason: string): void => {
      const socket = rawSocket as NodeWebsocketRawSocket
      try {
        socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\n\r\n`)
        socket.destroy()
      } catch {
        // Socket already closed.
      }
    },

    incomingAddress: (incoming: unknown): URL => {
      const req = incoming as NodeWebsocketIncoming
      const path = req.url || '/'
      try {
        if (/^https?:\/\//.test(path)) {
          return new URL(path)
        }
        const host = String(req.headers?.host || 'localhost')
        if (/[\r\n\0\s@\/\\]/.test(host)) {
          return new URL('http://localhost/')
        }
        return new URL(path.startsWith('/') && !path.startsWith('//') ? path : '/', `http://${host}`)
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

    incomingHeaders: (incoming: unknown): Map<string, string> => {
      const raw = (incoming as NodeWebsocketIncoming).rawHeaders ?? []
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

    handleUpgrade: (
      wss: unknown,
      incoming: unknown,
      rawSocket: unknown,
      head: unknown,
      onAccepted: (ws: unknown) => void,
    ): void => {
      const server = wss as NodeWebsocketServerInstance
      server.handleUpgrade(
        incoming as NodeWebsocketIncoming,
        rawSocket as NodeWebsocketRawSocket,
        head,
        (ws) => {
          ws.binaryType = 'arraybuffer'
          onAccepted(ws)
        },
      )
    },

    sendText: (socket: unknown, data: string): void => {
      const ws = socket as NodeWebsocketInstance | null | undefined
      if (ws && ws.readyState === 1) {
        ws.send(data)
      }
    },

    sendBytes: (socket: unknown, data: Uint8Array): void => {
      const ws = socket as NodeWebsocketInstance | null | undefined
      if (ws && ws.readyState === 1) {
        ws.send(data)
      }
    },

    close: (socket: unknown, code: number, reason: string): void => {
      const ws = socket as NodeWebsocketInstance | null | undefined
      if (ws && typeof ws.close === 'function') {
        try {
          ws.close(code, reason)
        } catch {
          // Ignore close errors on already-closed sockets.
        }
      }
    },

    wireEvents: (
      socket: unknown,
      onText: (data: string) => void,
      onBinary: (data: Uint8Array) => void,
      onClosed: (code: number, reason: string) => void,
      onError: (message: string) => void,
    ): void => {
      const ws = socket as NodeWebsocketInstance
      ws.on('message', (data: unknown, isBinary: unknown) => {
        if (isBinary) {
          if (data instanceof ArrayBuffer) {
            onBinary(new Uint8Array(data))
          } else if (ArrayBuffer.isView(data)) {
            onBinary(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
          } else {
            onBinary(new Uint8Array(Buffer.from(data as Uint8Array)))
          }
        } else {
          onText(typeof data === 'string' ? data : Buffer.from(data as Uint8Array).toString('utf8'))
        }
      })
      ws.on('close', (code: unknown, reason: unknown) => {
        const text = Buffer.isBuffer(reason) ? reason.toString('utf8') : String(reason ?? '')
        onClosed(Number(code ?? 1000), text)
      })
      ws.on('error', (error: unknown) => {
        const message =
          error && typeof error === 'object' && 'message' in error
            ? String((error as { message?: unknown }).message ?? error)
            : String(error ?? 'websocket error')
        onError(message)
      })
    },
  }
})()
