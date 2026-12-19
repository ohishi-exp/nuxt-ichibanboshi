/** 自社の車の運行 (売上日計表の「売上・日計」のもと)。売上 Worker の `POST /api/uriage/jisha` が R2 に置く */

/** 明細の 1 行 (rust-ichibanboshi workers/uriage/logic/src/jisha.rs の JishaRow) */
export interface JishaRow {
  id: string
  /** 運行年月日 */
  d: string
  /** 車番 (車輌C + 車輌H の 6 桁) */
  v: string
  /** 受けた部門・走った部門。違えば営業所間 */
  t: string
  w: string
  /** 請求K */
  k: number
  /** 運賃 (実費を除く)・実費 */
  a: number
  j: number
  /** 車種の名前・車輌分類 1・2 (大-中-小) */
  s?: string
  b1?: string
  b2?: string
}

export interface JishaSum { day: number, car: string, from: string, by: string, n: number, fare: number, cost: number, /** 車種と車輌分類 */ type: string, b1: string, b2: string }

export function sumJisha(rows: readonly JishaRow[]): JishaSum[] {
  const out = new Map<string, JishaSum>()
  for (const r of rows) {
    const day = Number(r.d.slice(8))
    const key = `${day}|${r.v}|${r.t}|${r.w}`
    let x = out.get(key)
    if (!x) out.set(key, x = { day, car: r.v, from: r.t, by: r.w, n: 0, fare: 0, cost: 0, type: r.s ?? '', b1: r.b1 ?? '', b2: r.b2 ?? '' })
    x.n++
    x.fare += r.a
    x.cost += r.j
  }
  return [...out.values()]
}
