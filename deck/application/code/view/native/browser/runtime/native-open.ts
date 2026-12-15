// Handing things to the platform in a browser (device-layer-0008), docked by ../open.tree as `<global:native-open>`.
// An address opens in a new tab or window; text goes to navigator.share where the browser has it (phones, Safari);
// file sharing is feature-detected via `navigator.canShare({ files })`.

export const nativeOpen = {
  // opened, or denied when the browser blocked the window, or unavailable outside a browser
  async address(address: string): Promise<string> {
    if (
      typeof window === 'undefined' ||
      typeof window.open !== 'function'
    ) {
      return 'unavailable'
    }

    return window.open(address, '_blank', 'noopener') === null
      ? 'denied'
      : 'opened'
  },

  // shown, denied (the browser refused to show it, as it does outside a person's click), or unavailable
  async share(text: string): Promise<string> {
    if (
      typeof navigator === 'undefined' ||
      typeof navigator.share !== 'function'
    ) {
      return 'unavailable'
    }

    try {
      await navigator.share({ text })

      return 'shown'
    } catch (error) {
      // an AbortError is the person closing the sheet, which was shown; anything else is the sheet never coming up
      return (error as Error).name === 'AbortError' ? 'shown' : 'denied'
    }
  },

  // Feature-detected `navigator.canShare({ files })` file share on supporting browsers.
  async shareFile(path: string): Promise<string> {
    if (
      typeof navigator === 'undefined' ||
      typeof navigator.share !== 'function' ||
      typeof navigator.canShare !== 'function' ||
      typeof File === 'undefined'
    ) {
      return 'unavailable'
    }

    const host =
      typeof window !== 'undefined'
        ? (window as unknown as { __termPickedFiles?: Map<string, File> })
        : undefined
    const picked = host?.__termPickedFiles?.get(path)
    if (!picked) {
      return 'unavailable'
    }

    try {
      if (!navigator.canShare({ files: [picked] })) {
        return 'unavailable'
      }
      await navigator.share({ files: [picked] })
      return 'shown'
    } catch (error) {
      return (error as Error).name === 'AbortError' ? 'shown' : 'denied'
    }
  },
}
