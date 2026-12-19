import type { OfficeMonthlyRow } from './yosha'
import type { Placed, YoshaRow, YoshaRules } from './yoshaRules'
import { dailySums, placeRow } from './yoshaRules'

/** 1 か月 × 1 営業所の明細 */
export interface YoshaBlock { month: string, office: number, rows: YoshaRow[] }

export interface YoshaTable {
  rows: OfficeMonthlyRow[]
  /** 売上から外した分: 倉庫料・手数料 / 二重計上 */
  fees: OfficeMonthlyRow[]
  dups: OfficeMonthlyRow[]
}

/** 明細に設定を当てはめた結果 (月つき) */
export function placeBlocks(rules: YoshaRules, blocks: readonly YoshaBlock[]): { month: string, p: Placed }[] {
  return blocks.flatMap((b) => {
    const daily = dailySums(b.rows)
    return b.rows.flatMap(r => placeRow(rules, daily, b.office, r).map(p => ({ month: b.month, p })))
  })
}

/** 営業所 × 担当 × 月 に畳む。`zero` は支払 0 円の行 (内営業所間を除く) を数えない、`jippi` は実費を金額から除く */
export function sumTable(placed: readonly { month: string, p: Placed }[], zero: boolean, jippi: boolean): YoshaTable {
  const maps = { sale: new Map<string, OfficeMonthlyRow>(), fee: new Map<string, OfficeMonthlyRow>(), dup: new Map<string, OfficeMonthlyRow>() }
  for (const { month, p } of placed) {
    const { row: r, kind, office } = p
    if (kind === 'sale' && zero && r.s === 0 && !p.inner) continue
    const person = kind === 'sale' ? p.person : ''
    const key = `${office}|${person}|${month}`
    let x = maps[kind].get(key)
    if (!x) maps[kind].set(key, x = { office, person, month, all: [0, 0, 0], own: [0, 0, 0] })
    const v = [1, r.a - (jippi ? r.j : 0), r.a - r.s]
    for (let i = 0; i < 3; i++) {
      x.all[i]! += v[i]!
      if (kind === 'sale' && !p.inner) x.own[i]! += v[i]!
    }
  }
  return { rows: [...maps.sale.values()], fees: [...maps.fee.values()], dups: [...maps.dup.values()] }
}

/** 表の出し方 (支払 0 円の行を数えない / 実費を除く) の組み合わせごとの名前 */
export const tableKey = (zero: boolean, jippi: boolean) => `${zero ? 1 : 0}${jippi ? 1 : 0}`
