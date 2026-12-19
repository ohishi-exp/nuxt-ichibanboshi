/** GET /api/excel-backup — 残っている控えの一覧 (新しい順)。`?key=` を渡すとその Excel を返す */
import type { ExcelBackup } from '#shared/utils/excelBackup'

export default defineEventHandler(async (event) => {
  const bucket = excelBackupBucket(event)
  const key = getQuery(event).key
  if (key !== undefined) {
    const obj = parseBackupKey(String(key)) && await bucket.get(String(key))
    if (!obj) throw createError({ statusCode: 404, statusMessage: 'この控えはもうありません' })
    setHeader(event, 'Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    return obj.body
  }
  const out: ExcelBackup[] = []
  let cursor: string | undefined
  do {
    const res = await bucket.list({ prefix: BACKUP_PREFIX, include: ['customMetadata'], cursor })
    for (const o of res.objects) {
      const p = parseBackupKey(o.key)
      if (p) out.push({ ...p, key: o.key, size: o.size, name: decodeURIComponent(o.customMetadata?.name ?? ''), by: decodeURIComponent(o.customMetadata?.by ?? '') })
    }
    cursor = res.truncated ? res.cursor : undefined
  } while (cursor)
  return { files: out.reverse() }
})
