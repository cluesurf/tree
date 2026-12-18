// Node static-asset path resolution helpers for `@tree/display/view/native/node/asset-file`:
// safe `/base/` subpath decoding, realpath containment inside `build/`, and binary extension check.
//
// Bound via `bind asset-host, name 'global:asset-host'` in `../asset-file.term`.
const assetHost = {
  decodeAssetSubpath(value: string): string {
    const stripped = String(value ?? '').split('#')[0]!.split('?')[0]!
    const withoutPrefix = stripped.replace(/^\/+base\/+/, '')
    if (!withoutPrefix) {
      return ''
    }
    let decoded = ''
    try {
      decoded = decodeURIComponent(withoutPrefix)
    } catch {
      return ''
    }
    if (decoded.includes('\0') || /^[a-zA-Z]:/.test(decoded)) {
      return ''
    }
    const normalized = decoded.replace(/\\/g, '/')
    const segments = normalized
      .split('/')
      .filter((segment) => segment.length > 0 && segment !== '.')
    if (segments.length === 0) {
      return ''
    }
    for (const segment of segments) {
      if (segment === '..' || segment.includes('\0')) {
        return ''
      }
    }
    return segments.join('/')
  },

  resolveContainedAsset(
    fsApi: any,
    pathApi: any,
    buildDirectory: string,
    relativePath: string,
  ): string {
    const relative = String(relativePath ?? '')
    if (!relative) {
      return ''
    }
    try {
      const canonicalRoot = fsApi.realpathSync(buildDirectory)
      const rootPrefix = canonicalRoot.endsWith(pathApi.sep)
        ? canonicalRoot
        : canonicalRoot + pathApi.sep
      const candidate = pathApi.resolve(canonicalRoot, relative)
      if (!candidate.startsWith(rootPrefix)) {
        return ''
      }
      const canonicalCandidate = fsApi.realpathSync(candidate)
      if (!canonicalCandidate.startsWith(rootPrefix)) {
        return ''
      }
      const stat = fsApi.statSync(canonicalCandidate)
      if (!stat.isFile()) {
        return ''
      }
      return canonicalCandidate
    } catch {
      return ''
    }
  },

  isBinaryExtension(extension: string): boolean {
    return [
      'png',
      'jpg',
      'jpeg',
      'gif',
      'webp',
      'ico',
      'avif',
      'bmp',
      'woff',
      'woff2',
      'ttf',
      'otf',
      'eot',
      'mp3',
      'wav',
      'ogg',
      'mp4',
      'webm',
      'mov',
      'pdf',
      'wasm',
    ].includes(extension)
  },

  workingFolder(): string {
    return process.cwd()
  },

  lastDot(value: string): number {
    return value.lastIndexOf('.')
  },

  lowerTail(value: string, at: number): string {
    return value.slice(at).toLowerCase()
  },

  fileByteLength(stat: { size?: number } | null | undefined): number {
    return Number(stat?.size ?? 0)
  },

  base64Of(bytes: { toString(encoding: string): string }): string {
    return bytes.toString('base64')
  },

  byteLengthOfBuffer(
    bytes: { byteLength?: number; length?: number } | null | undefined,
  ): number {
    return Number(bytes?.byteLength ?? bytes?.length ?? 0)
  },
}
