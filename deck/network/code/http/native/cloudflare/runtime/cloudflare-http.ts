// Cloudflare Workers HTTP transport runtime shim over Web Fetch, Request,
// Response, Headers, URL, ReadableStream (`pull()` backpressure), and
// ASSETS bindings.
// Bound via `bind cloudflare-http, name 'global:cloudflare-http'`.

type CloudflareHeaderPair = {
  name: string
  value: string
}

type CloudflareAssetsBinding = {
  fetch: (request: Request) => Promise<Response>
}

type CloudflareWorkerBindings = {
  ASSETS?: { fetch?: unknown }
}

type CloudflareBodyReadResult = {
  tooLarge: boolean
  bytes: Uint8Array
}

type CloudflareStreamProducerRunner = (
  writeFn: (chunk: string) => void,
  writeAsyncFn: (chunk: string) => Promise<boolean>,
  flushFn: () => void,
  closeFn: () => void,
  onCloseFn: (handler: () => void) => void,
) => Promise<void> | void

type CloudflareFetchHandler = {
  fetch: (request: Request, bindings: unknown, context: unknown) => Promise<Response>
}

type CloudflareDrainGateHandle = {
  handler: CloudflareFetchHandler
  stopAccepting: () => void
  waitIdle: (deadlineMs: number) => Promise<boolean>
  forceClose: () => void
}

const cloudflareHttp = {
  fetchHandler: (
    run: (request: Request, bindings: unknown) => Promise<Response>,
  ): CloudflareFetchHandler => ({
    fetch: (request: Request, bindings: unknown, _context: unknown): Promise<Response> =>
      run(request, bindings),
  }),

  settle: async <T>(answer: T | Promise<T>): Promise<T> => {
    return await Promise.resolve(answer)
  },

  requestAddress: (request: unknown): URL => {
    return new URL((request as Request).url)
  },

  requestRawUrl: (request: unknown): string => {
    return String((request as Request).url ?? '/')
  },

  addressPath: (address: unknown): string => {
    return (address as URL).pathname
  },

  addressQuery: (address: unknown): Map<string, string> => {
    return new Map<string, string>((address as URL).searchParams)
  },

  addressQueryPairs: (address: unknown): CloudflareHeaderPair[] => {
    return Array.from((address as URL).searchParams.entries(), ([name, value]) => ({
      name,
      value,
    }))
  },

  requestMethod: (request: unknown): string => {
    return (request as Request).method
  },

  requestHeaders: (request: unknown): Map<string, string> => {
    const out = new Map<string, string>()
    ;(request as Request).headers.forEach((value, name) => out.set(name.toLowerCase(), value))
    return out
  },

  readBodyBounded: async (
    request: unknown,
    limit: number,
  ): Promise<CloudflareBodyReadResult> => {
    const req = request as Request
    const rawLength = req.headers.get('content-length')
    const declared = rawLength !== null ? Number(rawLength) : Number.NaN
    if (limit > 0 && Number.isFinite(declared) && declared > limit) {
      try {
        await req.body?.cancel()
      } catch {
        // Ignore cancel errors.
      }
      return { tooLarge: true, bytes: new Uint8Array(0) }
    }
    if (req.body === null) {
      const buffer = new Uint8Array(await req.arrayBuffer())
      if (limit > 0 && buffer.byteLength > limit) {
        return { tooLarge: true, bytes: new Uint8Array(0) }
      }
      return { tooLarge: false, bytes: buffer }
    }
    const reader = req.body.getReader()
    const parts: Uint8Array[] = []
    let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) {
          break
        }
        if (value && value.byteLength > 0) {
          total += value.byteLength
          if (limit > 0 && total > limit) {
            try {
              await reader.cancel()
            } catch {
              // Ignore cancel errors.
            }
            return { tooLarge: true, bytes: new Uint8Array(0) }
          }
          parts.push(value)
        }
      }
    } finally {
      try {
        reader.releaseLock()
      } catch {
        // Ignore reader release errors.
      }
    }
    const merged = new Uint8Array(total)
    let offset = 0
    for (const part of parts) {
      merged.set(part, offset)
      offset += part.byteLength
    }
    return { tooLarge: false, bytes: merged }
  },

  bodyTooLarge: (readResult: unknown): boolean => {
    return Boolean((readResult as CloudflareBodyReadResult).tooLarge)
  },

  bodyResultBytes: (readResult: unknown): Uint8Array => {
    return (readResult as CloudflareBodyReadResult).bytes
  },

  bytesText: (bytes: Uint8Array): string => {
    return new TextDecoder().decode(bytes)
  },

  assets: (bindings: unknown): CloudflareAssetsBinding | null => {
    const env = bindings as CloudflareWorkerBindings | null | undefined
    return env && env.ASSETS && typeof env.ASSETS.fetch === 'function'
      ? (env.ASSETS as CloudflareAssetsBinding)
      : null
  },

  assetFetch: (
    assets: unknown,
    request: unknown,
    address: unknown,
  ): Promise<Response> => {
    const binding = assets as CloudflareAssetsBinding
    const req = request as Request
    const url = address as URL
    const method = req.method === 'HEAD' ? 'HEAD' : 'GET'
    const stripped = url.pathname.slice('/base'.length) || '/'
    if (
      !stripped.startsWith('/') ||
      stripped.startsWith('//') ||
      stripped.startsWith('/\\') ||
      stripped.includes('\\') ||
      stripped.includes('..') ||
      stripped.includes('\0')
    ) {
      return Promise.resolve(new Response('Bad Request', { status: 400 }))
    }
    const target = new URL(url.origin)
    target.pathname = stripped
    target.search = url.search
    if (target.origin !== url.origin) {
      return Promise.resolve(new Response('Bad Request', { status: 400 }))
    }
    const cleanHeaders = new Headers()
    for (const allowed of [
      'accept',
      'accept-encoding',
      'if-none-match',
      'if-modified-since',
      'range',
    ]) {
      const val = req.headers.get(allowed)
      if (val !== null) {
        cleanHeaders.set(allowed, val)
      }
    }
    return binding.fetch(new Request(target.toString(), { method, headers: cleanHeaders }))
  },

  isAbsent: (value: unknown): boolean => {
    return value == null
  },

  encodingWord: (value: string): string => {
    return value.toLowerCase().trim()
  },

  bytesLength: (bytes: Uint8Array): number => {
    return bytes.byteLength
  },

  bytesPiece: (bytes: Uint8Array, at: number): string => {
    return String.fromCharCode(...bytes.subarray(at, at + 32768))
  },

  binaryBase64: (binary: string): string => {
    return btoa(binary)
  },

  base64Binary: (text: string): string => {
    return atob(text)
  },

  makeBytes: (length: number): Uint8Array => {
    return new Uint8Array(length)
  },

  textLength: (text: string): number => {
    return text.length
  },

  setByte: (bytes: unknown, at: number, binary: string): void => {
    ;(bytes as Uint8Array)[at] = binary.charCodeAt(at)
  },

  answer: (
    body: unknown,
    status: number,
    headers: Map<string, string>,
    extra: CloudflareHeaderPair[],
  ): Response => {
    const out = new Headers()
    for (const [name, value] of headers) {
      out.set(name, value)
    }
    for (const pair of extra) {
      out.append(pair.name, pair.value)
    }
    return new Response(body as BodyInit | null, { status, headers: out })
  },

  streamAnswer: (
    status: number,
    isHead: boolean,
    headers: Map<string, string>,
    extra: CloudflareHeaderPair[],
    runProducer: CloudflareStreamProducerRunner,
    onComplete: () => void,
  ): Response => {
    const out = new Headers()
    for (const [name, value] of headers) {
      if (name.toLowerCase() !== 'content-length') {
        out.set(name, value)
      }
    }
    for (const pair of extra) {
      if (pair.name.toLowerCase() !== 'content-length') {
        out.append(pair.name, pair.value)
      }
    }
    const contentType = (out.get('content-type') ?? '').toLowerCase()
    if (contentType.includes('text/event-stream') && !out.has('cache-control')) {
      out.set('Cache-Control', 'no-cache, no-transform')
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
    if (isHead) {
      finishOnce()
      return new Response(null, { status, headers: out })
    }
    const encoder = new TextEncoder()
    const maxSyncBufferedBytes = 262144
    let ctrl: ReadableStreamDefaultController<Uint8Array> | null = null
    let closed = false
    let notified = false
    let demandAvailable = false
    const closeHandlers: Array<() => void> = []
    const pullWaiters: Array<(ok: boolean) => void> = []
    const wakePullWaiters = (ok: boolean): void => {
      for (const resolve of pullWaiters.splice(0)) {
        resolve(ok)
      }
    }
    const notifyClose = (): void => {
      if (notified) {
        return
      }
      notified = true
      closed = true
      wakePullWaiters(false)
      for (const handler of closeHandlers.splice(0)) {
        try {
          handler()
        } catch {
          // Ignore close handler errors.
        }
      }
      finishOnce()
    }
    const readable = new ReadableStream<Uint8Array>(
      {
        start(controller) {
          ctrl = controller
        },
        pull() {
          demandAvailable = true
          wakePullWaiters(true)
        },
        cancel() {
          notifyClose()
        },
      },
      new ByteLengthQueuingStrategy({ highWaterMark: 65536 }),
    )
    const writeFn = (chunk: string): void => {
      if (closed || !ctrl) {
        return
      }
      const encoded = encoder.encode(chunk)
      const desired = ctrl.desiredSize
      if (desired !== null && desired - encoded.byteLength < -maxSyncBufferedBytes) {
        try {
          ctrl.close()
        } catch {
          // Ignore close errors.
        }
        notifyClose()
        return
      }
      try {
        ctrl.enqueue(encoded)
      } catch {
        notifyClose()
      }
    }
    const writeAsyncFn = async (chunk: string): Promise<boolean> => {
      if (closed || !ctrl) {
        return false
      }
      const encoded = encoder.encode(chunk)
      while (!closed && ctrl !== null) {
        const desired = ctrl.desiredSize
        if (demandAvailable && (desired === null || desired > 0)) {
          break
        }
        const ok = await new Promise<boolean>((resolve) => {
          if (closed || !ctrl) {
            resolve(false)
            return
          }
          pullWaiters.push(resolve)
        })
        if (!ok) {
          return false
        }
      }
      if (closed || !ctrl) {
        return false
      }
      try {
        ctrl.enqueue(encoded)
        if (ctrl.desiredSize !== null && ctrl.desiredSize <= 0) {
          demandAvailable = false
        }
        return true
      } catch {
        notifyClose()
        return false
      }
    }
    const flushFn = (): void => {}
    const closeFn = (): void => {
      if (closed) {
        notifyClose()
        return
      }
      closed = true
      try {
        ctrl?.close()
      } catch {
        // Ignore close errors.
      }
      notifyClose()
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
    return new Response(readable, { status, headers: out })
  },

  fetchUpstream: async (
    targetUrl: string,
    method: string,
    timeoutMs: number,
    isHead: boolean,
    given: Map<string, string>,
    extra: CloudflareHeaderPair[],
  ): Promise<Response> => {
    const controller = new AbortController()
    let timedOut = false
    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true
            controller.abort()
          }, timeoutMs)
        : null
    try {
      const upstream = await fetch(targetUrl, {
        method: isHead ? 'HEAD' : method || 'GET',
        redirect: 'manual',
        signal: controller.signal,
      })
      const out = new Headers()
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
          out.set(headerName, headerValue)
        }
      }
      if (!out.has('content-type')) {
        out.set('content-type', 'application/octet-stream')
      }
      for (const [name, value] of given) {
        out.set(name, value)
      }
      for (const pair of extra) {
        out.append(pair.name, pair.value)
      }
      if (isHead) {
        try {
          await upstream.body?.cancel()
        } catch {
          // Ignore body cancel errors.
        }
        return new Response(null, { status: upstream.status, headers: out })
      }
      return new Response(upstream.body, { status: upstream.status, headers: out })
    } catch {
      const status = timedOut ? 504 : 502
      const message = timedOut ? 'Gateway Timeout' : 'Bad Gateway'
      return new Response(message, {
        status,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      })
    } finally {
      if (timer !== null) {
        clearTimeout(timer)
      }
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

  drainGate: (
    run: (request: Request, bindings: unknown) => Promise<Response>,
    onBegin: () => void,
    onEnd: () => void,
    onReject: () => void,
  ): CloudflareDrainGateHandle => {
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
    const handler: CloudflareFetchHandler = {
      fetch: async (
        request: Request,
        bindings: unknown,
        _context: unknown,
      ): Promise<Response> => {
        if (draining) {
          onReject()
          return new Response('Service Unavailable', {
            status: 503,
            headers: {
              'content-type': 'text/plain; charset=utf-8',
              connection: 'close',
            },
          })
        }
        inFlight += 1
        onBegin()
        try {
          return await run(request, bindings)
        } finally {
          inFlight = Math.max(0, inFlight - 1)
          onEnd()
          wakeIdle()
        }
      },
    }
    return {
      handler,
      stopAccepting: (): void => {
        draining = true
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
      },
    }
  },

  gateHandler: (gate: unknown): CloudflareFetchHandler => {
    return (gate as CloudflareDrainGateHandle).handler
  },

  gateStop: (gate: unknown): void => {
    ;(gate as CloudflareDrainGateHandle).stopAccepting()
  },

  gateWait: async (gate: unknown, deadlineMs: number): Promise<boolean> => {
    return await (gate as CloudflareDrainGateHandle).waitIdle(deadlineMs)
  },

  gateForce: (gate: unknown): void => {
    ;(gate as CloudflareDrainGateHandle).forceClose()
  },
}
