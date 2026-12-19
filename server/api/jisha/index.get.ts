/** GET /api/jisha?month=YYYY-MM — 自社の車の売上を、日・車番・受けた営業所・走った営業所ごとに足したもの */
export default defineEventHandler(async (event) => {
  const month = monthOf(event)
  const rows = await loadJisha(event, month)
  return { month, ready: !!rows, rows: sumJisha(rows ?? []) }
})
