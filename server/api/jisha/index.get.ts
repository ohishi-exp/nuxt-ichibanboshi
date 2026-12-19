/** GET /api/jisha?month=YYYY-MM — 自社の車の売上を、日・車番・受けた営業所・走った営業所ごとに足したもの */
import { sumJisha, type JishaRow } from '#shared/utils/jisha'

export default defineEventHandler(async (event) => {
  const month = monthOf(event)
  const obj = await yoshaBucket(event).get(`jisha/${month}.ndjson.gz`)
  if (!obj) return { month, ready: false, rows: [] }
  const text = await new Response(obj.body.pipeThrough(new DecompressionStream('gzip'))).text()
  return { month, ready: true, rows: sumJisha(text.split('\n').filter(Boolean).map(l => JSON.parse(l) as JishaRow)) }
})
