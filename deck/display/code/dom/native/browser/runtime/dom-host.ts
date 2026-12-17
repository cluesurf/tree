// Browser DOM mutation, template, SVG/MathML namespace, and attribute
// sanitization helpers for `@tree/display/dom/native/browser/dom`.
// Bound via `bind dom-host, name 'global:dom-host'` in `../dom.term`.
const domHost = {
  insertBefore(node: any, reference: any): void {
    const parent = reference && reference.parentNode
    if (
      parent &&
      parent.isConnected &&
      node &&
      node.parentNode === parent &&
      typeof parent.moveBefore === 'function'
    ) {
      parent.moveBefore(node, reference)
    } else {
      reference.before(node)
    }
  },

  makeTemplate(markup: string): HTMLTemplateElement {
    const t = document.createElement('template')
    t.innerHTML = markup
    return t
  },

  cloneTemplate(t: HTMLTemplateElement): Node {
    const frag = t.content.cloneNode(true) as DocumentFragment
    return frag.firstElementChild ?? frag.firstChild ?? document.createTextNode('')
  },

  createElement(doc: Document, rawTag: string): Element {
    const lower = rawTag.toLowerCase()
    const svgTags = new Set([
      'svg', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon',
      'ellipse', 'g', 'defs', 'use', 'symbol', 'clippath', 'mask',
      'pattern', 'lineargradient', 'radialgradient', 'stop', 'tspan',
      'textpath', 'foreignobject', 'marker', 'filter', 'fegaussianblur',
      'feoffset', 'feblend', 'fecolormatrix', 'femerge', 'femergenode',
      'desc', 'metadata', 'animate', 'animatetransform',
    ])
    const mathTags = new Set([
      'math', 'mi', 'mn', 'mo', 'ms', 'mtext', 'mrow', 'mfrac', 'msqrt',
      'mroot', 'msub', 'msup', 'msubsup', 'mover', 'munder', 'munderover',
      'mtable', 'mtr', 'mtd', 'mspace', 'mpadded', 'mphantom', 'menclose',
      'mfenced', 'mstyle', 'merror', 'semantics', 'annotation',
      'annotation-xml', 'mmultiscripts', 'mprescripts',
    ])
    if (svgTags.has(lower)) {
      return doc.createElementNS('http://www.w3.org/2000/svg', rawTag)
    }
    if (mathTags.has(lower)) {
      return doc.createElementNS('http://www.w3.org/1998/Math/MathML', rawTag)
    }
    return doc.createElement(rawTag)
  },

  setAttribute(el: any, rawName: string, rawVal: string): void {
    if (!el || typeof el.setAttribute !== 'function') {
      return
    }
    const lower = String(rawName || '').toLowerCase()
    if (!lower || /^on/.test(lower) || lower === 'srcdoc') {
      return
    }
    let nextVal = String(rawVal ?? '')
    const uriAttrs = new Set([
      'href', 'src', 'action', 'formaction', 'xlink:href',
      'poster', 'cite', 'data', 'ping',
    ])
    if (uriAttrs.has(lower)) {
      const compact = nextVal.replace(/[\u0000-\u0020]+/g, '').toLowerCase()
      if (
        compact.startsWith('javascript:') ||
        compact.startsWith('vbscript:') ||
        compact.startsWith('data:text/html') ||
        compact.startsWith('data:application/xhtml') ||
        compact.startsWith('data:image/svg+xml')
      ) {
        nextVal = 'about:blank'
      }
    }
    const boolAttrs = new Set([
      'disabled', 'checked', 'selected', 'readonly', 'required', 'hidden',
      'open', 'multiple', 'novalidate', 'autofocus', 'autoplay', 'controls',
      'loop', 'muted', 'playsinline', 'defer', 'async', 'ismap', 'reversed',
      'inert',
    ])
    if (boolAttrs.has(lower)) {
      const on = nextVal !== 'false'
      if (on) {
        el.setAttribute(rawName, '')
      } else {
        el.removeAttribute(rawName)
      }
      if (lower === 'checked' && 'checked' in el) el.checked = on
      else if (lower === 'selected' && 'selected' in el) el.selected = on
      else if (lower === 'disabled' && 'disabled' in el) el.disabled = on
      else if (lower === 'hidden' && 'hidden' in el) el.hidden = on
      else if (lower === 'open' && 'open' in el) el.open = on
      return
    }
    el.setAttribute(rawName, nextVal)
    const tag = String(el.nodeName || '').toLowerCase()
    if (
      lower === 'value' &&
      (tag === 'input' || tag === 'textarea' || tag === 'select')
    ) {
      if (el.value !== nextVal) {
        el.value = nextVal
      }
    }
  },

  replaceChildren(parent: any, source: any): void {
    const kids = Array.from(source.childNodes)
    parent.replaceChildren(...kids)
  },
}
