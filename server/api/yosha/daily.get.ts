/**
 * GET /api/yosha/daily?month=YYYY-MM — 日ごと・担当ごとの台数・売上・傭車費 (「売上日計表」の Excel に書く形)。
 * 社内の画面 (CakePHP の uriage-jyuchu-display/print) と同じ数字にするため、明細を取り込んだまま足す。「売上の条件」は傭車の表だけに効く。
 */
import type { DayRow } from '#shared/utils/yoshaDayExcel'

export default defineEventHandler(async (event) => {
  const month = monthOf(event)
  const [y, m] = month.split('-').map(Number)
  const { blocks } = await loadYoshaYear(event, m! >= 4 ? y! : y! - 1, month)
  return { month, ready: blocks.length > 0, rows: dayRows(blocks) }
})
