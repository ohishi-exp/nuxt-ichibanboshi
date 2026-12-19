/** POST /api/yosha/rules `{ rules, version }` — 設定を保存する。読んだ後にほかの人が保存していたら 409 */
import type { YoshaRules } from '#shared/utils/yoshaRules'

export default defineEventHandler(async (event) => {
  const body = await readBody<{ rules?: YoshaRules, version?: string }>(event)
  const bad = checkRules(body?.rules)
  if (bad || typeof body.version !== 'string') throw createError({ statusCode: 400, statusMessage: 'Bad Request', message: bad ?? 'version が無い' })
  const { items, lumps, assigns, blanks, clerks, rows } = body.rules!
  const by = (event.context.auth as { email?: string } | undefined)?.email || 'unknown'
  const at = new Date().toISOString()
  const { rules: old } = await loadYoshaRules(event)
  // 変わった判断にだけ、決めた人と時刻を付ける
  const stamped = Object.fromEntries(Object.entries(rows).map(([k, r]) => {
    const { action, office, person } = r
    const o = old.rows[k]
    const same = o && o.action === action && o.office === office && o.person === person
    return [k, same ? o : { action, office, person, by, at }]
  }))
  const rules: YoshaRules = { items, lumps, assigns, blanks, clerks, rows: stamped, updated_by: by, updated_at: at }
  const version = await saveYoshaRules(event, rules, body.version)
  if (!version) throw createError({ statusCode: 409, statusMessage: 'Conflict', message: 'ほかの人が先に保存しました。読み直してからもう一度保存してください' })
  return { rules, version }
})
