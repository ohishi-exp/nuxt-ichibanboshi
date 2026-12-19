/**
 * 社内の「売上日計表」(月ごとの Excel) の、自社の車の売上を読み書きする。場所は「本社」「佐賀」など営業所のシート (傭車のシートとは別)。
 * 手で入れる列 (売上・日計、営業所間、バルク車・家畜車) だけを書く。荷主や累計は式なので、Excel が計算し直す。
 */
import type { CarSection } from './carSections'
import type { JishaSum } from './jisha'
import { bookTables, colName, squashText, type ZipFiles } from './yoshaDayExcel'

/** 1 日 × 1 部署の金額 */
export interface JishaDay {
  section: number
  day: number
  /** 全部 (営業所間・バルク車も含む) */
  all: number
  /** ほかの営業所が受けた仕事 */
  inner: number
  /** 営業所間のうち、家畜車の分 */
  innerStock: number
  /** 営業所間でない仕事のうち、家畜車の分 */
  stock: number
  bulk: number
}
type Amount = Exclude<keyof JishaDay, 'section' | 'day'>

/** 部門コード → 営業所。同じ営業所どうしは営業所間にしない */
const OFFICE_OF: Record<string, string> = { '010': '本社', '011': '本社', '030': '本社', '012': '佐賀', '013': '佐賀', '020': '帯広', '031': '帯広' }
const officeOf = (bumon: string) => OFFICE_OF[bumon] ?? bumon
/** 一番星の車輌分類 1 は「会社・営業所 - 種類 - 細目」。01-01 は家畜車、01-03 はバルク車 */
const kindOf = (r: JishaSum) => r.b1.slice(r.b1.indexOf('-') + 1)
const isStock = (r: JishaSum) => kindOf(r) === '01-01'
/** 第１運行課のトレーラー (05) はバルクを引く車だけ。`bulk` は第１の列にだけ書く */
const isBulk = (r: JishaSum) => kindOf(r) === '01-03' || kindOf(r).startsWith('05-')
/** 売上表が空欄の行に使う番号 */
const BLANK_CAR = '000100'

export interface JishaDays { days: JishaDay[], /** どの部署にも入っていない車 */ unlisted: { car: string, day: number, amount: number }[] }

/** 車ごとの売上を、その日に居た部署に足す。金額は売上表の合計と同じ (運賃 + 実費) */
export function jishaDays(month: string, sums: readonly JishaSum[], history: readonly CarSection[]): JishaDays {
  const byCar = Map.groupBy(history, r => r.car)
  const out = new Map<string, JishaDay>()
  const unlisted = new Map<string, { car: string, day: number, amount: number }>()
  for (const r of sums) {
    const amount = r.fare + r.cost
    if (!amount || r.car === BLANK_CAR) continue
    const date = `${month}-${String(r.day).padStart(2, '0')}`
    const here = (byCar.get(r.car) ?? []).filter(s => inSection(s, date))
    const sections = new Set(here.filter(s => !s.show_only).map(s => s.section))
    if (!sections.size) {
      const k = `${r.car}|${r.day}`
      unlisted.set(k, { car: r.car, day: r.day, amount: (unlisted.get(k)?.amount ?? 0) + amount })
    }
    const inner = officeOf(r.from) !== officeOf(r.by)
    for (const section of sections) {
      const k = `${section}|${r.day}`
      let x = out.get(k)
      if (!x) out.set(k, x = { section, day: r.day, all: 0, inner: 0, innerStock: 0, stock: 0, bulk: 0 })
      x.all += amount
      if (inner) x.inner += amount
      if (isStock(r)) x[inner ? 'innerStock' : 'stock'] += amount
      if (isBulk(r)) x.bulk += amount
    }
  }
  return { days: [...out.values()], unlisted: [...unlisted.values()].sort((a, b) => a.day - b.day || a.car.localeCompare(b.car)) }
}

interface Field { name: string, col: number, /** 見出しの語 (「日付」の行か、その下の行) */ label: RegExp, of: (d: Record<Amount, number>) => number }
interface Place { sheet: RegExp, section: number, name: string, /** 部署の見出し */ head?: [col: number, label: RegExp], fields: Field[], /** 使っていない列。数字があれば分け方が分からないので書かない */ unused?: [col: number, name: string][] }
const INNER = /^営業所(間1?)?$/
const branch = (sheet: RegExp, section: number, name: string): Place => ({
  sheet, section, name,
  fields: [{ name: '売上', col: 5, label: /^(自車)?売上$/, of: d => d.all }, { name: '営業所間', col: 3, label: INNER, of: d => d.inner }],
  unused: [[4, '営業所間2']],
})
const hq = (section: number, name: string, head: [number, RegExp], total: number, inner: number): Place => ({
  sheet: /^本社$/, section, name, head,
  fields: [{ name: '日計', col: total, label: /^日計$/, of: d => d.all }, { name: '営業所', col: inner, label: INNER, of: d => d.inner }],
})
const PLACES: Place[] = [
  { sheet: /^本社$/, section: 2, name: '第1', head: [2, /^第1$/], fields: [
    // E 列は見出しが無い (D の日計 = E − バルク車)
    { name: '日計 (バルク車込み)', col: 5, label: /^$/, of: d => d.all },
    { name: '営業所', col: 3, label: INNER, of: d => d.inner },
    { name: 'バルク車', col: 7, label: /^バルク車$/, of: d => d.bulk },
  ] },
  hq(1, '第2', [9, /^第2$/], 11, 10),
  hq(3, '第3', [13, /^第3$/], 15, 14),
  hq(5, '第5', [17, /^第5$/], 19, 18),
  // SUMCO は日計の列が無く、荷主と営業所を分けて入れる
  { sheet: /^本社$/, section: 16, name: 'SUMCO', fields: [
    { name: '荷主', col: 22, label: /^SUMCO/, of: d => d.all - d.inner },
    { name: '営業所', col: 23, label: INNER, of: d => d.inner },
  ] },
  branch(/^佐賀$/, 15, '佐賀'),
  branch(/^諸富$/, 11, '諸富'),
  branch(/^北九州$/, 10, '北九州'),
  branch(/^広島$/, 14, '広島'),
  branch(/^釧路$/, 19, '釧路'),
  { sheet: /^大阪$/, section: 12, name: '大阪', fields: [
    { name: '売上', col: 6, label: /^売上$/, of: d => d.all },
    { name: '営業所間', col: 3, label: INNER, of: d => d.inner - d.innerStock },
    { name: '営業家畜', col: 4, label: /^営業家畜$/, of: d => d.innerStock },
  ], unused: [[5, '営業幸運']] },
  { sheet: /^帯広$/, section: 9, name: '帯広', fields: [
    { name: '自車売上', col: 5, label: /^自車売上$/, of: d => d.all },
    { name: '家畜車', col: 3, label: /^家畜車$/, of: d => d.stock },
    { name: '営業所間', col: 4, label: INNER, of: d => d.inner },
  ] },
]

export interface JishaChange { sheet: string, path: string, name: string, day: number, items: { name: string, ref: string, before: number, after: number }[], /** すでに数字がある */ overwrite: boolean }
export interface JishaPlan { changes: JishaChange[], skipped: string[], /** 部署ごとの月の合計 */ totals: { name: string, excel: number, ours: number }[], /** 部署ごと・日ごとの集計の売上 */ amounts: { name: string, day: number, amount: number }[] }

/** 今の Excel と集計を比べ、書き換えるところを出す */
export function planJisha(files: ZipFiles, days: readonly JishaDay[], lastDay: number): JishaPlan {
  const ours = new Map(days.map(d => [`${d.section}|${d.day}`, d]))
  const out: JishaPlan = { changes: [], skipped: [], totals: [], amounts: [] }
  const tables = bookTables(files, s => PLACES.some(p => p.sheet.test(s)))
  for (const p of PLACES) {
    const t = tables.find(x => p.sheet.test(x.sheet))
    if (!t) {
      if (days.some(d => d.section === p.section)) out.skipped.push(`自社 ${p.name}: シートが見つかりません`)
      continue
    }
    const label = (row: number, col: number) => squashText(t.rows.get(row)?.get(col)?.value).normalize('NFKC')
    const fits = (col: number, re: RegExp) => (re.source === '^$' ? !label(t.top, col) && !label(t.top + 1, col) : re.test(label(t.top, col)) || re.test(label(t.top + 1, col)))
    if ((p.head && !fits(...p.head)) || !p.fields.every(f => fits(f.col, f.label))) {
      out.skipped.push(`自社 ${p.name}: 列の並びが変わっているので書けません`)
      continue
    }
    const total = { name: p.name, excel: 0, ours: 0 }
    for (const [day, row] of t.rowOf) {
      if (day > lastDay) continue
      const cells = t.rows.get(row)!
      const num = (col: number) => { const v = cells.get(col)?.value; return typeof v === 'number' ? v : 0 }
      const d = ours.get(`${p.section}|${day}`) ?? { all: 0, inner: 0, innerStock: 0, stock: 0, bulk: 0 }
      const items = p.fields.map(f => ({ name: f.name, ref: `${colName(f.col)}${row}`, before: num(f.col), after: f.of(d) }))
      total.excel += items[0]!.before
      total.ours += items[0]!.after
      out.amounts.push({ name: p.name, day, amount: items[0]!.after })
      if (items.every(i => i.before === i.after)) continue
      const other = p.unused?.find(([col]) => num(col))
      if (other) {
        out.skipped.push(`自社 ${p.name} ${day}日: 「${other[1]}」に数字があるので書けません`)
        continue
      }
      if (p.fields.some((f, k) => cells.get(f.col)?.linked && items[k]!.before !== items[k]!.after)) {
        out.skipped.push(`自社 ${p.name} ${day}日: 式が入っているので書けません`)
        continue
      }
      out.changes.push({ sheet: t.sheet, path: t.path, name: p.name, day, items, overwrite: items.some(i => i.before) })
    }
    out.totals.push(total)
  }
  out.changes.sort((a, b) => a.day - b.day)
  return out
}
