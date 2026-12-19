/**
 * 「傭車 台数・売上」の表と「売上の条件」で共有する年度。画面を移っても、再読み込みしても同じ年度のままにする。
 * URL の `?fy=` を優先し、無ければ前に選んだ年度、それも無ければ今の年度 (4月始まり)。
 */
export function useYoshaFy() {
  const route = useRoute()
  const router = useRouter()
  const today = new Date()
  const thisFy = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1
  /** 選べる年度 (新しい順) */
  const fyOptions = Array.from({ length: 4 }, (_, i) => thisFy - i)

  const fy = useState('yosha-fy', () => thisFy)
  const asked = Number(route.query.fy)
  if (fyOptions.includes(asked)) fy.value = asked

  const path = route.path
  watch(fy, (v) => {
    // 別の画面へ移った後に URL を書き換えない
    if (route.path === path) router.replace({ query: { ...route.query, fy: String(v) } })
  })
  return { fy, fyOptions }
}
