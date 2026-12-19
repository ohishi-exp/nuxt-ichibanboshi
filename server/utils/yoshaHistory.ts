import type { H3Event } from 'h3'
import type { HistoryRun, HistoryVersion, MonthChange, NotifyNumbers } from '#shared/utils/yoshaHistory'
import type { YoshaRow } from '#shared/utils/yoshaRules'

/**
 * 日ごとのデータの記録。明細 (`yosha/{月}/eigyosho-{id}.ndjson.gz`) は再計算のたびに上書きされるので、変わった日の中身を残す。
 *
 *   yosha/history/{月}.json               版の一覧 (変わった日だけ)
 *   yosha/history/data/{hash}.ndjson.gz   明細。名前が中身の hash なので、変わっていない営業所のぶんは増えない
 *   yosha/history/last-run.json           毎朝の実行の結果
 */
interface Obj { etag: string, body: ReadableStream, arrayBuffer(): Promise<ArrayBuffer>, text(): Promise<string> }
interface Bucket {
  get(key: string): Promise<Obj | null>
  put(key: string, value: string | ArrayBuffer, options?: Record<string, unknown>): Promise<{ etag: string } | null>
  list(options: { prefix: string }): Promise<{ objects: { key: string, etag: string }[] }>
}
export interface HistoryEnv {
  URIAGE_R2?: Bucket
  URIAGE?: { fetch(r: Request): Promise<Response> }
  URIAGE_WRITE_TOKEN?: unknown
  AUTH_WORKER?: { fetch(r: Request): Promise<Response> }
  INTERNAL_SHARED_SECRET?: unknown
}

/** 毎朝、再計算する月数 (今月と、あとから入力されることがある前の 3 か月) */
const RECALC_MONTHS = 4
const RUN_KEY = 'yosha/history/last-run.json'
const listKey = (month: string) => `yosha/history/${month}.json`
const dataKey = (hash: string) => `yosha/history/data/${hash}.ndjson.gz`
const json = { httpMetadata: { contentType: 'application/json' } }

/** ログイン済みの要求から binding を取る (定時の実行は env を直接受け取る) */
export function historyEnv(event: H3Event): HistoryEnv {
  assertApiAuth(event)
  return ((event.context.cloudflare as { env?: HistoryEnv } | undefined)?.env) ?? {}
}

export function historyBucket(env: HistoryEnv): Bucket {
  if (!env.URIAGE_R2) throw createError({ statusCode: 503, statusMessage: 'URIAGE_R2 binding 未設定' })
  return env.URIAGE_R2
}

async function readRows(gz: ArrayBuffer): Promise<YoshaRow[]> {
  const text = await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
  return text.split('\n').filter(Boolean).map(l => JSON.parse(l) as YoshaRow)
}

export async function loadHistory(env: HistoryEnv, month: string): Promise<{ versions: HistoryVersion[], etag: string }> {
  const obj = await historyBucket(env).get(listKey(month))
  return obj ? { versions: JSON.parse(await obj.text()) as HistoryVersion[], etag: obj.etag } : { versions: [], etag: '' }
}

export async function loadRun(env: HistoryEnv): Promise<HistoryRun | null> {
  const obj = await historyBucket(env).get(RUN_KEY)
  return obj ? JSON.parse(await obj.text()) as HistoryRun : null
}

/** 今の明細が前の版と違えば、`date` の版として残す。変わっていなければ null */
export async function captureMonth(env: HistoryEnv, month: string, now: Date, date: string): Promise<MonthChange | null> {
  const bucket = historyBucket(env)
  const { versions, etag } = await loadHistory(env, month)
  const last = versions[0]
  const { objects } = await bucket.list({ prefix: `yosha/${month}/eigyosho-` })
  if (!objects.length) return null
  const listed = Object.fromEntries(objects.map(o => [o.key.match(/eigyosho-(\d+)\./)![1]!, o]))
  if (last && sameFiles(last.files, Object.fromEntries(Object.entries(listed).map(([id, o]) => [id, o.etag])))) return null

  const files: HistoryVersion['files'] = {}
  const totals: HistoryVersion['totals'] = {}
  for (const [id, o] of Object.entries(listed)) {
    if (last?.files[id] === o.etag) {
      files[id] = o.etag
      totals[id] = last.totals[id]!
      continue
    }
    const obj = await bucket.get(o.key)
    if (!obj) continue
    const gz = await obj.arrayBuffer()
    const rows = await readRows(gz)
    await bucket.put(dataKey(obj.etag), gz, { httpMetadata: { contentType: 'application/gzip' }, onlyIf: { etagDoesNotMatch: '*' } })
    files[id] = obj.etag
    totals[id] = [rows.length, rows.reduce((a, r) => a + r.a, 0)]
  }
  const next = addVersion(versions, { date, at: now.toISOString(), files, totals })
  if (!next) return null
  const ok = await bucket.put(listKey(month), JSON.stringify(next), { ...json, onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' } })
  if (!ok) throw createError({ statusCode: 409, statusMessage: 'ほかの実行が先に保存しました' })
  if (!last) return { month, diff: null }
  const sum = (t: HistoryVersion['totals'], k: 0 | 1) => Object.values(t).reduce((x, v) => x + v[k], 0)
  return { month, diff: [sum(totals, 0) - sum(last.totals, 0), sum(totals, 1) - sum(last.totals, 1)] }
}

/** 一番星から読み直して明細を作り直す。失敗した 月/営業所 を返す (失敗した分は前の明細のまま) */
export async function recalcMonths(env: HistoryEnv, months: readonly string[]): Promise<string[]> {
  // 読めなければ空のまま進み、全部「失敗」として記録に残す
  const token = await resolveSecret(env.URIAGE_WRITE_TOKEN).catch(() => '')
  const failed: string[] = []
  const jobs = months.flatMap(month => YOSHA_OFFICES.map(o => ({ month, office: o.id }))).values()
  // 一番星への負担を抑えるため 3 本ずつ
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (const { month, office } of jobs) {
      const ok = await (async () => {
        const res = await env.URIAGE!.fetch(new Request(`https://ichibanboshi-uriage/api/uriage/recalc?month=${month}&eigyosho_id=${office}`, {
          method: 'POST', headers: { 'X-Uriage-Write-Token': token },
        }))
        if (!res.ok) return false
        const { jobs } = await res.json() as { jobs: { status: string }[] }
        return jobs.length > 0 && jobs.every(j => j.status !== 'failed')
      })().catch(() => false)
      if (!ok) failed.push(`${month}/${office}`)
    }
  }))
  return failed
}

/** 毎朝 7 時の実行: 最近の月を作り直し、去年度からの全部の月を前の版と比べ、前の日のデータとして残して知らせる */
export async function runDaily(env: HistoryEnv, now: Date): Promise<HistoryRun> {
  const date = jstDate(new Date(now.getTime() - 24 * 3600_000))
  const month = date.slice(0, 7)
  const months = monthsBack(month, RECALC_MONTHS)
  const failed = await recalcMonths(env, months)
  const changed: MonthChange[] = []
  // 手で再計算した古い月も拾う
  for (const m of monthsBack(month, 24)) {
    try {
      const c = await captureMonth(env, m, now, date)
      if (c) changed.push(c)
    } catch (e) {
      console.error(`yosha history ${m}: ${e instanceof Error ? e.message : 'error'}`)
      failed.push(`${m}/保存`)
    }
  }
  const notifyFailed = await dailyText(env, { date, failed, changed }).then(text => notifyAll(env, text)).catch(() => ['通知の作成'])
  const run: HistoryRun = { at: now.toISOString(), date, months, failed, changed, notifyFailed }
  await historyBucket(env).put(RUN_KEY, JSON.stringify(run), json)
  return run
}

export function monthOf(event: H3Event): string {
  const month = String(getQuery(event).month ?? '')
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) throw createError({ statusCode: 400, statusMessage: 'month が不正' })
  return month
}

/** 版の明細を全営業所ぶん。前の版と同じ営業所は `skip` で飛ばす */
export async function loadVersionRows(env: HistoryEnv, v: HistoryVersion, skip: Record<string, string> = {}): Promise<Record<string, YoshaRow[]>> {
  const ids = Object.keys(v.files).filter(id => v.files[id] !== skip[id])
  return Object.fromEntries(await Promise.all(ids.map(async (id) => {
    const obj = await historyBucket(env).get(dataKey(v.files[id]!))
    if (!obj) throw createError({ statusCode: 404, statusMessage: 'この版の明細がありません' })
    return [id, await readRows(await obj.arrayBuffer())] as const
  })))
}

const officeNameOf = (id: number) => YOSHA_OFFICES.find(o => o.id === id)?.name ?? String(id)

/** 通知の文を、今の明細と売上の条件から作る (数字は傭車の表と同じ) */
export async function dailyText(env: HistoryEnv, run: Pick<HistoryRun, 'date' | 'failed' | 'changed'>): Promise<string> {
  const bucket = historyBucket(env)
  const month = run.date.slice(0, 7)
  const [y, m] = month.split('-').map(Number)
  const [{ rules }, { blocks }] = await Promise.all([loadRulesFrom(bucket), loadYearFrom(bucket, m! >= 4 ? y! : y! - 1, month)])
  const placed = placeBlocks(rules, blocks)
  const numbers = (list: typeof placed): NotifyNumbers[] => {
    const { rows } = sumTable(list, false, false)
    return YOSHA_OFFICES.map(o => ({
      office: o.name,
      people: rows.filter(r => r.office === o.id).map(r => ({ name: r.person, v: r.all })).sort((a, b) => b.v[1] - a.v[1]),
    }))
  }
  return runText(run, numbers(placed.filter(x => x.p.row.d === run.date)), numbers(placed), officeNameOf)
}
