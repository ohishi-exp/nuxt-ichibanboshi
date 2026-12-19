/** GET /api/jisha/sections — 車の運行課の履歴 */
export default defineEventHandler(event => uriageWorker(event, '/api/uriage/car-sections', { query: {} }))
