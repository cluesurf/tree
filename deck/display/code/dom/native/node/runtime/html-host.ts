// Node and Cloudflare host primitives for `@tree/display/dom/native/node/html`:
// shared AsyncLocalStorage render scope, scoped stylesheet manifest extraction,
// and XSS-safe Suspense `<template>` HTML sanitization.
//
// Bound via `bind html-host, name 'global:html-host'` in `../html.term`.
const htmlHost = {
  makeRenderStorage(hooks: {
    AsyncLocalStorage?: new <T>() => {
      getStore(): T | undefined
      run<R>(store: T, fn: () => R): R
    }
  }): unknown {
    const g = globalThis as Record<string, unknown>
    if (
      !g.__term_html_tree_render_scope &&
      hooks &&
      typeof hooks.AsyncLocalStorage === 'function'
    ) {
      g.__term_html_tree_render_scope = new hooks.AsyncLocalStorage()
    }
    return g.__term_html_tree_render_scope ?? null
  },

  storageStash<T>(storage: any, fallback: T): T {
    return (
      (storage && typeof storage.getStore === 'function'
        ? storage.getStore()
        : undefined) ?? fallback
    )
  },

  async runInRenderScope<R>(
    storage: any,
    scope: any,
    work: () => Promise<R>,
  ): Promise<R> {
    return storage && typeof storage.run === 'function'
      ? await storage.run(scope, work)
      : await work()
  },

  startInRenderScope<R>(storage: any, scope: any, work: () => R): R {
    return storage && typeof storage.run === 'function'
      ? storage.run(scope, work)
      : work()
  },

  htmlMode(): string {
    return (
      (typeof process !== 'undefined' && process.env
        ? process.env.TERM_HTML ?? process.env.SEED_HTML
        : undefined) ?? ''
    )
  },

  isProduction(): boolean {
    return typeof process !== 'undefined' && process.env
      ? process.env.NODE_ENV === 'production'
      : false
  },

  workingDirectory(): string {
    return typeof process !== 'undefined' && typeof process.cwd === 'function'
      ? process.cwd()
      : ''
  },

  bakedGlobal(name: string): unknown {
    return (globalThis as Record<string, unknown>)[name]
  },

  isPresent(value: unknown): boolean {
    return Boolean(value)
  },

  nullValue(): null {
    return null
  },

  parseJson(value: string): unknown {
    return JSON.parse(value)
  },

  jsonText(value: unknown): string {
    return JSON.stringify(value)
  },

  hasImports(value: any): boolean {
    return Boolean(
      value && value.imports && Object.keys(value.imports).length,
    )
  },

  assetName(
    manifest: Record<string, string> | null | undefined,
    logical: string,
  ): string {
    return (manifest && manifest[logical]) || logical
  },

  indent(depth: number): string {
    return '  '.repeat(depth)
  },

  escapeText(value: unknown): string {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
  },

  escapeAttribute(value: unknown): string {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
  },

  escapeScriptJson(value: unknown): string {
    return String(value ?? '')
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026')
      .split(String.fromCharCode(0x2028))
      .join('\\u2028')
      .split(String.fromCharCode(0x2029))
      .join('\\u2029')
  },

  readScopedSheetList(val: any): string[] {
    const list = Array.isArray(val)
      ? val
      : val && Array.isArray(val.stylesheets)
        ? val.stylesheets
        : null
    if (list) {
      return list
        .map((x: any) =>
          typeof x === 'string'
            ? x
            : x && typeof x.logical === 'string'
              ? x.logical
              : x && typeof x.href === 'string'
                ? x.href
                : x && typeof x.file === 'string'
                  ? x.file
                  : '',
        )
        .filter(Boolean)
    }
    if (val && typeof val === 'object') {
      const out: string[] = []
      for (const k of Object.keys(val)) {
        const v = val[k]
        if (typeof v === 'string' && v) out.push(v)
        else if (v && typeof v.logical === 'string') out.push(v.logical)
        else if (v && typeof v.href === 'string') out.push(v.href)
        else if (v && typeof v.file === 'string') out.push(v.file)
      }
      return out
    }
    return []
  },

  sanitizeTemplateHtml(raw: string): string {
    const s = String(raw ?? '')
      .replace(/<\s*\/\s*script/gi, '&lt;/script')
      .replace(/<\s*script(?=\s|>|\/)/gi, '&lt;script')
    let depth = 0
    const balanced = s.replace(
      /<\s*(\/?)\s*template(?=\s|>|\/|$)/gi,
      (match: string, slash: string) => {
        if (slash) {
          if (depth > 0) {
            depth -= 1
            return match
          }
          return '&lt;/template'
        }
        depth += 1
        return match
      },
    )
    return depth > 0 ? balanced + '</template>'.repeat(depth) : balanced
  },
}
