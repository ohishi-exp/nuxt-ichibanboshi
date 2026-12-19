/** GET /api/yosha/notify — 毎朝の通知の、選べる宛先と今の宛先 */
export default defineEventHandler(async (event) => {
  const env = historyEnv(event)
  const [choices, targets] = await Promise.all([listChoices(event, env), loadTargets(env)])
  return { choices, targets }
})
