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
  /** 得意先・品名・発地・着地・乗務員・入力した人・備考 */
  cn?: string
  i?: string
  f?: string
  g?: string
  p?: string
  u?: string
  b?: string
}

/** 警告から外した売上。金額が変わったら、もう一度見てもらうために効かなくする */
export interface IgnoredSale { id: string, amount: number, by: string, at: string }
export const isIgnored = (list: readonly IgnoredSale[], r: JishaRow) => list.some(x => x.id === r.id && x.amount === r.a + r.j)

/** 部門コード → 営業所の名前 */
const BUMON: Record<string, string> = { '010': '本社', '011': '本社 (サムコ)', '012': '佐賀', '013': '佐賀大石', '014': '北九州', '015': '宮崎', '016': '広島', '020': '帯広', '021': '諸富', '025': '大阪', '026': '釧路', '030': '本社 大石運輸', '031': '帯広 大石運輸' }
export const bumonName = (code: string) => BUMON[code] ?? (Number(code) ? code : 'なし')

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
