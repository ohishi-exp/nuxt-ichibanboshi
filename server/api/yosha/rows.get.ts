/** GET /api/yosha/rows?fy=&month=&office=&person=&ver= — 表の 1 マスの内訳 (明細)。外した行は `person=` を空にすると営業所ぶん全部返る */
export default defineEventHandler(async (event) => {
  const fy = fyOf(event)
  const q = getQuery(event)
  const month = String(q.month ?? '')
  const office = Number(q.office)
  const person = String(q.person ?? '')
  const print = await loadPrintOf(event, fy)
  const [rules, all] = print
    ? [print.rules, print.blocks]
    : await Promise.all([loadYoshaRules(event).then(x => x.rules), loadYoshaYear(event, fy, month || 'none').then(x => x.blocks)])
  const blocks = all.filter(b => b.month === month)
  const people = peopleOf(blocks)
  const rows = placeBlocks(rules, blocks)
    .map(x => x.p)
    .filter(p => p.office === office && (person ? p.kind === 'sale' && p.person === person : p.kind !== 'sale'))
    .map(p => ({ ...p, fromOffice: p.from ? people.get(p.from) ?? 0 : 0 }))
  return { month, office, person, rows }
})
