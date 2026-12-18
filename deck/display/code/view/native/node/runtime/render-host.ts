// Node in-memory DOM hydration and cursor helpers for `@tree/display/view/render`.
// Bound via `bind render-host, name 'global:render-host'` in `../render-host.term`.
const renderHost = {
  setHydrating(active: boolean): boolean {
    ;(globalThis as Record<string, unknown>).__term_hydrating = active
    return active
  },

  utf16Length(value: string): number {
    return value.length
  },

  hasFirstChild(node: any): boolean {
    return Boolean(
      node &&
        node.handle &&
        node.handle.children &&
        node.handle.children.length > 0,
    )
  },

  getFirstChild(node: any, fallback: any): any {
    return node &&
      node.handle &&
      node.handle.children &&
      node.handle.children.length > 0
      ? node.handle.children[0]
      : fallback
  },

  nodeKind(node: any): number {
    return node && node.handle
      ? node.handle.tag === ''
        ? 3
        : node.handle.tag === '!--'
          ? 8
          : 1
      : 0
  },

  tagName(node: any): string {
    return node && node.handle && typeof node.handle.tag === 'string'
      ? node.handle.tag.toLowerCase()
      : ''
  },

  nodeText(node: any): string {
    return node && node.handle && typeof node.handle.text === 'string'
      ? node.handle.text
      : ''
  },

  sameNode(a: any, b: any): boolean {
    return a.handle === b.handle
  },

  parentIs(child: any, parent: any): boolean {
    return Boolean(
      parent &&
        parent.handle &&
        Array.isArray(parent.handle.children) &&
        parent.handle.children.some((c: any) => c.handle === child.handle),
    )
  },

  hasNextSibling(parent: any, node: any): boolean {
    const p = parent && parent.handle
    const n = node && node.handle
    const kids = p && p.children
    if (!kids) {
      return false
    }
    const i = kids.findIndex((c: any) => c.handle === n)
    return i >= 0 && i + 1 < kids.length
  },

  getNextSibling(parent: any, node: any, fallback: any): any {
    const p = parent && parent.handle
    const n = node && node.handle
    const kids = p && p.children
    if (!kids) {
      return fallback
    }
    const i = kids.findIndex((c: any) => c.handle === n)
    return i >= 0 && i + 1 < kids.length ? kids[i + 1] : fallback
  },

  splitText(parent: any, node: any, offset: number): boolean {
    const p = parent && parent.handle
    const n = node && node.handle
    if (!p || !n || n.tag !== '' || !Array.isArray(p.children)) {
      return false
    }
    const t = n.text || ''
    if (offset <= 0 || offset >= t.length) {
      return false
    }
    const idx = p.children.findIndex((c: any) => c.handle === n)
    if (idx < 0) {
      return false
    }
    n.text = t.slice(0, offset)
    const tail = {
      handle: {
        tag: '',
        text: t.slice(offset),
        value: '',
        attributes: [],
        styles: [],
        classes: [],
        children: [],
        listeners: [],
        parent: n.parent,
      },
    }
    p.children.splice(idx + 1, 0, tail)
    return true
  },

  attrEquals(node: any, name: string, value: string): boolean {
    const n = node && node.handle
    if (!n || !Array.isArray(n.attributes)) {
      return false
    }
    for (let i = n.attributes.length - 1; i >= 0; i--) {
      if (n.attributes[i].name === name) {
        return n.attributes[i].value === value
      }
    }
    return false
  },

  readAttr(node: any, name: string): string {
    const n = node && node.handle
    if (!n || !Array.isArray(n.attributes)) {
      return ''
    }
    for (let i = n.attributes.length - 1; i >= 0; i--) {
      if (n.attributes[i].name === name) {
        return String(n.attributes[i].value ?? '')
      }
    }
    return ''
  },

  readControlValue(node: any): string {
    const n = node && node.handle
    return n && typeof n.value === 'string' ? n.value : ''
  },

  writeControlValue(node: any, value: string): boolean {
    const n = node && node.handle
    if (!n) {
      return false
    }
    n.value = value
    return true
  },

  hasLiveUserInput(node: any): boolean {
    const n = node && node.handle
    if (!n || typeof n.tag !== 'string') {
      return false
    }
    const tag = n.tag.toLowerCase()
    if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
      return false
    }
    const live = typeof n.value === 'string' ? n.value : ''
    if (live === '') {
      return false
    }
    if (tag === 'textarea') {
      const initialText = Array.isArray(n.children)
        ? n.children
            .map((c: any) =>
              c && c.handle && typeof c.handle.text === 'string'
                ? c.handle.text
                : '',
            )
            .join('')
        : ''
      return live !== initialText
    }
    let attrVal = ''
    if (Array.isArray(n.attributes)) {
      for (let i = n.attributes.length - 1; i >= 0; i--) {
        if (n.attributes[i].name === 'value') {
          attrVal = String(n.attributes[i].value ?? '')
          break
        }
      }
    }
    return live !== attrVal
  },

  clearSsrAttr(node: any): boolean {
    const n = node && node.handle
    if (n && Array.isArray(n.attributes)) {
      n.attributes = n.attributes.filter(
        (a: any) => a.name !== 'data-term-ssr',
      )
      return true
    }
    return false
  },
}
