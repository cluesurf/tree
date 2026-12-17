// Node fallback helpers for `@tree/display/dom/native/rust/html` (used when
// cross-env route compilation tests run under Node).
// Bound via `bind rust-html-node-host, name 'global:rust-html-node-host'`.
const rustHtmlNodeHost = {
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
