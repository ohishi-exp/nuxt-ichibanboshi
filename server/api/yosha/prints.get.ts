/** GET /api/yosha/prints?fy= — 印刷した時のデータの版の一覧 (新しい順) */
export default defineEventHandler(async event => (await loadPrintVersions(event, fyOf(event))).versions)
