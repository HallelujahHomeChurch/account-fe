const overlay = '[role="dialog"], [role="alertdialog"], dialog[open], .account-more-popover'

// One handoff per committed route. A portal may finish closing after the page
// mounts, and a protected section may mount later still.
export function whenDestinationReady(find: () => HTMLElement | null, arrive: (target: HTMLElement) => void) {
  const controller = new AbortController()
  const { signal } = controller
  let frame = 0
  const cancel = () => {
    observer.disconnect()
    cancelAnimationFrame(frame)
    controller.abort()
  }
  const schedule = () => {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      if (document.hidden || document.querySelector(overlay)) return
      const target = find()
      if (!target || target.closest('[hidden], [inert]')) return
      cancel()
      arrive(target)
    })
  }
  const observer = new MutationObserver(schedule)
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'inert', 'data-step-loading'] })
  for (const name of ['pointerdown', 'keydown', 'wheel', 'touchmove', 'pagehide', 'visibilitychange']) {
    window.addEventListener(name, cancel, { capture: true, passive: true, signal })
  }
  const panel = document.querySelector('.account-content')
  const panelTop = panel?.scrollTop
  const root = document.scrollingElement ?? document.documentElement
  const documentTop = root.scrollTop
  // A shorter destination can clamp an old offset as it renders.
  const scrolled = (node: Element, start: number) => node.scrollTop !== start &&
    (!node.clientHeight || node.scrollTop !== Math.max(0, node.scrollHeight - node.clientHeight))
  window.addEventListener('scroll', () => {
    if (scrolled(root, documentTop)) cancel()
  }, { signal })
  panel?.addEventListener('scroll', () => {
    if (scrolled(panel, panelTop ?? 0)) cancel()
  }, { signal })
  document.addEventListener('focusin', event => {
    // Ignore automatic focus restoration when closing a menu or search.
    if (event.target instanceof Element && !event.target.matches('.hhc-expandable-search__trigger, [data-account-more], [data-step-focus]')) cancel()
  }, { signal })
  schedule()
  return cancel
}
