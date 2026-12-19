/** GET /api/yosha/daily?month=YYYY-MM — 日ごと・担当ごとの台数・売上・傭車費 (「売上日計表」の Excel に書く形) */
import type { DayRow } from '#shared/utils/yoshaDayExcel'

export default defineEventHandler(async (event) => {
  const month = monthOf(event)
  const [y, m] = month.split('-').map(Number)
  const [{ rules }, { blocks }] = await Promise.all([loadYoshaRules(event), loadYoshaYear(event, m! >= 4 ? y! : y! - 1, month)])
  const out = new Map<string, DayRow>()
  for (const { p } of placeBlocks(rules, blocks)) {
    if (p.kind !== 'sale') continue
    const day = Number(p.row.d.slice(8))
    const key = `${p.office}|${p.person}|${day}`
    let x = out.get(key)
    if (!x) out.set(key, x = { office: p.office, person: p.person, day, v: [0, 0, 0, 0, 0] })
    x.v[p.inner ? 0 : 1]++
    x.v[2] += p.row.a
    if (p.inner) x.v[3] += p.row.s
    x.v[4] += p.row.s
  }
  return { month, ready: blocks.length > 0, rows: [...out.values()] }
})
