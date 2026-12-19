/** GET /api/yosha/check?fy= — 設定・警告・得意先＋品名の一覧 (「売上の条件」の画面用) */
export default defineEventHandler(async (event) => {
  const fy = fyOf(event)
  const [{ rules, version }, year] = await Promise.all([loadYoshaRules(event), loadYoshaYear(event, fy)])
  const people = peopleOf(year.blocks)
  const placed = placedIds(year.blocks)
  const items = new Map<string, { c: string, cn: string, i: string, n: number, a: number, people: Set<string> }>()
  for (const b of year.blocks) {
    for (const r of b.rows) {
      const k = `${r.c}|${r.i}`
      const x = items.get(k) ?? { c: r.c, cn: r.cn, i: r.i, n: 0, a: 0, people: new Set<string>() }
      x.n++
      x.a += r.a
      x.people.add(r.p)
      items.set(k, x)
    }
  }
  return {
    rules,
    version,
    missing: year.missing,
    people: [...people].map(([name, office]) => ({ name, office })),
    warnings: year.blocks.flatMap(b => findWarnings(rules, people, b.office, b.rows, placed)),
    items: [...items.values()].map(x => ({ ...x, people: [...x.people] })).sort((a, b) => b.a - a.a),
  }
})
