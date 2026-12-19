/** POST /api/jisha/sections/sync — 社内の売上表の今の一覧を見て、変わった車を残す (毎朝の実行と同じ) */
export default defineEventHandler(event =>
  uriageWorker(event, '/api/uriage/car-sections/sync', { method: 'POST', write: true, query: { date: jstDate(new Date()) } }))
