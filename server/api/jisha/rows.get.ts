/** GET /api/jisha/rows?month=YYYY-MM&cars=000000,307100 — その車番の運行を、中身つきで 1 行ずつ。`ignored` は警告から外した売上 */
export default defineEventHandler(async (event) => {
  const cars = new Set(String(getQuery(event).cars ?? '').split(','))
  const [rows, ignored] = await Promise.all([loadJisha(event, monthOf(event)), loadIgnored(event)])
  return { ignored, rows: (rows ?? []).filter(r => cars.has(r.v) && (r.a || r.j)) }
})
