/**
 * GET /api/yosha/table?fy=2026&zero=1&jippi=1&ver= — 「傭車 台数・売上」の表。明細に設定を当てはめて 営業所 × 担当 × 月 に畳む。
 * `zero=1` は支払 0 円の行 (内営業所間を除く) を数えない、`jippi=1` は実費を金額から除く。`ver` は印刷した時の表。
 */
export default defineEventHandler(async (event) => {
  const fy = fyOf(event)
  const { zero, jippi } = getQuery(event)
  const print = await loadPrintOf(event, fy)
  if (print) return { fy, months: print.months, missing: print.missing, ...print.tables[tableKey(zero === '1', jippi === '1')]!, warnings: 0 }

  const [{ rules }, year] = await Promise.all([loadYoshaRules(event), loadYoshaYear(event, fy)])
  const table = sumTable(placeBlocks(rules, year.blocks), zero === '1', jippi === '1')
  return { fy, months: year.months, missing: year.missing, ...table, warnings: countWarnings(rules, peopleOf(year.blocks), year.blocks) }
})
