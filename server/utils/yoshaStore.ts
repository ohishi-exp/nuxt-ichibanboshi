import type { H3Event } from 'h3'
import type { YoshaRow, YoshaRules } from '#shared/utils/yoshaRules'
import type { YoshaBlock } from '#shared/utils/yoshaTable'

/** 設定の置き場 (明細と同じバケット) */
const RULES_KEY = 'yosha/rules.json'

interface R2Body { etag: string, body: ReadableStream, text(): Promise<string> }
interface R2 {
  get(key: string): Promise<R2Body | null>
  put(key: string, value: string | ArrayBuffer, options?: Record<string, unknown>): Promise<{ etag: string } | null>
}

export const yoshaBucket = (event: H3Event) => getUnchinR2Bucket(event) as unknown as R2

/** 設定と版 (etag)。まだ保存していなければ初期値と空の版 */
export const loadYoshaRules = (event: H3Event) => loadRulesFrom(yoshaBucket(event))

/** ログインの無い定時の実行からも使う */
export async function loadRulesFrom(bucket: Pick<R2, 'get'>): Promise<{ rules: YoshaRules, version: string }> {
  const obj = await bucket.get(RULES_KEY)
  if (!obj) return { rules: structuredClone(DEFAULT_YOSHA_RULES), version: '' }
  // 読めない設定を初期値で黙って置き換えない (上書き保存で判断が消えるため)
  const saved = JSON.parse(await obj.text()) as YoshaRules
  // 後から足した設定が保存済みのものに無ければ、初期値を使う
  return { rules: { ...saved, blanks: saved.blanks ?? structuredClone(DEFAULT_YOSHA_RULES.blanks) }, version: obj.etag }
}

/** 読んだときの版のままなら保存する。ほかの人が先に保存していたら null */
export async function saveYoshaRules(event: H3Event, rules: YoshaRules, version: string): Promise<string | null> {
  const res = await yoshaBucket(event).put(RULES_KEY, JSON.stringify(rules), {
    httpMetadata: { contentType: 'application/json' },
    onlyIf: version ? { etagMatches: version } : { etagDoesNotMatch: '*' },
  })
  return res?.etag ?? null
}

/** 1 か月 × 1 営業所の明細。再計算がまだなら null */
async function loadRows(bucket: Pick<R2, 'get'>, month: string, office: number): Promise<YoshaRow[] | null> {
  const obj = await bucket.get(`yosha/${month}/eigyosho-${office}.ndjson.gz`)
  if (!obj) return null
  const text = await new Response(obj.body.pipeThrough(new DecompressionStream('gzip'))).text()
  return text.split('\n').filter(Boolean).map(l => JSON.parse(l) as YoshaRow)
}

/** 年度 (まだ来ていない月は除く) の明細を全営業所ぶん読む。`missing` は明細がまだ無い月。`only` を渡すとその月だけ */
export const loadYoshaYear = (event: H3Event, fy: number, only?: string) => loadYearFrom(yoshaBucket(event), fy, only)

export async function loadYearFrom(bucket: Pick<R2, 'get'>, fy: number, only?: string): Promise<{ months: string[], missing: string[], blocks: YoshaBlock[] }> {
  const now = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 7)
  const months = fiscalMonths(fy).filter(m => m <= now && (!only || m === only))
  const jobs = months.flatMap(month => YOSHA_OFFICES.map(o => ({ month, office: o.id as number })))
  const loaded = await Promise.all(jobs.map(async j => ({ ...j, rows: await loadRows(bucket, j.month, j.office) })))
  return {
    months,
    missing: months.filter(m => loaded.every(l => l.month !== m || !l.rows)),
    blocks: loaded.flatMap(l => (l.rows ? [{ ...l, rows: l.rows }] : [])),
  }
}

export function fyOf(event: H3Event): number {
  const fy = Number(getQuery(event).fy)
  if (!Number.isInteger(fy) || fy < 2020 || fy > 2100) {
    throw createError({ statusCode: 400, statusMessage: 'fy (年度) が不正' })
  }
  return fy
}

/** 担当の表示名 → 営業所。同じ名前が 2 つの営業所に居たら、あとの月の営業所 */
export function peopleOf(blocks: YoshaBlock[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const b of [...blocks].sort((x, y) => x.month.localeCompare(y.month))) for (const r of b.rows) out.set(r.p, b.office)
  return out
}

/** まだ判断していない警告の数 */
export function countWarnings(rules: YoshaRules, people: ReadonlyMap<string, number>, blocks: YoshaBlock[]): number {
  const placed = placedIds(blocks)
  return blocks.reduce((n, b) => n + findWarnings(rules, people, b.office, b.rows, placed).filter(w => !w.decided).length, 0)
}
