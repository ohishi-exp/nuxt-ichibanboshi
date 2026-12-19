/**
 * POST /api/yosha/prints?fy=&zero=&jippi= — 今のデータを印刷用に残し、残した表を返す。
 * 画面はこの表に入れ替えてから印刷する (紙と残したものを必ず同じにするため)。
 */
export default defineEventHandler(async (event) => {
  const fy = fyOf(event)
  const { zero, jippi } = getQuery(event)
  const [{ rules }, year] = await Promise.all([loadYoshaRules(event), loadYoshaYear(event, fy)])
  const placed = placeBlocks(rules, year.blocks)
  const tables = Object.fromEntries([false, true].flatMap(z => [false, true].map(j => [tableKey(z, j), sumTable(placed, z, j)])))
  const by = (event.context.auth as { email?: string } | undefined)?.email || 'unknown'
  const versions = await savePrint(event, { fy, ...year, tables, rules }, by)
  const people = peopleOf(year.blocks)
  return {
    versions,
    table: { fy, months: year.months, missing: year.missing, ...tables[tableKey(zero === '1', jippi === '1')]!, warnings: countWarnings(rules, people, year.blocks) },
  }
})
