// Thin Node/Browser WebSocket client transport host for
// `@tree/network/http/websocket-client`.
// Bound via `bind websocket-client-host, name 'global:websocket-client-host'`.
const websocketClientHost = {
  connect(
    url: string,
    protocols: string[],
    onOpen: () => void,
    onMessage: (data: string) => void,
    onError: (message: string) => void,
    onClose: (code: number, reason: string) => void,
  ): unknown {
    const SocketCtor = (globalThis as any).WebSocket
    if (typeof SocketCtor !== 'function') {
      onError('WebSocket is not available in this runtime')
      return null
    }
    const socket = protocols.length > 0 ? new SocketCtor(url, protocols) : new SocketCtor(url)
    socket.addEventListener('open', () => onOpen())
    socket.addEventListener('message', (event: any) => {
      const payload = typeof event?.data === 'string' ? event.data : String(event?.data ?? '')
      onMessage(payload)
    })
    socket.addEventListener('error', (event: any) => {
      const detail =
        typeof event?.message === 'string' && event.message.length > 0
          ? event.message
          : 'websocket transport error'
      onError(detail)
    })
    socket.addEventListener('close', (event: any) => {
      const code = typeof event?.code === 'number' ? event.code : 1006
      const reason = typeof event?.reason === 'string' ? event.reason : ''
      onClose(code, reason)
    })
    return socket
  },

  send(handle: any, data: string): void {
    if (handle && typeof handle.send === 'function' && handle.readyState === 1) {
      handle.send(data)
    }
  },

  close(handle: any, code: number, reason: string): void {
    if (handle && typeof handle.close === 'function' && handle.readyState <= 1) {
      handle.close(code, reason)
    }
  },
}
