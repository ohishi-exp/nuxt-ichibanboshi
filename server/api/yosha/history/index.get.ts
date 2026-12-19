/** GET /api/yosha/history?month=YYYY-MM — その月の版の一覧 (新しい順。先頭が最終データ) と、毎晩の実行の結果 */
export default defineEventHandler(async (event) => {
  const env = historyEnv(event)
  const month = monthOf(event)
  const [{ versions }, run] = await Promise.all([loadHistory(env, month), loadRun(env)])
  return { month, versions, run }
})
