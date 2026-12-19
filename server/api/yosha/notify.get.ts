/** GET /api/yosha/notify — 毎朝の通知の、選べる宛先・今の宛先と、前の日の分の文の見本 */
export default defineEventHandler(async (event) => {
  const env = historyEnv(event)
  const date = jstDate(new Date(Date.now() - 24 * 3600_000))
  const [choices, targets, sample] = await Promise.all([listChoices(event, env), loadTargets(env), dailyText(env, { date, failed: [], changed: [] })])
  return { choices, targets, sample }
})
