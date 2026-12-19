/** GET /api/yosha/history/diff?month=&from=2026-12-18&to=2026-12-19 — 2 つの版の明細の違いを営業所ごとに */
export default defineEventHandler(async (event) => {
  const env = historyEnv(event)
  const month = monthOf(event)
  const { from, to } = getQuery(event)
  const { versions } = await loadHistory(env, month)
  const a = versions.find(v => v.date === from)
  const b = versions.find(v => v.date === to)
  if (!a || !b) throw createError({ statusCode: 404, statusMessage: 'この版はありません' })
  const [before, after] = await Promise.all([loadVersionRows(env, a, b.files), loadVersionRows(env, b, a.files)])
  const ids = [...new Set([...Object.keys(before), ...Object.keys(after)])].map(Number).sort((x, y) => x - y)
  return { month, from, to, offices: ids.map(id => ({ office: id, ...diffRows(before[id] ?? [], after[id] ?? []) })) }
})
