/** POST /api/yosha/history?month=YYYY-MM — その月を一番星から読み直し、前の版と違えば残す */
export default defineEventHandler(async (event) => {
  const env = historyEnv(event)
  const month = monthOf(event)
  if (month > jstDate(new Date()).slice(0, 7)) throw createError({ statusCode: 400, statusMessage: 'まだ来ていない月です' })
  const failed = await recalcMonths(env, [month])
  const now = new Date()
  const changed = !!await captureMonth(env, month, now, jstDate(now))
  return { month, failed, changed, versions: (await loadHistory(env, month)).versions }
})
