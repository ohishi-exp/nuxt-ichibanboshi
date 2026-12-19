/**
 * 「傭車 台数・売上」の表 (`/yosha`) の純粋部分: 年度の月・営業所の並び・Excel の読み取り・差異の判定。
 * Excel は社内で使っている 1 シートの表 (年度ごとの区画が縦に並ぶ)。値はブラウザの中だけで扱い、サーバーに送らない。
 */

/** [台数, 金額 (円), 差益 (円)] */
export type Triple = [number, number, number]

export interface OfficeMonthlyRow {
  office: number
  person: string
  /** YYYY-MM */
  month: string
  all: Triple
  own: Triple
}

/** 営業所の並びと計の名前 (Excel の並び)。id は CakePHP の営業所表示 id */
export const YOSHA_OFFICES = [
  { id: 1, name: '本社' },
  { id: 8, name: '佐賀' },
  { id: 10, name: '諸富' },
  { id: 9, name: '宮崎' },
  { id: 7, name: '北九州' },
  { id: 11, name: '広島' },
  { id: 6, name: '大阪' },
  { id: 5, name: '帯広' },
  { id: 12, name: '北海大運' },
  { id: 14, name: '釧路' },
] as const

/** 年度の 12 か月 (`YYYY-04` 〜 翌 `YYYY-03`) */
export function fiscalMonths(fy: number): string[] {
  return Array.from({ length: 12 }, (_, i) => {
    const m = i + 4
    return m <= 12 ? `${fy}-${String(m).padStart(2, '0')}` : `${fy + 1}-${String(m - 12).padStart(2, '0')}`
  })
}

/** Excel の 1 担当 × 1 月。金額・差益は円に直してある (Excel は千円単位) */
export interface ExcelCell { all: Triple, inner: [number, number] }

export interface ExcelYear {
  fy: number
  /** 内営業所間の列があるか (2023 年度の表には無い) */
  hasInner: boolean
  /** `${office}|${person}|${YYYY-MM}` → 値 */
  cells: Record<string, ExcelCell>
  /** Excel の中で、計の行が担当の合計と合わないところ */
  broken: { office: string, month: string, item: string, total: number, sum: number }[]
}

type Sheet = readonly (readonly unknown[])[]

const squash = (v: unknown) => String(v ?? '').replace(/[\s\u3000]/g, '')
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const ITEMS = ['台数', '金額', '差益'] as const

/** 計の行の名前 → 営業所。帯広・宮崎は「計」が付かない */
function officeOfTotal(name: string) {
  const n = name.replace(/計$/, '')
  return YOSHA_OFFICES.find(o => o.name === n && (name.endsWith('計') || n === '帯広' || n === '宮崎'))
}

/**
 * Excel の担当名 → 集計の担当名。本社の「山﨑3」「山﨑5」は山﨑智 (佐賀の山﨑と分けるための書き方)。
 */
function personName(office: number, name: string): string {
  const n = name.replace(/[0-9０-９]+$/, '')
  return office === 1 && n === '山﨑' ? '山﨑智' : n
}

/** 列は C から月ごとに 2 列 (傭車・内営業所間) */
const COL = (i: number) => 2 + i * 2

/** シートを年度ごとに読む。年度の見出し (「2026年度」) が無ければ空。 */
export function parseYoshaSheet(sheet: Sheet): ExcelYear[] {
  const starts: { row: number, fy: number }[] = []
  sheet.forEach((row, i) => {
    // 見出しは B 列か C 列 (右端の前年比の欄にも「2026年度」があるので左の 3 列だけ見る)
    const m = row.slice(0, 3).map(v => /^(20\d\d)年度$/.exec(squash(v))).find(Boolean)
    if (m) starts.push({ row: i, fy: Number(m[1]) })
  })
  return starts.map(({ row, fy }, s) => parseYear(sheet.slice(row + 1, starts[s + 1]?.row), fy))
}

function parseYear(rows: Sheet, fy: number): ExcelYear {
  const months = fiscalMonths(fy)
  const hasInner = rows.slice(0, 4).some(r => r.some(v => squash(v) === '内営業所間'))
  const out: ExcelYear = { fy, hasInner, cells: {}, broken: [] }
  /** 計の行が出るまでの担当 */
  let pending: { name: string, cells: ExcelCell[] }[] = []

  for (let i = 0; i < rows.length; i++) {
    const name = squash(rows[i]?.[0])
    if (!name || squash(rows[i]?.[1]) !== '台数') continue
    const cells: ExcelCell[] = months.map(() => ({ all: [0, 0, 0], inner: [0, 0] }))
    // 担当の下に 台数・金額・差益 が続く (2023 年度は差益が無い。見出しの無い行で終わり)
    for (let k = 0; k < 3; k++) {
      const r = rows[i + k]
      if (!r || (k > 0 && squash(r[0]))) break
      const item = ITEMS.indexOf(squash(r[1]) as typeof ITEMS[number])
      if (item !== k) break
      const unit = k === 0 ? 1 : 1000
      cells.forEach((c, m) => {
        c.all[k] = num(r[COL(m)]) * unit
        if (hasInner && k < 2) c.inner[k] = num(r[COL(m) + 1]) * unit
      })
    }
    const office = officeOfTotal(name)
    if (!office) {
      pending.push({ name, cells })
      continue
    }
    for (const p of pending) {
      const person = personName(office.id, p.name)
      p.cells.forEach((c, m) => {
        if (!c.all.some(Boolean) && !c.inner.some(Boolean)) return
        const key = `${office.id}|${person}|${months[m]}`
        const x = out.cells[key] ??= { all: [0, 0, 0], inner: [0, 0] }
        c.all.forEach((v, k) => { x.all[k] += v })
        c.inner.forEach((v, k) => { x.inner[k] += v })
      })
    }
    cells.forEach((c, m) => ITEMS.forEach((item, k) => {
      const sum = pending.reduce((t, p) => t + p.cells[m].all[k], 0)
      // 千円の丸めの積み重ねは見逃す
      if (pending.length && Math.abs(sum - c.all[k]) > (k === 0 ? 0 : 5000)) {
        out.broken.push({ office: office.name, month: months[m], item, total: c.all[k], sum })
      }
    }))
    pending = []
  }
  return out
}

/** 差異が大きいか。台数は 8% かつ 3 台、金額・差益は 5% かつ 10 万円を超えたら印を付ける */
export function isLargeDiff(item: number, ours: number, excel: number): boolean {
  const d = Math.abs(ours - excel)
  return item === 0
    ? d >= 3 && d > Math.abs(excel) * 0.08
    : d > 100_000 && d > Math.abs(excel) * 0.05
}
