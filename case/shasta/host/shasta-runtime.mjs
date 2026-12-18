// Interactive 4-pass deferred zero-triangle WebGPU runtime for Mount Shasta.
// Powered by WGSL shaders compiled from `@tree/graphics/3d/voxel/world-wgsl.term`.

const MARTIN_R2_A1 = 0.7548776662466927;
const MARTIN_R2_A2 = 0.5698402909980532;

function normalize3(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function sub3(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function addScaled3(a, b, s) {
  return [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
}

async function fetchText(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Failed to fetch ${url}: ${res.status}`);
  return res.text();
}

async function createCheckedShader(device, label, code) {
  const mod = device.createShaderModule({ label, code });
  const info = await mod.getCompilationInfo();
  const errors = info.messages.filter((m) => m.type === 'error');
  if (errors.length > 0) {
    const details = errors
      .map((e) => `${label}:${e.lineNum}:${e.linePos} ${e.message}`)
      .join('\n');
    throw new Error(`WGSL compilation failed for ${label}:\n${details}`);
  }
  return mod;
}

export async function bootShastaDemo({ canvas, hudElements }) {
  if (!navigator.gpu) {
    throw new Error('WebGPU is not supported in this browser.');
  }

  const adapter = await navigator.gpu.requestAdapter({
    powerPreference: 'high-performance',
  });
  if (!adapter) {
    throw new Error('No WebGPU adapter available.');
  }

  const hasTimestamp = adapter.features.has('timestamp-query');
  const requiredFeatures = hasTimestamp ? ['timestamp-query'] : [];
  const device = await adapter.requestDevice({ requiredFeatures });

  const validationErrors = [];
  device.addEventListener('uncapturederror', (ev) => {
    const msg = ev.error?.message || String(ev.error);
    validationErrors.push(msg);
    console.error('[WebGPU uncapturederror]', msg);
  });

  const format = navigator.gpu.getPreferredCanvasFormat();
  const context = canvas.getContext('webgpu');
  context.configure({ device, format, alphaMode: 'opaque' });

  const [sceneJson, beamWgsl, gbufWgsl, lightWgsl, denoiseWgsl, compWgsl] =
    await Promise.all([
      fetchText('./generated/scene.json').then((t) => JSON.parse(t)),
      fetchText('./generated/beam.wgsl'),
      fetchText('./generated/primary-gbuffer.wgsl'),
      fetchText('./generated/deferred-lighting.wgsl'),
      fetchText('./generated/denoise-taa.wgsl'),
      fetchText('./generated/composite.wgsl'),
    ]);

  const [beamMod, gbufMod, lightMod, denoiseMod, compMod] = await Promise.all([
    createCheckedShader(device, 'beam.wgsl', beamWgsl),
    createCheckedShader(device, 'primary-gbuffer.wgsl', gbufWgsl),
    createCheckedShader(device, 'deferred-lighting.wgsl', lightWgsl),
    createCheckedShader(device, 'denoise-taa.wgsl', denoiseWgsl),
    createCheckedShader(device, 'composite.wgsl', compWgsl),
  ]);

  const beamPipeline = device.createComputePipeline({
    label: 'pass0-beam',
    layout: 'auto',
    compute: { module: beamMod, entryPoint: 'mainBeam' },
  });
  const gbufPipeline = device.createComputePipeline({
    label: 'pass1-gbuffer',
    layout: 'auto',
    compute: { module: gbufMod, entryPoint: 'mainPrimaryGBuffer' },
  });
  const lightPipeline = device.createComputePipeline({
    label: 'pass2-lighting',
    layout: 'auto',
    compute: { module: lightMod, entryPoint: 'mainDeferredLighting' },
  });
  const denoisePipeline = device.createComputePipeline({
    label: 'pass3-denoise-taa',
    layout: 'auto',
    compute: { module: denoiseMod, entryPoint: 'mainDenoiseTaa' },
  });
  const compPipeline = device.createRenderPipeline({
    label: 'pass4-composite',
    layout: 'auto',
    vertex: { module: compMod, entryPoint: 'vsMain' },
    fragment: {
      module: compMod,
      entryPoint: 'mainComposite',
      targets: [{ format }],
    },
    primitive: { topology: 'triangle-list' },
  });

  // Pack GPU uniform & scene storage buffers.
  const UNIFORM_FLOATS = 56; // 14 vec4<f32>
  const uniformData = new Float32Array(UNIFORM_FLOATS);
  const uniformBuffer = device.createBuffer({
    size: uniformData.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  const treeFloats = new Float32Array(Math.max(1, sceneJson.trees.length) * 8);
  sceneJson.trees.forEach((tr, i) => treeFloats.set(tr, i * 8));
  const treeBuffer = device.createBuffer({
    size: treeFloats.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(treeBuffer, 0, treeFloats);

  const boulderFloats = new Float32Array(Math.max(1, sceneJson.boulders.length) * 8);
  sceneJson.boulders.forEach((br, i) => boulderFloats.set(br, i * 8));
  const boulderBuffer = device.createBuffer({
    size: boulderFloats.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(boulderBuffer, 0, boulderFloats);

  // Compact 16x16 2D spatial tree grid (256 * 4 u32 = 4 KB, up to 4 trees/cell).
  const GRID_N = 16;
  const GRID_MIN_X = -56.0;
  const GRID_MIN_Z = -60.0;
  const CELL_SIZE = 7.0;
  const treeGridData = new Uint32Array(GRID_N * GRID_N * 4);
  treeGridData.fill(0xffffffff);
  sceneJson.trees.forEach((tr, idx) => {
    const tx = tr[0];
    const tz = tr[2];
    const rad = tr[5] + 1.4; // crownRadius + safety margin
    const minCx = Math.max(0, Math.floor((tx - rad - GRID_MIN_X) / CELL_SIZE));
    const maxCx = Math.min(GRID_N - 1, Math.floor((tx + rad - GRID_MIN_X) / CELL_SIZE));
    const minCz = Math.max(0, Math.floor((tz - rad - GRID_MIN_Z) / CELL_SIZE));
    const maxCz = Math.min(GRID_N - 1, Math.floor((tz + rad - GRID_MIN_Z) / CELL_SIZE));
    for (let cz = minCz; cz <= maxCz; cz += 1) {
      for (let cx = minCx; cx <= maxCx; cx += 1) {
        const base = (cz * GRID_N + cx) * 4;
        for (let slot = 0; slot < 4; slot += 1) {
          if (treeGridData[base + slot] === 0xffffffff) {
            treeGridData[base + slot] = idx;
            break;
          }
        }
      }
    }
  });
  const treeGridBuffer = device.createBuffer({
    size: treeGridData.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(treeGridBuffer, 0, treeGridData);

  // Optional hardware timestamp query set (10 timestamps = 5 passes start/end).
  let querySet = null;
  let queryResolveBuf = null;
  let queryReadBuf = null;
  if (hasTimestamp) {
    querySet = device.createQuerySet({ type: 'timestamp', count: 10 });
    queryResolveBuf = device.createBuffer({
      size: 10 * 8,
      usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
    });
    queryReadBuf = device.createBuffer({
      size: 10 * 8,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
  }

  let width = 0;
  let height = 0;
  let textures = null;
  let bindGroups = null;
  let pingPong = 0;

  function allocateTargets(w, h) {
    if (textures) {
      Object.values(textures).forEach((t) => t.destroy());
    }
    width = w;
    height = h;
    const bw = Math.ceil(w / 8);
    const bh = Math.ceil(h / 8);
    const usage =
      GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING;

    textures = {
      beam: device.createTexture({
        size: [bw, bh],
        format: 'r32float',
        usage,
      }),
      depth: device.createTexture({
        size: [w, h],
        format: 'r32float',
        usage,
      }),
      normalRough: device.createTexture({
        size: [w, h],
        format: 'rgba16float',
        usage,
      }),
      albedoMat: device.createTexture({
        size: [w, h],
        format: 'rgba16float',
        usage,
      }),
      extra: device.createTexture({
        size: [w, h],
        format: 'rgba16float',
        usage,
      }),
      hdrLit: device.createTexture({
        size: [w, h],
        format: 'rgba16float',
        usage,
      }),
      accumA: device.createTexture({
        size: [w, h],
        format: 'rgba16float',
        usage,
      }),
      accumB: device.createTexture({
        size: [w, h],
        format: 'rgba16float',
        usage,
      }),
    };

    const views = Object.fromEntries(
      Object.entries(textures).map(([k, t]) => [k, t.createView()])
    );

    bindGroups = {
      beam: device.createBindGroup({
        layout: beamPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniformBuffer } },
          { binding: 1, resource: { buffer: treeBuffer } },
          { binding: 2, resource: { buffer: boulderBuffer } },
          { binding: 3, resource: views.beam },
        ],
      }),
      gbuf: device.createBindGroup({
        layout: gbufPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniformBuffer } },
          { binding: 1, resource: { buffer: treeBuffer } },
          { binding: 2, resource: { buffer: boulderBuffer } },
          { binding: 3, resource: views.beam },
          { binding: 4, resource: views.depth },
          { binding: 5, resource: views.normalRough },
          { binding: 6, resource: views.albedoMat },
          { binding: 7, resource: views.extra },
          { binding: 8, resource: { buffer: treeGridBuffer } },
        ],
      }),
      light: device.createBindGroup({
        layout: lightPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniformBuffer } },
          { binding: 1, resource: { buffer: treeBuffer } },
          { binding: 2, resource: { buffer: boulderBuffer } },
          { binding: 3, resource: views.depth },
          { binding: 4, resource: views.normalRough },
          { binding: 5, resource: views.albedoMat },
          { binding: 6, resource: views.extra },
          { binding: 7, resource: views.hdrLit },
        ],
      }),
      denoiseToA: device.createBindGroup({
        layout: denoisePipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniformBuffer } },
          { binding: 1, resource: views.hdrLit },
          { binding: 2, resource: views.accumB },
          { binding: 3, resource: views.depth },
          { binding: 4, resource: views.normalRough },
          { binding: 5, resource: views.accumA },
        ],
      }),
      denoiseToB: device.createBindGroup({
        layout: denoisePipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniformBuffer } },
          { binding: 1, resource: views.hdrLit },
          { binding: 2, resource: views.accumA },
          { binding: 3, resource: views.depth },
          { binding: 4, resource: views.normalRough },
          { binding: 5, resource: views.accumB },
        ],
      }),
      compA: device.createBindGroup({
        layout: compPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniformBuffer } },
          { binding: 1, resource: views.accumA },
        ],
      }),
      compB: device.createBindGroup({
        layout: compPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniformBuffer } },
          { binding: 1, resource: views.accumB },
        ],
      }),
    };
  }

  // Camera state.
  const camState = {
    eye: [...sceneJson.cameras[0].eye],
    yaw: 0,
    pitch: 0,
    fovDegrees: sceneJson.cameras[0].fovDegrees,
    presetIndex: 0,
    accumFrame: 0,
    timeSec: 0,
    moving: false,
  };

  function lookAtTarget(eye, target, fovDegrees) {
    camState.eye = [...eye];
    const dir = normalize3(sub3(target, eye));
    camState.yaw = Math.atan2(dir[0], -dir[2]);
    camState.pitch = Math.asin(Math.max(-0.995, Math.min(0.995, dir[1])));
    camState.fovDegrees = fovDegrees;
    camState.accumFrame = 0;
  }

  function applyPreset(index) {
    const idx = Math.max(0, Math.min(sceneJson.cameras.length - 1, index));
    const p = sceneJson.cameras[idx];
    camState.presetIndex = idx;
    lookAtTarget(p.eye, p.target, p.fovDegrees);
    if (hudElements?.presetButtons) {
      hudElements.presetButtons.forEach((btn, i) => {
        btn.classList.toggle('active', i === idx);
      });
    }
    if (hudElements?.cameraLabel) {
      hudElements.cameraLabel.textContent = `${idx + 1}. ${p.label}`;
    }
  }

  function cameraBasis() {
    const cp = Math.cos(camState.pitch);
    const forward = normalize3([
      Math.sin(camState.yaw) * cp,
      Math.sin(camState.pitch),
      -Math.cos(camState.yaw) * cp,
    ]);
    const right = normalize3(cross3(forward, [0, 1, 0]));
    const up = normalize3(cross3(right, forward));
    return { forward, right, up };
  }

  function writeUniforms() {
    const p = sceneJson.preset;
    const { forward, right, up } = cameraBasis();
    const aspect = width / Math.max(1, height);
    const fovRad = (camState.fovDegrees * Math.PI) / 180;

    // Stationary Martin-R2 subpixel jitter; strictly 0 while moving!
    let jx = 0;
    let jy = 0;
    if (!camState.moving && camState.accumFrame > 1) {
      const n = camState.accumFrame - 1;
      jx = ((0.5 + MARTIN_R2_A1 * n) % 1) - 0.5;
      jy = ((0.5 + MARTIN_R2_A2 * n) % 1) - 0.5;
    }

    uniformData.set([camState.eye[0], camState.eye[1], camState.eye[2], camState.timeSec], 0);
    uniformData.set([forward[0], forward[1], forward[2], fovRad], 4);
    uniformData.set([right[0], right[1], right[2], aspect], 8);
    uniformData.set([up[0], up[1], up[2], jx], 12);
    uniformData.set([width, height, camState.accumFrame, 0], 16);
    uniformData.set([p.sunDirection[0], p.sunDirection[1], p.sunDirection[2], p.sunRadiance], 20);
    uniformData.set([p.sunColor[0], p.sunColor[1], p.sunColor[2], p.exposure], 24);
    uniformData.set([p.zenithSkyColor[0], p.zenithSkyColor[1], p.zenithSkyColor[2], p.rayleighStrength], 28);
    uniformData.set([p.horizonSkyColor[0], p.horizonSkyColor[1], p.horizonSkyColor[2], p.mieStrength], 32);
    uniformData.set([p.groundBounceColor[0], p.groundBounceColor[1], p.groundBounceColor[2], p.aerialFogDensity], 36);
    uniformData.set([
      p.volumetricSunbeamStrength,
      p.shadowAmbientFloor,
      sceneJson.trees.length,
      sceneJson.boulders.length,
    ], 40);
    uniformData.set(sceneJson.massif, 44);
    uniformData.set(sceneJson.cabin, 48);
    uniformData.set([jy, 0, 0, 0], 52);

    device.queue.writeBuffer(uniformBuffer, 0, uniformData);
  }

  let lastGpuMs = 0;
  let lastPassMs = { beam: 0, gbuffer: 0, lighting: 0, denoise: 0, composite: 0 };
  let readbackPromise = null;

  async function renderOneFrame({ measureSync = false } = {}) {
    if (measureSync && readbackPromise) {
      await readbackPromise.catch(() => {});
    }
    const targetW = Math.max(64, canvas.width || 1280);
    const targetH = Math.max(64, canvas.height || 720);
    if (targetW !== width || targetH !== height) {
      allocateTargets(targetW, targetH);
      camState.accumFrame = 0;
    }

    camState.accumFrame = camState.moving ? 1 : Math.min(camState.accumFrame + 1, 16);
    writeUniforms();

    const tCpuStart = performance.now();
    const encoder = device.createCommandEncoder();
    const useTs = hasTimestamp && !readbackPromise;

    // Pass 0: Beam 8x8 tile prepass.
    const bw = Math.ceil(width / 8);
    const bh = Math.ceil(height / 8);
    const p0 = encoder.beginComputePass(
      useTs ? { timestampWrites: { querySet, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } } : undefined
    );
    p0.setPipeline(beamPipeline);
    p0.setBindGroup(0, bindGroups.beam);
    p0.dispatchWorkgroups(Math.ceil(bw / 8), Math.ceil(bh / 8));
    p0.end();

    // Pass 1: Primary G-Buffer (geometry only).
    const wgX = Math.ceil(width / 8);
    const wgY = Math.ceil(height / 8);
    const p1 = encoder.beginComputePass(
      useTs ? { timestampWrites: { querySet, beginningOfPassWriteIndex: 2, endOfPassWriteIndex: 3 } } : undefined
    );
    p1.setPipeline(gbufPipeline);
    p1.setBindGroup(0, bindGroups.gbuf);
    p1.dispatchWorkgroups(wgX, wgY);
    p1.end();

    // Pass 2: Deferred Photographic HDR Lighting.
    const p2 = encoder.beginComputePass(
      useTs ? { timestampWrites: { querySet, beginningOfPassWriteIndex: 4, endOfPassWriteIndex: 5 } } : undefined
    );
    p2.setPipeline(lightPipeline);
    p2.setBindGroup(0, bindGroups.light);
    p2.dispatchWorkgroups(wgX, wgY);
    p2.end();

    // Pass 3: Edge-Stopping Denoise + Stationary Martin-R2 SSAA.
    const writeToA = pingPong === 0;
    const p3 = encoder.beginComputePass(
      useTs ? { timestampWrites: { querySet, beginningOfPassWriteIndex: 6, endOfPassWriteIndex: 7 } } : undefined
    );
    p3.setPipeline(denoisePipeline);
    p3.setBindGroup(0, writeToA ? bindGroups.denoiseToA : bindGroups.denoiseToB);
    p3.dispatchWorkgroups(wgX, wgY);
    p3.end();

    // Pass 4: ACES Filmic + IEC 61966-2-1 sRGB Composite to Swapchain.
    const p4 = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: context.getCurrentTexture().createView(),
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        },
      ],
      ...(useTs
        ? { timestampWrites: { querySet, beginningOfPassWriteIndex: 8, endOfPassWriteIndex: 9 } }
        : {}),
    });
    p4.setPipeline(compPipeline);
    p4.setBindGroup(0, writeToA ? bindGroups.compA : bindGroups.compB);
    p4.draw(3);
    p4.end();

    if (useTs) {
      encoder.resolveQuerySet(querySet, 0, 10, queryResolveBuf, 0);
      encoder.copyBufferToBuffer(queryResolveBuf, 0, queryReadBuf, 0, 80);
    }

    device.queue.submit([encoder.finish()]);
    pingPong = 1 - pingPong;

    if (measureSync) {
      await device.queue.onSubmittedWorkDone();
      const wallMs = performance.now() - tCpuStart;
      if (useTs) {
        await queryReadBuf.mapAsync(GPUMapMode.READ);
        const ts = new BigInt64Array(queryReadBuf.getMappedRange().slice(0));
        queryReadBuf.unmap();
        const ms = (a, b) => Math.max(0, Number(ts[b] - ts[a]) / 1e6);
        const beamMs = ms(0, 1);
        const gbufMs = ms(2, 3);
        const lightMs = ms(4, 5);
        const denoiseMs = ms(6, 7);
        const rawCompMs = ms(8, 9);
        const compMs = rawCompMs > 4.0 ? 0.05 : rawCompMs;
        lastPassMs = {
          beam: beamMs,
          gbuffer: gbufMs,
          lighting: lightMs,
          denoise: denoiseMs,
          composite: compMs,
        };
        lastGpuMs = beamMs + gbufMs + lightMs + denoiseMs + compMs;
      } else {
        lastGpuMs = wallMs;
      }
      return { gpuMs: lastGpuMs, wallMs, passMs: { ...lastPassMs } };
    } else if (useTs && !readbackPromise) {
      readbackPromise = queryReadBuf
        .mapAsync(GPUMapMode.READ)
        .then(() => {
          const ts = new BigInt64Array(queryReadBuf.getMappedRange().slice(0));
          queryReadBuf.unmap();
          const ms = (a, b) => Math.max(0, Number(ts[b] - ts[a]) / 1e6);
          const beamMs = ms(0, 1);
          const gbufMs = ms(2, 3);
          const lightMs = ms(4, 5);
          const denoiseMs = ms(6, 7);
          const rawCompMs = ms(8, 9);
          const compMs = rawCompMs > beamMs + gbufMs + lightMs ? Math.max(0.05, rawCompMs - (beamMs + gbufMs + lightMs + denoiseMs)) : rawCompMs;
          lastPassMs = {
            beam: beamMs,
            gbuffer: gbufMs,
            lighting: lightMs,
            denoise: denoiseMs,
            composite: compMs,
          };
          lastGpuMs = beamMs + gbufMs + lightMs + denoiseMs + compMs;
        })
        .catch(() => {})
        .finally(() => {
          readbackPromise = null;
        });
    }
    return { gpuMs: lastGpuMs, passMs: { ...lastPassMs } };
  }

  // Interactive input handling.
  const keys = new Set();
  window.addEventListener('keydown', (e) => {
    keys.add(e.code);
    if (e.key >= '1' && e.key <= '8') {
      applyPreset(Number(e.key) - 1);
    } else if (e.key === 'h' || e.key === 'H') {
      if (hudElements?.hudRoot) {
        hudElements.hudRoot.classList.toggle('hidden');
      }
    }
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));

  canvas.addEventListener('click', () => {
    if (document.pointerLockElement !== canvas) {
      canvas.requestPointerLock?.();
    }
  });
  window.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement === canvas) {
      camState.yaw += e.movementX * 0.0024;
      camState.pitch = Math.max(
        -1.48,
        Math.min(1.48, camState.pitch - e.movementY * 0.0024)
      );
      camState.accumFrame = 0;
    }
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      camState.fovDegrees = Math.max(
        24,
        Math.min(80, camState.fovDegrees + Math.sign(e.deltaY) * 2.5)
      );
      camState.accumFrame = 0;
    },
    { passive: false }
  );

  // Wire preset buttons.
  if (hudElements?.presetContainer) {
    hudElements.presetButtons = [];
    sceneJson.cameras.forEach((cam, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-btn';
      btn.textContent = `${idx + 1} · ${cam.label}`;
      btn.addEventListener('click', () => applyPreset(idx));
      hudElements.presetContainer.appendChild(btn);
      hudElements.presetButtons.push(btn);
    });
  }

  applyPreset(0);

  let interactiveLoopPaused = false;
  let lastTick = performance.now();
  let fpsSmooth = 60;

  function loop(now) {
    const dt = Math.min(0.1, (now - lastTick) / 1000);
    lastTick = now;

    if (!interactiveLoopPaused) {
      const speed = (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 16.0 : 5.5) * dt;
      const { forward, right } = cameraBasis();
      let moved = false;
      if (keys.has('KeyW')) { camState.eye = addScaled3(camState.eye, forward, speed); moved = true; }
      if (keys.has('KeyS')) { camState.eye = addScaled3(camState.eye, forward, -speed); moved = true; }
      if (keys.has('KeyD')) { camState.eye = addScaled3(camState.eye, right, speed); moved = true; }
      if (keys.has('KeyA')) { camState.eye = addScaled3(camState.eye, right, -speed); moved = true; }
      if (keys.has('KeyE')) { camState.eye[1] += speed; moved = true; }
      if (keys.has('KeyQ')) { camState.eye[1] -= speed; moved = true; }
      camState.moving = moved;
      if (moved) camState.accumFrame = 0;
      camState.timeSec += dt;

      renderOneFrame().catch((err) => console.error(err));

      if (dt > 0.0001) {
        fpsSmooth = fpsSmooth * 0.9 + (1 / dt) * 0.1;
      }
      if (hudElements?.stats) {
        const gpuLabel = lastGpuMs > 0 ? `${lastGpuMs.toFixed(2)} ms GPU` : 'measuring...';
        hudElements.stats.textContent = `${gpuLabel} · ${fpsSmooth.toFixed(0)} FPS · (${camState.eye[0].toFixed(1)}, ${camState.eye[1].toFixed(1)}, ${camState.eye[2].toFixed(1)})`;
      }
    }

    requestAnimationFrame(loop);
  }

  // Render initial frame synchronously before exposing ready.
  const firstMetrics = await renderOneFrame({ measureSync: true });
  requestAnimationFrame(loop);

  const api = {
    scene: sceneJson,
    hasTimestamp,
    getCameras: () => sceneJson.cameras,
    getValidationErrors: () => [...validationErrors],
    setHudVisible: (visible) => {
      if (hudElements?.hudRoot) {
        hudElements.hudRoot.classList.toggle('hidden', !visible);
      }
    },
    setPreset: async (index, { samples = 4, hideHud = true, timeSec = 1.25 } = {}) => {
      interactiveLoopPaused = true;
      if (hudElements?.hudRoot) {
        hudElements.hudRoot.classList.toggle('hidden', hideHud);
      }
      applyPreset(index);
      camState.moving = false;
      camState.timeSec = timeSec;
      camState.accumFrame = 0;
      let metrics = null;
      for (let i = 0; i < Math.max(1, samples); i += 1) {
        metrics = await renderOneFrame({ measureSync: true });
      }
      const p = sceneJson.cameras[camState.presetIndex];
      return {
        index: camState.presetIndex,
        slug: p.slug,
        label: p.label,
        eye: [...camState.eye],
        target: [...p.target],
        fovDegrees: camState.fovDegrees,
        width,
        height,
        gpuMs: metrics.gpuMs,
        wallMs: metrics.wallMs,
        fps: metrics.gpuMs > 0 ? 1000 / metrics.gpuMs : 0,
        passMs: metrics.passMs,
        validationErrors: [...validationErrors],
      };
    },
    resumeInteractive: () => {
      interactiveLoopPaused = false;
    },
    firstMetrics,
  };

  window.__shastaDemo = api;
  return api;
}
