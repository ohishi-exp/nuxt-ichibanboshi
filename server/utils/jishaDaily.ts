import type { HistoryEnv } from './yoshaHistory'

/** 毎朝、自社の車の運行を読み直す月数 (傭車の表と同じ) */
const JISHA_MONTHS = 4

/** 毎朝 7 時: 車の運行課の一覧を見て変わった車を残し、自社の車の運行を読み直す。失敗したものの名前を返す */
export async function runJishaDaily(env: HistoryEnv, now: Date): Promise<string[]> {
  const token = await resolveSecret(env.URIAGE_WRITE_TOKEN).catch(() => '')
  const today = jstDate(now)
  const month = jstDate(new Date(now.getTime() - 24 * 3600_000)).slice(0, 7)
  const paths = [`car-sections/sync?date=${today}`, ...monthsBack(month, JISHA_MONTHS).map(m => `jisha?month=${m}`)]
  const failed: string[] = []
  for (const path of paths) {
    const ok = await env.URIAGE!.fetch(new Request(`https://ichibanboshi-uriage/api/uriage/${path}`, {
      method: 'POST', headers: { 'X-Uriage-Write-Token': token },
    })).then(r => r.ok, () => false)
    if (!ok) failed.push(path)
  }
  return failed
}
