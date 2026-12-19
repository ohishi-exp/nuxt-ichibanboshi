/** POST /api/jisha?month=YYYY-MM — その月の自社の車の運行を一番星から読み直し、R2 に置く */
export default defineEventHandler(async (event) => {
  const month = monthOf(event)
  if (month > jstDate(new Date()).slice(0, 7)) throw createError({ statusCode: 400, statusMessage: 'まだ来ていない月です' })
  return uriageWorker(event, '/api/uriage/jisha', { method: 'POST', write: true, query: { month } })
})
