// Browser host primitives for `@tree/interface/component/math-view`:
// copying canonical LaTeX and mounting Presentation MathML XML DOM.
//
// Bound via `bind math-host, name 'global:math-host'` in `../math-host.term`.
const mathHost = {
  copyMathLatex(raw: string): boolean {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      navigator.clipboard.writeText(raw).catch(() => undefined)
      return true
    }
    return false
  },

  syncMathmlDom(host: any, markup: string): boolean {
    const el = host && host.handle
    if (!el || typeof document === 'undefined') {
      return false
    }
    const wrapped = markup.trim().startsWith('<math')
      ? markup
      : '<math xmlns="http://www.w3.org/1998/Math/MathML">' + markup + '</math>'
    if (typeof DOMParser === 'function') {
      try {
        const parsed = new DOMParser().parseFromString(wrapped, 'application/xml')
        const root = parsed && parsed.documentElement
        if (
          root &&
          root.nodeName.toLowerCase() === 'math' &&
          !parsed.getElementsByTagName('parsererror').length
        ) {
          const imported = document.importNode(root, true)
          el.replaceChildren(imported)
          return true
        }
      } catch {}
    }
    const mathEl = document.createElementNS('http://www.w3.org/1998/Math/MathML', 'math')
    mathEl.textContent = markup
    el.replaceChildren(mathEl)
    return true
  },
}
