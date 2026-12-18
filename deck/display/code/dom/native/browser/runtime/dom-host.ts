// Browser DOM mutation, template, SVG/MathML namespace, and attribute
// sanitization helpers for `@tree/display/dom/native/browser/dom`.
// Bound via `bind dom-host, name 'global:dom-host'` in `../dom.term`.
const domHost = {
  listOf<T>(item: T): T[] {
    return [item]
  },

  pushItem<T>(items: T[], item: T): number {
    return items.push(item)
  },

  shiftOptions(): { padding: number } {
    return { padding: 8 }
  },

  positionOptions(
    placement: string,
    middleware: unknown[],
  ): { placement: string; strategy: 'fixed'; middleware: unknown[] } {
    return { placement, strategy: 'fixed', middleware }
  },

  placePanel(
    panel: HTMLElement,
    pending: Promise<{ x: number; y: number }>,
  ): Promise<string> {
    return pending.then((at) => {
      panel.style.position = 'fixed'
      panel.style.left = at.x + 'px'
      panel.style.top = at.y + 'px'
      return panel.style.top
    })
  },

  makeSizeObserver(
    element: HTMLElement,
    handler: (width: number) => unknown,
  ): ResizeObserver {
    return new ResizeObserver(() => handler(element.clientWidth))
  },

  observeElement(observer: ResizeObserver, element: Element): void {
    observer.observe(element)
  },

  disconnectObserver(observer: ResizeObserver): void {
    observer.disconnect()
  },

  makeMap(): Map<unknown, unknown> {
    return new Map()
  },

  makeSet(): Set<unknown> {
    return new Set()
  },

  hasEntry(
    collection: Map<unknown, unknown> | Set<unknown>,
    key: unknown,
  ): boolean {
    return collection.has(key)
  },

  getEntry(collection: Map<unknown, unknown>, key: unknown): unknown {
    return collection.get(key)
  },

  putEntry(
    collection: Map<unknown, unknown>,
    key: unknown,
    value: unknown,
  ): Map<unknown, unknown> {
    return collection.set(key, value)
  },

  addEntry(collection: Set<unknown>, value: unknown): Set<unknown> {
    return collection.add(value)
  },

  removeEntry(
    collection: Map<unknown, unknown> | Set<unknown>,
    key: unknown,
  ): boolean {
    return collection.delete(key)
  },

  listItems(collection: Iterable<unknown>): unknown[] {
    return Array.from(collection)
  },

  isBlank(value: string): boolean {
    return !value
  },

  isAbsent(value: unknown): boolean {
    return !value
  },

  hasNoFontSet(): boolean {
    return typeof document === 'undefined' || !document.fonts
  },

  hasNoFontFace(): boolean {
    return (
      typeof document === 'undefined' ||
      !document.fonts ||
      typeof FontFace === 'undefined'
    )
  },

  hasNoWindow(): boolean {
    return typeof window === 'undefined'
  },

  fontsCheck(family: string): boolean {
    return document.fonts.check('1em "' + family + '"')
  },

  fontsLoad(
    family: string,
    loaded: (count: number) => unknown,
    failed: () => unknown,
  ): Promise<unknown> {
    return document.fonts
      .load('1em "' + family + '"')
      .then((faces) => loaded(faces.length), () => failed())
  },

  newFontFace(family: string, url: string): FontFace {
    return new FontFace(family, 'url("' + url + '")')
  },

  addFont(face: FontFace): FontFaceSet {
    return (
      document.fonts as FontFaceSet & { add(font: FontFace): FontFaceSet }
    ).add(face)
  },

  loadFaceQuietly(face: FontFace): Promise<FontFace | undefined> {
    return face.load().catch(() => undefined)
  },

  sliceFrom(value: string, at: number): string {
    return value.slice(at)
  },

  startTimer(handler: () => void, wait: number): ReturnType<typeof setTimeout> {
    return setTimeout(handler, wait)
  },

  stopTimer(timer: ReturnType<typeof setTimeout>): void {
    clearTimeout(timer)
  },

  now(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now()
  },

  maximum(a: number, b: number): number {
    return Math.max(a, b)
  },

  nextMicrotask(handler: () => unknown): Promise<unknown> {
    return Promise.resolve().then(handler)
  },

  callHandler(handler: () => unknown): unknown {
    return handler()
  },

  reportDeadlineThrow(family: string, problem: unknown): void {
    console.error(
      '[fontset] deadline subscriber for "' + family + '" threw',
      problem,
    )
  },

  moveBefore(parent: any, node: any, anchor: any): unknown {
    return parent &&
      parent.isConnected &&
      node &&
      node.parentNode === parent &&
      typeof parent.moveBefore === 'function'
      ? parent.moveBefore(node, anchor)
      : parent.insertBefore(node, anchor)
  },

  firstChild(node: Node): ChildNode | null {
    return node.firstChild ?? null
  },

  nextSibling(node: Node): ChildNode | null {
    return node.nextSibling ?? null
  },

  createFragment(): DocumentFragment {
    return document.createDocumentFragment()
  },

  addEventListener(
    target: EventTarget,
    event: string,
    listener: EventListenerOrEventListenerObject,
  ): void {
    target.addEventListener(event, listener)
  },

  removeEventListener(
    target: EventTarget,
    event: string,
    listener: EventListenerOrEventListenerObject,
  ): void {
    target.removeEventListener(event, listener)
  },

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
