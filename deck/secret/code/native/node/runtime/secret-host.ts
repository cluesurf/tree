// Thin Node host primitives for `@tree/secret`: private-mode file writes,
// `/dev/tty` no-echo secret prompts, interactive ceremony prompts, stderr
// writes, inherited-stdio secret injection, synchronous backoff sleep, and
// pinned `bws` archive download + single-entry zip unpack.
//
// Bound via `bind secret-host, name 'global:secret-host'` in `../host.term`.
const secretHost = (() => {
  const builtin = (name: string): any => (process as any).getBuiltinModule(name)

  const unzipEntryBytes = (zip: Uint8Array, entryName: string, maxBytes: number): Uint8Array => {
    const buf = Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength)
    const zlib = builtin('node:zlib')

    let end = -1
    for (let at = buf.length - 22; at >= 0 && at >= buf.length - 65557; at -= 1) {
      if (buf.readUInt32LE(at) === 0x06054b50) {
        end = at
        break
      }
    }
    if (end < 0) {
      throw new Error('it is not a zip (no end of central directory)')
    }

    const count = buf.readUInt16LE(end + 10)
    const size = buf.readUInt32LE(end + 12)
    const start = buf.readUInt32LE(end + 16)
    if (count === 0xffff || size === 0xffffffff || start === 0xffffffff) {
      throw new Error('it is a zip64 archive, which no bws release is')
    }
    if (start + size > end) {
      throw new Error('its central directory runs past its end')
    }

    const found: Array<{
      flags: number
      method: number
      packed: number
      unpacked: number
      local: number
    }> = []
    let at = start
    for (let n = 0; n < count; n += 1) {
      if (at + 46 > end || buf.readUInt32LE(at) !== 0x02014b50) {
        throw new Error('its central directory is malformed')
      }
      const nameLength = buf.readUInt16LE(at + 28)
      const extraLength = buf.readUInt16LE(at + 30)
      const commentLength = buf.readUInt16LE(at + 32)
      const entry = buf.toString('utf8', at + 46, at + 46 + nameLength)
      if (entry === '' || entry.includes('/') || entry.includes('\\') || entry.includes('..')) {
        throw new Error(`it holds an entry with a path, ${JSON.stringify(entry)}`)
      }
      if (entry === entryName) {
        found.push({
          flags: buf.readUInt16LE(at + 8),
          method: buf.readUInt16LE(at + 10),
          packed: buf.readUInt32LE(at + 20),
          unpacked: buf.readUInt32LE(at + 24),
          local: buf.readUInt32LE(at + 42),
        })
      }
      at += 46 + nameLength + extraLength + commentLength
    }

    if (found.length === 0) {
      throw new Error(`it holds no entry named ${entryName}`)
    }
    if (found.length > 1) {
      throw new Error(`it holds ${found.length} entries named ${entryName}`)
    }

    const one = found[0]!
    if (one.flags & 1) {
      throw new Error(`its ${entryName} is encrypted`)
    }
    if (one.method !== 0 && one.method !== 8) {
      throw new Error(`its ${entryName} uses compression method ${one.method}`)
    }
    if (one.unpacked > maxBytes || one.packed > maxBytes) {
      throw new Error(`its ${entryName} is over ${maxBytes} bytes`)
    }
    if (one.local + 30 > start || buf.readUInt32LE(one.local) !== 0x04034b50) {
      throw new Error(`its ${entryName} has no local header where one should be`)
    }

    const data =
      one.local +
      30 +
      buf.readUInt16LE(one.local + 26) +
      buf.readUInt16LE(one.local + 28)
    if (data + one.packed > start) {
      throw new Error(`its ${entryName} runs past the end of its data`)
    }

    const packed = buf.subarray(data, data + one.packed)
    const out =
      one.method === 0
        ? Buffer.from(packed)
        : zlib.inflateRawSync(packed, { maxOutputLength: maxBytes })
    if (out.length !== one.unpacked) {
      throw new Error(
        `its ${entryName} unpacked to ${out.length} bytes, not the ${one.unpacked} it declares`,
      )
    }
    return out
  }

  const SYNC_DOWNLOAD_SCRIPT = `
const [url, out, wait, most, agent] = process.argv.slice(1)
const fs = require('node:fs')
;(async () => {
  let res
  try {
    res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': agent }, signal: AbortSignal.timeout(Number(wait)) })
  } catch (e) {
    process.stderr.write(String((e && e.cause && e.cause.message) || (e && e.message) || e))
    process.exit(2)
  }
  if (!res.ok || !res.body) {
    process.stderr.write(String(res.status))
    process.exit(3)
  }
  const fd = fs.openSync(out, 'wx', 0o600)
  let got = 0
  try {
    for await (const chunk of res.body) {
      got += chunk.length
      if (got > Number(most)) throw new Error('the zip at ' + url + ' is over ' + most + ' bytes')
      fs.writeSync(fd, chunk)
    }
  } catch (e) {
    process.stderr.write(got + ' ' + String((e && e.cause && e.cause.message) || (e && e.message) || e))
    process.exit(4)
  } finally {
    fs.closeSync(fd)
  }
  process.stdout.write(String(got))
})()
`

  return {
    savePrivate: (filePath: string, value: string): void => {
      const fsMod = builtin('node:fs') as typeof import('node:fs')
      const pathMod = builtin('node:path') as typeof import('node:path')
      fsMod.mkdirSync(pathMod.dirname(filePath), { recursive: true, mode: 0o700 })
      fsMod.writeFileSync(filePath, value, { mode: 0o600 })
    },

    makePrivateDirectory: (directoryPath: string): void => {
      const fsMod = builtin('node:fs') as typeof import('node:fs')
      fsMod.mkdirSync(directoryPath, { recursive: true, mode: 0o700 })
    },

    makeExecutable: (filePath: string): void => {
      if (process.platform !== 'win32') {
        const fsMod = builtin('node:fs') as typeof import('node:fs')
        fsMod.chmodSync(filePath, 0o755)
      }
    },

    writeError: (value: string): void => {
      process.stderr.write(String(value))
    },

    askSecret: (prompt: string): string => {
      const fsMod = builtin('node:fs') as typeof import('node:fs')
      const ttyMod = builtin('node:tty') as typeof import('node:tty')
      const idle = new Int32Array(new SharedArrayBuffer(4))
      if (!process.stdin.isTTY) {
        let got = ''
        const part = Buffer.alloc(4096)
        for (;;) {
          let count = 0
          try {
            count = fsMod.readSync(0, part, 0, part.length, null)
          } catch (error: any) {
            if (error && error.code === 'EAGAIN') {
              Atomics.wait(idle, 0, 0, 10)
              continue
            }
            if (error && error.code === 'EOF') {
              break
            }
            throw error
          }
          if (count === 0) {
            break
          }
          got += part.toString('utf8', 0, count)
        }
        return got.replace(/\r\n?/g, '\n').trim()
      }
      let fd: number
      try {
        fd = fsMod.openSync('/dev/tty', 'r+')
      } catch {
        return ''
      }
      let stream: any
      let raw = false
      try {
        fsMod.writeSync(fd, prompt)
        stream = new ttyMod.ReadStream(fd)
        if (stream.isTTY) {
          stream.setRawMode(true)
          raw = true
        }
        let out = ''
        const one = Buffer.alloc(1)
        for (;;) {
          let readCount = 0
          try {
            readCount = fsMod.readSync(fd, one, 0, 1, null)
          } catch (error: any) {
            if (error && error.code === 'EAGAIN') {
              Atomics.wait(idle, 0, 0, 10)
              continue
            }
            throw error
          }
          if (readCount === 0) {
            break
          }
          const ch = one.toString('utf8')
          if (ch === '\n' || ch === '\r') {
            break
          }
          if (ch === '\u0003') {
            if (raw) {
              stream.setRawMode(false)
            }
            fsMod.writeSync(fd, '\n')
            process.exit(130)
          }
          if (ch === '\u007f' || ch === '\b') {
            out = out.slice(0, -1)
            continue
          }
          out += ch
        }
        fsMod.writeSync(fd, '\n')
        return out.trim()
      } finally {
        try {
          if (raw) {
            stream.setRawMode(false)
          }
        } catch {}
        try {
          if (stream) {
            stream.destroy()
          }
        } catch {}
        try {
          fsMod.closeSync(fd)
        } catch {}
      }
    },

    askLine: async (prompt: string): Promise<string> => {
      const rl = builtin('node:readline') as typeof import('node:readline')
      const iface = rl.createInterface({ input: process.stdin, output: process.stderr })
      const answer = await new Promise<string>(resolve => iface.question(prompt, resolve))
      iface.close()
      return answer
    },

    spawnInherited: (
      command: string,
      argumentsList: string[],
      names: string[],
      values: string[],
    ): number => {
      const cp = builtin('node:child_process') as typeof import('node:child_process')
      const osMod = builtin('node:os') as typeof import('node:os')
      const extra: Record<string, string> = {}
      const count = Math.min(names.length, values.length)
      for (let i = 0; i < count; i += 1) {
        extra[names[i]!] = values[i]!
      }
      const quiet = () => {}
      process.on('SIGINT', quiet)
      process.on('SIGQUIT', quiet)
      let ran: any
      try {
        ran = cp.spawnSync(command, argumentsList, {
          stdio: 'inherit',
          env: Object.assign({}, process.env, extra),
        })
      } finally {
        process.off('SIGINT', quiet)
        process.off('SIGQUIT', quiet)
      }
      if (ran.error) {
        process.stderr.write(
          'Could not start ' +
            JSON.stringify(command) +
            ': ' +
            (ran.error.code || ran.error.message) +
            '\n',
        )
        return 127
      }
      if (ran.status === null) {
        const signalNumber = (osMod.constants.signals as Record<string, number>)[ran.signal]
        return signalNumber ? 128 + signalNumber : 1
      }
      return ran.status
    },

    sleepSync: (milliseconds: number): void => {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, milliseconds))
    },

    downloadFile: async (
      url: string,
      destination: string,
      userAgent: string,
      timeoutMs: number,
      maxBytes: number,
    ): Promise<string> => {
      const fsMod = builtin('node:fs') as typeof import('node:fs')
      let response: any
      try {
        response = await fetch(url, {
          redirect: 'follow',
          headers: { 'user-agent': userAgent },
          signal: AbortSignal.timeout(timeoutMs),
        })
      } catch (error: any) {
        return (
          `bws could not be fetched from ${url}\n\n` +
          `  ${String(error?.cause?.message ?? error?.message ?? error)}\n\n` +
          'Nothing was asked of the provider. Connect, and run the command\n' +
          'again: bws is fetched once and kept.'
        )
      }
      if (!response.ok || !response.body) {
        return (
          `bws could not be fetched from ${url}: HTTP ${response.status}.\n` +
          'Nothing was asked of the provider.'
        )
      }
      const fd = fsMod.openSync(destination, 'wx', 0o600)
      let got = 0
      try {
        for await (const chunk of response.body) {
          got += chunk.length
          if (got > maxBytes) {
            return `the zip at ${url} is over ${maxBytes} bytes`
          }
          fsMod.writeSync(fd, chunk)
        }
        return ''
      } catch (error: any) {
        return (
          `bws from ${url} stopped after ${got} bytes: ` +
          String(error?.cause?.message ?? error?.message ?? error)
        )
      } finally {
        fsMod.closeSync(fd)
      }
    },

    downloadFileSync: (
      url: string,
      destination: string,
      userAgent: string,
      timeoutMs: number,
      maxBytes: number,
    ): string => {
      const cp = builtin('node:child_process') as typeof import('node:child_process')
      const ran = cp.spawnSync(
        process.execPath,
        [
          '-e',
          SYNC_DOWNLOAD_SCRIPT,
          url,
          destination,
          String(timeoutMs),
          String(maxBytes),
          userAgent,
        ],
        {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: timeoutMs + 10000,
          windowsHide: true,
        },
      )
      const said = String(ran.stderr ?? '').trim()
      if (ran.status === 3) {
        return (
          `bws could not be fetched from ${url}: HTTP ${said}.\n` +
          'Nothing was asked of the provider.'
        )
      }
      if (ran.status === 4) {
        const cut = said.indexOf(' ')
        return `bws from ${url} stopped after ${said.slice(0, cut)} bytes: ${said.slice(cut + 1)}`
      }
      if (ran.status !== 0) {
        return (
          `bws could not be fetched from ${url}\n\n` +
          `  ${said || String(ran.error?.message ?? `exit ${ran.status ?? ran.signal}`)}\n\n` +
          'Nothing was asked of the provider. Connect, and run the command\n' +
          'again: bws is fetched once and kept.'
        )
      }
      return ''
    },

    unzipEntryToFile: (
      zipPath: string,
      entryName: string,
      destination: string,
      maxBytes: number,
    ): string => {
      const fsMod = builtin('node:fs') as typeof import('node:fs')
      try {
        const zipBytes = fsMod.readFileSync(zipPath)
        const extracted = unzipEntryBytes(zipBytes, entryName, maxBytes)
        fsMod.writeFileSync(destination, extracted, { flag: 'wx', mode: 0o600 })
        return ''
      } catch (error: any) {
        return String(error?.message ?? error)
      }
    },
  }
})()
