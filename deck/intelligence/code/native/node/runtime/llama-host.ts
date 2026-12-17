// Thin Node runtime primitives for `@tree/intelligence` llama.cpp native bridge.
// Bound via `bind llama-host, name 'global:llama-host'` in
// `../../../language-model/native/llama.term`.
const llamaHost = (() => {
  const builtin = (name: string): any => {
    const getter = (process as unknown as { getBuiltinModule?: (moduleName: string) => unknown }).getBuiltinModule
    return typeof getter === 'function' ? getter(name) : undefined
  }

  return {
    probeBinary(binaryName: string): string {
      try {
        const fsMod = builtin('node:fs') as {
          existsSync: (target: string) => boolean
          accessSync: (target: string, mode?: number) => void
          constants: { X_OK: number }
        }
        const pathMod = builtin('node:path') as {
          join: (...parts: string[]) => string
          delimiter: string
        }
        if (!fsMod || !pathMod) return ''
        const envPath = process.env.PATH ?? ''
        const directories = envPath.split(pathMod.delimiter).filter(Boolean)
        for (const extra of ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']) {
          if (!directories.includes(extra)) directories.push(extra)
        }
        for (const directory of directories) {
          const candidate = pathMod.join(directory, binaryName)
          if (fsMod.existsSync(candidate)) {
            try {
              fsMod.accessSync(candidate, fsMod.constants.X_OK)
              return candidate
            } catch {
              // continue probing next directory
            }
          }
        }
        return ''
      } catch {
        return ''
      }
    },

    probeLibrary(): string {
      try {
        const fsMod = builtin('node:fs') as { existsSync: (target: string) => boolean }
        const pathMod = builtin('node:path') as {
          join: (...parts: string[]) => string
          delimiter: string
        }
        if (!fsMod || !pathMod) return ''
        const names = process.platform === 'darwin'
          ? ['libllama.dylib', 'libllama.so']
          : ['libllama.so', 'libllama.dylib']
        const directories: string[] = []
        for (const key of ['DYLD_LIBRARY_PATH', 'LD_LIBRARY_PATH']) {
          const raw = process.env[key] ?? ''
          for (const part of raw.split(pathMod.delimiter)) {
            if (part && !directories.includes(part)) directories.push(part)
          }
        }
        for (const extra of [
          '/opt/homebrew/lib',
          '/usr/local/lib',
          '/usr/lib',
          '/usr/lib/x86_64-linux-gnu',
          '/usr/lib/aarch64-linux-gnu',
        ]) {
          if (!directories.includes(extra)) directories.push(extra)
        }
        for (const directory of directories) {
          for (const name of names) {
            const candidate = pathMod.join(directory, name)
            if (fsMod.existsSync(candidate)) return candidate
          }
        }
        return ''
      } catch {
        return ''
      }
    },

    accelerationLabel(): string {
      if (process.platform === 'darwin') return 'metal'
      if (process.platform === 'linux') return 'cpu-or-cuda'
      return 'cpu'
    },

    fileBytes(targetPath: string): number {
      try {
        const fsMod = builtin('node:fs') as { statSync: (target: string) => { size: number } }
        if (!fsMod) return 0
        return fsMod.statSync(targetPath).size
      } catch {
        return 0
      }
    },

    spawnQuantize(binaryPath: string, argv: string[]): string {
      try {
        const cp = builtin('node:child_process') as {
          spawnSync: (cmd: string, args: string[], opts: { encoding: string }) => {
            status: number | null
            stdout?: string
            stderr?: string
            error?: Error
          }
        }
        if (!cp) return '-1|node:child_process unavailable'
        const run = cp.spawnSync(binaryPath, argv, { encoding: 'utf8' })
        if (run.error) return `-1|${run.error.message}`
        const code = typeof run.status === 'number' ? run.status : -1
        const detail = (run.stderr || run.stdout || 'ok').trim()
        return `${code}|${detail}`
      } catch (error) {
        return `-1|${String(error)}`
      }
    },
  }
})()
