/** GET /api/jisha/rows?month=YYYY-MM&cars=000000,307100 — その車番の運行を、中身つきで 1 行ずつ */
export default defineEventHandler(async (event) => {
  const cars = new Set(String(getQuery(event).cars ?? '').split(','))
  const rows = await loadJisha(event, monthOf(event))
  return { rows: (rows ?? []).filter(r => cars.has(r.v) && (r.a || r.j)) }
})
