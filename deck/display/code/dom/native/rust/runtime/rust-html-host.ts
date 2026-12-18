// Node fallback helpers for `@tree/display/dom/native/rust/html` (used when
// cross-env route compilation tests run under Node).
//
// Bound via `bind rust-html-host, name 'global:rust-html-host'` in `../html.term`.
const rustHtmlHost = {
  makeRenderStorage(): unknown {
    const hooks = (
      process as unknown as {
        getBuiltinModule?: (id: string) => {
          AsyncLocalStorage?: new <T>() => {
            getStore(): T | undefined
            run<R>(store: T, fn: () => R): R
          }
        }
      }
    ).getBuiltinModule?.('node:async_hooks')
    const g = globalThis as Record<string, unknown>
    if (
      !g.__term_rust_html_render_scope &&
      hooks &&
      typeof hooks.AsyncLocalStorage === 'function'
    ) {
      g.__term_rust_html_render_scope = new hooks.AsyncLocalStorage()
    }
    return g.__term_rust_html_render_scope ?? null
  },

  storageStash<T>(storage: any, fallback: T): T {
    return (
      (storage && typeof storage.getStore === 'function'
        ? storage.getStore()
        : undefined) ?? fallback
    )
  },

  async runInScope<R>(
    storage: any,
    scope: any,
    work: () => Promise<R>,
  ): Promise<R> {
    return storage && typeof storage.run === 'function'
      ? await storage.run(scope, work)
      : await work()
  },

  envVar(name: string): string {
    return (typeof process !== 'undefined' && process.env
      ? process.env[name]
      : undefined) ?? ''
  },

  indent(depth: number): string {
    return '  '.repeat(Math.max(0, depth))
  },

  escapeText(value: string): string {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
  },

  escapeAttribute(value: string): string {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
  },

  escapeScriptData(value: string): string {
    return String(value ?? '')
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026')
      .split(String.fromCharCode(0x2028))
      .join('\\u2028')
      .split(String.fromCharCode(0x2029))
      .join('\\u2029')
  },

  sanitizeTemplateMarkup(raw: string): string {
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
