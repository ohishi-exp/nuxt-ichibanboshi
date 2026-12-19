import type { H3Event } from 'h3'
import type { IgnoredSale, JishaRow } from '#shared/utils/jisha'

/** 自社の車の運行 1 か月ぶん。まだ読んでいない月は null */
export async function loadJisha(event: H3Event, month: string): Promise<JishaRow[] | null> {
  const obj = await yoshaBucket(event).get(`jisha/${month}.ndjson.gz`)
  if (!obj) return null
  const text = await new Response(obj.body.pipeThrough(new DecompressionStream('gzip'))).text()
  return text.split('\n').filter(Boolean).map(l => JSON.parse(l) as JishaRow)
}

// ── 警告から外した売上 (見て、そのままでよいと決めたもの)。みんなに効く ──
const IGNORED_KEY = 'jisha/ignored.json'

async function readIgnored(event: H3Event) {
  const obj = await yoshaBucket(event).get(IGNORED_KEY)
  return { list: obj ? JSON.parse(await obj.text()) as IgnoredSale[] : [], etag: obj?.etag ?? '' }
}
export const loadIgnored = async (event: H3Event) => (await readIgnored(event)).list

/** 1 件を外す・戻す。ほかの人が同時に保存していたら読み直してやり直す */
export async function changeIgnored(event: H3Event, change: (list: IgnoredSale[]) => IgnoredSale[]): Promise<IgnoredSale[]> {
  for (let i = 0; i < 3; i++) {
    const { list, etag } = await readIgnored(event)
    const next = change(list)
    const ok = await yoshaBucket(event).put(IGNORED_KEY, JSON.stringify(next), {
      httpMetadata: { contentType: 'application/json' },
      onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
    })
    if (ok) return next
  }
  throw createError({ statusCode: 409, statusMessage: 'ほかの人が先に保存しました' })
}
