// Thin Browser runtime primitives for `@tree/intelligence` llama.cpp native bridge.
// Bound via `bind llama-host, name 'global:llama-host'` in
// `../../../language-model/native/llama.term`.
const llamaHost = {
  probeBinary(_binaryName: string): string {
    return ''
  },

  probeLibrary(): string {
    return ''
  },

  accelerationLabel(): string {
    return 'webgpu'
  },

  fileBytes(_targetPath: string): number {
    return 0
  },

  spawnQuantize(_binaryPath: string, _argv: string[]): string {
    return '-1|native llama-quantize process execution is unavailable in browser'
  },
}
