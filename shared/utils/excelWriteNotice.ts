import { YOSHA_OFFICES } from './yosha'
import type { DayRow } from './yoshaDayExcel'
import type { JishaPlan } from './jishaExcel'

/** Excel に書き込んだことの知らせ。画面が作り、サーバーが形を確かめて LINE WORKS に送る */
export interface WriteNotice {
  /** 控えの日時。この書き込みの控えがあるときだけ送る */
  stamp: string
  /** 2026-12 */
  month: string
  file: string
  count: number
  overwrite: number
  days: { day: number, /** 課・営業所, 売上 */ own: [string, number][], /** 営業所, 台数, 売上, 差益 */ yosha: [string, number, number, number][] }[]
}

/** 書いた日の売上を日ごとにまとめる。もう Excel に入っていて書き換えなかった分も含む、その日の合計。傭車は営業所で足す */
export function noticeDays(days: readonly number[], yosha: readonly DayRow[], own: JishaPlan['amounts']): WriteNotice['days'] {
  return [...days].sort((a, b) => a - b).map(day => ({
    day,
    own: own.filter(x => x.day === day && x.amount).map(x => [x.name, x.amount] as [string, number]),
    yosha: YOSHA_OFFICES.flatMap((o) => {
      const v = yosha.filter(r => r.day === day && r.office === o.id).map(r => r.v)
      return v.length ? [[o.name, v.reduce((a, x) => a + x[0] + x[1], 0), v.reduce((a, x) => a + x[2], 0), v.reduce((a, x) => a + x[2] - x[4], 0)] as [string, number, number, number]] : []
    }),
  }))
}

export function checkNotice(x: unknown): x is WriteNotice {
  const v = x as WriteNotice | null
  const str = (s: unknown, max: number) => typeof s === 'string' && s.length > 0 && s.length <= max && !/[\r\n]/.test(s)
  const row = (r: unknown, n: number) => Array.isArray(r) && r.length === n && str(r[0], 20) && r.slice(1).every(Number.isSafeInteger)
  return !!v && typeof v === 'object' && /^\d{8}-\d{6}$/.test(String(v.stamp)) && /^20\d\d-(0[1-9]|1[0-2])$/.test(String(v.month)) && str(v.file, 200)
    && Number.isSafeInteger(v.count) && Number.isSafeInteger(v.overwrite) && Array.isArray(v.days) && v.days.length > 0 && v.days.length <= 31
    && v.days.every(d => Number.isInteger(d?.day) && d.day >= 1 && d.day <= 31 && Array.isArray(d.own) && d.own.length <= 30 && d.own.every(r => row(r, 2)) && Array.isArray(d.yosha) && d.yosha.length <= 30 && d.yosha.every(r => row(r, 4)))
}

/** 日数が多いときに長くなりすぎないよう、数字を並べるのはこの日数まで */
const DETAIL_DAYS = 5
const yen = (n: number) => n.toLocaleString('ja-JP')

export function noticeText(n: WriteNotice, by: string): string {
  const m = Number(n.month.slice(5))
  const at = n.stamp.replace(/^\d{4}(\d\d)(\d\d)-(\d\d)(\d\d)\d\d$/, (_, a, b, c, d) => `${Number(a)}/${Number(b)} ${c}:${d}`)
  return [
    '売上日計表 (Excel) に書き込みました',
    `${n.days.map(d => `${m}/${d.day}`).join('・')} 分　${n.count} か所${n.overwrite ? ` (うち上書き ${n.overwrite} か所)` : ''}`,
    `ファイル: ${n.file}`,
    `書いた人: ${by}`,
    `日時: ${at}`,
    ...(n.days.length > DETAIL_DAYS ? [] : n.days.flatMap(d => [
      '',
      `■ ${m}/${d.day} の売上`,
      ...(d.own.length ? ['【自社】', ...d.own.map(([name, a]) => `　${name} ${yen(a)}円`)] : []),
      ...(d.yosha.length ? ['【傭車】台数 売上 (差益)', ...d.yosha.map(([name, c, a, p]) => `　${name} ${c}台 ${yen(a)}円 (${yen(p)})`)] : []),
    ])),
  ].join('\n')
}
