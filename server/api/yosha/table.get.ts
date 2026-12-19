/**
 * GET /api/yosha/table?fy=2026&zero=1&jippi=1 — 「傭車 台数・売上」の表。明細に設定を当てはめて 営業所 × 担当 × 月 に畳む。
 * `zero=1` は支払 0 円の行 (内営業所間を除く) を数えない、`jippi=1` は実費を金額から除く。
 */
export default defineEventHandler(async (event) => {
  const fy = fyOf(event)
  const { zero, jippi } = getQuery(event)
  const [{ rules }, year] = await Promise.all([loadYoshaRules(event), loadYoshaYear(event, fy)])
  const people = peopleOf(year.blocks)
  const placed = placedIds(year.blocks)

  const sum = new Map<string, OfficeMonthlyRow>()
  const at = (key: string, office: number, person: string, month: string) => {
    let x = sum.get(key)
    if (!x) sum.set(key, x = { office, person, month, all: [0, 0, 0], own: [0, 0, 0] })
    return x
  }
  /** 外した分 (営業所 × 月) */
  const out = { fee: new Map<string, OfficeMonthlyRow>(), dup: new Map<string, OfficeMonthlyRow>() }
  let warnings = 0
  for (const b of year.blocks) {
    warnings += findWarnings(rules, people, b.office, b.rows, placed).filter(w => !w.decided).length
    const daily = dailySums(b.rows)
    for (const r of b.rows) {
      for (const p of placeRow(rules, daily, b.office, r)) {
        const amount = r.a - (jippi === '1' ? r.j : 0)
        const v = [1, amount, r.a - r.s] as const
        if (p.kind !== 'sale') {
          const k = `${p.office}|${b.month}`
          const x = out[p.kind].get(k) ?? { office: p.office, person: '', month: b.month, all: [0, 0, 0], own: [0, 0, 0] }
          v.forEach((n, i) => { x.all[i] += n })
          out[p.kind].set(k, x)
          continue
        }
        if (zero === '1' && r.s === 0 && !p.inner) continue
        const x = at(`${p.office}|${p.person}|${b.month}`, p.office, p.person, b.month)
        v.forEach((n, i) => { x.all[i] += n; if (!p.inner) x.own[i] += n })
      }
    }
  }
  return { fy, months: year.months, missing: year.missing, rows: [...sum.values()], fees: [...out.fee.values()], dups: [...out.dup.values()], warnings }
})
