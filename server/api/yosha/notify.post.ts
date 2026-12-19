/** POST /api/yosha/notify `{ targets: [{ kind, id }], test }` — 毎朝の通知の宛先を保存する。`test` なら、今あるデータの前の日の分を試しに 1 通送る */
export default defineEventHandler(async (event) => {
  const env = historyEnv(event)
  const body = await readBody<{ targets?: { kind?: unknown, id?: unknown }[], test?: boolean }>(event)
  if (!Array.isArray(body?.targets) || body.targets.length > 20) throw createError({ statusCode: 400, statusMessage: '宛先の形が違います' })
  // 選べる一覧にあるものだけを受ける (名前も一覧のものを使う)。今の宛先で一覧から消えたものは落とす
  const choices = await listChoices(event, env)
  const targets = choices.filter(c => body.targets!.some(t => t?.kind === c.kind && t?.id === c.id))
  await saveTargets(env, targets, (event.context.auth as { email?: string } | undefined)?.email || 'unknown')
  const date = jstDate(new Date(Date.now() - 24 * 3600_000))
  const failed = body.test ? await notifyAll(env, `【試しの送信】\n${await dailyText(env, { date, failed: [], changed: [] })}`) : []
  return { targets, failed }
})
