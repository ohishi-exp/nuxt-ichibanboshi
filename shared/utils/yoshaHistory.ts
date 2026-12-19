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

/** 前の版からの変わり方。`diff` は [件数, 金額 (円)] の増減で、最初の記録なら null */
export interface MonthChange { month: string, diff: [number, number] | null }

/** 毎朝の実行の記録 */
export interface HistoryRun {
  at: string
  /** どの日のデータとして残したか (実行した日の前の日) */
  date: string
  months: string[]
  failed: string[]
  changed: MonthChange[]
  /** 通知を送れなかった宛先 */
  notifyFailed: string[]
}

/** 毎朝の通知の宛先 (LINE WORKS) */
export interface NotifyTarget { kind: 'recipient' | 'channel', id: string, name: string }

const signedText = (n: number) => `${n > 0 ? '+' : n === 0 ? '±' : ''}${n.toLocaleString('ja-JP')}`
export interface NotifyNumbers { office: string, people: { name: string, v: [number, number, number] }[] }

const won = (n: number) => Math.round(n / 1000).toLocaleString('ja-JP')
const line = (name: string, v: readonly number[]) => `${name} ${v[0]!.toLocaleString('ja-JP')}台 ${won(v[1]!)} (${won(v[2]!)})`
const add = (list: readonly (readonly number[])[]) => list.reduce<number[]>((a, v) => a.map((x, i) => x + v[i]!), [0, 0, 0])

/** 営業所ごとの数字。`people` なら担当も並べる */
function block(title: string, offices: readonly NotifyNumbers[], people: boolean): string[] {
  const used = offices.map(o => ({ ...o, people: o.people.filter(p => p.v.some(Boolean)) })).filter(o => o.people.length)
  if (!used.length) return ['', `■ ${title}`, '売上はありません']
  const total = (o: NotifyNumbers) => add(o.people.map(p => p.v))
  return ['', `■ ${title}`, ...used.flatMap(o => [
    line(people ? `【${o.office}】` : o.office, total(o)),
    ...(people && o.people.length > 1 ? o.people.map(p => `　${line(p.name, p.v)}`) : []),
    ...(people && o.people.length === 1 ? [`　${o.people[0]!.name}`] : []),
  ]), line('合計', add(used.map(total)))]
}

/** 通知の文。画面を開かなくても分かるように、前の日の分とその月の累計の数字をそのまま書く */
export function runText(run: Pick<HistoryRun, 'date' | 'failed' | 'changed'>, day: readonly NotifyNumbers[], month: readonly NotifyNumbers[], officeName: (id: number) => string): string {
  const [, m, d] = run.date.split('-').map(Number)
  // その日の売上が増えるのは当たり前なので、前の月の直しだけを知らせる
  const late = run.changed.filter(c => c.diff && c.month !== run.date.slice(0, 7))
  return [
    `傭車 ${m}/${d} 分　台数 金額(差益) 千円`,
    ...(run.failed.length
      ? [`★ 読み込めなかったもの ${run.failed.length} 件 (前の数字のままです)`, ...run.failed.slice(0, 10).map((f) => {
          const [month, office] = f.split('/')
          return `・${Number(month!.slice(5))}月 ${Number(office) ? officeName(Number(office)) : office}`
        })]
      : []),
    ...block(`${m}/${d} の売上`, day, false),
    ...block(`${m}月の累計`, month, true),
    ...(late.length ? ['', '■ 前の月の直し (一番星のまま)', ...late.map(c => `${Number(c.month.slice(5))}月 ${signedText(c.diff![0])}件 ${signedText(c.diff![1])}円`)] : []),
  ].join('\n')
}

export const sameFiles = (a: Record<string, string>, b: Record<string, string>) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v)

/** 版を足す (新しい順)。前の版と同じなら null、同じ日なら置き換える */
export function addVersion(versions: readonly HistoryVersion[], v: HistoryVersion): HistoryVersion[] | null {
  const last = versions[0]
  if (last && sameFiles(last.files, v.files)) return null
  // 昼に手で更新した後の朝の実行は「前の日」なので、いちばん新しい版より古い日付にしない
  const date = last && last.date > v.date ? last.date : v.date
  return [{ ...v, date }, ...(last?.date === date ? versions.slice(1) : versions)]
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
