/**
 * POST /api/excel-backup?kind=before|after&name=…&stamp=… (本文 = xlsx) — 書き込む前・書いた後の Excel を控えとして残す。
 * `stamp` は後のときだけ渡す (前と同じ日時にして対にする)。返した `hash` を、画面が手元のものと比べる
 */
const MAX_BYTES = 30 * 1024 * 1024

export default defineEventHandler(async (event) => {
  const bucket = excelBackupBucket(event)
  const q = getQuery(event)
  const kind = q.kind === 'before' || q.kind === 'after' ? q.kind : null
  const stamp = q.stamp ? String(q.stamp) : backupStamp(new Date())
  const body = await readRawBody(event, false)
  // xlsx は zip なので PK で始まる
  if (!kind || !isBackupStamp(stamp) || !body || body.length > MAX_BYTES || body[0] !== 0x50 || body[1] !== 0x4B) throw createError({ statusCode: 400, statusMessage: 'Bad Request' })
  const bytes = new Uint8Array(body).buffer
  const hash = await sha256Hex(bytes)
  const by = (event.context.auth as { email?: string } | undefined)?.email || 'unknown'
  await bucket.put(backupKey(stamp, kind, hash), bytes, {
    httpMetadata: { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
    // metadata は ASCII だけにする
    customMetadata: { name: encodeURIComponent(String(q.name ?? '').slice(0, 200)), by: encodeURIComponent(by) },
  })
  return { stamp, hash }
})
