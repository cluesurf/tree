// Browser page address, head metadata staging, and guarded history navigation
// helpers for `@tree/display/dom/native/browser/page`.
// Bound via `bind page-host, name 'global:page-host'` in `../page.term`.
const pageHost = {
  hasDocument(): boolean {
    return typeof document !== 'undefined'
  },

  readLocationUrl(): string {
    if (typeof window === 'undefined' || !window.location) {
      return '/'
    }
    const pathname = window.location.pathname || '/'
    const search = window.location.search || ''
    const hash = window.location.hash || ''
    return pathname + search + hash
  },

  putDocumentTitle(value: string): string {
    const nextTitle = String(value ?? '')
    const rootGlobal = globalThis as Record<string, any>
    const stage = rootGlobal.__term_head_stage
    if (stage && typeof stage === 'object') {
      stage.title = nextTitle
      return nextTitle
    }
    if (typeof document !== 'undefined') {
      document.title = nextTitle
    }
    return nextTitle
  },

  findHeadMeta(attribute: string, name: string): Element | null {
    if (typeof document === 'undefined' || !document.head) {
      return null
    }
    const attrKey = String(attribute ?? 'name')
    const attrName = String(name ?? '')
    const metas = document.head.getElementsByTagName('meta')
    for (let index = 0; index < metas.length; index++) {
      const item = metas[index]
      if (item && item.getAttribute(attrKey) === attrName) {
        return item
      }
    }
    return null
  },

  upsertHeadMeta(attribute: string, name: string, content: string): boolean {
    const attrKey = String(attribute ?? 'name')
    const attrName = String(name ?? '')
    const attrContent = String(content ?? '')
    const rootGlobal = globalThis as Record<string, any>
    const stage = rootGlobal.__term_head_stage
    if (stage && Array.isArray(stage.meta)) {
      stage.meta.push({
        attribute: attrKey,
        name: attrName,
        content: attrContent,
      })
      return true
    }
    if (typeof document === 'undefined' || !document.head) {
      return false
    }
    const metas = document.head.getElementsByTagName('meta')
    let existing: Element | null = null
    for (let index = 0; index < metas.length; index++) {
      const item = metas[index]
      if (item && item.getAttribute(attrKey) === attrName) {
        existing = item
        break
      }
    }
    if (!existing) {
      existing = document.createElement('meta')
      existing.setAttribute(attrKey, attrName)
      document.head.appendChild(existing)
    }
    existing.setAttribute('data-term-head', '1')
    existing.setAttribute('content', attrContent)
    return true
  },

  historyPushUrl(path: string): boolean {
    if (typeof window === 'undefined' || !window.history) {
      return false
    }
    const rootGlobal = globalThis as Record<string, any>
    const nextId = (Number(rootGlobal.__term_nav_seq ?? 0) || 0) + 1
    rootGlobal.__term_nav_seq = nextId
    const url = String(path ?? '/')
    window.history.pushState(
      { __termNavId: nextId, __termNavUrl: url },
      '',
      url,
    )
    return true
  },

  historyReplaceUrl(path: string): boolean {
    if (typeof window === 'undefined' || !window.history) {
      return false
    }
    const rootGlobal = globalThis as Record<string, any>
    const existingState = window.history.state
    let entryId =
      existingState && typeof existingState === 'object'
        ? Number(existingState.__termNavId ?? 0)
        : 0
    if (!entryId) {
      entryId = (Number(rootGlobal.__term_nav_seq ?? 0) || 0) + 1
      rootGlobal.__term_nav_seq = entryId
    }
    const url = String(path ?? '/')
    window.history.replaceState(
      { __termNavId: entryId, __termNavUrl: url },
      '',
      url,
    )
    return true
  },

  historyGoBack(): boolean {
    if (typeof window === 'undefined' || !window.history) {
      return false
    }
    window.history.back()
    return true
  },

  attachBrowserNavigation(notify: () => void): boolean {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return false
    }
    const rootGlobal = globalThis as Record<string, any>
    const ensureInitialId = () => {
      if (!window.history) {
        return
      }
      const state = window.history.state
      const existingId =
        state && typeof state === 'object'
          ? Number(state.__termNavId ?? 0)
          : 0
      if (!existingId) {
        const nextId = (Number(rootGlobal.__term_nav_seq ?? 0) || 0) + 1
        rootGlobal.__term_nav_seq = nextId
        const currentUrl =
          (window.location.pathname || '/') +
          (window.location.search || '') +
          (window.location.hash || '')
        const nextState =
          state && typeof state === 'object'
            ? { ...state, __termNavId: nextId, __termNavUrl: currentUrl }
            : { __termNavId: nextId, __termNavUrl: currentUrl }
        window.history.replaceState(nextState, '', currentUrl)
      }
    }
    ensureInitialId()
    window.addEventListener('popstate', () => {
      notify()
    })
    document.addEventListener('click', (event: MouseEvent) => {
      if (!event || event.defaultPrevented) {
        return
      }
      if (
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return
      }
      const rawTarget = event.target as Node | null
      const element = rawTarget
        ? rawTarget.nodeType === 1
          ? (rawTarget as Element)
          : rawTarget.parentElement
        : null
      if (!element || typeof element.closest !== 'function') {
        return
      }
      const anchor = element.closest('a') as HTMLAnchorElement | null
      if (!anchor) {
        return
      }
      if (
        anchor.hasAttribute('download') ||
        anchor.hasAttribute('data-term-reload')
      ) {
        return
      }
      const targetAttr = (anchor.getAttribute('target') || '')
        .trim()
        .toLowerCase()
      if (targetAttr !== '' && targetAttr !== '_self') {
        return
      }
      const relAttr = (anchor.getAttribute('rel') || '').trim().toLowerCase()
      if (relAttr && relAttr.split(/\s+/).includes('external')) {
        return
      }
      const href = anchor.getAttribute('href')
      if (!href || href.startsWith('//')) {
        return
      }
      let resolved: URL
      try {
        resolved = new URL(href, window.location.href)
      } catch {
        return
      }
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
        return
      }
      if (resolved.origin !== window.location.origin) {
        return
      }
      const nextUrl = resolved.pathname + resolved.search + resolved.hash
      event.preventDefault()
      const nextId = (Number(rootGlobal.__term_nav_seq ?? 0) || 0) + 1
      rootGlobal.__term_nav_seq = nextId
      window.history.pushState(
        { __termNavId: nextId, __termNavUrl: nextUrl },
        '',
        nextUrl,
      )
      notify()
    })
    return true
  },
}
