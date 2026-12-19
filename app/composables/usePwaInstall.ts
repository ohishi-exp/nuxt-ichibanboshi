/** Chrome・Edge の `beforeinstallprompt` (標準の型に無い) */
interface InstallPromptEvent extends Event { prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }> }

// 合図は 1 回しか来ないので、画面を移っても残るように外に持つ
const prompt = shallowRef<InstallPromptEvent | null>(null)
let listening = false

/**
 * この画面をアプリとして入れられるようにする。もう入っているとき・入れられないブラウザでは合図が来ないので、`canInstall` は false のまま。
 * service worker は置かない (いつも最新の画面を開くため。Chrome・Edge は無くても入れられる)。
 */
export function usePwaInstall(manifest: string, themeColor: string) {
  useHead({ link: [{ rel: 'manifest', href: manifest }], meta: [{ name: 'theme-color', content: themeColor }] })
  if (!listening) {
    listening = true
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault()
      prompt.value = e as InstallPromptEvent
    })
    window.addEventListener('appinstalled', () => { prompt.value = null })
  }
  async function install() {
    const p = prompt.value
    // 同じ合図は 2 回使えない
    prompt.value = null
    await p?.prompt()
  }
  return { canInstall: computed(() => !!prompt.value), install }
}
