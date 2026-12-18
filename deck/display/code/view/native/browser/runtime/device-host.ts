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

  pageIsAbsent(value: unknown): boolean {
    return value == null
  },

  pageErrorName(error: unknown): string {
    return String((error as { name?: unknown } | null)?.name ?? '')
  },

  pageListenWindow(
    event: string,
    run: EventListenerOrEventListenerObject,
  ): void {
    window.addEventListener(event, run)
  },

  pageUnlistenWindow(
    event: string,
    run: EventListenerOrEventListenerObject,
  ): void {
    window.removeEventListener(event, run)
  },

  pageStartTimer(
    run: () => void,
    wait: number,
  ): ReturnType<typeof setTimeout> {
    return setTimeout(run, wait)
  },

  pageStopTimer(timer: ReturnType<typeof setTimeout>): void {
    clearTimeout(timer)
  },

  pageSleep(wait: number): Promise<void> {
    return new Promise<void>((settle) => {
      setTimeout(settle, wait)
    })
  },

  pageFixed(value: number, places: number): string {
    return value.toFixed(places)
  },

  pageNumberText(value: number): string {
    return String(value)
  },

  pageRound(value: number): number {
    return Math.round(value)
  },

  pageSettle(
    settler: { settle: (value: string) => void },
    value: string,
  ): void {
    settler.settle(value)
  },

  pageSettled(settler: { promise: Promise<string> }): Promise<string> {
    return settler.promise
  },

  openIsBlocked(address: string): boolean {
    return window.open(address, '_blank', 'noopener') === null
  },

  async openShare(text: string): Promise<{ error: unknown } | undefined> {
    try {
      await navigator.share({ text })
      return undefined
    } catch (error: unknown) {
      return { error }
    }
  },

  openRefusalName(ended: unknown): string {
    return String(
      (ended as { error?: { name?: unknown } } | null)?.error?.name ?? '',
    )
  },

  cameraPlay(video: HTMLVideoElement): Promise<void> {
    return video.play()
  },

  cameraJpeg(canvas: HTMLCanvasElement): Promise<Blob | null> {
    return new Promise<Blob | null>((settle) =>
      canvas.toBlob(settle, 'image/jpeg', 0.9),
    )
  },

  cameraAddress(blob: Blob): string {
    return URL.createObjectURL(blob)
  },

  deviceQueryMatches(query: string): boolean {
    return window.matchMedia(query).matches
  },

  deviceListenQuery(
    query: string,
    run: EventListenerOrEventListenerObject,
  ): void {
    window.matchMedia(query).addEventListener('change', run)
  },

  deviceIsFinite(value: number): boolean {
    return Number.isFinite(value)
  },

  clipboardWrite(text: string): Promise<void> {
    return navigator.clipboard.writeText(text)
  },

  batteryOf(manager: Promise<unknown>): Promise<unknown> {
    return manager
  },

  batteryThen(
    manager: Promise<unknown>,
    run: (battery: unknown) => void,
  ): void {
    void manager.then(run)
  },

  batteryLevel(battery: { level: number }): number {
    return battery.level
  },

  batteryCharging(battery: { charging: boolean }): boolean {
    return battery.charging
  },

  batteryListen(
    battery: EventTarget,
    event: string,
    run: EventListenerOrEventListenerObject,
  ): void {
    battery.addEventListener(event, run)
  },

  batteryUnlisten(
    battery: EventTarget,
    event: string,
    run: EventListenerOrEventListenerObject,
  ): void {
    battery.removeEventListener(event, run)
  },

  torchVideoTrack(stream: MediaStream): MediaStreamTrack | undefined {
    return stream.getVideoTracks()[0]
  },

  torchIsCapable(track: MediaStreamTrack): boolean {
    return (
      typeof track.getCapabilities === 'function' &&
      Boolean((track.getCapabilities() as { torch?: boolean }).torch)
    )
  },

  async torchLight(
    track: MediaStreamTrack,
  ): Promise<{ error: unknown } | undefined> {
    try {
      await track.applyConstraints({
        advanced: [{ torch: true } as MediaTrackConstraintSet],
      })
      return undefined
    } catch (error: unknown) {
      return { error }
    }
  },

  torchTrackStop(track: MediaStreamTrack | undefined): void {
    track?.stop()
  },

  async mediaAsk(
    wanted: MediaStreamConstraints,
  ): Promise<{ stream: MediaStream } | { error: unknown }> {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(wanted)
      return { stream }
    } catch (error: unknown) {
      return { error }
    }
  },

  mediaWasRefused(asked: object): boolean {
    return 'error' in asked
  },

  mediaRefusalName(asked: { error: { name?: unknown } }): string {
    return String(asked.error.name)
  },

  mediaStream(asked: { stream: MediaStream }): MediaStream {
    return asked.stream
  },

  mediaStop(stream: MediaStream): void {
    stream.getTracks().forEach((one) => one.stop())
  },

  async permissionQuery(name: string): Promise<string> {
    try {
      return (
        await navigator.permissions.query({ name: name as PermissionName })
      ).state
    } catch {
      return ''
    }
  },

  microphoneStart(recording: { recorder: MediaRecorder }): void {
    recording.recorder.start()
  },

  microphoneStop(recording: { recorder: MediaRecorder }): void {
    recording.recorder.stop()
  },

  microphoneStopped(recording: { stopped: Promise<void> }): Promise<void> {
    return recording.stopped
  },

  microphoneDecode(encoded: ArrayBuffer, rate: number): Promise<AudioBuffer> {
    return new OfflineAudioContext(1, 1, rate).decodeAudioData(encoded)
  },

  audioLength(audio: AudioBuffer): number {
    return audio.length
  },

  audioSampleRate(audio: AudioBuffer): number {
    return audio.sampleRate
  },

  audioChannels(audio: AudioBuffer): Float32Array[] {
    return Array.from({ length: audio.numberOfChannels }, (_, index) =>
      audio.getChannelData(index),
    )
  },

  audioSample(channel: Float32Array, index: number): number {
    return channel[index]!
  },

  audioMeanCount(channels: Float32Array[]): number {
    return Math.max(1, channels.length)
  },

  waveView(size: number): DataView {
    return new DataView(new ArrayBuffer(size))
  },

  waveByte(view: DataView, at: number, value: number): void {
    view.setUint8(at, value)
  },

  wave16(view: DataView, at: number, value: number): void {
    view.setUint16(at, value, true)
  },

  wave32(view: DataView, at: number, value: number): void {
    view.setUint32(at, value, true)
  },

  waveSample(view: DataView, at: number, value: number): void {
    view.setInt16(at, value, true)
  },

  waveBlob(view: DataView): Blob {
    return new Blob([view.buffer as ArrayBuffer], { type: 'audio/wav' })
  },

  waveAddress(blob: Blob): string {
    return URL.createObjectURL(blob)
  },

  locationWatch(
    found: PositionCallback,
    missed: PositionErrorCallback,
  ): number {
    return navigator.geolocation.watchPosition(found, missed, {
      enableHighAccuracy: true,
    })
  },

  locationClear(watching: number): void {
    navigator.geolocation.clearWatch(watching)
  },

  locationSettledAt(settled: {
    at?: GeolocationPosition
  }): GeolocationPosition | undefined {
    return settled.at
  },

  locationSettledError(settled: {
    error?: GeolocationPositionError
  }): GeolocationPositionError | undefined {
    return settled.error
  },

  locationLatitude(at: GeolocationPosition): number {
    return at.coords.latitude
  },

  locationLongitude(at: GeolocationPosition): number {
    return at.coords.longitude
  },

  locationAccuracy(at: GeolocationPosition): number {
    return at.coords.accuracy
  },

  locationIsRefusal(error: GeolocationPositionError): boolean {
    return error.code === error.PERMISSION_DENIED
  },

  vibrationPlay(pattern: number[]): boolean {
    return navigator.vibrate(pattern)
  },

  networkTypeText(type: unknown): string {
    return String(type)
  },

  motionIsWhole(event: DeviceMotionEvent): boolean {
    const acceleration = event.accelerationIncludingGravity
    return !(
      acceleration?.x == null ||
      acceleration.y == null ||
      acceleration.z == null
    )
  },

  motionX(event: DeviceMotionEvent): number {
    return event.accelerationIncludingGravity!.x!
  },

  motionY(event: DeviceMotionEvent): number {
    return event.accelerationIncludingGravity!.y!
  },

  motionZ(event: DeviceMotionEvent): number {
    return event.accelerationIncludingGravity!.z!
  },

  motionListen(run: (event: DeviceMotionEvent) => void): void {
    window.addEventListener('devicemotion', run)
  },

  motionUnlisten(run: (event: DeviceMotionEvent) => void): void {
    window.removeEventListener('devicemotion', run)
  },
}
