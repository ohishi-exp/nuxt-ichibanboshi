import type { YoshaRow } from './yoshaRules'

/** ある日の、1 か月ぶんの明細。中身が前の版から変わった日にだけできる。いちばん新しい版がその月の最終データ */
export interface HistoryVersion {
  /** 2026-12-19 (日本時間) */
  date: string
  at: string
  /** 営業所 → 明細の hash (R2 の etag) */
  files: Record<string, string>
  /** 営業所 → [件数, 金額 (円)] */
  totals: Record<string, [number, number]>
}

/** 毎晩の実行の記録 */
export interface HistoryRun { at: string, months: string[], failed: string[], changed: string[] }

export const sameFiles = (a: Record<string, string>, b: Record<string, string>) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v)

/** 版を足す (新しい順)。前の版と同じなら null、同じ日なら置き換える */
export function addVersion(versions: readonly HistoryVersion[], v: HistoryVersion): HistoryVersion[] | null {
  const last = versions[0]
  if (last && sameFiles(last.files, v.files)) return null
  return [v, ...(last?.date === v.date ? versions.slice(1) : versions)]
}

/** `month` から `n` か月さかのぼった月を、新しい順に */
export function monthsBack(month: string, n: number): string[] {
  const [y, m] = month.split('-').map(Number)
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y!, m! - 1 - i, 1)).toISOString().slice(0, 7))
}

export interface RowDiff { added: YoshaRow[], removed: YoshaRow[], changed: { before: YoshaRow, after: YoshaRow }[] }

/** 2 つの版の明細の違い。同じ番号の行が両方にあれば「変わった」にまとめる */
export function diffRows(before: readonly YoshaRow[], after: readonly YoshaRow[]): RowDiff {
  const left = new Map<string, YoshaRow[]>()
  for (const r of before) {
    const k = JSON.stringify(r)
    left.set(k, [...(left.get(k) ?? []), r])
  }
  const fresh = after.filter(r => !left.get(JSON.stringify(r))?.pop())
  const gone = new Map<string, YoshaRow[]>()
  for (const r of [...left.values()].flat()) gone.set(r.id, [...(gone.get(r.id) ?? []), r])
  const out: RowDiff = { added: [], removed: [], changed: [] }
  for (const r of fresh) {
    const old = gone.get(r.id)?.shift()
    if (old) out.changed.push({ before: old, after: r })
    else out.added.push(r)
  }
  out.removed = [...gone.values()].flat()
  return out
}
