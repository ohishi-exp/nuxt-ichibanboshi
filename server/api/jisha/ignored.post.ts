/** POST /api/jisha/ignored `{ id, amount, ignore }` — どの課にも入らない売上を、警告から外す・戻す */
export default defineEventHandler(async (event) => {
  const b = await readBody<{ id?: string, amount?: number, ignore?: boolean }>(event)
  const { id, amount } = b ?? {}
  if (typeof id !== 'string' || !/^\d{8}-\d+$/.test(id) || typeof amount !== 'number' || !Number.isInteger(amount) || typeof b.ignore !== 'boolean') throw createError({ statusCode: 400, statusMessage: 'Bad Request' })
  const by = (event.context.auth as { email?: string } | undefined)?.email || 'unknown'
  const ignored = await changeIgnored(event, (list) => {
    const rest = list.filter(x => x.id !== id)
    return b.ignore ? [...rest, { id, amount, by, at: new Date().toISOString() }] : rest
  })
  return { ignored }
})
