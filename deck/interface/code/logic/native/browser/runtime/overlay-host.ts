// Browser overlay host primitives for `@tree/interface/logic/dismiss`:
// outside-click containment check, Tab/Shift+Tab keyboard focus trap,
// and document.body portal mounting.
//
// Bound via `bind overlay-host, name 'global:overlay-host'` in `../overlay.term`.
const overlayHost = (() => {
  const focusableSelector =
    'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])'

  return {
    eventInsideContainer(box: any, ev: any): boolean {
      const el = box && box.handle
      const target = ev && ev.target
      if (!el || !target || typeof el.contains !== 'function') {
        return false
      }
      return Boolean(el.contains(target))
    },

    installFocusTrap(box: any): () => void {
      if (typeof document === 'undefined') {
        return () => {}
      }
      const el = box && (box.handle as HTMLElement | undefined)
      if (!el || typeof el.querySelectorAll !== 'function') {
        return () => {}
      }
      const previous = document.activeElement as HTMLElement | null
      const getFocusable = (): HTMLElement[] =>
        Array.from(el.querySelectorAll(focusableSelector)) as HTMLElement[]
      const initial = getFocusable()
      if (initial.length > 0 && typeof initial[0].focus === 'function') {
        initial[0].focus()
      } else if (typeof el.focus === 'function') {
        if (!el.hasAttribute('tabindex')) {
          el.setAttribute('tabindex', '-1')
        }
        el.focus()
      }
      const onKeyDown = (ev: KeyboardEvent): void => {
        if (ev.key !== 'Tab') {
          return
        }
        const items = getFocusable()
        if (items.length === 0) {
          ev.preventDefault()
          return
        }
        const first = items[0]
        const last = items[items.length - 1]
        const active = document.activeElement
        if (ev.shiftKey) {
          if (active === first || !el.contains(active)) {
            ev.preventDefault()
            last.focus()
          }
        } else if (active === last || !el.contains(active)) {
          ev.preventDefault()
          first.focus()
        }
      }
      document.addEventListener('keydown', onKeyDown, true)
      return () => {
        document.removeEventListener('keydown', onKeyDown, true)
        if (previous && typeof previous.focus === 'function') {
          try {
            previous.focus()
          } catch {}
        }
      }
    },

    mountPortal(box: any): () => void {
      if (typeof document === 'undefined' || !document.body) {
        return () => {}
      }
      const el = box && (box.handle as HTMLElement | undefined)
      if (!el || el.parentNode === document.body) {
        return () => {}
      }
      document.body.appendChild(el)
      return () => {
        if (el.parentNode === document.body) {
          document.body.removeChild(el)
        }
      }
    },
  }
})()
