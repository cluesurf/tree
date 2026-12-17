// Node / SSR host primitives for `@tree/interface/component/math-view`.
//
// Bound via `bind math-host, name 'global:math-host'` in `../math-host.term`.
const mathHost = {
  copyMathLatex(_raw: string): boolean {
    return false
  },

  syncMathmlDom(host: any, markup: string): boolean {
    const el = host && host.handle
    if (!el) {
      return false
    }
    el.children = [
      {
        handle: {
          tag: '',
          text: markup,
          value: '',
          attributes: [],
          styles: [],
          classes: [],
          children: [],
          listeners: [],
          parent: { kind: 'some', value: host },
        },
      },
    ]
    return true
  },
}
