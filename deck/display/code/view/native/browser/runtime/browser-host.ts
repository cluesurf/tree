// Browser SSR/hydration host primitives for `@tree/display/view/native/browser/host`:
// `#term-root` management, SSR identity validation, atomic stage commits with live form
// control preservation, head transaction reconciliation, and pending route mount registry.
//
// Bound via `bind browser-host, name 'global:browser-host'` in `../host.term`.
const browserHost = {
  launchAsync(work: () => Promise<unknown>): void {
    void work()
  },

  createHeadStage(): {
    title: string | null
    meta: Array<{ attribute: string; name: string; content: string }>
  } {
    return { title: null, meta: [] }
  },

  isPresent(value: unknown): boolean {
    return Boolean(value)
  },

  ensureTermRoot(body: any): any {
    if (typeof document === 'undefined') {
      return body
    }
    const existing = document.getElementById('term-root')
    if (existing) {
      return existing
    }
    const container = document.createElement('div')
    container.id = 'term-root'
    const parent = body || document.body
    if (parent && typeof parent.appendChild === 'function') {
      parent.appendChild(container)
    }
    return container
  },

  hasSsrChildren(root: any): boolean {
    if (!root || typeof root.getAttribute !== 'function') {
      return false
    }
    if (root.getAttribute('data-term-ssr') !== '1') {
      return false
    }
    return Boolean(root.firstChild)
  },

  ssrMatchesRoute(root: any, expectedRoute: string): boolean {
    if (!root || typeof root.getAttribute !== 'function') {
      return false
    }
    const expected = String(expectedRoute ?? '')
    const rootRoute = root.getAttribute('data-term-route') || ''
    if (rootRoute !== '' && expected !== '' && rootRoute !== expected) {
      return false
    }
    const rootBuild = root.getAttribute('data-term-build') || ''
    const rootContract = root.getAttribute('data-term-contract') || ''
    if (typeof document !== 'undefined') {
      const dataEl = document.getElementById('__term_data__')
      if (dataEl && typeof dataEl.getAttribute === 'function') {
        const dataBuild = dataEl.getAttribute('data-term-build') || ''
        if (rootBuild !== '' && dataBuild !== '' && rootBuild !== dataBuild) {
          return false
        }
        const dataContract = dataEl.getAttribute('data-term-contract') || ''
        if (
          rootContract !== '' &&
          dataContract !== '' &&
          rootContract !== dataContract
        ) {
          return false
        }
      }
      const globalObj = globalThis as Record<string, any>
      const globalBuild = globalObj.__TERM_BUILD__
      if (
        typeof globalBuild === 'string' &&
        globalBuild !== '' &&
        rootBuild !== '' &&
        globalBuild !== rootBuild
      ) {
        return false
      }
      const globalContract = globalObj.__TERM_CONTRACT__
      if (
        typeof globalContract === 'string' &&
        globalContract !== '' &&
        rootContract !== '' &&
        globalContract !== rootContract
      ) {
        return false
      }
    }
    return true
  },

  readInitialDataFor(expectedRoute: string): string {
    if (typeof document === 'undefined') {
      return ''
    }
    const dataEl = document.getElementById('__term_data__')
    if (!dataEl) {
      return ''
    }
    const expected = String(expectedRoute ?? '')
    const dataRoute =
      typeof dataEl.getAttribute === 'function'
        ? dataEl.getAttribute('data-term-route') || ''
        : ''
    if (dataRoute !== '' && expected !== '' && dataRoute !== expected) {
      return ''
    }
    const dataBuild =
      typeof dataEl.getAttribute === 'function'
        ? dataEl.getAttribute('data-term-build') || ''
        : ''
    const dataContract =
      typeof dataEl.getAttribute === 'function'
        ? dataEl.getAttribute('data-term-contract') || ''
        : ''
    const rootEl = document.getElementById('term-root')
    const rootBuild =
      rootEl && typeof rootEl.getAttribute === 'function'
        ? rootEl.getAttribute('data-term-build') || ''
        : ''
    const rootContract =
      rootEl && typeof rootEl.getAttribute === 'function'
        ? rootEl.getAttribute('data-term-contract') || ''
        : ''
    if (rootBuild !== '' && dataBuild !== '' && rootBuild !== dataBuild) {
      return ''
    }
    if (
      rootContract !== '' &&
      dataContract !== '' &&
      rootContract !== dataContract
    ) {
      return ''
    }
    const globalObj = globalThis as Record<string, any>
    const globalBuild = globalObj.__TERM_BUILD__
    if (
      typeof globalBuild === 'string' &&
      globalBuild !== '' &&
      dataBuild !== '' &&
      globalBuild !== dataBuild
    ) {
      return ''
    }
    const globalContract = globalObj.__TERM_CONTRACT__
    if (
      typeof globalContract === 'string' &&
      globalContract !== '' &&
      dataContract !== '' &&
      globalContract !== dataContract
    ) {
      return ''
    }
    return dataEl.textContent ?? ''
  },

  clearSsrMarker(target: any): boolean {
    if (target && typeof target.removeAttribute === 'function') {
      target.removeAttribute('data-term-ssr')
    }
    if (
      typeof document !== 'undefined' &&
      document.body &&
      typeof document.body.removeAttribute === 'function'
    ) {
      document.body.removeAttribute('data-term-ssr')
    }
    return true
  },

  commitStage(root: any, staged: any): boolean {
    if (!root || !staged) {
      return false
    }
    const preserveControls =
      typeof root.getAttribute === 'function' &&
      root.getAttribute('data-term-ssr') === '1'
    const savedInputs = new Map<
      string,
      { value: string; checked: boolean; hasChecked: boolean }
    >()
    if (preserveControls && typeof root.querySelectorAll === 'function') {
      const controls = root.querySelectorAll('input, textarea, select')
      for (let index = 0; index < controls.length; index++) {
        const el = controls[index] as any
        const tag = String(el.nodeName || '').toLowerCase()
        const kind = String(el.type || '').toLowerCase()
        const isCheck =
          tag === 'input' && (kind === 'checkbox' || kind === 'radio')
        const dirty = isCheck
          ? Boolean(el.checked) !== Boolean(el.defaultChecked)
          : tag === 'select'
            ? Array.from(el.options || []).some(
                (opt: any) =>
                  Boolean(opt.selected) !== Boolean(opt.defaultSelected),
              )
            : String(el.value ?? '') !== String(el.defaultValue ?? '')
        if (!dirty) {
          continue
        }
        const key = el.id
          ? 'id:' + tag + ':' + el.id
          : el.name
            ? 'name:' + tag + ':' + el.name
            : 'pos:' + tag + ':' + index
        savedInputs.set(key, {
          value: String(el.value ?? ''),
          checked: Boolean(el.checked),
          hasChecked: isCheck,
        })
      }
    }
    const kids = Array.from(staged.childNodes)
    if (typeof root.replaceChildren === 'function') {
      root.replaceChildren(...kids)
    } else {
      root.textContent = ''
      for (const child of kids) {
        root.appendChild(child)
      }
    }
    if (savedInputs.size > 0 && typeof root.querySelectorAll === 'function') {
      const nextControls = root.querySelectorAll('input, textarea, select')
      for (let index = 0; index < nextControls.length; index++) {
        const el = nextControls[index] as any
        const tag = String(el.nodeName || '').toLowerCase()
        const key = el.id
          ? 'id:' + tag + ':' + el.id
          : el.name
            ? 'name:' + tag + ':' + el.name
            : 'pos:' + tag + ':' + index
        const snap = savedInputs.get(key)
        if (snap) {
          if (snap.hasChecked) {
            el.checked = snap.checked
          } else {
            el.value = snap.value
          }
        }
      }
    }
    if (typeof root.removeAttribute === 'function') {
      root.removeAttribute('data-term-ssr')
    }
    if (
      typeof document !== 'undefined' &&
      document.body &&
      typeof document.body.removeAttribute === 'function'
    ) {
      document.body.removeAttribute('data-term-ssr')
    }
    return true
  },

  historyEntryId(): number {
    if (typeof window === 'undefined' || !window.history) {
      return 0
    }
    const state = window.history.state
    if (
      state &&
      typeof state === 'object' &&
      typeof state.__termNavId === 'number'
    ) {
      return state.__termNavId
    }
    return 0
  },

  scrollFragment(fragment: string): boolean {
    const raw = String(fragment ?? '')
    if (!raw || typeof document === 'undefined') {
      return false
    }
    let targetId = raw
    try {
      targetId = decodeURIComponent(raw)
    } catch {
      targetId = raw
    }
    const element = document.getElementById(targetId)
    if (element && typeof element.scrollIntoView === 'function') {
      element.scrollIntoView()
      return true
    }
    return false
  },

  setActiveHeadStage(stage: any): boolean {
    const rootGlobal = globalThis as Record<string, any>
    rootGlobal.__term_head_stage = stage
    return true
  },

  clearActiveHeadStage(): boolean {
    const rootGlobal = globalThis as Record<string, any>
    rootGlobal.__term_head_stage = null
    return true
  },

  commitHeadStage(staged: any): boolean {
    if (typeof document === 'undefined' || !document.head) {
      return false
    }
    if (!staged || typeof staged !== 'object') {
      return false
    }
    if (typeof staged.title === 'string') {
      document.title = staged.title
    }
    const desired: Array<{ attribute: string; name: string; content: string }> =
      Array.isArray(staged.meta) ? staged.meta : []
    const byKey = new Map<
      string,
      { attribute: string; name: string; content: string }
    >()
    for (const entry of desired) {
      byKey.set(entry.attribute + '\0' + entry.name, entry)
    }
    const existingOwned: Element[] = []
    const allMetas = document.head.getElementsByTagName('meta')
    for (let index = 0; index < allMetas.length; index++) {
      const item = allMetas[index]
      if (item && item.getAttribute('data-term-head') === '1') {
        existingOwned.push(item)
      }
    }
    const kept = new Map<string, Element>()
    for (const item of existingOwned) {
      const propName = item.getAttribute('property')
      const attrName = propName !== null ? 'property' : 'name'
      const keyName =
        propName !== null ? propName : item.getAttribute('name') || ''
      const key = attrName + '\0' + keyName
      if (!byKey.has(key)) {
        if (item.parentNode) {
          item.parentNode.removeChild(item)
        }
      } else {
        kept.set(key, item)
      }
    }
    for (const [key, entry] of byKey.entries()) {
      let item = kept.get(key) || null
      if (!item) {
        item = document.createElement('meta')
        item.setAttribute(entry.attribute, entry.name)
        item.setAttribute('data-term-head', '1')
        document.head.appendChild(item)
      }
      item.setAttribute('content', entry.content)
    }
    return true
  },

  attachMount(key: any, record: any): boolean {
    const rootGlobal = globalThis as Record<string, any>
    let map = rootGlobal.__term_route_mounts as WeakMap<object, any> | undefined
    if (!map) {
      map = new WeakMap()
      rootGlobal.__term_route_mounts = map
    }
    if (key && typeof key === 'object') {
      map.set(key, record)
      return true
    }
    return false
  },

  getMount(key: any): any {
    const rootGlobal = globalThis as Record<string, any>
    const map = rootGlobal.__term_route_mounts as WeakMap<object, any> | undefined
    if (map && key && typeof key === 'object') {
      return map.get(key) ?? null
    }
    return null
  },

  clearMount(key: any): boolean {
    const rootGlobal = globalThis as Record<string, any>
    const map = rootGlobal.__term_route_mounts as WeakMap<object, any> | undefined
    if (map && key && typeof key === 'object') {
      map.delete(key)
      return true
    }
    return false
  },
}
