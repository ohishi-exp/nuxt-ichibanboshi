/** 車がどの運行課に、いつからいつまで居たか (売上 Worker の `/api/uriage/car-sections`。D1 に残す) */
export interface CarSection {
  id: number
  /** 車番 6 桁 (車輌C + 車輌H) */
  car: string
  section: number
  /** 表示のみ (売上に足さない) */
  show_only: boolean
  /** 空は記録を始める前から */
  from: string
  /** その課に居た最後の日。null は今も */
  to: string | null
  /** 直した人。null は自動 */
  by: string | null
  at: string
}
export interface CarSectionsRes {
  rows: CarSection[]
  sections: { id: number, name: string }[]
  /** 記録を始めた日 */
  since: string | null
  checked_at: string | null
}

/** 画面に出す車番。下 2 桁が 00 の車は 4 桁で呼ばれている */
export const carNo = (car: string) => (car.endsWith('00') ? car.slice(0, 4) : car)
export const carId = (no: string) => (no.length === 4 ? `${no}00` : no)

const FAR = '9999-99-99'
export const inSection = (r: CarSection, date: string) => r.from <= date && date <= (r.to ?? FAR)

/** 同じ車が同じ日に 2 つの課で数えられる行 (「表示のみ」は数えないので除く) */
export function overlapIds(rows: readonly CarSection[]): Set<number> {
  const out = new Set<number>()
  const byCar = new Map<string, CarSection[]>()
  for (const r of rows) {
    // 入った日に抜けた車は「いつまで」が前の日になる。どの日にも居ない
    if (r.show_only || (r.to !== null && r.to < r.from)) continue
    const before = byCar.get(r.car) ?? []
    for (const x of before) if (x.from <= (r.to ?? FAR) && r.from <= (x.to ?? FAR)) out.add(x.id).add(r.id)
    byCar.set(r.car, [...before, r])
  }
  return out
}
