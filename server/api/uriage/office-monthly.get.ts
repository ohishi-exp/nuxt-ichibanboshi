/**
 * GET /api/uriage/office-monthly?fy=2026
 *
 * 年度 (4月〜翌3月) の 営業所 × 担当者 × 月 の集計。「傭車 台数・売上」の表 (`/yosha`) 用。
 * 売上 Worker の `daily` を 月 × 営業所 × cal で引いて月に畳む (まだ来ていない月は引かない)。
 *
 * - `all` = cal=true (全部。内営業所間も含む)
 * - `own` = cal=false (別営業所が稼動した分を除く)。内営業所間 = all − own
 */
import type { OfficeMonthlyRow } from '#shared/utils/yosha'

interface DailyRow {
  person_name: string
  kingaku: number
  yosha_kingaku: number
  kensuu: number
}

/** 同時に投げる本数 (売上 Worker と D1 に一度に押し寄せないため) */
const CONCURRENCY = 12

export default defineEventHandler(async (event) => {
  const fy = Number(getQuery(event).fy)
  if (!Number.isInteger(fy) || fy < 2020 || fy > 2100) {
    throw createError({ statusCode: 400, statusMessage: 'fy (年度) が不正' })
  }
  // 日本時間の今月
  const now = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 7)
  const months = fiscalMonths(fy).filter(m => m <= now)

  const rows = new Map<string, OfficeMonthlyRow>()
  const jobs = months.flatMap(month =>
    YOSHA_OFFICES.flatMap(o => [true, false].map(cal => ({ month, id: o.id, cal }))),
  ).values()
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (const { month, id, cal } of jobs) {
      const res = await uriageWorker(event, '/api/uriage/daily', {
        query: { month, eigyosho_id: String(id), cal: String(cal) },
      }) as { rows: DailyRow[] }
      for (const r of res.rows) {
        const key = `${id}|${r.person_name}|${month}`
        let x = rows.get(key)
        if (!x) {
          x = { office: id, person: r.person_name, month, all: [0, 0, 0], own: [0, 0, 0] }
          rows.set(key, x)
        }
        const t = cal ? x.all : x.own
        t[0] += r.kensuu
        t[1] += r.kingaku
        t[2] += r.kingaku - r.yosha_kingaku
      }
    }
  }))
  return { fy, months, rows: [...rows.values()] }
})
