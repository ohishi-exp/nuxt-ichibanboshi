/**
 * 社内の「売上日計表」(月ごとの Excel) の、日ごとの傭車の表を読み書きする。
 * シートは「本社傭車」など営業所ごと。1 行 = 1 日 (5 行目が 1 日)、担当ごとに 11 列:
 *   台数 自社・傭車・計(式) / 売上 自社・荷主(式)・計・累計(式) / 傭車費 自社・傭車(式)・計 / 差益(式)
 * 手で入れる 5 つ (台数 自社・傭車、売上 計、傭車費 自社・計) だけを書く。式・書式・ほかのシートには触らない。
 *
 * Excel のファイルは zip なので、中の XML を文字のまま直す (ライブラリで作り直すと図や書式が落ちるため)。
 */
import { YOSHA_OFFICES } from './yosha'

export interface DayRow { office: number, person: string, day: number, /** [台数 自社, 台数 傭車, 売上, 傭車費 自社, 傭車費 計] */ v: DayValues }
export type DayValues = [number, number, number, number, number]
export type ZipFiles = Record<string, Uint8Array>

/** 担当の先頭の列からの位置 ([`DayValues`] の順) */
const OFFSETS = [0, 1, 5, 7, 9] as const
export const DAY_ITEMS = ['台数 自社', '台数 傭車', '売上', '傭車費 自社', '傭車費 計'] as const
const FIRST_ROW = 4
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
const rowRe = (row: number) => new RegExp(`(<row r="${row}"(?:\\s[^>]*)?>)([\\s\\S]*?)(</row>)`)
const cellRe = /<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g

function readRow(xml: string, row: number, strings: string[]): Map<number, Cell> {
  const out = new Map<number, Cell>()
  for (const m of (rowRe(row).exec(xml)?.[2] ?? '').matchAll(cellRe)) {
    const body = m[3] ?? ''
    const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1]
    const type = attr(m[2]!, 't')
    const f = /<f(\s[^>]*)?(?:\/>|>([\s\S]*?)<\/f>)/.exec(body)
    const value = raw === undefined ? null : type === 's' ? strings[Number(raw)] ?? '' : type ? unescape(raw) : Number(raw)
    const col = colNumber(m[1]!)
    // 「=133900+140000+1」のような、数字だけの手計算の式は入力と同じに扱う
    out.set(col, { col, value, linked: !!f && (!!f[1] || /[A-Za-z]/.test(f[2] ?? '')) })
  }
  return out
}

/** 1 担当の列 */
export interface DayColumn { sheet: string, path: string, office: number, header: string, person: string, col: number, /** 日 → 今の数字 */ days: Map<number, DayValues>, /** 式が入っていて書けない「列の位置|日」 */ locked: Set<string> }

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

/** ブックから、日ごとの傭車の表を全部読む */
export function readDayBook(files: ZipFiles): DayColumn[] {
  const strings = [...dec(files['xl/sharedStrings.xml']).matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map(m => unescape([...m[1]!.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(t => t[1]).join('')))
  const out: DayColumn[] = []
  for (const { sheet, path } of sheetsOf(files)) {
    const office = SHEETS.find(([re]) => re.test(sheet))?.[1]
    if (!office) continue
    const xml = dec(files[path])
    const heads = readRow(xml, 2, strings)
    const units = readRow(xml, 4, strings)
    const rows = Array.from({ length: 31 }, (_, i) => readRow(xml, FIRST_ROW + 1 + i, strings))
    const own = office === OBIHIRO.office ? OBIHIRO.unit : '自社'
    const people = office === OBIHIRO.office ? [{ col: OBIHIRO.col, value: OBIHIRO.person }] : [...heads.values()]
    for (const h of people) {
      if (typeof h.value !== 'string' || /合計/.test(h.value)) continue
      const person = dayPerson(office, h.value)
      // 列の並びが思っているものと違うシートには書かない
      if (!person || units.get(h.col)?.value !== own || units.get(h.col + 1)?.value !== '傭車' || units.get(h.col + 7)?.value !== own) continue
      const c: DayColumn = { sheet, path, office, header: h.value.replace(/[\s\u3000]+/g, ''), person, col: h.col, days: new Map(), locked: new Set() }
      rows.forEach((r, i) => {
        if (r.get(1)?.value !== i + 1) return
        c.days.set(i + 1, OFFSETS.map((o, k) => {
          const x = r.get(h.col + o)
          if (x?.linked) c.locked.add(`${k}|${i + 1}`)
          return typeof x?.value === 'number' ? x.value : 0
        }) as DayValues)
      })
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
    if (!groups.has(`${r.office}|${r.person}`)) skipped.add(`${YOSHA_OFFICES.find(o => o.id === r.office)?.name ?? ''} ${r.person}: Excel に列がありません`)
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
export function applyDays(files: ZipFiles, changes: readonly DayChange[]): ZipFiles {
  const out = { ...files }
  const enc = (s: string) => new TextEncoder().encode(s)
  const bySheet = new Map<string, Map<string, number>>()
  for (const { column, day, before, after } of changes) {
    const cells = bySheet.get(column.path) ?? new Map<string, number>()
    after.forEach((v, k) => { if (v !== before[k]) cells.set(`${colName(column.col + OFFSETS[k]!)}${FIRST_ROW + day}`, v) })
    bySheet.set(column.path, cells)
  }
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
