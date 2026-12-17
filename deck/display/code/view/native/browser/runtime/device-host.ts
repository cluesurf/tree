// Browser device and Web API host primitives for `@tree/display/view/native/browser/*`:
// battery manager lookup, camera video/canvas capture, user-mediated file pick/export,
// MediaRecorder capture, Web Share file capability, and callback settler promises.
//
// Bound via `bind device-host, name 'global:device-host'` in browser device modules.
const deviceHost = {
  batteryManager():
    | Promise<{ level: number; charging: boolean } & EventTarget>
    | undefined {
    const read = (
      navigator as unknown as {
        getBattery?: () => Promise<
          { level: number; charging: boolean } & EventTarget
        >
      }
    ).getBattery
    return typeof read === 'function' ? read.call(navigator) : undefined
  },

  cameraVideo(source: MediaStream): HTMLVideoElement {
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.srcObject = source
    return video
  },

  cameraFrame(video: HTMLVideoElement): HTMLCanvasElement {
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    canvas.getContext('2d')?.drawImage(video, 0, 0)
    return canvas
  },

  async pickDocument(accept: string): Promise<string> {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return 'unavailable'
    }
    const host = window as unknown as {
      showOpenFilePicker?: (options?: {
        multiple?: boolean
        excludeAcceptAllOption?: boolean
      }) => Promise<Array<{ getFile: () => Promise<File> }>>
      __termPickedFiles?: Map<string, File>
    }
    if (!host.__termPickedFiles) {
      host.__termPickedFiles = new Map<string, File>()
    }
    const registerFile = (picked: File): string => {
      const token =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`
      const handle = `blob-pick://${token}/${picked.name}`
      host.__termPickedFiles?.set(handle, picked)
      return `file ${handle}`
    }
    if (typeof host.showOpenFilePicker === 'function') {
      try {
        const handles = await host.showOpenFilePicker({ multiple: false })
        if (!handles || handles.length === 0) return 'cancelled'
        const picked = await handles[0].getFile()
        return registerFile(picked)
      } catch (error: unknown) {
        const name = String((error as { name?: unknown } | null)?.name ?? '')
        if (name === 'AbortError') return 'cancelled'
      }
    }
    return await new Promise<string>((resolve) => {
      const input = document.createElement('input')
      input.type = 'file'
      if (accept !== '') input.accept = accept
      let settled = false
      const finish = (outcome: string): void => {
        if (settled) return
        settled = true
        resolve(outcome)
      }
      input.addEventListener(
        'change',
        () => {
          const picked = input.files?.[0]
          if (!picked) {
            finish('cancelled')
            return
          }
          finish(registerFile(picked))
        },
        { once: true },
      )
      input.addEventListener('cancel', () => finish('cancelled'), { once: true })
      input.click()
    })
  },

  async exportDocument(
    name: string,
    mime: string,
    body: string,
  ): Promise<string> {
    if (
      typeof window === 'undefined' ||
      typeof document === 'undefined' ||
      typeof Blob === 'undefined'
    ) {
      return 'unavailable'
    }
    const blob = new Blob([body], { type: mime || 'application/octet-stream' })
    const host = window as unknown as {
      showSaveFilePicker?: (options?: { suggestedName?: string }) => Promise<{
        createWritable: () => Promise<{
          write: (data: Blob) => Promise<void>
          close: () => Promise<void>
        }>
      }>
    }
    if (typeof host.showSaveFilePicker === 'function') {
      try {
        const handle = await host.showSaveFilePicker({ suggestedName: name })
        const writable = await handle.createWritable()
        await writable.write(blob)
        await writable.close()
        return `exported ${name}`
      } catch (error: unknown) {
        const errorName = String(
          (error as { name?: unknown } | null)?.name ?? '',
        )
        if (errorName === 'AbortError') return 'cancelled'
      }
    }
    const objectUrl = URL.createObjectURL(blob)
    try {
      const anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = name
      anchor.click()
      return `exported ${name}`
    } finally {
      URL.revokeObjectURL(objectUrl)
    }
  },

  microphoneRecorder(stream: MediaStream): {
    recorder: MediaRecorder
    pieces: Blob[]
    stopped: Promise<unknown>
  } {
    const recorder = new MediaRecorder(stream)
    const pieces: Blob[] = []
    recorder.addEventListener('dataavailable', (event: BlobEvent) =>
      pieces.push(event.data),
    )
    return {
      recorder,
      pieces,
      stopped: new Promise((settle) =>
        recorder.addEventListener('stop', settle),
      ),
    }
  },

  microphoneEncoded(recording: {
    recorder: MediaRecorder
    pieces: Blob[]
  }): Promise<ArrayBuffer> {
    return new Blob(recording.pieces, {
      type: recording.recorder.mimeType,
    }).arrayBuffer()
  },

  canShareFile(handle: string): boolean {
    if (
      typeof navigator === 'undefined' ||
      typeof navigator.canShare !== 'function' ||
      typeof File === 'undefined'
    ) {
      return false
    }
    const host =
      typeof window !== 'undefined'
        ? (window as unknown as { __termPickedFiles?: Map<string, File> })
        : undefined
    const picked = host?.__termPickedFiles?.get(handle)
    const fileName = handle.split('/').pop() || 'file.bin'
    const candidate =
      picked ?? new File([''], fileName, { type: 'application/octet-stream' })
    try {
      return navigator.canShare({ files: [candidate] }) === true
    } catch {
      return false
    }
  },

  async shareFile(handle: string): Promise<{ error: unknown } | undefined> {
    try {
      const host =
        typeof window !== 'undefined'
          ? (window as unknown as { __termPickedFiles?: Map<string, File> })
          : undefined
      const picked = host?.__termPickedFiles?.get(handle)
      if (!picked) {
        throw Object.assign(
          new Error('file handle is not a user-picked browser File'),
          { name: 'NotFoundError' },
        )
      }
      await navigator.share({ files: [picked] })
      return undefined
    } catch (error: unknown) {
      return { error }
    }
  },

  makeSettler(): {
    promise: Promise<string>
    settle: (value: string) => void
  } {
    let settle: (value: string) => void = () => {}
    const promise = new Promise<string>((done) => {
      settle = done
    })
    return { promise, settle }
  },
}
