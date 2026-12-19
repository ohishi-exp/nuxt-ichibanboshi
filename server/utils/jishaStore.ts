import type { H3Event } from 'h3'
import type { JishaRow } from '#shared/utils/jisha'

/** 自社の車の運行 1 か月ぶん。まだ読んでいない月は null */
export async function loadJisha(event: H3Event, month: string): Promise<JishaRow[] | null> {
  const obj = await yoshaBucket(event).get(`jisha/${month}.ndjson.gz`)
  if (!obj) return null
  const text = await new Response(obj.body.pipeThrough(new DecompressionStream('gzip'))).text()
  return text.split('\n').filter(Boolean).map(l => JSON.parse(l) as JishaRow)
}
