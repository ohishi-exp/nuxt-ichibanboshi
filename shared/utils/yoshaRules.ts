/**
 * 「傭車 台数・売上」の表の、売上に入れる／入れないの設定と警告の純粋部分。
 * 明細は売上 Worker が再計算のたびに R2 (`yosha/{YYYY-MM}/eigyosho-{id}.ndjson.gz`) に置く。設定は読むときに当てはめる。
 */

/** 明細の 1 行 (rust-ichibanboshi workers/uriage/logic/src/detail.rs の DetailRow) */
export interface YoshaRow {
  /** 行の番号 (管理年月日-管理C) */
  id: string
  /** 運行年月日 */
  d: string
  /** 担当者 */
  p: string
  /** 得意先 */
  c: string
  cn: string
  /** 傭車先 */
  y: string
  yn: string
  /** 品名 */
  i: string
  /** 備考2 */
  b: string
  /** 入力した人 */
  u: string
  /** 請求K (0 通常 / 1 請求のみ / 2 非請求) */
  k: number
  /** 金額・うち実費・支払 */
  a: number
  j: number
  s: number
  /** 1 = 別の営業所が稼動 (内営業所間) */
  o: 0 | 1
}

/** 得意先＋品名。`c` が空なら全得意先 (得意先を決めた設定が優先) */
export interface ItemRule { c: string, cn: string, i: string, include: boolean }
/**
 * まとめの行 (二重計上)。この得意先・傭車先で、非請求でない `min` 円以上の行を除く。
 * 毎日の行 (非請求) にも金額が入っている月だけ除く (一番星で毎日の行を 0 円に直した月は、まとめの行が本当の売上)。
 */
export interface LumpRule { c: string, cn: string, y: string, yn: string, min: number }
/** 得意先・傭車先が決まっている売上を、決まった担当に入れる */
export interface AssignRule { office: number, c: string, cn: string, y: string, yn: string, person: string }
/** 備考に担当名が無く `from` (入力した人) に入っている行のうち、品名か得意先に `words` のどれかを含むものを `person` に入れる */
export interface BlankRule { office: number, from: string, words: string[], person: string }
/**
 * 1 行ごとの判断。鍵は `${営業所}|${行の番号}`。
 * - exclude: 売上に入れない (二重計上) / ok: このままでよい (警告を消す)
 * - move: この担当の売上に移す / add: 今の担当に残したまま、この担当にも入れる (「A→B」の B の書き間違い)
 */
export interface RowRule {
  action: 'exclude' | 'ok' | 'move' | 'add'
  office?: number
  person?: string
  by?: string
  at?: string
}

export interface YoshaRules {
  items: ItemRule[]
  lumps: LumpRule[]
  assigns: AssignRule[]
  blanks: BlankRule[]
  /** 事務員の表示名。「事務員→B」は B 自身の売上として扱い、事務員には入れない */
  clerks: string[]
  rows: Record<string, RowRule>
  updated_by?: string
  updated_at?: string
}

const SUMCO = { c: '024440-000', cn: '生産管理部　物流管理課' }
const SEINO = { c: '024576-000', cn: '九州西濃運輸㈱　伊万里配送センター' }
const FEES = ['倉庫保管料', '入出庫手数料', '入出庫作業費', '入庫手数料', '出庫手数料', 'ＮＷ便接続料']
const TECHXIV = { c: '024432-000', cn: 'ＳＵＭＣＯ ＴＥＣＨＸＩＶ㈱', y: '032299-000', yn: '九州西濃運輸㈱ 熊本支店' }

/** 設定をまだ保存していないときの初期値 (2026-12 に Excel と突き合わせて決めたもの) */
export const DEFAULT_YOSHA_RULES: YoshaRules = {
  items: [SUMCO, SEINO].flatMap(p => FEES.map(i => ({ ...p, i, include: false }))),
  lumps: [
    { ...TECHXIV, min: 1_000_000 },
    { c: '052290-017', cn: '日新運輸工業株式会社　三菱営業所', y: '023581-017', yn: '久岐通商㈱　北九州営業所', min: 1_000_000 },
  ],
  assigns: [{ office: 1, ...TECHXIV, person: '長嶺' }],
  blanks: [{ office: 1, from: '石川', words: ['牛', '馬', '短角', 'ゼオライト', '畜産', '牧場', '酪農', 'ファーム', 'ＦＡＲＭ', '大石勉'], person: '大石' }],
  clerks: [],
  rows: {},
}

const squash = (s: string) => s.replace(/[\s\u3000]/g, '')
/** 備考2 から「売上 」と空白を除いたもの */
const cleanNote = (b: string) => squash(b.replace(/売上[\s\u3000]/g, ''))
/** 字の違いをそろえる (比べるときだけ) */
const fold = (s: string) => squash(s).replace(/[崎嵜]/g, '﨑')

/** 備考2「A→B」。請求のみは矢印を読まない (集計と同じ) */
export function arrowOf(r: YoshaRow): { from: string, to: string } | null {
  if (r.k === 1) return null
  const m = /^(.+)→(.+)$/.exec(cleanNote(r.b))
  return m ? { from: m[1]!, to: m[2]! } : null
}

export type RowKind = 'sale' | 'fee' | 'dup'
export interface Placed { row: YoshaRow, office: number, person: string, kind: RowKind, reason: string, inner: boolean, from: string }

export const rowKey = (office: number, id: string) => `${office}|${id}`

function itemRule(rules: YoshaRules, r: YoshaRow): ItemRule | undefined {
  const i = squash(r.i)
  const hit = rules.items.filter(x => squash(x.i) === i && (!x.c || x.c === r.c))
  return hit.find(x => x.c) ?? hit[0]
}

/** 得意先・傭車先ごとの、毎日の行 (非請求) の件数・合計・最大 */
export type DailySums = ReadonlyMap<string, { n: number, sum: number, max: number }>
const pairKey = (r: { c: string, y: string }) => `${r.c}|${r.y}`

/** `rows` は 1 営業所 1 か月ぶん */
export function dailySums(rows: readonly YoshaRow[]): DailySums {
  const out = new Map<string, { n: number, sum: number, max: number }>()
  for (const r of rows) {
    if (r.k !== 2) continue
    const g = out.get(pairKey(r)) ?? { n: 0, sum: 0, max: 0 }
    g.n++
    g.sum += r.a
    g.max = Math.max(g.max, r.a)
    out.set(pairKey(r), g)
  }
  return out
}

/** 1 行に設定を当てはめる。表に出す先 (1〜2 か所) を返す。`daily` は同じ営業所・月の [`dailySums`] */
export function placeRow(rules: YoshaRules, daily: DailySums, office: number, r: YoshaRow): Placed[] {
  const own = rules.rows[rowKey(office, r.id)]
  const arrow = arrowOf(r)
  const clerk = arrow && rules.clerks.includes(arrow.from) ? arrow : null
  const base: Placed = {
    row: r,
    office,
    person: r.p,
    kind: 'sale',
    reason: '',
    inner: r.o === 1,
    // もらった元: 「A→B」で B の側に入った行の A (事務員なら出さない)
    from: arrow && arrow.to === r.p && !clerk ? arrow.from : '',
  }
  const as = (kind: RowKind, reason: string) => [{ ...base, kind, reason }]

  if (own?.action === 'exclude') return as('dup', '画面で「入れない」を選んだ')
  if (own?.action !== 'ok') {
    // 「表示のみ」は集計で外れるが、後ろにメモが付くと外れない (「表示のみ　大石」など)
    if (r.k === 1 && cleanNote(r.b).startsWith('表示のみ')) return as('dup', '表示のみ')
    const lump = r.k !== 2 && rules.lumps.some(l => l.c === r.c && l.y === r.y && r.a >= l.min)
    if (lump) {
      // 毎日の行が 0 円なら、請求のみでもこの行が唯一の売上なので残す
      if ((daily.get(pairKey(r))?.sum ?? 0) >= r.a / 2) return as('dup', 'まとめの行 (二重計上)')
    } else if (r.k === 1 && !squash(r.b)) {
      return as('dup', '請求のみ (備考が空欄)')
    }
  }
  // 「事務員→B」の事務員側。B の側の行は B の営業所に別に入っている
  if (clerk && clerk.from === r.p) return as('dup', `${clerk.from}は事務員`)
  const item = itemRule(rules, r)
  if (item && !item.include) return as('fee', squash(r.i))

  const assign = rules.assigns.find(x => x.office === office && x.c === r.c && x.y === r.y)
  if (assign) base.person = assign.person
  else if (!own) {
    const note = cleanNote(r.b)
    const blank = (!note || note === '売上') && rules.blanks.find(x => x.office === office && x.from === r.p
      && x.words.some(w => squash(`${r.i}/${r.cn}`).includes(squash(w))))
    if (blank) base.person = blank.person
  }
  if (own?.person && own.office) {
    const to = { ...base, office: own.office, person: own.person, inner: base.inner || own.office !== office }
    if (own.action === 'move') return [to]
    if (own.action === 'add') return [base, { ...to, inner: true, from: base.person }]
  }
  return [base]
}

/** 警告。画面で 1 行ずつ判断する */
export interface YoshaWarning {
  key: string
  office: number
  row: YoshaRow
  type: 'name' | 'note' | 'lump'
  message: string
  /** 候補 (担当の表示名) */
  guess: string
  decided?: RowRule
}

/** どの行がどの担当に入っているか (`${行の番号}|${担当}`)。全営業所ぶん */
export function placedIds(blocks: readonly { rows: readonly YoshaRow[] }[]): Set<string> {
  return new Set(blocks.flatMap(b => b.rows.map(r => `${r.id}|${r.p}`)))
}

/** `people` = 担当の表示名 → 営業所。`rows` は 1 営業所 1 か月ぶん。`placed` は [`placedIds`] */
export function findWarnings(
  rules: YoshaRules, people: ReadonlyMap<string, number>, office: number, rows: readonly YoshaRow[], placed: ReadonlySet<string>,
): YoshaWarning[] {
  const names = [...people.keys()]
  const closest = (text: string) => names
    .filter(n => fold(text).startsWith(fold(n)))
    .sort((a, b) => b.length - a.length)[0] ?? ''
  const out: YoshaWarning[] = []
  const push = (row: YoshaRow, type: YoshaWarning['type'], message: string, guess = '') => {
    const key = rowKey(office, row.id)
    out.push({ key, office, row, type, message, guess, decided: rules.rows[key] })
  }

  const daily = dailySums(rows)
  for (const r of rows) {
    if (r.k === 1 && (!squash(r.b) || cleanNote(r.b).startsWith('表示のみ'))) continue
    const arrow = arrowOf(r)
    if (arrow) {
      // 「A→B」の行は A の営業所でだけ知らせる (B が読めれば B の営業所にも同じ行がある)
      if (!people.has(arrow.to) && arrow.from === r.p) {
        const guess = closest(arrow.to)
        // 名前の後ろにメモが付いているのか、字が違うのかを分けて伝える
        const memo = guess && fold(arrow.to) !== fold(guess)
        push(r, 'name', !guess
          ? `「→」の後ろの「${arrow.to}」に当たる担当が見つかりません。今は${r.p}にだけ入っています`
          : memo
            ? `「${arrow.from}→${guess}」の後ろにメモが付いているため、${guess}に入っていません`
            : `「${arrow.to}」は字が違うため、${guess}に入っていません`, guess)
      }
    } else {
      const note = cleanNote(r.b)
      const guess = closest(note)
      if (people.has(note)) {
        // 備考が別の営業所の担当で、その担当に入っていない
        if (note !== r.p && !placed.has(`${r.id}|${note}`)) push(r, 'note', `備考は${note}ですが、${note}には入らず、今は${r.p}に入っています`, note)
      } else if (guess && guess !== r.p) push(r, 'note', `${guess}の分のようですが、今は${r.p}に入っています`, guess)
    }
    // 毎日の行 (非請求) の合計に近い大きな行。1 日ぶんのずれは許す
    const g = daily.get(pairKey(r))
    if (r.k !== 2 && g && g.n >= 5 && r.a >= 300_000 && Math.abs(r.a - g.sum) <= Math.max(g.max, r.a * 0.01)
      && !rules.lumps.some(l => l.c === r.c && l.y === r.y && r.a >= l.min)
      && itemRule(rules, r)?.include !== false) {
      push(r, 'lump', `毎日の ${g.n} 件の合計 ${g.sum.toLocaleString('ja-JP')} 円とほぼ同じ額です`)
    }
  }
  return out
}

/** 保存前の検査。形が違えば理由を返す */
export function checkRules(x: unknown): string | null {
  const v = x as Partial<YoshaRules> | null
  const str = (s: unknown, max = 100) => typeof s === 'string' && s.length <= max
  if (!v || typeof v !== 'object') return '設定が空です'
  if (!Array.isArray(v.items) || v.items.length > 2000 || !v.items.every(r => str(r?.c) && str(r.cn) && str(r.i) && squash(r.i) && typeof r.include === 'boolean')) return '品名の設定の形が違います'
  if (!Array.isArray(v.lumps) || v.lumps.length > 200 || !v.lumps.every(r => str(r?.c) && r.c && str(r.cn) && str(r.y) && r.y && str(r.yn) && Number.isFinite(r.min) && r.min > 0)) return '二重計上の設定の形が違います'
  if (!Array.isArray(v.assigns) || v.assigns.length > 200 || !v.assigns.every(r => Number.isInteger(r?.office) && str(r.c) && r.c && str(r.y) && r.y && str(r.person) && r.person)) return '担当の固定の形が違います'
  if (!Array.isArray(v.blanks) || v.blanks.length > 100 || !v.blanks.every(r => Number.isInteger(r?.office) && str(r.from) && r.from && str(r.person) && r.person
    && Array.isArray(r.words) && r.words.length > 0 && r.words.length <= 100 && r.words.every(w => str(w) && squash(w)))) return '備考が空欄の行の設定の形が違います'
  if (!Array.isArray(v.clerks) || v.clerks.length > 100 || !v.clerks.every(c => str(c) && c)) return '事務員の設定の形が違います'
  const rows = Object.entries(v.rows ?? {})
  if (!v.rows || rows.length > 20000 || !rows.every(([k, r]) => /^\d+\|[\d-]+$/.test(k) && ['exclude', 'ok', 'move', 'add'].includes(r?.action)
    && (!['move', 'add'].includes(r.action) || (Number.isInteger(r.office) && str(r.person) && r.person)))) return '行ごとの判断の形が違います'
  return null
}
