/** POST /api/excel-backup/notify ([`WriteNotice`]) — Excel に書き込んだことを LINE WORKS で知らせる。控えのある書き込みだけ */
export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  if (!checkNotice(body)) throw createError({ statusCode: 400, statusMessage: 'Bad Request' })
  const { objects } = await excelBackupBucket(event).list({ prefix: `${BACKUP_PREFIX}${body.stamp}-before-`, limit: 1 })
  if (!objects.length) throw createError({ statusCode: 404, statusMessage: 'この書き込みの控えがありません' })
  const env = historyEnv(event)
  const by = (event.context.auth as { email?: string } | undefined)?.email || 'unknown'
  return { failed: await sendAll(env, await loadTargets(env, WRITE_TARGETS_KEY), noticeText(body, by)) }
})
