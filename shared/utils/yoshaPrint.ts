/** 印刷した時のデータの版。1 日 (日本時間) に 1 つで、同じ日に何度印刷しても増えない */
export interface PrintVersion {
  /** 2026-12-19 */
  date: string
  /** 中身の SHA-256。同じ中身なら日が違っても同じ */
  hash: string
  /** 最後に印刷した時刻と人 */
  at: string
  by: string
  /** この日に印刷した回数 */
  count: number
  /** 同じ日の途中で中身が変わったとき、その前の中身 (新しい順) */
  older?: { hash: string, at: string, by: string }[]
}

/** 紙と画面に出す短い番号 */
export const shortHash = (hash: string) => hash.slice(0, 8)

/** 日本時間の日付 */
export const jstDate = (at: Date) => new Date(at.getTime() + 9 * 3600_000).toISOString().slice(0, 10)

/** 印刷を 1 回足す。新しい日が先頭 */
export function addPrint(versions: readonly PrintVersion[], hash: string, at: Date, by: string): PrintVersion[] {
  const date = jstDate(at)
  const now = { hash, at: at.toISOString(), by }
  const same = versions.find(v => v.date === date)
  if (!same) return [{ date, ...now, count: 1 }, ...versions].sort((a, b) => b.date.localeCompare(a.date))
  // 前の中身に戻ったときは、同じものを 2 つ並べない
  const older = (same.hash === hash ? same.older ?? [] : [{ hash: same.hash, at: same.at, by: same.by }, ...(same.older ?? [])]).filter(o => o.hash !== hash)
  const next: PrintVersion = { date, ...now, count: same.count + 1, ...(older.length ? { older } : {}) }
  return versions.map(v => (v === same ? next : v))
}
