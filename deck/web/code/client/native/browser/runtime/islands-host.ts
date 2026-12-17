// Thin browser DOM scanner for `@tree/web/client/islands-runtime`.
// Bound via `bind islands-host, name 'global:islands-host'` in `../islands.term`.
const islandsHost = {
  bootBrowserIslands(
    onDiscover: (
      islandIdentifier: string,
      componentName: string,
      triggerText: string,
      propsJson: string,
      contractVersion: string,
      target: { handle: Element },
      eventKind: string,
      mediaMatched: boolean,
    ) => void,
  ): number {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') {
      return 0
    }
    const nodes = document.querySelectorAll('[data-term-island]')
    let count = 0
    for (let index = 0; index < nodes.length; index++) {
      const element = nodes[index] as Element
      const component = element.getAttribute('data-term-island') || ''
      const identifier = element.getAttribute('data-term-island-id') || ('island-' + index)
      const trigger = element.getAttribute('data-term-trigger') || 'visible'
      const props = element.getAttribute('data-term-props') || '{}'
      const contract = element.getAttribute('data-term-contract') || '1'
      const wrapped = { handle: element }
      count++
      if (trigger === 'immediate') {
        onDiscover(identifier, component, trigger, props, contract, wrapped, 'load', false)
      } else if (trigger === 'idle') {
        const schedule = (globalThis as any).requestIdleCallback || ((fn: () => void) => setTimeout(fn, 1))
        schedule(() => onDiscover(identifier, component, trigger, props, contract, wrapped, 'idle', false))
      } else if (trigger === 'visible' && typeof IntersectionObserver !== 'undefined') {
        const observer = new IntersectionObserver((entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            observer.disconnect()
            onDiscover(identifier, component, trigger, props, contract, wrapped, 'visible', false)
          }
        })
        observer.observe(element)
      } else if (trigger === 'interaction') {
        const activate = () => {
          element.removeEventListener('pointerdown', activate, true)
          element.removeEventListener('focusin', activate, true)
          element.removeEventListener('keydown', activate, true)
          onDiscover(identifier, component, trigger, props, contract, wrapped, 'interaction', false)
        }
        element.addEventListener('pointerdown', activate, true)
        element.addEventListener('focusin', activate, true)
        element.addEventListener('keydown', activate, true)
      } else if (trigger.startsWith('media:') && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        const query = trigger.slice(6).trim()
        const mediaList = window.matchMedia(query)
        if (mediaList.matches) {
          onDiscover(identifier, component, trigger, props, contract, wrapped, 'media', true)
        } else {
          const onChange = (event: MediaQueryListEvent) => {
            if (event.matches) {
              mediaList.removeEventListener('change', onChange)
              onDiscover(identifier, component, trigger, props, contract, wrapped, 'media', true)
            }
          }
          mediaList.addEventListener('change', onChange)
        }
      }
    }
    return count
  },
}
