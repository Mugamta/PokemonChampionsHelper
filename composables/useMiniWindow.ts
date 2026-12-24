// composables/useMiniWindow.ts
// 다른 창 위에 항상 떠 있는 작은 창 (Document Picture-in-Picture, PC 크롬·엣지).
// 창 안의 내용은 부르는 쪽이 <Teleport :to="win.document.body"> 로 넣는다 → 같은 앱이라 상태가 바로 반영된다.
// 이 페이지의 스타일(<style>·<link>)과 테마(data-theme)를 창에 복사하고, 나중에 추가·변경되는 것도 따라간다.

interface DocumentPip {
  requestWindow: (o: { width: number; height: number }) => Promise<Window>
}
const pipApi = () =>
  (globalThis as unknown as { documentPictureInPicture?: DocumentPip }).documentPictureInPicture

const win = shallowRef<Window | null>(null)

/** 작은 창 안에서도 도는 대기: 원래 탭이 가려지면 브라우저가 그 탭의 타이머를 늦추므로, 떠 있는 창의 타이머와 먼저 끝나는 쪽 */
export const restAwake = (ms: number) =>
  new Promise<void>((res) => {
    setTimeout(res, ms)
    win.value?.setTimeout(res, ms)
  })

export function useMiniWindow() {
  const supported = computed(() => import.meta.client && !!pipApi())

  const copyStyles = (to: Document) => {
    to.head.querySelectorAll('style, link[rel="stylesheet"]').forEach((n) => n.remove())
    document.head.querySelectorAll('style, link[rel="stylesheet"]').forEach((n) => {
      const c = to.importNode(n, true) as HTMLStyleElement | HTMLLinkElement
      if (n instanceof HTMLLinkElement) (c as HTMLLinkElement).href = n.href // 절대 주소로
      to.head.append(c)
    })
  }
  const copyRoot = (to: Document) => {
    to.documentElement.lang = document.documentElement.lang
    to.documentElement.dataset.theme = document.documentElement.dataset.theme ?? ''
  }

  /** 열기 (버튼을 누른 직후에만 됨). 이미 열려 있으면 그대로, 브라우저가 막으면 false */
  const open = async (width: number, height: number): Promise<boolean> => {
    if (win.value) return true
    let w: Window
    try {
      w = await pipApi()!.requestWindow({ width, height })
    } catch {
      return false
    }
    copyRoot(w.document)
    copyStyles(w.document)
    const styles = new MutationObserver(() => copyStyles(w.document))
    styles.observe(document.head, { childList: true, subtree: true, characterData: true })
    const root = new MutationObserver(() => copyRoot(w.document))
    root.observe(document.documentElement, { attributeFilter: ['data-theme', 'lang'] })
    w.addEventListener('pagehide', () => {
      styles.disconnect()
      root.disconnect()
      if (win.value === w) win.value = null
    })
    win.value = w
    return true
  }
  const close = () => win.value?.close()

  return { win, supported, open, close }
}
