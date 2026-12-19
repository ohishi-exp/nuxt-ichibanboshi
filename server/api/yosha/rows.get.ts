/** GET /api/yosha/rows?fy=&month=&office=&person= — 表の 1 マスの内訳 (明細)。外した行は `person=` を空にすると営業所ぶん全部返る */
export default defineEventHandler(async (event) => {
  const fy = fyOf(event)
  const q = getQuery(event)
  const month = String(q.month ?? '')
  const office = Number(q.office)
  const person = String(q.person ?? '')
  const [{ rules }, year] = await Promise.all([loadYoshaRules(event), loadYoshaYear(event, fy)])
  const people = peopleOf(year.blocks)
  const rows = year.blocks.filter(b => b.month === month).flatMap((b) => {
    const daily = dailySums(b.rows)
    return b.rows.flatMap(r => placeRow(rules, daily, b.office, r))
  })
    .filter(p => p.office === office && (person ? p.kind === 'sale' && p.person === person : p.kind !== 'sale'))
    .map(p => ({ ...p, fromOffice: p.from ? people.get(p.from) ?? 0 : 0 }))
  return { month, office, person, rows }
})
