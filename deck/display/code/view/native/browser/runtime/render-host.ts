// Browser DOM hydration, cursor, and static template adoption helpers for
// `@tree/display/view/render`.
// Bound via `bind render-host, name 'global:render-host'` in `../render-host.term`.
const renderHost = {
  canHydrate(): boolean {
    return typeof document !== 'undefined'
  },

  hasTemplateDom(): boolean {
    return (
      typeof document !== 'undefined' &&
      typeof document.createElement === 'function' &&
      'content' in document.createElement('template')
    )
  },

  setHydrating(active: boolean): boolean {
    ;(globalThis as Record<string, unknown>).__term_hydrating = active
    return active
  },

  utf16Length(value: string): number {
    return value.length
  },

  hasFirstChild(node: any): boolean {
    return Boolean(node && node.handle && node.handle.firstChild)
  },

  getFirstChild(node: any, fallback: any): any {
    return node && node.handle && node.handle.firstChild
      ? { handle: node.handle.firstChild }
      : fallback
  },

  nodeKind(node: any): number {
    return node && node.handle && typeof node.handle.nodeType === 'number'
      ? node.handle.nodeType
      : 0
  },

  tagName(node: any): string {
    return node &&
      node.handle &&
      node.handle.nodeType === 1 &&
      typeof node.handle.nodeName === 'string'
      ? node.handle.nodeName.toLowerCase()
      : ''
  },

  nodeText(node: any): string {
    return node && node.handle && typeof node.handle.textContent === 'string'
      ? node.handle.textContent
      : ''
  },

  sameNode(a: any, b: any): boolean {
    return a.handle === b.handle
  },

  parentIs(child: any, parent: any): boolean {
    return Boolean(
      child &&
        child.handle &&
        parent &&
        parent.handle &&
        child.handle.parentNode === parent.handle,
    )
  },

  hasNextSibling(parent: any, node: any): boolean {
    void parent
    const n = node && node.handle
    return Boolean(n && n.nextSibling)
  },

  getNextSibling(parent: any, node: any, fallback: any): any {
    void parent
    const n = node && node.handle
    return n && n.nextSibling ? { handle: n.nextSibling } : fallback
  },

  splitText(parent: any, node: any, offset: number): boolean {
    void parent
    const n = node && node.handle
    if (
      n &&
      n.nodeType === 3 &&
      typeof n.splitText === 'function' &&
      offset > 0 &&
      offset < (n.textContent || '').length
    ) {
      n.splitText(offset)
      return true
    }
    return false
  },

  attrEquals(node: any, name: string, value: string): boolean {
    const n = node && node.handle
    return Boolean(
      n &&
        n.nodeType === 1 &&
        typeof n.getAttribute === 'function' &&
        n.hasAttribute(name) &&
        n.getAttribute(name) === value,
    )
  },

  readAttr(node: any, name: string): string {
    const n = node && node.handle
    return n && n.nodeType === 1 && typeof n.getAttribute === 'function'
      ? (n.getAttribute(name) ?? '')
      : ''
  },

  readControlValue(node: any): string {
    const n = node && node.handle
    if (!n) {
      return ''
    }
    const tag = String(n.nodeName || '').toLowerCase()
    if (tag === 'input') {
      const kind = String(n.type || '').toLowerCase()
      if (kind === 'checkbox' || kind === 'radio') {
        return n.checked ? '__checked:true' : '__checked:false'
      }
    }
    return typeof n.value === 'string' ? n.value : ''
  },

  writeControlValue(node: any, value: string): boolean {
    const n = node && node.handle
    if (!n) {
      return false
    }
    const tag = String(n.nodeName || '').toLowerCase()
    if (tag === 'input') {
      const kind = String(n.type || '').toLowerCase()
      if (kind === 'checkbox' || kind === 'radio') {
        if (value === '__checked:true' || value === '__checked:false') {
          n.checked = value === '__checked:true'
          return true
        }
      }
    }
    if (typeof n.value === 'string' || 'value' in n) {
      n.value = value
      return true
    }
    return false
  },

  hasLiveUserInput(node: any): boolean {
    const n = node && node.handle
    if (!n || n.nodeType !== 1) {
      return false
    }
    const tag = String(n.nodeName || '').toLowerCase()
    if (tag === 'input') {
      const kind = String(n.type || '').toLowerCase()
      if (kind === 'checkbox' || kind === 'radio') {
        return Boolean(n.checked) !== Boolean(n.defaultChecked)
      }
      return String(n.value ?? '') !== String(n.defaultValue ?? '')
    }
    if (tag === 'textarea') {
      return String(n.value ?? '') !== String(n.defaultValue ?? '')
    }
    if (tag === 'select') {
      const options = n.options
      if (!options) {
        return false
      }
      for (let i = 0; i < options.length; i++) {
        if (Boolean(options[i].selected) !== Boolean(options[i].defaultSelected)) {
          return true
        }
      }
      return false
    }
    return false
  },

  clearSsrAttr(node: any): boolean {
    const n = node && node.handle
    if (n && typeof n.removeAttribute === 'function') {
      n.removeAttribute('data-term-ssr')
      return true
    }
    return false
  },

  adoptStaticDom(curView: any, markup: string): boolean {
    const cur = curView && curView.handle
    if (!cur) {
      return false
    }
    const g = globalThis as Record<string, unknown>
    let c = g.__term_tpl_cache as Map<string, HTMLTemplateElement> | undefined
    if (!c) {
      c = new Map()
      g.__term_tpl_cache = c
    }
    let t = c.get(markup)
    if (!t) {
      t = document.createElement('template')
      t.innerHTML = markup
      c.set(markup, t)
    }
    const exp = t.content.firstElementChild ?? t.content.firstChild
    if (!exp) {
      return false
    }
    const isWs = (n: any) =>
      n && n.nodeType === 3 && (n.textContent || '').trim() === ''
    const match = (a: any, b: any): boolean => {
      if (!a || !b || a.nodeType !== b.nodeType) {
        return false
      }
      if (b.nodeType === 3) {
        const bt = b.textContent || ''
        if (a.textContent !== bt) a.textContent = bt
        return true
      }
      if (b.nodeType !== 1) {
        return true
      }
      if (
        (a.nodeName || '').toLowerCase() !== (b.nodeName || '').toLowerCase()
      ) {
        return false
      }
      let ac = a.firstChild
      let bc = b.firstChild
      while (bc) {
        if (bc.nodeType === 1) {
          while (ac && (ac.nodeType === 8 || isWs(ac))) ac = ac.nextSibling
          if (!ac || !match(ac, bc)) return false
          ac = ac.nextSibling
        } else if (bc.nodeType === 3) {
          while (ac && ac.nodeType === 8) ac = ac.nextSibling
          const bt = bc.textContent || ''
          if (bt === '') {
          } else if (!ac || ac.nodeType !== 3) {
            return false
          } else {
            if (ac.textContent !== bt) ac.textContent = bt
            ac = ac.nextSibling
          }
        }
        bc = bc.nextSibling
      }
      while (ac && (ac.nodeType === 8 || isWs(ac))) ac = ac.nextSibling
      if (ac) {
        return false
      }
      if (b.attributes) {
        const tagLower = (a.nodeName || '').toLowerCase()
        const isControl =
          tagLower === 'input' ||
          tagLower === 'textarea' ||
          tagLower === 'select'
        for (let i = 0; i < b.attributes.length; i++) {
          const attr = b.attributes[i]
          if (
            isControl &&
            (attr.name === 'value' ||
              attr.name === 'checked' ||
              attr.name === 'selected')
          ) {
            if (tagLower === 'input' || tagLower === 'textarea') {
              if (
                String(a.value ?? '') !== String(a.defaultValue ?? '') ||
                Boolean(a.checked) !== Boolean(a.defaultChecked)
              ) {
                continue
              }
            }
          }
          if (
            !a.hasAttribute(attr.name) ||
            a.getAttribute(attr.name) !== attr.value
          ) {
            a.setAttribute(attr.name, attr.value)
          }
        }
      }
      return true
    }
    return match(cur, exp)
  },

  cloneStaticHtml(markup: string): any {
    const g = globalThis as Record<string, unknown>
    let c = g.__term_tpl_cache as Map<string, HTMLTemplateElement> | undefined
    if (!c) {
      c = new Map()
      g.__term_tpl_cache = c
    }
    let t = c.get(markup)
    if (!t) {
      t = document.createElement('template')
      t.innerHTML = markup
      c.set(markup, t)
    }
    const f = t.content.cloneNode(true) as DocumentFragment
    return {
      handle: f.firstElementChild ?? f.firstChild ?? document.createTextNode(''),
    }
  },
}
