<script setup lang="ts">
/** 共有フォルダの「売上日計表」(月ごとの Excel) の、日ごとの傭車の表に集計を書き込む。ファイルはこのパソコンの中で読み書きし、書き込んだときだけ控えをサーバーに残す */
import holidayJp from '@holiday-jp/holiday_jp'
import type { BackupKind } from '#shared/utils/excelBackup'
import type { WriteNotice } from '#shared/utils/excelWriteNotice'
import type { CarSectionsRes } from '#shared/utils/carSections'
import type { IgnoredSale, JishaRow, JishaSum } from '#shared/utils/jisha'
import type { JishaChange, JishaDays, JishaPlan } from '#shared/utils/jishaExcel'
import type { DayChange, DayPlan, DayRow } from '#shared/utils/yoshaDayExcel'

const { fy } = useYoshaFy()
const { canInstall, install } = usePwaInstall('/pwa/excel.webmanifest', '#15803d')
const today = jstDate(new Date())
const months = monthsBack(today.slice(0, 7), 24)
const month = ref(today.slice(0, 7))
const monthText = (m: string) => `${m.slice(0, 4)}年${Number(m.slice(5))}月`

const supported = ref(true)
const handle = shallowRef<FileHandle | null>(null)
const plan = shallowRef<DayPlan | null>(null)
/** 自社の車の売上 (営業所のシート) も比べて書く */
const own = ref(true)
const ownPlan = shallowRef<JishaPlan | null>(null)
/** 運行課の記録を始めた日と、どの課にも入っていない車 */
const ownInfo = shallowRef<{ since: string | null, unlisted: JishaDays['unlisted'], /** その売上の中身 */ rows: JishaRow[] } | null>(null)
/** 今の Excel と集計の、月の合計の差 */
const gap = shallowRef<ReturnType<typeof diffMonth> | null>(null)
/** 書き込む前の差。書いた後に、どれだけ縮まったかを出す */
const gapBefore = shallowRef<ReturnType<typeof diffMonth> | null>(null)
/** 土日か祝日 */
const holidayName = (date: Date) => holidayJp.between(date, date)[0]?.name ?? ''
const isOff = (date: Date) => date.getDay() === 0 || date.getDay() === 6 || !!holidayName(date)
const dateOf = (day: number) => new Date(Number(month.value.slice(0, 4)), Number(month.value.slice(5)) - 1, day)
const lastDay = computed(() => new Date(Number(month.value.slice(0, 4)), Number(month.value.slice(5)), 0).getDate())
/** その日と、続く休み (土日・祝日) の終わりまで。次の月の分は別のファイルなので、月の終わりで止める */
function withHolidays(day: number): number[] {
  const out = [day]
  for (let d = day + 1; d <= lastDay.value && isOff(dateOf(d)); d++) out.push(d)
  return out
}
/** 今月なら、今日と続く休みに印を付けておく。ほかの月は選んでもらう */
const firstDates = () => (month.value === today.slice(0, 7) ? withHolidays(Number(today.slice(8))) : [])
const dates = ref<number[]>(firstDates())
/** まとめて選ぶときは明日からの日を外す。先に手で入れた数字が、一番星にまだ無いので 0 になるため */
const untilToday = (days: number[]) => days.filter(d => `${month.value}-${String(d).padStart(2, '0')}` <= today)
const busy = ref('')
const error = ref('')
const done = ref('')
/** 比べたときの傭車の集計 (通知に使う) */
let dayRowsNow: DayRow[] = []
/** 読んだときのファイル。書く直前に変わっていないか確かめる */
let opened: { bytes: Uint8Array<ArrayBuffer>, modified: number } | null = null

/** Excel の中の日付の月 (分からなければ null) */
const bookMonth = ref<string | null>(null)
const wrongMonth = computed(() => !!plan.value && !!bookMonth.value && bookMonth.value !== month.value)

function reset() { plan.value = null; ownPlan.value = null; ownInfo.value = null; gap.value = null; gapBefore.value = null; opened = null; bookMonth.value = null }
/** 使うファイルは 1 つだけ覚える (月ごとにファイル名が決まっているわけではないため) */
onMounted(async () => {
  supported.value = canPickFile()
  handle.value = await loadHandle('nikkei') ?? null
})
watch(own, () => { if (!busy.value) { reset(); done.value = '' } })
watch(month, () => { reset(); dates.value = firstDates(); error.value = ''; done.value = '' })

async function choose() {
  error.value = ''
  const h = await pickExcel('nikkei').catch(() => null)
  if (!h) return
  reset()
  done.value = ''
  handle.value = h
  await saveHandle('nikkei', h)
  if (dates.value.length) await compare()
}

/** Excel と集計を読んで比べる。集計が古いと手入力を古い数字で消してしまうので、先に一番星から読み直す */
async function compare(refresh = true) {
  const h = handle.value
  if (!h || busy.value || !dates.value.length) return
  const want = month.value
  busy.value = '読み込んでいます...'
  error.value = ''
  reset()
  try {
    if (!await allowFile(h, 'read')) throw new Error('ファイルを読むことが許可されませんでした')
    if (refresh) {
      busy.value = '一番星から最新を読んでいます (30 秒ほど)...'
      const [{ failed }] = await Promise.all([
        $fetch<{ failed: string[] }>(`/api/yosha/history?month=${want}`, { method: 'POST' }),
        own.value && $fetch(`/api/jisha?month=${want}`, { method: 'POST' }),
        // 一覧が読めないときは、前に見た一覧のまま進む (毎朝 7 時にも見ている)
        own.value && $fetch('/api/jisha/sections/sync', { method: 'POST' }).catch(() => null),
      ])
      if (failed.length) throw new Error('一番星から読み直せない営業所があります。時間をおいてもう一度押してください')
      busy.value = 'Excel を読んでいます...'
    }
    const [file, res, zip, cars, sections] = await Promise.all([
      h.getFile(),
      $fetch<{ ready: boolean, rows: DayRow[] }>(`/api/yosha/daily?month=${want}`),
      import('fflate'),
      own.value ? $fetch<{ ready: boolean, rows: JishaSum[] }>(`/api/jisha?month=${want}`) : null,
      own.value ? $fetch<CarSectionsRes>('/api/jisha/sections') : null,
    ])
    if (!res.ready) throw new Error(`${monthText(want)} の集計がまだありません`)
    const bytes = new Uint8Array(await file.arrayBuffer())
    const files = zip.unzipSync(bytes)
    const columns = readDayBook(files)
    if (!columns.length) throw new Error('「本社傭車」などの日ごとの表が見つかりません')
    if (cars && (!cars.ready || !sections?.rows.length)) throw new Error(`${monthText(want)} の自社の売上か、車の運行課の記録がまだありません`)
    if (month.value !== want) return
    if (cars && sections) {
      const { days, unlisted } = jishaDays(want, cars.rows, sections.rows)
      const odd = [...new Set(unlisted.map(u => u.car))].join(',')
      const loose = odd ? await $fetch<{ rows: JishaRow[], ignored: IgnoredSale[] }>(`/api/jisha/rows?month=${want}&cars=${odd}`) : { rows: [], ignored: [] }
      if (month.value !== want) return
      ignored.value = loose.ignored
      ownPlan.value = planJisha(files, days, lastDay.value)
      ownInfo.value = { since: sections.since, unlisted, rows: loose.rows }
    }
    bookMonth.value = readBookMonth(files)
    opened = { bytes, modified: file.lastModified }
    dayRowsNow = res.rows
    plan.value = planDays(columns, res.rows, lastDay.value)
    gap.value = diffMonth(columns, res.rows)
  } catch (e) {
    error.value = (e as Error).name === 'NotFoundError' ? 'ファイルが見つかりません。もう一度選んでください' : `読み込めませんでした: ${(e as Error).message}`
  } finally {
    busy.value = ''
  }
}

// ── 日付 (先に選び、選んだ日だけを比べて書く) ──
const dayText = computed(() => [...dates.value].sort((a, b) => a - b).map(d => `${Number(month.value.slice(5))}/${d}`).join('・'))
const yesterday = jstDate(new Date(Date.now() - 24 * 3600_000))
const byDay = computed(() => Array.from({ length: lastDay.value }, (_, i) => {
  const list = [...plan.value?.changes ?? [], ...ownPlan.value?.changes ?? []].filter(c => c.day === i + 1)
  const date = dateOf(i + 1)
  const holiday = holidayName(date)
  return { day: i + 1, dow: date.getDay(), holiday, red: date.getDay() === 0 || !!holiday, fresh: list.filter(c => !c.overwrite).length, over: list.filter(c => c.overwrite).length }
}))
/** 月曜から始まる週ごとに。月の外は空き */
const weeks = computed(() => {
  const days = byDay.value
  const cells = [...Array((days[0]!.dow + 6) % 7).fill(null), ...days] as (typeof days[number] | null)[]
  while (cells.length % 7) cells.push(null)
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7))
})
const weekDays = (w: (typeof weeks.value)[number]) => w.flatMap(d => (d ? [d.day] : []))
/** その週を今日まで全部。もう全部選んでいれば外す */
function toggleWeek(week: number[]) {
  const days = untilToday(week)
  dates.value = days.every(d => dates.value.includes(d)) ? dates.value.filter(d => !days.includes(d)) : [...new Set([...dates.value, ...days])]
}
const selected = computed<DayChange[]>(() => plan.value?.changes.filter(c => dates.value.includes(c.day)) ?? [])
const ownSelected = computed<JishaChange[]>(() => ownPlan.value?.changes.filter(c => dates.value.includes(c.day)) ?? [])
const count = computed(() => selected.value.length + ownSelected.value.length)
const overwriteCount = computed(() => [...selected.value, ...ownSelected.value].filter(c => c.overwrite).length)
/** 集計に無いのに Excel に数字があるところ (書くと 0 になる) */
const erasedCount = computed(() => selected.value.filter(c => c.overwrite && !c.after.some(Boolean)).length + ownSelected.value.filter(c => c.overwrite && !c.items.some(i => i.after)).length)
/** 運行課の記録を始める前の日。今の一覧で数えるので、その後に移った車は違う課に入る */
const beforeRecord = computed(() => {
  const since = ownInfo.value?.since
  return since ? [...dates.value].sort((a, b) => a - b).filter(d => `${month.value}-${String(d).padStart(2, '0')}` < since) : []
})
const beforeText = computed(() => `${beforeRecord.value.join('・')}日は、車の運行課の記録を始める前 (${ownInfo.value?.since?.replace(/-/g, '/')} より前) です。今の一覧で課に分けているので、その後に課を移った車や新しい車があると、違う数字になります。`)
const ignored = ref<IgnoredSale[]>([])
const unlisted = computed(() => {
  const keys = new Set(ownInfo.value?.unlisted.filter(u => dates.value.includes(u.day)).map(u => `${u.car}|${u.day}`))
  return ownInfo.value?.rows.filter(r => keys.has(`${r.v}|${Number(r.d.slice(8))}`)) ?? []
})
const loose = computed(() => unlisted.value.filter(r => !isIgnored(ignored.value, r)))
const looseIgnored = computed(() => unlisted.value.filter(r => isIgnored(ignored.value, r)))
const showIgnored = ref(false)
const looseShown = computed(() => (showIgnored.value ? unlisted.value : loose.value))
async function setIgnored(r: JishaRow, ignore: boolean) {
  error.value = ''
  try {
    const res = await $fetch<{ ignored: IgnoredSale[] }>('/api/jisha/ignored', { method: 'POST', body: { id: r.id, amount: r.a + r.j, ignore } })
    ignored.value = res.ignored
    if (!looseIgnored.value.length) showIgnored.value = false
  } catch {
    error.value = '保存できませんでした。時間をおいてもう一度押してください'
  }
}
/** 一番星の番号「20261218-40」を「12/18 の 40 番」に */
const rowNo = (id: string) => `${Number(id.slice(4, 6))}/${Number(id.slice(6, 8))} の ${id.slice(9)} 番`
/** 車が走っていない請求 (書類の代金など) は車番が無いのが正しい */
const looseAdvice = (r: JishaRow) => r.v !== '000000' ? '課の一覧に無い車です。走った車なら、社内の売上表の一覧か「車の運行課」に足してください' : r.k === 1 ? '請求だけの行です。車が走っていない代金なら、このままで大丈夫です' : '走った車があるなら、一番星で車番を入れてください'
const selectFresh = () => { dates.value = byDay.value.filter(d => d.fresh && !d.over).map(d => d.day) }
const selectAll = () => { dates.value = untilToday(byDay.value.filter(d => d.fresh || d.over).map(d => d.day)) }

const stampedName = (name: string, what: string) => name.replace(/\.xlsx$/i, ` (${what} ${new Date().toLocaleString('sv-SE').replace(/\D/g, '').slice(0, 14)}).xlsx`)

/** 元のファイルには書かず、書き込んだらこうなる、という Excel をダウンロードする */
async function downloadWritten() {
  const base = opened
  if (!handle.value || !base || !count.value || busy.value) return
  const { name } = handle.value
  error.value = ''
  done.value = ''
  busy.value = 'Excel を作っています...'
  try {
    const zip = await import('fflate')
    const file = stampedName(name, '書き込み後')
    download(zip.zipSync(applyDays(zip.unzipSync(base.bytes), selected.value, ownSelected.value)), file)
    done.value = `「${file}」をダウンロードしました。元の ${name} は変わっていません。`
  } catch (e) {
    error.value = `Excel を作れませんでした: ${(e as Error).message}`
  } finally {
    busy.value = ''
  }
}

/** 控えをサーバーに残す。受け取った中身が手元と同じかをハッシュで確かめ、日時を返す */
async function backup(kind: BackupKind, name: string, bytes: Uint8Array<ArrayBuffer>, stamp?: string): Promise<string> {
  const res = await $fetch<{ stamp: string, hash: string }>('/api/excel-backup', { method: 'POST', query: { kind, name, stamp }, body: new Blob([bytes]) })
  if (res.hash !== await sha256Hex(bytes.slice().buffer)) throw new Error('hash')
  return res.stamp
}
const backups = ref(0)

async function write() {
  const h = handle.value
  const base = opened
  if (!h || !base || !count.value || busy.value) return
  error.value = ''
  done.value = ''
  // 書く許可は、押した直後 (下の確認より前) に求める
  if (!await allowFile(h, 'readwrite').catch(() => false)) {
    error.value = 'ファイルの書き込みが許可されませんでした。もう一度押して、ブラウザの確認で許可してください'
    return
  }
  const list = selected.value
  const ownList = ownSelected.value
  const total = count.value
  const overwrite = overwriteCount.value
  const notice = (stamp: string): WriteNotice => ({ stamp, month: month.value, file: h.name, count: total, overwrite, days: noticeDays([...new Set([...list, ...ownList].map(c => c.day))], dayRowsNow, ownPlan.value?.amounts ?? []) })
  const days = [...new Set([...list, ...ownList].map(c => c.day))].sort((a, b) => a - b).join('・')
  const warn = overwriteCount.value ? `\n\n【注意】すでに数字が入っている ${overwriteCount.value} か所を上書きします。${erasedCount.value ? `そのうち ${erasedCount.value} か所は、集計に無いので 0 になります。` : ''}` : ''
  const other = wrongMonth.value ? `【月が違います】この Excel の中の日付は ${monthText(bookMonth.value!)} です。${monthText(month.value)} の数字を書き込もうとしています。\n\n` : ''
  if (!window.confirm(`${other}${h.name}\n${monthText(month.value)} ${days}日の ${total} か所に書き込みます。${warn}${ownList.length && beforeRecord.value.length ? `\n\n【注意】${beforeText.value}` : ''}\n\n書く前のファイルは、控えとしてダウンロードに残します。書く前と書いた後のファイルは、サーバーにも 1 か月残します。よろしいですか?`)) return
  busy.value = '書き込んでいます...'
  try {
    const now = await h.getFile()
    if (now.lastModified !== base.modified || now.size !== base.bytes.length) {
      reset()
      throw new Error('読んだ後に、ほかの人がファイルを変えています。もう一度「Excel と比べる」を押してください')
    }
    const zip = await import('fflate')
    const next = zip.zipSync(applyDays(zip.unzipSync(base.bytes), list, ownList))
    download(base.bytes, stampedName(h.name, '控え'))
    const stamp = await backup('before', h.name, base.bytes).catch(() => { throw new Error('書く前の控えをサーバーに残せなかったので、書き込みをやめました (元のファイルは変わっていません)。時間をおいてもう一度押してください') })
    const w = await h.createWritable()
    try {
      await w.write(next)
      await w.close()
    } catch (e) {
      await w.abort().catch(() => {})
      throw e
    }
    // 書いたものを読み直して、同じであることを確かめる
    const after = new Uint8Array(await (await h.getFile()).arrayBuffer())
    if (after.length !== next.length || after.some((b, i) => b !== next[i])) throw new Error('書き込んだ後のファイルが違っています。控えから戻してください')
    done.value = `${days}日の ${total} か所を書き込みました。Excel で開くと合計が計算し直されるので、一度開いて保存してください。`
    const kept = await backup('after', h.name, after, stamp).then(() => true, () => false)
    if (!kept) done.value += ' (書いた後の控えだけ、サーバーに残せませんでした。書き込みは終わっています)'
    backups.value++
    const told = await $fetch<{ failed: string[] }>('/api/excel-backup/notify', { method: 'POST', body: notice(stamp) }).then(r => !r.failed.length, () => false)
    if (!told) done.value += ' (LINE WORKS の通知は送れませんでした。書き込みは終わっています)'
    busy.value = ''
    const was = gap.value
    await compare(false)
    gapBefore.value = was
  } catch (e) {
    const { name, message } = e as Error
    error.value = ['NoModificationAllowedError', 'InvalidStateError', 'NotReadableError'].includes(name)
      ? 'ファイルに書き込めません。だれかが Excel で開いていないか確かめて、閉じてからもう一度押してください (元のファイルは変わっていません)'
      : `書き込めませんでした: ${message}`
  } finally {
    busy.value = ''
  }
}
const skipped = computed(() => [...plan.value?.skipped ?? [], ...ownPlan.value?.skipped ?? []])
const officeName = (id: number) => YOSHA_OFFICES.find(o => o.id === id)?.name ?? ''
const signed = (n: number) => `${n > 0 ? '+' : ''}${n.toLocaleString('ja-JP')}`
/** 違う日をカレンダーで選ぶ */
const pickDays = (days: number[]) => { dates.value = untilToday(days); calendarEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }
const calendarEl = ref<HTMLElement | null>(null)
const yen = (n: number) => n.toLocaleString('ja-JP')
</script>

<template>
  <div class="min-h-screen bg-gray-100">
    <AppHeader title="売上日計表 (Excel) に書き込む" />
    <main class="max-w-7xl mx-auto px-4 py-6 space-y-4 text-sm">
      <div class="bg-white rounded-lg shadow p-4 flex flex-wrap items-center gap-3">
        <NuxtLink :to="{ path: '/yosha', query: { fy } }" class="border rounded px-3 py-1 hover:bg-gray-100">← 傭車の表に戻る</NuxtLink>
        <NuxtLink :to="{ path: '/yosha/sections', query: { fy } }" class="border rounded px-3 py-1 hover:bg-gray-100">車の運行課</NuxtLink>
        <button v-if="canInstall" class="ml-auto bg-green-700 text-white rounded px-3 py-1 hover:bg-green-800" @click="install">アプリとして入れる</button>
      </div>
      <p v-if="!supported" class="bg-amber-50 border border-amber-400 text-amber-900 rounded p-3">このブラウザでは共有フォルダのファイルに書き込めません。パソコンの Chrome か Edge で開いてください。</p>

      <section ref="calendarEl" class="bg-white rounded-lg shadow p-4">
        <div class="flex flex-wrap items-center gap-3 mb-3">
          <h2 class="font-semibold">1. 取り込む日を選ぶ <span class="font-normal text-gray-500">(いくつでも)</span></h2>
          <select v-model="month" :disabled="!!busy" aria-label="月" class="border rounded px-2 py-1">
            <option v-for="m in months" :key="m" :value="m">{{ monthText(m) }}</option>
          </select>
          <button v-if="today.startsWith(month)" class="text-blue-700 hover:underline" :disabled="!!busy" @click="dates = firstDates()">きょう</button>
          <button v-if="yesterday.startsWith(month)" class="text-blue-700 hover:underline" :disabled="!!busy" @click="dates = withHolidays(Number(yesterday.slice(8)))">きのう</button>
          <template v-if="plan">
            <button class="text-blue-700 hover:underline" @click="selectFresh">まだ数字のない日だけ</button>
            <button class="text-blue-700 hover:underline" @click="selectAll">違う日を全部</button>
          </template>
          <button v-if="dates.length" class="text-blue-700 hover:underline" :disabled="!!busy" @click="dates = []">選び直す</button>
        </div>
        <div class="overflow-x-auto">
          <table class="border-separate border-spacing-1 text-center">
            <thead><tr><th /><th v-for="(w, i) in ['月', '火', '水', '木', '金', '土', '日']" :key="w" class="font-normal" :class="i === 5 ? 'text-blue-700' : i === 6 ? 'text-red-700' : 'text-gray-600'">{{ w }}</th></tr></thead>
            <tbody>
              <tr v-for="w in weeks" :key="weekDays(w)[0]">
                <td><button class="border rounded px-2 py-1 text-blue-700 whitespace-nowrap hover:bg-gray-100 disabled:opacity-40" :disabled="!!busy || !untilToday(weekDays(w)).length" :aria-label="`${month.slice(5)}/${weekDays(w)[0]} の週を今日まで選ぶ`" @click="toggleWeek(weekDays(w))">この週</button></td>
                <td v-for="(d, i) in w" :key="i" class="align-top">
                  <label v-if="d" class="block border rounded px-2 py-1 w-28 text-left cursor-pointer hover:bg-gray-50" :class="dates.includes(d.day) ? 'bg-blue-50 border-blue-500' : (d.red || d.dow === 6) && 'bg-gray-50'">
                    <input v-model="dates" type="checkbox" :value="d.day" :disabled="!!busy">
                    <span class="ml-1" :class="[d.red ? 'text-red-700' : d.dow === 6 && 'text-blue-700', `${month}-${String(d.day).padStart(2, '0')}` === today && 'font-bold underline']">{{ Number(month.slice(5)) }}/{{ d.day }}</span>
                    <span v-if="d.holiday" class="block text-xs text-red-700 truncate" :title="d.holiday">{{ d.holiday }}</span>
                    <span v-if="plan" class="block text-xs" :class="d.over ? 'text-red-700' : 'text-gray-600'">{{ d.over ? `上書き ${d.over}` : '' }}{{ d.over && d.fresh ? '・' : '' }}{{ d.fresh ? `新しく ${d.fresh}` : '' }}{{ !d.over && !d.fresh ? '同じ' : '' }}</span>
                  </label>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="mt-2 text-gray-500">今日と、続く土日・祝日に、はじめから印を付けています。「この週」「違う日を全部」「違う日」では、明日からの日は選びません。要る日は 1 日ずつ押してください。</p>
      </section>

      <section v-if="supported" class="bg-white rounded-lg shadow p-4">
        <div class="flex flex-wrap items-center gap-3">
          <h2 class="font-semibold">2. {{ monthText(month) }}の数字を入れる Excel</h2>
          <span v-if="handle" class="text-gray-700">{{ handle.name }}</span>
          <button class="border rounded px-3 py-1 hover:bg-gray-100 disabled:opacity-40" :disabled="!!busy" @click="choose">{{ handle ? '別のファイルを選ぶ' : 'Excel を選ぶ' }}</button>
          <button v-if="handle" class="bg-blue-600 text-white rounded px-3 py-1 disabled:opacity-40" :disabled="!!busy || !dates.length" @click="compare()">{{ dates.length ? `3. 選んだ ${dates.length} 日分を Excel と比べる` : '先に日を選んでください' }}</button>
          <label class="whitespace-nowrap"><input v-model="own" type="checkbox" :disabled="!!busy"> 自社の車の売上も比べて書く</label>
          <span v-if="busy" class="text-gray-500">{{ busy }}</span>
        </div>
        <p class="mt-2 text-gray-500">傭車の数字は、社内の傭車管理簿の画面と同じです (「売上の条件」は効きません)。自社の車の売上は、「本社」「佐賀」などのシートの、売上・日計・営業所間・バルク車・家畜車です。金額は売上表の合計と同じ 運賃＋実費です。</p>
        <p class="text-gray-500">比べるだけでは書き込みません。ファイルの場所は、このパソコンのブラウザが覚えます。書き込んだときだけ、書く前と書いた後の Excel をサーバーに控えとして残します (1 か月で消えます)。</p>
      </section>
      <p v-if="error" class="bg-red-50 text-red-700 rounded p-3">{{ error }}</p>
      <p v-if="done" class="bg-green-50 text-green-800 rounded p-3">{{ done }}</p>

      <template v-if="plan">
        <details v-if="skipped.length" open class="bg-amber-50 rounded p-3 text-amber-900">
          <summary class="cursor-pointer">この月で書けないもの {{ skipped.length }} 件</summary>
          <ul class="list-disc pl-5"><li v-for="s in skipped" :key="s">{{ s }}</li></ul>
        </details>
        <div v-if="ownPlan && beforeRecord.length" class="bg-amber-50 border border-amber-400 text-amber-900 rounded p-3">
          <strong>自社の売上の注意: </strong>{{ beforeText }}
          <NuxtLink :to="{ path: '/yosha/sections', query: { fy } }" class="underline">車の運行課を確かめる・直す</NuxtLink>
        </div>
        <div v-if="unlisted.length" :class="loose.length ? 'bg-amber-50 border border-amber-400 text-amber-900 rounded p-3' : 'text-gray-600'">
          <p v-if="loose.length"><strong>どの課にも入らない売上が {{ loose.length }} 件あります。</strong>この分は Excel に入りません (社内の売上表の合計にも入っていません)。そのままでよいものは「警告から外す」を押すと、次から出ません。</p>
          <p v-if="looseIgnored.length">警告から外した売上が {{ looseIgnored.length }} 件あります。<button class="underline" @click="showIgnored = !showIgnored">{{ showIgnored ? '隠す' : '見る' }}</button></p>
          <div v-if="looseShown.length" class="overflow-x-auto mt-2">
            <table class="w-full bg-white text-gray-900">
              <thead class="bg-gray-100 text-left whitespace-nowrap"><tr><th v-for="t in ['日', '車番', '金額', '得意先', '品名', '区間', '乗務員', '受けた → 走った', '備考', '入力した人', '一番星の番号', 'どうするか', '']" :key="t" class="px-2 py-1" :class="t === '金額' && 'text-right'">{{ t }}</th></tr></thead>
              <tbody>
                <tr v-for="r in looseShown" :key="r.id" class="border-t align-top" :class="isIgnored(ignored, r) && 'text-gray-500'">
                  <td class="px-2 py-1">{{ Number(r.d.slice(8)) }}</td>
                  <td class="px-2 py-1 whitespace-nowrap">{{ r.v === '000000' ? 'なし' : carNo(r.v) }}</td>
                  <td class="px-2 py-1 text-right tabular-nums">{{ yen(r.a + r.j) }}</td>
                  <td class="px-2 py-1">{{ r.cn }}</td>
                  <td class="px-2 py-1">{{ r.i }}</td>
                  <td class="px-2 py-1">{{ r.f || r.g ? `${r.f} → ${r.g}` : '' }}</td>
                  <td class="px-2 py-1">{{ r.p }}</td>
                  <td class="px-2 py-1 whitespace-nowrap">{{ bumonName(r.t) }} → {{ bumonName(r.w) }}</td>
                  <td class="px-2 py-1">{{ r.b }}</td>
                  <td class="px-2 py-1">{{ r.u }}</td>
                  <td class="px-2 py-1 whitespace-nowrap">{{ rowNo(r.id) }}</td>
                  <td class="px-2 py-1 min-w-48">{{ looseAdvice(r) }}</td>
                  <td class="px-2 py-1 whitespace-nowrap"><button class="border rounded px-2 py-0.5 text-gray-900 hover:bg-gray-100" @click="setIgnored(r, !isIgnored(ignored, r))">{{ isIgnored(ignored, r) ? '警告に戻す' : '警告から外す' }}</button></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <p v-if="!count && !done" class="bg-white rounded-lg shadow p-4 text-gray-600">{{ dates.length ? `${dayText} は、Excel と集計が同じです。` : '日を選んでください。' }}</p>
        <section v-if="count" class="bg-white rounded-lg shadow p-4">
          <h2 class="font-semibold mb-3">4. {{ dayText }} を書き込む</h2>
          <p v-if="wrongMonth" class="bg-red-600 text-white rounded p-3 mb-3 font-semibold">月が違います: この Excel の中の日付は {{ monthText(bookMonth!) }} です。{{ monthText(month) }} のファイルか確かめてください。</p>
          <p v-if="overwriteCount" class="bg-red-50 border border-red-300 text-red-800 rounded p-3 mb-3">
            <strong>すでに数字が入っている {{ overwriteCount }} か所を上書きします。</strong>赤い行を確かめてください。
            <template v-if="erasedCount">そのうち {{ erasedCount }} か所は、集計に無いので 0 になります。</template>
          </p>
          <div class="flex flex-wrap items-center gap-3 mb-3">
            <button class="bg-blue-600 text-white rounded px-4 py-2 disabled:opacity-40" :disabled="!!busy" @click="write">この {{ count }} か所を Excel に書き込む</button>
            <button class="border border-blue-600 text-blue-700 rounded px-4 py-2 hover:bg-blue-50 disabled:opacity-40" :disabled="!!busy" @click="downloadWritten">書き込まずに、書いた後の Excel をダウンロード</button>
            <span class="text-gray-500">ダウンロードでは、元のファイルは変わりません。先に中身を確かめたいときに使います。</span>
          </div>
          <div v-if="ownSelected.length" class="overflow-x-auto mb-4">
            <h3 class="font-semibold mb-1">自社の車の売上</h3>
            <table class="w-full">
              <thead class="bg-gray-100 text-left"><tr><th class="px-2 py-1">日</th><th class="px-2 py-1">シート</th><th class="px-2 py-1">課・営業所</th><th class="px-2 py-1">書く数字</th></tr></thead>
              <tbody>
                <tr v-for="c in ownSelected" :key="`${c.name}${c.day}`" class="border-t" :class="c.overwrite && 'bg-red-50'">
                  <td class="px-2 py-1">{{ c.day }}</td><td class="px-2 py-1">{{ c.sheet }}</td><td class="px-2 py-1">{{ c.name }}</td>
                  <td class="px-2 py-1 tabular-nums">
                    <span v-for="i in c.items.filter(x => x.after !== x.before)" :key="i.ref" class="inline-block mr-5 whitespace-nowrap">{{ i.name }} <span v-if="c.overwrite" class="text-gray-500">{{ yen(i.before) }} → </span><strong>{{ yen(i.after) }}</strong></span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-if="selected.length" class="overflow-x-auto">
            <h3 v-if="ownSelected.length" class="font-semibold mb-1">傭車</h3>
            <table class="w-full">
              <thead class="bg-gray-100 text-left"><tr><th class="px-2 py-1">日</th><th class="px-2 py-1">シート</th><th class="px-2 py-1">担当</th><th v-for="i in DAY_ITEMS" :key="i" class="px-2 py-1 text-right">{{ i }}</th></tr></thead>
              <tbody>
                <tr v-for="c in selected" :key="`${c.column.sheet}${c.column.col}${c.day}`" class="border-t" :class="c.overwrite && 'bg-red-50'">
                  <td class="px-2 py-1">{{ c.day }}</td><td class="px-2 py-1">{{ c.column.sheet }}</td><td class="px-2 py-1">{{ c.column.header }}</td>
                  <td v-for="(v, k) in c.after" :key="k" class="px-2 py-1 text-right tabular-nums whitespace-nowrap">
                    <template v-if="v !== c.before[k]"><span v-if="c.overwrite" class="text-gray-500">{{ yen(c.before[k]!) }} → </span><strong>{{ yen(v) }}</strong></template>
                    <span v-else class="text-gray-400">{{ yen(v) }}</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section v-if="ownPlan" class="bg-white rounded-lg shadow p-4">
          <h2 class="font-semibold mb-1">自社の売上の、今の Excel と集計の差 ({{ monthText(month) }}の合計)</h2>
          <p class="text-gray-500 mb-3">Excel は入力したときの売上表の合計なので、後から一番星に入った分や直した分だけ違います。</p>
          <div class="overflow-x-auto">
            <table class="w-full max-w-2xl">
              <thead class="bg-gray-100 text-left"><tr><th class="px-2 py-1">課・営業所</th><th class="px-2 py-1 text-right">Excel</th><th class="px-2 py-1 text-right">集計</th><th class="px-2 py-1 text-right">差</th></tr></thead>
              <tbody>
                <tr v-for="t in ownPlan.totals" :key="t.name" class="border-t tabular-nums">
                  <td class="px-2 py-1">{{ t.name }}</td><td class="px-2 py-1 text-right">{{ yen(t.excel) }}</td><td class="px-2 py-1 text-right">{{ yen(t.ours) }}</td>
                  <td class="px-2 py-1 text-right font-semibold" :class="t.excel !== t.ours && 'text-red-700'">{{ signed(t.excel - t.ours) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        <section v-if="gap" class="bg-white rounded-lg shadow p-4">
          <h2 class="font-semibold mb-1">{{ ownPlan ? '傭車の、' : '' }}今の Excel と集計の差 ({{ monthText(month) }}の合計)</h2>
          <p class="text-gray-600 mb-3">
            売上の合計: Excel {{ yen(gap.excel[1]) }}円 / 集計 {{ yen(gap.ours[1]) }}円 / 差 <strong :class="gap.excel[1] !== gap.ours[1] && 'text-red-700'">{{ signed(gap.excel[1] - gap.ours[1]) }}円</strong>
            <span v-if="gapBefore" class="ml-2 text-green-800">(書き込む前の差は {{ signed(gapBefore.excel[1] - gapBefore.ours[1]) }}円)</span>
          </p>
          <p v-if="!gap.people.length" class="text-green-800">全部の日が、集計と同じです。</p>
          <div v-else class="overflow-x-auto">
            <table class="w-full">
              <thead class="bg-gray-100 text-left whitespace-nowrap"><tr><th class="px-2 py-1">担当</th><th class="px-2 py-1 text-right">台数 Excel / 集計</th><th class="px-2 py-1 text-right">売上 Excel</th><th class="px-2 py-1 text-right">売上 集計</th><th class="px-2 py-1 text-right">売上の差</th><th class="px-2 py-1 text-right">差益の差</th><th class="px-2 py-1">違う日 (押すと選びます)</th></tr></thead>
              <tbody>
                <tr v-for="g in gap.people" :key="`${g.office}${g.person}`" class="border-t">
                  <td class="px-2 py-1 whitespace-nowrap">{{ officeName(g.office) }} {{ g.person }}</td>
                  <td class="px-2 py-1 text-right tabular-nums">{{ yen(g.excel[0]) }} / {{ yen(g.ours[0]) }}</td>
                  <td class="px-2 py-1 text-right tabular-nums">{{ yen(g.excel[1]) }}</td>
                  <td class="px-2 py-1 text-right tabular-nums">{{ yen(g.ours[1]) }}</td>
                  <td class="px-2 py-1 text-right tabular-nums font-semibold" :class="g.excel[1] !== g.ours[1] && 'text-red-700'">{{ signed(g.excel[1] - g.ours[1]) }}</td>
                  <td class="px-2 py-1 text-right tabular-nums">{{ signed(g.excel[2] - g.ours[2]) }}</td>
                  <td class="px-2 py-1"><button class="text-blue-700 hover:underline text-left" :disabled="!!busy" @click="pickDays(g.days)">{{ g.days.join('・') }}日</button></td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>

      <ExcelBackupList :refresh="backups" />
      <YoshaExcelGuide />
    </main>
  </div>
</template>
