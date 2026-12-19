/** POST /api/jisha/sections `{ id?, car, section, show_only, from, to }` か `{ id, delete: true }` — 履歴の 1 行を足す・直す・消す */
export default defineEventHandler(async (event) => {
  const b = await readBody<{ id?: number, delete?: boolean, car?: string, section?: number, show_only?: boolean, from?: string, to?: string }>(event)
  const by = (event.context.auth as { email?: string } | undefined)?.email || 'unknown'
  return uriageWorker(event, '/api/uriage/car-sections/edit', { method: 'POST', write: true, query: {
    ...(b?.id ? { id: String(b.id) } : {}),
    ...(b?.delete
      ? { delete: 'true', by }
      : { car: carId(String(b?.car ?? '')), section: String(Number(b?.section) || 0), show_only: String(!!b?.show_only), from: String(b?.from ?? ''), to: String(b?.to ?? ''), by }),
  } })
})
