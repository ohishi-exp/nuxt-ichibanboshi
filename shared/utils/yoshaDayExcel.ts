/**
 * 社内の「売上日計表」(月ごとの Excel) の、日ごとの傭車の表を読み書きする。
 * シートは「本社傭車」など営業所ごと。1 行 = 1 日、担当ごとに 11 列:
 *   台数 自社・傭車・計(式) / 売上 自社・荷主(式)・計・累計(式) / 傭車費 自社・傭車(式)・計 / 差益(式)
 * 場所は、A 列の「日付」の見出しから探す (上に担当名、下に「自社・傭車…」、その下に 1〜31 日)。行や担当の列が増えても追える。
 * 手で入れる 5 つ (台数 自社・傭車、売上 計、傭車費 自社・計) だけを書く。式・書式・ほかのシートには触らない。
 *
 * Excel のファイルは zip なので、中の XML を文字のまま直す (ライブラリで作り直すと図や書式が落ちるため)。
 */
import type { JishaChange } from './jishaExcel'
import { YOSHA_OFFICES } from './yosha'
import type { YoshaBlock } from './yoshaTable'

export interface DayRow { office: number, person: string, day: number, /** [台数 自社, 台数 傭車, 売上, 傭車費 自社, 傭車費 計] */ v: DayValues }
export type DayValues = [number, number, number, number, number]
/** 明細を、担当 (社内の画面と同じ決め方) と日ごとに足す */
export function dayRows(blocks: readonly YoshaBlock[]): DayRow[] {
  const out = new Map<string, DayRow>()
  for (const { office, rows } of blocks) {
    for (const r of rows) {
      const day = Number(r.d.slice(8))
      const key = `${office}|${r.p}|${day}`
      let x = out.get(key)
      if (!x) out.set(key, x = { office, person: r.p, day, v: [0, 0, 0, 0, 0] })
      x.v[r.o ? 0 : 1]++
      x.v[2] += r.a
      if (r.o) x.v[3] += r.s
      x.v[4] += r.s
    }
  }
  return [...out.values()]
}
export type ZipFiles = Record<string, Uint8Array>

/** 担当の先頭の列からの位置 ([`DayValues`] の順) */
const OFFSETS = [0, 1, 5, 7, 9] as const
export const DAY_ITEMS = ['台数 自社', '台数 傭車', '売上', '傭車費 自社', '傭車費 計'] as const
/** 11 列の見出し。違う語が入っていたら担当の列とみなさない (並びが変わったシートに間違って書かないため)。
 * 空欄のままの月があるので空欄は許すが、「傭車・荷主・傭車」の 3 つは要る。null は見ない */
const labels = (own: string) => [own, '傭車', '計', own, '荷主', '計', null, own, '傭車', '計'] as const
const SHEETS: [RegExp, number][] = [[/^本社傭車$/, 1], [/^佐賀傭車$/, 8], [/^諸富傭車$/, 10], [/^北九州?傭車$/, 7], [/^広島傭車$/, 11], [/^大阪傭車$/, 6], [/^宮崎傭車$/, 9], [/^釧路傭車$/, 14], [/^帯広$/, 5]]
/** 帯広だけは 1 枚のシートの途中 (G 列) から同じ 11 列が並び、担当の見出しが無い。見出しの語も「自社」でなく「営業所」 */
const OBIHIRO = { office: 5, col: 7, person: '三井', unit: '営業所' }

const dec = (b: Uint8Array | undefined) => new TextDecoder().decode(b)
const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, '\'').replace(/&amp;/g, '&')
const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]

export function colName(n: number): string {
  let s = ''
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + (x - 1) % 26) + s
  return s
}
function colNumber(ref: string): number {
  let n = 0
  for (const ch of ref.replace(/\d/g, '')) n = n * 26 + ch.charCodeAt(0) - 64
  return n
}

/** 見出しの名前 → 集計の担当名。「山崎3」「山口5」「坂本(諸富営業所)」など */
export function dayPerson(office: number, header: string): string {
  const n = header.normalize('NFKC').replace(/[\s\u3000]/g, '').replace(/\(.*$/, '').replace(/\d+$/, '').replace(/崎/g, '﨑')
  return n === '山﨑' && (office === 1 || office === 10) ? '山﨑智' : n
}

interface Cell { col: number, value: string | number | null, /** ほかのセルを見る式 (上書きしない) */ linked: boolean }
const rowRe = (row: number) => new RegExp(`(<row(?=\\s)[^>]*\\sr="${row}"[^>]*(?<!/)>)([\\s\\S]*?)(</row>)`)
const cellRe = /<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g

function readRow(xml: string, row: number, strings: string[]): Map<number, Cell> {
  const out = new Map<number, Cell>()
  for (const m of (rowRe(row).exec(xml)?.[2] ?? '').matchAll(cellRe)) {
    const body = m[3] ?? ''
    const inline = /<is>([\s\S]*?)<\/is>/.exec(body)?.[1]
    const raw = inline ? [...inline.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(t => t[1]).join('') : /<v>([\s\S]*?)<\/v>/.exec(body)?.[1]
    const type = attr(m[2]!, 't')
    const f = /<f(\s[^>]*)?(?:\/>|>([\s\S]*?)<\/f>)/.exec(body)
    const value = raw === undefined ? null : type === 's' ? strings[Number(raw)] ?? '' : type && type !== 'n' ? unescape(raw) : Number(raw)
    const col = colNumber(m[1]!)
    // 「=133900+140000+1」のような、数字だけの手計算の式は入力と同じに扱う
    out.set(col, { col, value, linked: !!f && (!!f[1] || /[A-Za-z]/.test(f[2] ?? '')) })
  }
  return out
}

/** 1 担当の列 */
export interface DayColumn { sheet: string, path: string, office: number, header: string, person: string, col: number, /** 日 → 行 */ rowOf: Map<number, number>, /** 日 → 今の数字 */ days: Map<number, DayValues>, /** 式が入っていて書けない「列の位置|日」 */ locked: Set<string> }

export const squashText = (v: unknown) => (typeof v === 'string' ? v.replace(/[\s\u3000]/g, '') : '')

/** シートの名前と中身の場所 */
function sheetsOf(files: ZipFiles): { sheet: string, path: string }[] {
  const rels = [...dec(files['xl/_rels/workbook.xml.rels']).matchAll(/<Relationship\s[^>]*>/g)].map(m => m[0])
  return [...dec(files['xl/workbook.xml']).matchAll(/<sheet\s[^>]*>/g)].map(([tag]) => ({
    sheet: unescape(attr(tag, 'name') ?? '').trim(),
    path: `xl/${(attr(rels.find(r => attr(r, 'Id') === attr(tag, 'r:id')) ?? '', 'Target') ?? '').replace(/^\/xl\//, '')}`,
  }))
}

/** どの月のファイルか。「売上実績」の B4 の日付で見る (ファイル名は決まっていないので使わない)。分からなければ null */
export function readBookMonth(files: ZipFiles): string | null {
  const path = sheetsOf(files).find(s => s.sheet === '売上実績')?.path
  const v = path && readRow(dec(files[path]), 4, []).get(2)?.value
  // Excel の日付は 1899-12-30 からの日数
  return typeof v === 'number' && v > 40000 && v < 80000 ? new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86_400_000).toISOString().slice(0, 7) : null
}

/** A 列の「日付」の見出しの下に 1〜31 日が並ぶ表 */
interface DayTable { sheet: string, path: string, /** 「日付」の行 */ top: number, rows: Map<number, Map<number, Cell>>, /** 日 → 行 */ rowOf: Map<number, number> }

/** 名前の合うシートから、日ごとの表を読む */
export function bookTables(files: ZipFiles, wanted: (sheet: string) => boolean): DayTable[] {
  const strings = [...dec(files['xl/sharedStrings.xml']).matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map(m => unescape([...m[1]!.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(t => t[1]).join('')))
  const out: DayTable[] = []
  for (const { sheet, path } of sheetsOf(files)) {
    if (!wanted(sheet)) continue
    const xml = dec(files[path])
    const numbers = [...xml.matchAll(/<row(?=\s)[^>]*\sr="(\d+)"/g)].map(m => Number(m[1])).filter(n => n <= 80)
    const rows = new Map(numbers.map(n => [n, readRow(xml, n, strings)]))
    const top = numbers.find(n => squashText(rows.get(n)!.get(1)?.value) === '日付')
    if (!top) continue
    const rowOf = new Map<number, number>()
    for (const n of numbers) {
      const d = rows.get(n)!.get(1)?.value
      if (n > top && typeof d === 'number' && d === rowOf.size + 1 && d <= 31) rowOf.set(d, n)
    }
    out.push({ sheet, path, top, rows, rowOf })
  }
  return out
}

/** ブックから、日ごとの傭車の表を全部読む */
export function readDayBook(files: ZipFiles): DayColumn[] {
  const officeOf = (sheet: string) => SHEETS.find(([re]) => re.test(sheet))?.[1]
  const out: DayColumn[] = []
  for (const { sheet, path, top, rows, rowOf } of bookTables(files, s => !!officeOf(s))) {
    const office = officeOf(sheet)!
    const heads = rows.get(top - 1) ?? new Map<number, Cell>()
    const units = rows.get(top + 1) ?? new Map<number, Cell>()
    const own = office === OBIHIRO.office ? OBIHIRO.unit : '自社'
    const people = office === OBIHIRO.office ? [{ col: OBIHIRO.col, value: OBIHIRO.person }] : [...heads.values()]
    for (const h of people) {
      if (typeof h.value !== 'string' || /合計/.test(h.value)) continue
      const person = dayPerson(office, h.value)
      const at = h.col
      if (!person || !labels(own).every((l, k) => {
        const t = squashText(units.get(at + k)?.value)
        return l === null || t === l || (!t && ![1, 4, 8].includes(k))
      })) continue
      const c: DayColumn = { sheet, path, office, header: h.value.replace(/[\s\u3000]+/g, ''), person, col: at, rowOf, days: new Map(), locked: new Set() }
      for (const [day, n] of rowOf) {
        c.days.set(day, OFFSETS.map((o, k) => {
          const x = rows.get(n)!.get(at + o)
          if (x?.linked) c.locked.add(`${k}|${day}`)
          return typeof x?.value === 'number' ? x.value : 0
        }) as DayValues)
      }
      out.push(c)
    }
  }
  return out
}

export interface DayChange { column: DayColumn, day: number, before: DayValues, after: DayValues, /** すでに数字がある */ overwrite: boolean }
export interface DayPlan { changes: DayChange[], /** 書けないもの */ skipped: string[] }

/** 今の数字と集計を比べ、書き換えるところを出す */
export function planDays(columns: readonly DayColumn[], rows: readonly DayRow[], lastDay: number): DayPlan {
  const ours = new Map(rows.map(r => [`${r.office}|${r.person}|${r.day}`, r.v]))
  const skipped = new Set<string>()
  const groups = new Map<string, DayColumn[]>()
  for (const c of columns) groups.set(`${c.office}|${c.person}`, [...(groups.get(`${c.office}|${c.person}`) ?? []), c])
  for (const r of rows) {
    if (!groups.has(`${r.office}|${r.person}`)) skipped.add(`${YOSHA_OFFICES.find(o => o.id === r.office)?.name ?? ''} ${r.person}: Excel に書ける列がありません (シート名・担当名・列の並びを確かめてください)`)
  }
  const changes: DayChange[] = []
  for (const group of groups.values()) {
    // 「山口3」「山口5」のように 2 列ある人は、数字が入っている方に書く。両方に入っていたら分け方が分からないので書かない
    const used = group.filter(c => [...c.days.values()].some(v => v.some(Boolean)))
    if (used.length > 1) {
      skipped.add(`${used[0]!.sheet} ${used.map(c => c.header).join('・')}: 2 つの列に分かれているので書けません`)
      continue
    }
    const column = used[0] ?? group[0]!
    for (const r of rows) {
      if (r.office === column.office && r.person === column.person && r.day <= lastDay && !column.days.has(r.day)) skipped.add(`${column.sheet} ${column.header} ${r.day}日: 日付の行が見つかりません`)
    }
    for (const [day, before] of column.days) {
      if (day > lastDay) continue
      const after = ours.get(`${column.office}|${column.person}|${day}`) ?? [0, 0, 0, 0, 0]
      if (after.every((v, k) => v === before[k])) continue
      if (after.some((v, k) => v !== before[k] && column.locked.has(`${k}|${day}`))) {
        skipped.add(`${column.sheet} ${column.header} ${day}日: 式が入っているので書けません`)
        continue
      }
      changes.push({ column, day, before, after: [...after], overwrite: before.some(Boolean) })
    }
  }
  return { changes: changes.sort((a, b) => a.day - b.day), skipped: [...skipped] }
}

/** 1 担当の、月の合計の比べ [台数, 売上, 差益] */
export interface MonthDiff { office: number, person: string, excel: [number, number, number], ours: [number, number, number], /** 数字が違う日 */ days: number[] }

/** 今の Excel と集計を、担当ごとに月の合計で比べる。違う日がある担当だけ返す (営業所の順) */
export function diffMonth(columns: readonly DayColumn[], rows: readonly DayRow[]): { people: MonthDiff[], excel: [number, number, number], ours: [number, number, number] } {
  const zero = (): DayValues => [0, 0, 0, 0, 0]
  const all = new Map<string, { office: number, person: string, excel: Map<number, DayValues>, ours: Map<number, DayValues> }>()
  const at = (office: number, person: string) => {
    const k = `${office}|${person}`
    if (!all.has(k)) all.set(k, { office, person, excel: new Map(), ours: new Map() })
    return all.get(k)!
  }
  // 2 列に分かれている人は足す
  for (const c of columns) {
    const m = at(c.office, c.person).excel
    for (const [d, v] of c.days) m.set(d, (m.get(d) ?? zero()).map((x, i) => x + v[i]!) as DayValues)
  }
  for (const r of rows) at(r.office, r.person).ours.set(r.day, r.v)
  const sum = (m: Map<number, DayValues>) => [...m.values()].reduce<[number, number, number]>((a, v) => [a[0] + v[0] + v[1], a[1] + v[2], a[2] + v[2] - v[4]], [0, 0, 0])
  const order = (id: number) => YOSHA_OFFICES.findIndex(o => o.id === id)
  const list = [...all.values()].map(x => ({
    office: x.office, person: x.person, excel: sum(x.excel), ours: sum(x.ours),
    days: [...new Set([...x.excel.keys(), ...x.ours.keys()])].filter(d => (x.ours.get(d) ?? zero()).some((v, i) => v !== (x.excel.get(d) ?? zero())[i])).sort((a, b) => a - b),
  }))
  const total = (k: 'excel' | 'ours') => list.reduce<[number, number, number]>((a, x) => [a[0] + x[k][0], a[1] + x[k][1], a[2] + x[k][2]], [0, 0, 0])
  return { people: list.filter(x => x.days.length).sort((a, b) => order(a.office) - order(b.office) || b.ours[1] - a.ours[1]), excel: total('excel'), ours: total('ours') }
}

/** 1 シートの XML の、決めたセルの数字だけを差し替える */
export function setNumbers(xml: string, values: ReadonlyMap<string, number>): string {
  const byRow = new Map<number, [string, number][]>()
  for (const [ref, v] of values) {
    const row = Number(ref.replace(/\D/g, ''))
    byRow.set(row, [...(byRow.get(row) ?? []), [ref, v]])
  }
  let out = xml
  for (const [row, cells] of byRow) {
    if (!rowRe(row).test(out)) throw new Error(`${row} 行目が見つかりません`)
    out = out.replace(rowRe(row), (_, open: string, body: string, close: string) => {
      let b = body
      for (const [ref, v] of cells) {
        const re = new RegExp(`<c r="${ref}"([^>]*?)(?:/>|>[\\s\\S]*?</c>)`)
        if (re.test(b)) {
          b = b.replace(re, (__, attrs: string) => `<c r="${ref}"${attrs.replace(/\st="[^"]*"/, '')}><v>${v}</v></c>`)
          continue
        }
        // まだ無いセルは列の順に入れる
        const next = [...b.matchAll(cellRe)].find(m => colNumber(m[1]!) > colNumber(ref))
        const at = next?.index ?? b.length
        b = `${b.slice(0, at)}<c r="${ref}"><v>${v}</v></c>${b.slice(at)}`
      }
      return open + b + close
    })
  }
  return out
}

/** 変更を書き込んだ新しい中身。合計や累計は、Excel が次に開いたときに計算し直す */
export function applyDays(files: ZipFiles, changes: readonly DayChange[], own: readonly JishaChange[] = []): ZipFiles {
  const bySheet = new Map<string, Map<string, number>>()
  for (const { column, day, before, after } of changes) {
    const cells = bySheet.get(column.path) ?? new Map<string, number>()
    after.forEach((v, k) => { if (v !== before[k]) cells.set(`${colName(column.col + OFFSETS[k]!)}${column.rowOf.get(day)!}`, v) })
    bySheet.set(column.path, cells)
  }
  for (const c of own) {
    const cells = bySheet.get(c.path) ?? new Map<string, number>()
    for (const i of c.items) if (i.after !== i.before) cells.set(i.ref, i.after)
    bySheet.set(c.path, cells)
  }
  const out = { ...files }
  const enc = (s: string) => new TextEncoder().encode(s)
  for (const [path, cells] of bySheet) out[path] = enc(setNumbers(dec(files[path]), cells))
  const book = dec(files['xl/workbook.xml'])
  const tag = /<calcPr[^>]*>/.exec(book)?.[0]
  const full = tag ? tag.replace(/\sfullCalcOnLoad="[^"]*"/, '').replace(/\s*(\/?)>$/, ' fullCalcOnLoad="1"$1>') : ''
  out['xl/workbook.xml'] = enc(tag ? book.replace(tag, full) : book.replace('</workbook>', '<calcPr fullCalcOnLoad="1"/></workbook>'))
  // 計算の順番の控え。式を数字に変えたセルが残っていると壊れた扱いになるので外す (Excel が作り直す)
  if (out['xl/calcChain.xml']) {
    delete out['xl/calcChain.xml']
    out['[Content_Types].xml'] = enc(dec(files['[Content_Types].xml']).replace(/<Override[^>]*calcChain[^>]*>/, ''))
    out['xl/_rels/workbook.xml.rels'] = enc(dec(files['xl/_rels/workbook.xml.rels']).replace(/<Relationship\s[^>]*calcChain[^>]*>/, ''))
  }
  return out
}
