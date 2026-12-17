// Thin browser DOM focus helper for `@tree/web/client/accessibility`.
// Bound via `bind accessibility-host, name 'global:accessibility-host'`
// in `../accessibility.term`.
const accessibilityHost = {
  focusElementById(targetIdentifier: string): boolean {
    if (!targetIdentifier || typeof document === 'undefined') {
      return false
    }
    const element = document.getElementById(targetIdentifier) as HTMLElement | null
    if (!element || typeof element.focus !== 'function') {
      return false
    }
    if (!element.hasAttribute('tabindex')) {
      element.setAttribute('tabindex', '-1')
    }
    element.focus({ preventScroll: false })
    return true
  },
}
