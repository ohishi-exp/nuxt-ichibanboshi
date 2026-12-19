/** POST /api/yosha/notify `{ targets: [{ kind, id }], test }` — 毎朝の通知の宛先を保存する。`test` なら試しに 1 通送る */
export default defineEventHandler(async (event) => {
  const env = historyEnv(event)
  const body = await readBody<{ targets?: { kind?: unknown, id?: unknown }[], test?: boolean }>(event)
  if (!Array.isArray(body?.targets) || body.targets.length > 20) throw createError({ statusCode: 400, statusMessage: '宛先の形が違います' })
  // 選べる一覧にあるものだけを受ける (名前も一覧のものを使う)。今の宛先で一覧から消えたものは落とす
  const choices = await listChoices(event, env)
  const targets = choices.filter(c => body.targets!.some(t => t?.kind === c.kind && t?.id === c.id))
  await saveTargets(env, targets, (event.context.auth as { email?: string } | undefined)?.email || 'unknown')
  const failed = body.test ? await notifyAll(env, '一番星の読み込みの通知のテストです。毎朝 6 時の読み込みの結果を、ここに送ります。\nhttps://ichibanboshi.ippoan.org/yosha/history') : []
  return { targets, failed }
})
