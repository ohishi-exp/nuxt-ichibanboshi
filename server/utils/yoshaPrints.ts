import type { H3Event } from 'h3'
import type { PrintVersion } from '#shared/utils/yoshaPrint'
import type { YoshaRules } from '#shared/utils/yoshaRules'
import type { YoshaBlock, YoshaTable } from '#shared/utils/yoshaTable'

/**
 * 印刷した時のデータ。明細は再計算のたびに上書きされるので、表・明細・設定をまとめて残す。
 *
 *   yosha/prints/{年度}.json             版の一覧 (1 日 1 つ)
 *   yosha/prints/data/{SHA-256}.json.gz  中身。名前が中身の hash なので、同じ中身は 1 つしか置かない
 */
export interface PrintData {
  fy: number
  months: string[]
  missing: string[]
  /** `tableKey` ごとの、印刷した時の表そのもの (後で集計の決まりを直しても変わらない) */
  tables: Record<string, YoshaTable>
  rules: YoshaRules
  blocks: YoshaBlock[]
}

const listKey = (fy: number) => `yosha/prints/${fy}.json`
const dataKey = (hash: string) => `yosha/prints/data/${hash}.json.gz`

export async function loadPrintVersions(event: H3Event, fy: number): Promise<{ versions: PrintVersion[], etag: string }> {
  const obj = await yoshaBucket(event).get(listKey(fy))
  return obj ? { versions: JSON.parse(await obj.text()) as PrintVersion[], etag: obj.etag } : { versions: [], etag: '' }
}

async function hashOf(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/** 中身を置いてから一覧に足す (一覧にあるのに中身が無い、を作らない) */
export async function savePrint(event: H3Event, data: PrintData, by: string): Promise<PrintVersion[]> {
  const bucket = yoshaBucket(event)
  // 設定は保存した時刻などで変わるので hash に入れない (効き目は表に出る)
  const { rules: _, ...content } = data
  const hash = await hashOf(JSON.stringify(content))
  const gz = await new Response(new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
  await bucket.put(dataKey(hash), gz, { httpMetadata: { contentType: 'application/gzip' }, onlyIf: { etagDoesNotMatch: '*' } })
  // ほかの人が同時に印刷していたら、読み直して足す
  for (let i = 0; i < 5; i++) {
    const { versions, etag } = await loadPrintVersions(event, data.fy)
    const next = addPrint(versions, hash, new Date(), by)
    const ok = await bucket.put(listKey(data.fy), JSON.stringify(next), {
      httpMetadata: { contentType: 'application/json' },
      onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
    })
    if (ok) return next
  }
  throw createError({ statusCode: 409, statusMessage: 'Conflict', message: '版の一覧を保存できませんでした。もう一度印刷してください' })
}

/** `?ver=` があれば印刷した時のデータ、無ければ null */
export async function loadPrintOf(event: H3Event, fy: number): Promise<PrintData | null> {
  const { ver } = getQuery(event)
  if (!ver) return null
  if (typeof ver !== 'string' || !/^[0-9a-f]{64}$/.test(ver)) throw createError({ statusCode: 400, statusMessage: 'ver が不正' })
  const obj = await yoshaBucket(event).get(dataKey(ver))
  const data = obj && await new Response(obj.body.pipeThrough(new DecompressionStream('gzip'))).json() as PrintData
  if (!data || data.fy !== fy) throw createError({ statusCode: 404, statusMessage: 'この版のデータはありません' })
  return data
}
