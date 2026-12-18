// Browser WebGPU compute host and interactive 4-pass deferred voxel
// explorer runtime for `@tree/graphics/3d/voxel`.
//
// Bound via `bind voxel-webgpu-host, name 'global:voxel-webgpu-host'`
// in `../voxel-host.term`.

const voxelWebgpuHost = (() => {
  let nextHandle = 1

  const createDevice = (
    _preferredBackendName: string,
    _width: number,
    _height: number,
    _canvasIdentifier: string,
    _enableValidation: boolean,
    _enableTimestamps: boolean,
  ): number => {
    return nextHandle++
  }

  const adapterName = (deviceHandle: number): string => {
    return `browser-webgpu-device-${deviceHandle}`
  }

  const createStorageTexture = (
    _deviceHandle: number,
    _label: string,
    _width: number,
    _height: number,
    _formatName: string,
    _readWrite: boolean,
  ): number => {
    return nextHandle++
  }

  const createUniformBuffer = (
    _deviceHandle: number,
    _label: string,
    _byteLength: number,
  ): number => {
    return nextHandle++
  }

  const compileComputePipeline = (
    _deviceHandle: number,
    _label: string,
    _entryPoint: string,
    _shaderTarget: string,
    _shaderSource: string,
    _spirvWordCount: number,
    _workgroupSizeX: number,
    _workgroupSizeY: number,
  ): number => {
    return nextHandle++
  }

  const dispatchComputePass = (
    deviceHandle: number,
    pipelineHandle: number,
    workgroupsX: number,
    workgroupsY: number,
    workgroupsZ: number,
  ): boolean => {
    return (
      deviceHandle > 0 &&
      pipelineHandle > 0 &&
      workgroupsX > 0 &&
      workgroupsY > 0 &&
      workgroupsZ > 0
    )
  }

  const presentCanvas = (
    deviceHandle: number,
    outputTextureHandle: number,
    _frameIndex: number,
  ): number => {
    return deviceHandle > 0 && outputTextureHandle > 0 ? 0.25 : 0.0
  }

  const buildTreeSpatialGrid = (treeFloats: number[]): Uint32Array => {
    const grid = new Uint32Array(256 * 4)
    grid.fill(0xffffffff)
    const counts = new Uint8Array(256)
    const gridMinX = -56.0
    const gridMinZ = -60.0
    const cellSize = 7.0
    const treeCount = Math.floor(treeFloats.length / 8)
    for (let i = 0; i < treeCount; i++) {
      const base = i * 8
      const x = treeFloats[base] ?? 0
      const z = treeFloats[base + 2] ?? 0
      const crown = (treeFloats[base + 5] ?? 4.5) + 1.2
      const minCx = Math.max(0, Math.min(15, Math.floor((x - crown - gridMinX) / cellSize)))
      const maxCx = Math.max(0, Math.min(15, Math.floor((x + crown - gridMinX) / cellSize)))
      const minCz = Math.max(0, Math.min(15, Math.floor((z - crown - gridMinZ) / cellSize)))
      const maxCz = Math.max(0, Math.min(15, Math.floor((z + crown - gridMinZ) / cellSize)))
      for (let cz = minCz; cz <= maxCz; cz++) {
        for (let cx = minCx; cx <= maxCx; cx++) {
          const cell = cz * 16 + cx
          const slot = counts[cell] ?? 0
          if (slot < 4) {
            grid[cell * 4 + slot] = i
            counts[cell] = slot + 1
          }
        }
      }
    }
    return grid
  }

  const launchVoxelExplorer = (
    title: string,
    beamWgsl: string,
    primaryGbufferWgsl: string,
    deferredLightingWgsl: string,
    denoiseTaaWgsl: string,
    compositeWgsl: string,
    presetFloats: number[],
    treeFloats: number[],
    boulderFloats: number[],
    cameraLabels: string[],
    cameraFloats: number[],
  ): boolean => {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      return false
    }

    document.title = title
    document.documentElement.style.margin = '0'
    document.documentElement.style.padding = '0'
    document.documentElement.style.width = '100%'
    document.documentElement.style.height = '100%'
    document.documentElement.style.overflow = 'hidden'
    document.body.style.margin = '0'
    document.body.style.padding = '0'
    document.body.style.width = '100%'
    document.body.style.height = '100%'
    document.body.style.overflow = 'hidden'
    document.body.style.background = '#0b0f14'
    document.body.style.fontFamily =
      'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'

    const existingCanvas = document.getElementById('voxel-viewport')
    if (existingCanvas) {
      existingCanvas.remove()
    }
    const existingHud = document.getElementById('voxel-hud')
    if (existingHud) {
      existingHud.remove()
    }

    const canvas = document.createElement('canvas')
    canvas.id = 'voxel-viewport'
    const width = Math.max(320, Math.min(1280, Math.floor(window.innerWidth || 1280)))
    const height = Math.max(240, Math.min(720, Math.floor(window.innerHeight || 720)))
    canvas.width = width
    canvas.height = height
    canvas.style.width = '100vw'
    canvas.style.height = '100vh'
    canvas.style.display = 'block'
    canvas.style.cursor = 'crosshair'
    document.body.appendChild(canvas)

    const hud = document.createElement('div')
    hud.id = 'voxel-hud'
    hud.style.position = 'fixed'
    hud.style.left = '16px'
    hud.style.bottom = '16px'
    hud.style.padding = '8px 12px'
    hud.style.background = 'rgba(11, 15, 20, 0.72)'
    hud.style.color = '#e4e4e7'
    hud.style.fontSize = '12px'
    hud.style.lineHeight = '1.5'
    hud.style.borderRadius = '4px'
    hud.style.pointerEvents = 'none'
    hud.style.userSelect = 'none'
    hud.textContent = `${title} · Initializing WebGPU...`
    document.body.appendChild(hud)

    const cameraCount = Math.max(1, Math.floor(cameraFloats.length / 7))
    const treeCount = Math.floor(treeFloats.length / 8)
    const boulderCount = Math.floor(boulderFloats.length / 8)

    let activePreset = 0
    let camX = 0.0
    let camY = 2.0
    let camZ = 12.0
    let yaw = 0.0
    let pitch = 0.0
    let fovRadians = (54.0 * Math.PI) / 180.0
    let accumCount = 0

    const applyCameraPreset = (index: number): void => {
      const clamped = Math.max(0, Math.min(cameraCount - 1, index))
      activePreset = clamped
      const base = clamped * 7
      camX = cameraFloats[base] ?? -1.8
      camY = cameraFloats[base + 1] ?? 2.35
      camZ = cameraFloats[base + 2] ?? 13.8
      const tx = cameraFloats[base + 3] ?? 0.2
      const ty = cameraFloats[base + 4] ?? 8.2
      const tz = cameraFloats[base + 5] ?? -38.0
      const fovDeg = cameraFloats[base + 6] ?? 56.0
      fovRadians = (fovDeg * Math.PI) / 180.0
      const dx = tx - camX
      const dy = ty - camY
      const dz = tz - camZ
      const horiz = Math.hypot(dx, dz) || 1e-6
      yaw = Math.atan2(dx, -dz)
      pitch = Math.max(-1.52, Math.min(1.52, Math.atan2(dy, horiz)))
      accumCount = 0
    }

    applyCameraPreset(0)

    const keys: Record<string, boolean> = {}
    let dragging = false
    let lastMouseX = 0
    let lastMouseY = 0
    let lookDeltaX = 0
    let lookDeltaY = 0
    let zoomDelta = 0

    window.addEventListener('keydown', (event: KeyboardEvent) => {
      const k = event.key.toLowerCase()
      keys[k] = true
      if (k >= '1' && k <= '9') {
        const idx = parseInt(k, 10) - 1
        if (idx < cameraCount) {
          applyCameraPreset(idx)
        }
      }
    })

    window.addEventListener('keyup', (event: KeyboardEvent) => {
      keys[event.key.toLowerCase()] = false
    })

    canvas.addEventListener('click', () => {
      if (document.pointerLockElement !== canvas && typeof canvas.requestPointerLock === 'function') {
        try {
          canvas.requestPointerLock()
        } catch {
          // Ignore pointer lock rejection in headless environments.
        }
      }
    })

    canvas.addEventListener('mousedown', (event: MouseEvent) => {
      dragging = true
      lastMouseX = event.clientX
      lastMouseY = event.clientY
    })

    window.addEventListener('mouseup', () => {
      dragging = false
    })

    window.addEventListener('mousemove', (event: MouseEvent) => {
      if (document.pointerLockElement === canvas) {
        lookDeltaX += event.movementX || 0
        lookDeltaY -= event.movementY || 0
      } else if (dragging) {
        lookDeltaX += event.clientX - lastMouseX
        lookDeltaY -= event.clientY - lastMouseY
        lastMouseX = event.clientX
        lastMouseY = event.clientY
      }
    })

    canvas.addEventListener(
      'wheel',
      (event: WheelEvent) => {
        event.preventDefault()
        zoomDelta += -Math.sign(event.deltaY) * Math.min(2.0, Math.abs(event.deltaY) * 0.01)
      },
      { passive: false },
    )

    const stateHandle = {
      ready: false,
      error: '',
      frames: 0,
      lastFrameMs: 0,
      width,
      height,
      presetIndex: 0,
      setPreset: applyCameraPreset,
    }
    ;(window as unknown as Record<string, unknown>).__VOXEL_EXPLORER__ = stateHandle

    const bootGpu = async (): Promise<void> => {
      const nav = navigator as Navigator & { gpu?: GPU }
      if (!nav.gpu) {
        stateHandle.error = 'WebGPU is unavailable in this browser'
        hud.textContent = `${title} · WebGPU unavailable (enable Chrome WebGPU)`
        return
      }

      const adapter = await nav.gpu.requestAdapter({ powerPreference: 'high-performance' })
      if (!adapter) {
        stateHandle.error = 'No WebGPU adapter found'
        hud.textContent = `${title} · No WebGPU adapter found`
        return
      }

      const device = await adapter.requestDevice()
      const context = canvas.getContext('webgpu') as GPUCanvasContext | null
      if (!context) {
        stateHandle.error = 'Failed to acquire WebGPU canvas context'
        hud.textContent = `${title} · Failed to acquire WebGPU canvas context`
        return
      }

      const canvasFormat = nav.gpu.getPreferredCanvasFormat()
      context.configure({
        device,
        format: canvasFormat,
        alphaMode: 'opaque',
      })

      const uniformBuffer = device.createBuffer({
        label: 'world-uniforms',
        size: 56 * 4,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      })

      const treeData = new Float32Array(Math.max(8, treeFloats.length))
      for (let i = 0; i < treeFloats.length; i++) {
        treeData[i] = treeFloats[i] ?? 0
      }
      const treeBuffer = device.createBuffer({
        label: 'world-trees',
        size: treeData.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      })
      device.queue.writeBuffer(treeBuffer, 0, treeData)

      const boulderData = new Float32Array(Math.max(8, boulderFloats.length))
      for (let i = 0; i < boulderFloats.length; i++) {
        boulderData[i] = boulderFloats[i] ?? 0
      }
      const boulderBuffer = device.createBuffer({
        label: 'world-boulders',
        size: boulderData.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      })
      device.queue.writeBuffer(boulderBuffer, 0, boulderData)

      const treeGridData = buildTreeSpatialGrid(treeFloats)
      const treeGridBuffer = device.createBuffer({
        label: 'world-tree-grid',
        size: treeGridData.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      })
      device.queue.writeBuffer(treeGridBuffer, 0, treeGridData)

      const beamWidth = Math.ceil(width / 8)
      const beamHeight = Math.ceil(height / 8)
      const texUsage = GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING

      const beamTex = device.createTexture({
        label: 'beam-depth',
        size: [beamWidth, beamHeight],
        format: 'r32float',
        usage: texUsage,
      })
      const gbufDepth = device.createTexture({
        label: 'gbuf-depth',
        size: [width, height],
        format: 'r32float',
        usage: texUsage,
      })
      const gbufNormalRough = device.createTexture({
        label: 'gbuf-normal-rough',
        size: [width, height],
        format: 'rgba16float',
        usage: texUsage,
      })
      const gbufAlbedoMat = device.createTexture({
        label: 'gbuf-albedo-mat',
        size: [width, height],
        format: 'rgba16float',
        usage: texUsage,
      })
      const gbufExtra = device.createTexture({
        label: 'gbuf-extra',
        size: [width, height],
        format: 'rgba16float',
        usage: texUsage,
      })
      const hdrOut = device.createTexture({
        label: 'hdr-lighting',
        size: [width, height],
        format: 'rgba16float',
        usage: texUsage,
      })
      const historyA = device.createTexture({
        label: 'history-a',
        size: [width, height],
        format: 'rgba16float',
        usage: texUsage,
      })
      const historyB = device.createTexture({
        label: 'history-b',
        size: [width, height],
        format: 'rgba16float',
        usage: texUsage,
      })

      const beamPipeline = device.createComputePipeline({
        label: 'pass-0-beam',
        layout: 'auto',
        compute: {
          module: device.createShaderModule({ label: 'beam-wgsl', code: beamWgsl }),
          entryPoint: 'mainBeam',
        },
      })
      const primaryPipeline = device.createComputePipeline({
        label: 'pass-1-primary-gbuffer',
        layout: 'auto',
        compute: {
          module: device.createShaderModule({ label: 'primary-wgsl', code: primaryGbufferWgsl }),
          entryPoint: 'mainPrimaryGBuffer',
        },
      })
      const lightingPipeline = device.createComputePipeline({
        label: 'pass-2-deferred-lighting',
        layout: 'auto',
        compute: {
          module: device.createShaderModule({ label: 'lighting-wgsl', code: deferredLightingWgsl }),
          entryPoint: 'mainDeferredLighting',
        },
      })
      const taaPipeline = device.createComputePipeline({
        label: 'pass-3-denoise-taa',
        layout: 'auto',
        compute: {
          module: device.createShaderModule({ label: 'taa-wgsl', code: denoiseTaaWgsl }),
          entryPoint: 'mainDenoiseTaa',
        },
      })
      const compositeModule = device.createShaderModule({
        label: 'composite-wgsl',
        code: compositeWgsl,
      })
      const compositePipeline = device.createRenderPipeline({
        label: 'pass-4-composite',
        layout: 'auto',
        vertex: { module: compositeModule, entryPoint: 'vsMain' },
        fragment: {
          module: compositeModule,
          entryPoint: 'mainComposite',
          targets: [{ format: canvasFormat }],
        },
        primitive: { topology: 'triangle-list' },
      })

      const bgBeam = device.createBindGroup({
        layout: beamPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniformBuffer } },
          { binding: 1, resource: { buffer: treeBuffer } },
          { binding: 2, resource: { buffer: boulderBuffer } },
          { binding: 3, resource: beamTex.createView() },
        ],
      })

      const bgPrimary = device.createBindGroup({
        layout: primaryPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniformBuffer } },
          { binding: 1, resource: { buffer: treeBuffer } },
          { binding: 2, resource: { buffer: boulderBuffer } },
          { binding: 3, resource: beamTex.createView() },
          { binding: 4, resource: gbufDepth.createView() },
          { binding: 5, resource: gbufNormalRough.createView() },
          { binding: 6, resource: gbufAlbedoMat.createView() },
          { binding: 7, resource: gbufExtra.createView() },
          { binding: 8, resource: { buffer: treeGridBuffer } },
        ],
      })

      const bgLighting = device.createBindGroup({
        layout: lightingPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniformBuffer } },
          { binding: 1, resource: { buffer: treeBuffer } },
          { binding: 2, resource: { buffer: boulderBuffer } },
          { binding: 3, resource: gbufDepth.createView() },
          { binding: 4, resource: gbufNormalRough.createView() },
          { binding: 5, resource: gbufAlbedoMat.createView() },
          { binding: 6, resource: gbufExtra.createView() },
          { binding: 7, resource: hdrOut.createView() },
        ],
      })

      const bgTaa = [
        device.createBindGroup({
          layout: taaPipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: uniformBuffer } },
            { binding: 1, resource: hdrOut.createView() },
            { binding: 2, resource: historyA.createView() },
            { binding: 3, resource: gbufDepth.createView() },
            { binding: 4, resource: gbufNormalRough.createView() },
            { binding: 5, resource: historyB.createView() },
          ],
        }),
        device.createBindGroup({
          layout: taaPipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: uniformBuffer } },
            { binding: 1, resource: hdrOut.createView() },
            { binding: 2, resource: historyB.createView() },
            { binding: 3, resource: gbufDepth.createView() },
            { binding: 4, resource: gbufNormalRough.createView() },
            { binding: 5, resource: historyA.createView() },
          ],
        }),
      ]

      const bgComposite = [
        device.createBindGroup({
          layout: compositePipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: uniformBuffer } },
            { binding: 1, resource: historyB.createView() },
          ],
        }),
        device.createBindGroup({
          layout: compositePipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: uniformBuffer } },
            { binding: 1, resource: historyA.createView() },
          ],
        }),
      ]

      const uniforms = new Float32Array(56)
      const aspect = width / height
      const wgBeamX = Math.ceil(beamWidth / 8)
      const wgBeamY = Math.ceil(beamHeight / 8)
      const wgFullX = Math.ceil(width / 8)
      const wgFullY = Math.ceil(height / 8)

      const sunDirX = presetFloats[0] ?? 0.58
      const sunDirY = presetFloats[1] ?? 0.52
      const sunDirZ = presetFloats[2] ?? -0.62
      const sunRad = presetFloats[3] ?? 4.9
      const sunColX = presetFloats[4] ?? 1.0
      const sunColY = presetFloats[5] ?? 0.93
      const sunColZ = presetFloats[6] ?? 0.82
      const exposure = presetFloats[7] ?? 1.16
      const zenX = presetFloats[8] ?? 0.14
      const zenY = presetFloats[9] ?? 0.34
      const zenZ = presetFloats[10] ?? 0.78
      const rayleigh = presetFloats[11] ?? 1.24
      const horX = presetFloats[12] ?? 0.62
      const horY = presetFloats[13] ?? 0.74
      const horZ = presetFloats[14] ?? 0.88
      const mie = presetFloats[15] ?? 0.88
      const gndX = presetFloats[16] ?? 0.32
      const gndY = presetFloats[17] ?? 0.27
      const gndZ = presetFloats[18] ?? 0.15
      const fogDensity = presetFloats[19] ?? 0.00095
      const godRay = presetFloats[20] ?? 0.18
      const ambientFloor = presetFloats[21] ?? 0.03
      const massifX = presetFloats[22] ?? 12.0
      const massifZ = presetFloats[23] ?? -340.0
      const massifPeak = presetFloats[24] ?? 190.0
      const massifRadius = presetFloats[25] ?? 250.0
      const cabinX = presetFloats[26] ?? -14.0
      const cabinY = presetFloats[27] ?? 0.4
      const cabinZ = presetFloats[28] ?? -12.0
      const cabinYaw = presetFloats[29] ?? 0.42

      let ping = 0
      let startMs = performance.now()
      let lastMs = startMs
      let smoothFps = 60.0

      stateHandle.ready = true

      const frame = (nowMs: number): void => {
        const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastMs) * 0.001))
        const frameMs = Math.max(0.1, nowMs - lastMs)
        lastMs = nowMs
        smoothFps = smoothFps * 0.9 + (1000.0 / frameMs) * 0.1

        let moved = false
        if (lookDeltaX !== 0 || lookDeltaY !== 0) {
          yaw += lookDeltaX * 0.0025
          pitch = Math.max(-1.52, Math.min(1.52, pitch + lookDeltaY * 0.0025))
          lookDeltaX = 0
          lookDeltaY = 0
          moved = true
        }

        const cp = Math.cos(pitch)
        const fwdX = Math.sin(yaw) * cp
        const fwdY = Math.sin(pitch)
        const fwdZ = -Math.cos(yaw) * cp
        const rightLen = Math.hypot(fwdZ, -fwdX) || 1.0
        const rightX = -fwdZ / rightLen
        const rightY = 0.0
        const rightZ = fwdX / rightLen
        const upX = rightY * fwdZ - rightZ * fwdY
        const upY = rightZ * fwdX - rightX * fwdZ
        const upZ = rightX * fwdY - rightY * fwdX

        const speed = (keys['shift'] ? 14.0 : 5.5) * dt
        let fwdMove = 0
        let rightMove = 0
        let upMove = 0
        if (keys['w'] || keys['arrowup']) fwdMove += 1
        if (keys['s'] || keys['arrowdown']) fwdMove -= 1
        if (keys['d'] || keys['arrowright']) rightMove += 1
        if (keys['a'] || keys['arrowleft']) rightMove -= 1
        if (keys['e'] || keys[' ']) upMove += 1
        if (keys['q']) upMove -= 1

        if (fwdMove !== 0 || rightMove !== 0 || upMove !== 0 || zoomDelta !== 0) {
          const totalFwd = fwdMove * speed + zoomDelta * 1.4
          camX += fwdX * totalFwd + rightX * rightMove * speed
          camY += fwdY * totalFwd + upMove * speed
          camZ += fwdZ * totalFwd + rightZ * rightMove * speed
          zoomDelta = 0
          moved = true
        }

        if (moved) {
          accumCount = 0
        } else {
          accumCount = Math.min(64, accumCount + 1)
        }

        let jitterX = 0.0
        let jitterY = 0.0
        if (accumCount > 0) {
          const n = accumCount
          jitterX = ((0.5 + 0.7548776662466927 * n) % 1.0) - 0.5
          jitterY = ((0.5 + 0.5698402909980532 * n) % 1.0) - 0.5
        }

        const timeSeconds = (nowMs - startMs) * 0.001

        uniforms[0] = camX
        uniforms[1] = camY
        uniforms[2] = camZ
        uniforms[3] = timeSeconds
        uniforms[4] = fwdX
        uniforms[5] = fwdY
        uniforms[6] = fwdZ
        uniforms[7] = fovRadians
        uniforms[8] = rightX
        uniforms[9] = rightY
        uniforms[10] = rightZ
        uniforms[11] = aspect
        uniforms[12] = upX
        uniforms[13] = upY
        uniforms[14] = upZ
        uniforms[15] = jitterX
        uniforms[16] = width
        uniforms[17] = height
        uniforms[18] = accumCount
        uniforms[19] = 0.0
        uniforms[20] = sunDirX
        uniforms[21] = sunDirY
        uniforms[22] = sunDirZ
        uniforms[23] = sunRad
        uniforms[24] = sunColX
        uniforms[25] = sunColY
        uniforms[26] = sunColZ
        uniforms[27] = exposure
        uniforms[28] = zenX
        uniforms[29] = zenY
        uniforms[30] = zenZ
        uniforms[31] = rayleigh
        uniforms[32] = horX
        uniforms[33] = horY
        uniforms[34] = horZ
        uniforms[35] = mie
        uniforms[36] = gndX
        uniforms[37] = gndY
        uniforms[38] = gndZ
        uniforms[39] = fogDensity
        uniforms[40] = godRay
        uniforms[41] = ambientFloor
        uniforms[42] = treeCount
        uniforms[43] = boulderCount
        uniforms[44] = massifX
        uniforms[45] = massifZ
        uniforms[46] = massifPeak
        uniforms[47] = massifRadius
        uniforms[48] = cabinX
        uniforms[49] = cabinY
        uniforms[50] = cabinZ
        uniforms[51] = cabinYaw
        uniforms[52] = jitterY
        uniforms[53] = 0.0
        uniforms[54] = 0.0
        uniforms[55] = 0.0

        device.queue.writeBuffer(uniformBuffer, 0, uniforms)

        const encoder = device.createCommandEncoder()

        const pass0 = encoder.beginComputePass({ label: 'pass-0-beam' })
        pass0.setPipeline(beamPipeline)
        pass0.setBindGroup(0, bgBeam)
        pass0.dispatchWorkgroups(wgBeamX, wgBeamY, 1)
        pass0.end()

        const pass1 = encoder.beginComputePass({ label: 'pass-1-primary-gbuffer' })
        pass1.setPipeline(primaryPipeline)
        pass1.setBindGroup(0, bgPrimary)
        pass1.dispatchWorkgroups(wgFullX, wgFullY, 1)
        pass1.end()

        const pass2 = encoder.beginComputePass({ label: 'pass-2-deferred-lighting' })
        pass2.setPipeline(lightingPipeline)
        pass2.setBindGroup(0, bgLighting)
        pass2.dispatchWorkgroups(wgFullX, wgFullY, 1)
        pass2.end()

        const pass3 = encoder.beginComputePass({ label: 'pass-3-denoise-taa' })
        pass3.setPipeline(taaPipeline)
        pass3.setBindGroup(0, bgTaa[ping]!)
        pass3.dispatchWorkgroups(wgFullX, wgFullY, 1)
        pass3.end()

        const swapView = context.getCurrentTexture().createView()
        const pass4 = encoder.beginRenderPass({
          label: 'pass-4-composite',
          colorAttachments: [
            {
              view: swapView,
              clearValue: { r: 0.05, g: 0.08, b: 0.14, a: 1.0 },
              loadOp: 'clear',
              storeOp: 'store',
            },
          ],
        })
        pass4.setPipeline(compositePipeline)
        pass4.setBindGroup(0, bgComposite[ping]!)
        pass4.draw(3, 1, 0, 0)
        pass4.end()

        device.queue.submit([encoder.finish()])
        ping = 1 - ping

        stateHandle.frames += 1
        stateHandle.lastFrameMs = frameMs
        stateHandle.presetIndex = activePreset

        if (stateHandle.frames === 1 || stateHandle.frames % 10 === 0) {
          const presetName = cameraLabels[activePreset] ?? `Preset ${activePreset + 1}`
          hud.textContent = `${presetName} (${activePreset + 1}/${cameraCount}) · ${smoothFps.toFixed(0)} FPS (${frameMs.toFixed(1)} ms) · ${width}×${height} · Click: Look · WASD/QE: Move · Shift: Fast · Scroll: Zoom · 1-${cameraCount}: Presets`
        }

        window.requestAnimationFrame(frame)
      }

      window.requestAnimationFrame(frame)
    }

    bootGpu().catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err)
      stateHandle.error = msg
      hud.textContent = `${title} · WebGPU error: ${msg}`
    })

    return true
  }

  return {
    createDevice,
    adapterName,
    createStorageTexture,
    createUniformBuffer,
    compileComputePipeline,
    dispatchComputePass,
    presentCanvas,
    launchVoxelExplorer,
  }
})()
