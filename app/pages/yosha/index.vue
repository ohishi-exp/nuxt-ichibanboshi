<script setup lang="ts">
/**
 * 傭車 台数・売上 (担当 × 月)。社内で使っている Excel と同じ並びの表を集計から出し、
 * その Excel を取り込んで差異を見る。
 *
 * Excel はブラウザの中だけで読む (サーバーに送らない)。読んだ数字は localStorage に置き、次に開いたときも比べられる。
 */
import type { ExcelYear, OfficeMonthlyRow, Triple } from '#shared/utils/yosha'
import type { Placed } from '#shared/utils/yoshaRules'
import type { PrintVersion } from '#shared/utils/yoshaPrint'

interface Res {
  fy: number
  months: string[]
  /** 明細がまだ無い月 (再計算が要る) */
  missing: string[]
  rows: OfficeMonthlyRow[]
  /** 売上から外した分: 倉庫料・手数料 / 二重計上 */
  fees: OfficeMonthlyRow[]
  dups: OfficeMonthlyRow[]
  warnings: number
}

const EXCEL_KEY = 'ichibanboshi:yosha:excel'
const ITEMS = ['台数', '金額', '差益'] as const

const { fy, fyOptions } = useYoshaFy()
/** 0 = 全部、BRANCHES = 本社以外 */
const office = ref(0)
const HONSHA = 1
const BRANCHES = -1
const view = ref<'ours' | 'excel' | 'diff'>('ours')
const onlyLarge = ref(false)
/** 支払 0 円の行を数えない / 実費を除く */
const noZero = ref(false)
const noJippi = ref(false)

const data = ref<Res | null>(null)
const loading = ref(false)
const error = ref('')

// ── 印刷した時のデータ (版) ──
const versions = ref<PrintVersion[]>([])
/** 見ている版の hash。空なら今のデータ */
const ver = ref('')
/** 紙に刷る版。印刷のために残した表を出している間だけ入る */
const stamp = ref<{ at: string, hash: string } | null>(null)
/** 選べる版。同じ日の途中で中身が変わった分も、その日の下に出す */
const versionOptions = computed(() => versions.value.flatMap(v => [
  { hash: v.hash, at: v.at, label: `${dateTime(v.at)} 印刷 (${shortHash(v.hash)})` },
  ...(v.older ?? []).map(o => ({ hash: o.hash, at: o.at, label: `　同じ日の前の中身 ${dateTime(o.at)} (${shortHash(o.hash)})` })),
]))
/** 同じ中身の版が別の日にもあるので、選択は hash と時刻で見分ける */
const verKey = ref('')
const seeing = computed(() => versionOptions.value.find(v => `${v.hash}|${v.at}` === verKey.value) ?? null)
const dateTime = (at: string) => new Date(at).toLocaleString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
async function loadVersions() {
  const want = fy.value
  const list = await $fetch<PrintVersion[]>(`/api/yosha/prints?fy=${want}`).catch(() => [])
  if (fy.value === want) versions.value = list
}
watch(verKey, (k) => { ver.value = k.split('|')[0]! })
// 版は年度ごとなので、年度を変えたら今のデータに戻す
watch(fy, () => { verKey.value = ''; ver.value = ''; versions.value = []; loadVersions() }, { flush: 'sync' })

const tableQuery = () => `fy=${fy.value}&zero=${noZero.value ? 1 : 0}&jippi=${noJippi.value ? 1 : 0}${ver.value ? `&ver=${ver.value}` : ''}`

let latest = ''
async function load() {
  loading.value = true
  error.value = ''
  const url = `/api/yosha/table?${tableQuery()}`
  latest = url
  stamp.value = null
  try {
    const res = await $fetch<Res>(url)
    if (latest === url) data.value = res
  } catch (e: unknown) {
    const err = e as { statusCode?: number, message?: string }
    if (latest === url) {
      data.value = null
      error.value = `集計を読み込めませんでした (${err.statusCode ?? ''} ${err.message ?? ''})`
    }
  } finally {
    if (latest === url) loading.value = false
  }
}
watch([fy, noZero, noJippi, ver], () => { picked.value = null; load() })

// ── Excel ──
const excel = ref<{ name: string, years: ExcelYear[] } | null>(null)
const excelError = ref('')
const excelYear = computed(() => excel.value?.years.find(y => y.fy === fy.value) ?? null)
/** Excel に 1 人でも数字がある月 (比べるのはこの月だけ) */
const excelMonths = computed(() => new Set(Object.keys(excelYear.value?.cells ?? {}).map(k => k.split('|')[2])))

async function importExcel(file: File) {
  excelError.value = ''
  try {
    if (!/\.xlsx$/i.test(file.name)) throw new Error(`「${file.name}」は .xlsx ではありません`)
    const { readSheet } = await import('read-excel-file/browser')
    const years = parseYoshaSheet(await readSheet(file))
    if (!years.length) throw new Error('「2026年度」のような年度の見出しが見つかりません')
    excel.value = { name: file.name, years }
    try {
      localStorage.setItem(EXCEL_KEY, JSON.stringify(excel.value))
    } catch { /* 保存できなくても、開いている間は比べられる */ }
    view.value = 'diff'
  } catch (e) {
    excelError.value = `Excel を読めませんでした: ${e instanceof Error ? e.message : String(e)}`
  }
}

async function onFile(ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) await importExcel(file)
  input.value = ''
}

// ページのどこに落としても取り込む。子要素をまたぐたびに enter / leave が来るので数で見る
const dragDepth = ref(0)
const hasFile = (ev: DragEvent) => !!ev.dataTransfer?.types.includes('Files')
function onDragEnter(ev: DragEvent) { if (hasFile(ev)) dragDepth.value++ }
function onDragLeave(ev: DragEvent) { if (hasFile(ev)) dragDepth.value = Math.max(0, dragDepth.value - 1) }
/** ここで止めないと、ブラウザがファイルを開いてしまう */
function onDragOver(ev: DragEvent) {
  if (!hasFile(ev)) return
  ev.preventDefault()
  ev.dataTransfer!.dropEffect = 'copy'
}
async function onDrop(ev: DragEvent) {
  if (!hasFile(ev)) return
  ev.preventDefault()
  dragDepth.value = 0
  const file = ev.dataTransfer?.files[0]
  if (file) await importExcel(file)
}

function clearExcel() {
  excel.value = null
  localStorage.removeItem(EXCEL_KEY)
  view.value = 'ours'
  onlyLarge.value = false
}

onMounted(() => {
  try {
    const saved = localStorage.getItem(EXCEL_KEY)
    if (saved) excel.value = JSON.parse(saved)
  } catch { localStorage.removeItem(EXCEL_KEY) }
  load()
  loadVersions()
})
// 取り込んだ Excel に無い年度を選んだら、集計だけの表示に戻す
watch(excelYear, (y) => { if (!y) { view.value = 'ours'; onlyLarge.value = false } })

// ── 表 ──
interface Cell { ours: Triple, oursInner: [number, number], ex: Triple, exInner: [number, number], hasExcel: boolean }
interface Line { key: string, name: string, kind: 'person' | 'office' | 'out' | 'total', office: number, cells: Cell[], sum: Cell, /** 担当が 1 人だけの営業所 (印刷では計を省き、担当の横に営業所名を出す) */ solo?: boolean }

const months = computed(() => fiscalMonths(fy.value))
const empty = (hasExcel = false): Cell => ({ ours: [0, 0, 0], oursInner: [0, 0], ex: [0, 0, 0], exInner: [0, 0], hasExcel })
function addTo(a: Cell, b: Cell) {
  for (let i = 0; i < 3; i++) { a.ours[i] += b.ours[i]; a.ex[i] += b.ex[i] }
  for (let i = 0; i < 2; i++) { a.oursInner[i] += b.oursInner[i]; a.exInner[i] += b.exInner[i] }
}
/** 合計。差異の表示のときは、Excel に数字がある月だけを足す (年度の途中の Excel と比べるため) */
function sumOf(cells: Cell[]): Cell {
  const s = empty(cells.some(c => c.hasExcel))
  for (const c of cells) if (view.value !== 'diff' || c.hasExcel) addTo(s, c)
  return s
}

/** 売上から外した分 (倉庫料・手数料と二重計上) を営業所ごとに足したもの。無ければ null */
function outOf(id: number): Cell[] | null {
  const rows = [...(data.value?.fees ?? []), ...(data.value?.dups ?? [])].filter(r => r.office === id)
  if (!rows.length) return null
  return months.value.map((m) => {
    const c = empty()
    for (const r of rows) if (r.month === m) r.all.forEach((v, i) => { c.ours[i] += v })
    return c
  })
}

const lines = computed<Line[]>(() => {
  const ours = new Map((data.value?.rows ?? []).map(r => [`${r.office}|${r.person}|${r.month}`, r]))
  const ex = excelYear.value?.cells ?? {}
  const people = new Map<number, Set<string>>()
  for (const k of [...ours.keys(), ...Object.keys(ex)]) {
    const [o, p] = k.split('|')
    const set = people.get(Number(o)) ?? new Set<string>()
    people.set(Number(o), set.add(p))
  }
  const out: Line[] = []
  const all = months.value.map(m => empty(excelMonths.value.has(m)))
  const branch = months.value.map(m => empty(excelMonths.value.has(m)))
  for (const o of YOSHA_OFFICES) {
    if (office.value === BRANCHES ? o.id === HONSHA : office.value && office.value !== o.id) continue
    const persons = [...(people.get(o.id) ?? [])].map((name): Line => {
      const cells = months.value.map((m) => {
        const c = empty(excelMonths.value.has(m))
        const a = ours.get(`${o.id}|${name}|${m}`)
        const b = ex[`${o.id}|${name}|${m}`]
        if (a) {
          c.ours = [...a.all]
          c.oursInner = [a.all[0] - a.own[0], a.all[1] - a.own[1]]
        }
        if (b) { c.ex = [...b.all]; c.exInner = [...b.inner] }
        return c
      })
      return { key: `${o.id}|${name}`, name, kind: 'person', office: o.id, cells, sum: sumOf(cells) }
    }).filter(l => l.sum.ours.some(Boolean) || l.sum.ex.some(Boolean))
      .sort((a, b) => Math.max(b.sum.ours[1], b.sum.ex[1]) - Math.max(a.sum.ours[1], a.sum.ex[1]))
    const outCells = outOf(o.id)
    if (!persons.length && !outCells) continue
    const total = months.value.map(m => empty(excelMonths.value.has(m)))
    for (const p of persons) p.cells.forEach((c, i) => addTo(total[i], c))
    total.forEach((c, i) => {
      addTo(all[i], c)
      if (o.id !== HONSHA) addTo(branch[i], c)
    })
    const solo = persons.length === 1
    if (solo) persons[0]!.solo = true
    out.push(...persons, { key: `t${o.id}`, name: `${o.name}計`, kind: 'office', office: o.id, cells: total, sum: sumOf(total), solo })
    if (outCells && view.value === 'ours') out.push({ key: `f${o.id}`, name: '外した分', kind: 'out', office: o.id, cells: outCells, sum: sumOf(outCells) })
  }
  if (office.value <= 0 && out.length) out.push({ key: 'branch', name: '営業所計', kind: 'total', office: 0, cells: branch, sum: sumOf(branch) })
  if (!office.value && out.length) out.push({ key: 'all', name: '合計', kind: 'total', office: 0, cells: all, sum: sumOf(all) })
  return out
})

const large = (c: Cell, k: number) => c.hasExcel && isLargeDiff(k, c.ours[k], c.ex[k])
const shownLines = computed(() => onlyLarge.value
  ? lines.value.filter(l => l.cells.some(c => ITEMS.some((_, k) => large(c, k))))
  : lines.value)

/** 差異の大きい順の一覧 (担当 × 月。金額の差) */
const worst = computed(() => lines.value.filter(l => l.kind === 'person').flatMap((l) => {
  const o = YOSHA_OFFICES.find(x => String(x.id) === l.key.split('|')[0])!.name
  return l.cells.flatMap((c, i) => large(c, 0) || large(c, 1)
    ? [{ key: `${l.key}|${i}`, office: o, name: l.name, month: months.value[i], c, d: c.ours[1] - c.ex[1] }]
    : [])
}).sort((a, b) => Math.abs(b.d) - Math.abs(a.d)))
const showAllWorst = ref(false)

const OUT_NOTE = '外した分 = 倉庫料・手数料、二重計上のまとめの行、請求のみ (備考が空欄)・表示のみの行など、「売上の条件」で売上に入れないと決めたもの。営業所計・合計には入っていません。'
/** 営業所の名前 */
const officeName = (id: number) => YOSHA_OFFICES.find(o => o.id === id)?.name ?? ''

// ── 印刷 (A3 横。全部の月を幅に収め、1 枚に 20 担当ほど) ──
/** 紙に刷る版の時刻と番号。前の版を見ているときはその版 */
const printed = computed(() => seeing.value ?? stamp.value)
const printTitle = computed(() => [
  `傭車 台数・売上 ${fy.value}年度`,
  office.value === BRANCHES ? '営業所 (本社以外)' : office.value ? officeName(office.value) : '全営業所',
  { ours: '集計', excel: 'Excel', diff: '差異 (集計 − Excel)' }[view.value],
  noJippi.value ? '実費を除く' : '',
  noZero.value ? '支払 0 円の行を除く' : '',
  '金額・差益は千円',
  printed.value ? `版 ${dateTime(printed.value.at)} (${shortHash(printed.value.hash)})` : '',
].filter(Boolean).join('　'))
/** まだ数字の無い、終わりの方の月は印刷に出さない (その分だけ文字と幅を広く使う) */
const lastMonth = computed(() => months.value.reduce((last, _, i) =>
  shownLines.value.some(l => (view.value !== 'excel' && l.cells[i]!.ours[0] && (view.value === 'ours' || l.cells[i]!.hasExcel)) || (view.value !== 'ours' && l.cells[i]!.ex[0])) ? i : last, -1))
const hideInPrint = (i: number) => i < 12 && i > lastMonth.value

/** 印刷は本社と営業所で紙を分ける。行の高さはそれぞれの行数で決める (文字は行の高さに合わせる) */
const isHonsha = (l: Line) => l.office === HONSHA
const skipInPrint = (l: Line) => l.kind === 'office' && !!l.solo
const firstBranch = computed(() => (shownLines.value.some(isHonsha) ? shownLines.value.find(l => !isHonsha(l))?.key : undefined))
function rowHeight(lines: number): number {
  const pages = Math.max(1, Math.ceil(lines / 21))
  const rows = Math.ceil(lines / pages) * 3 + 2
  return Math.min(6.4, 264 / (rows + (pages > 1 ? 3 : 0)))
}
const printRows = computed(() => {
  const n = (f: (l: Line) => boolean) => shownLines.value.filter(l => !skipInPrint(l) && f(l)).length
  return { honsha: rowHeight(n(isHonsha)), branch: rowHeight(n(l => !isHonsha(l))) }
})
/** 文字の上限。12 か月ぶん出すときは幅が足りなくなるので小さくする */
const printFont = computed(() => `${Math.min(11.5, 9.2 * 12 / Math.max(1, lastMonth.value + 1)).toFixed(1)}pt`)
const mm = (v: number) => `${v.toFixed(2)}mm`
const saving = ref(false)
/** 今のデータを残してから印刷する。前の版を見ているときは、そのまま印刷する */
async function printTable() {
  if (saving.value || loading.value || !data.value) return
  if (!ver.value) {
    saving.value = true
    const query = tableQuery()
    try {
      const res = await $fetch<{ versions: PrintVersion[], table: Res }>(`/api/yosha/prints?${query}`, { method: 'POST' })
      // 待っている間に年度などを変えていたら、印刷しない
      if (query !== tableQuery()) return
      versions.value = res.versions
      data.value = res.table
      const v = res.versions.reduce((a, b) => (a.at > b.at ? a : b))
      stamp.value = { at: v.at, hash: v.hash }
    } catch {
      stamp.value = null
      if (!window.confirm('印刷するデータを保存できませんでした。保存せずに印刷しますか? (あとから見られません)')) return
    } finally {
      saving.value = false
    }
  }
  await nextTick()
  window.print()
}
/** Ctrl+P でも残す */
function onKey(ev: KeyboardEvent) {
  if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === 'p') {
    ev.preventDefault()
    printTable()
  }
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
// 用紙の指定 (@page) はこの画面を開いている間だけ入れる (ほかの画面は main.css の A4 横)
useHead({ style: [{ innerHTML: '@media print { @page { size: A3 landscape; margin: 8mm; } }', tagPriority: 'low' }] })

const monthLabel = (m: string) => `${Number(m.slice(5))}月`
/** 台数はそのまま、金額・差益は千円 */
const fmt = (k: number, v: number) => (k === 0 ? v : Math.round(v / 1000)).toLocaleString('ja-JP')
const signed = (k: number, v: number) => { const s = fmt(k, v); return v > 0 && s !== '0' ? `+${s}` : s }

function text(c: Cell, k: number, inner = false): string {
  const a = inner ? c.oursInner[k] : c.ours[k]
  const b = inner ? c.exInner[k] : c.ex[k]
  if (view.value === 'diff') return c.hasExcel ? (a || b ? signed(k, a - b) : '') : ''
  const v = view.value === 'excel' ? b : a
  return v ? fmt(k, v) : ''
}
const title = (c: Cell, k: number, inner = false) => {
  const a = inner ? c.oursInner[k] : c.ours[k]
  const b = inner ? c.exInner[k] : c.ex[k]
  return c.hasExcel ? `集計 ${fmt(k, a)} / Excel ${fmt(k, b)} / 差 ${signed(k, a - b)}` : `集計 ${fmt(k, a)}`
}

// ── 内訳 (マスを押すと出る) ──
type Detail = Placed & { fromOffice: number }
const picked = ref<{ line: Line, month: string } | null>(null)
const detail = ref<Detail[]>([])
const detailLoading = ref(false)
const detailError = ref('')
const detailEl = ref<HTMLElement | null>(null)

async function pick(line: Line, i: number) {
  const month = months.value[i]
  if (!month || !line.cells[i]?.ours[0] || (line.kind !== 'person' && line.kind !== 'out')) return
  const me = { line, month }
  picked.value = me
  detail.value = []
  detailError.value = ''
  detailLoading.value = true
  try {
    const q = new URLSearchParams({ fy: String(fy.value), month, office: String(line.office), person: line.kind === 'person' ? line.name : '', ...(ver.value ? { ver: ver.value } : {}) })
    const res = await $fetch<{ rows: Detail[] }>(`/api/yosha/rows?${q}`)
    if (picked.value === me) detail.value = res.rows
  } catch {
    if (picked.value === me) detailError.value = '内訳を読み込めませんでした'
  } finally {
    if (picked.value === me) detailLoading.value = false
  }
  await nextTick()
  detailEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

/** 得意先 × もらった元 × 品名 でまとめる */
const detailGroups = computed(() => {
  const g = new Map<string, { key: string, customer: string, from: string, item: string, note: string, n: number, a: number, d: number }>()
  for (const p of detail.value) {
    const from = p.from ? `${officeName(p.fromOffice)}${p.fromOffice ? '・' : ''}${p.from}` : p.inner ? '(内営業所間)' : ''
    const note = p.kind === 'sale' ? '' : p.reason
    const key = [p.row.c, from, p.row.i, note].join('|')
    const x = g.get(key) ?? { key, customer: p.row.cn || p.row.c, from, item: p.row.i, note, n: 0, a: 0, d: 0 }
    x.n++
    x.a += p.row.a
    x.d += p.row.a - p.row.s
    g.set(key, x)
  }
  return [...g.values()].sort((a, b) => b.a - a.a)
})
</script>

<template>
  <div
    class="yosha-page min-h-screen bg-gray-100"
    @dragenter="onDragEnter" @dragleave="onDragLeave" @dragover="onDragOver" @drop="onDrop"
  >
    <div v-if="dragDepth" class="no-print fixed inset-0 z-50 bg-green-700/80 flex items-center justify-center pointer-events-none">
      <p class="text-white text-2xl font-bold border-4 border-dashed border-white rounded-xl px-12 py-10">ここに落とすと Excel を取り込みます</p>
    </div>
    <AppHeader title="傭車 台数・売上" max-width-class="max-w-full" />
    <main class="px-4 py-6 space-y-4">
      <h1 class="yosha-print-title hidden">{{ printTitle }}</h1>
      <div class="bg-white rounded-lg shadow p-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm no-print">
        <label>年度:
          <select v-model="fy" class="border rounded px-2 py-1 ml-1">
            <option v-for="y in fyOptions" :key="y" :value="y">{{ y }}年度</option>
          </select>
        </label>
        <label>営業所:
          <select v-model="office" class="border rounded px-2 py-1 ml-1">
            <option :value="0">全部</option>
            <option :value="BRANCHES">営業所 (本社以外)</option>
            <option v-for="o in YOSHA_OFFICES" :key="o.id" :value="o.id">{{ o.name }}</option>
          </select>
        </label>
        <div v-if="excelYear" class="flex border rounded overflow-hidden" role="group" aria-label="表示の切り替え">
          <button
            v-for="[v, label] in ([['ours', '集計'], ['excel', 'Excel'], ['diff', '差異 (集計 − Excel)']] as const)"
            :key="v"
            class="px-3 py-1"
            :class="view === v ? 'bg-blue-600 text-white' : 'bg-white hover:bg-gray-100'"
            :aria-pressed="view === v"
            @click="view = v"
          >{{ label }}</button>
        </div>
        <label class="flex items-center gap-1 cursor-pointer"><input v-model="noZero" type="checkbox"> 支払 0 円の行を数えない</label>
        <label class="flex items-center gap-1 cursor-pointer"><input v-model="noJippi" type="checkbox"> 実費を除く</label>
        <label v-if="excelYear" class="flex items-center gap-1 cursor-pointer">
          <input v-model="onlyLarge" type="checkbox"> 大きくずれている担当だけ
        </label>
        <NuxtLink :to="{ path: '/yosha/history', query: { fy } }" class="ml-auto border border-gray-400 rounded px-3 py-1 hover:bg-gray-100">日ごとのデータ</NuxtLink>
        <NuxtLink :to="{ path: '/yosha/excel', query: { fy } }" class="border border-gray-400 rounded px-3 py-1 hover:bg-gray-100">Excel に書き込む</NuxtLink>
        <NuxtLink :to="{ path: '/yosha/sections', query: { fy } }" class="border border-gray-400 rounded px-3 py-1 hover:bg-gray-100">車の運行課</NuxtLink>
        <NuxtLink :to="{ path: '/yosha/rules', query: { fy } }" class="border border-gray-400 rounded px-3 py-1 hover:bg-gray-100">
          売上の条件<span v-if="data?.warnings" class="ml-1 bg-amber-500 text-white rounded-full px-2 text-xs">警告 {{ data.warnings }}</span>
        </NuxtLink>
        <label v-if="versionOptions.length">データ:
          <select v-model="verKey" class="border rounded px-2 py-1 ml-1">
            <option value="">今のデータ</option>
            <option v-for="v in versionOptions" :key="`${v.hash}|${v.at}`" :value="`${v.hash}|${v.at}`">{{ v.label }}</option>
          </select>
        </label>
        <button class="border border-gray-400 rounded px-3 py-1 hover:bg-gray-100 disabled:opacity-40" :disabled="saving || loading || !data" @click="printTable">{{ saving ? '保存中...' : '🖨️ 印刷 (A3 横)' }}</button>
        <label class="bg-green-700 text-white px-3 py-1 rounded cursor-pointer hover:bg-green-800 focus-within:ring-2 ring-green-400">
          Excel を取り込む (ドラッグでも可)
          <input type="file" accept=".xlsx" class="sr-only" @change="onFile">
        </label>
        <span v-if="excel" class="text-gray-600">
          {{ excel.name }}
          <button class="text-blue-600 hover:underline ml-1" @click="clearExcel">外す</button>
        </span>
      </div>

      <p v-if="seeing" class="no-print bg-amber-50 border border-amber-400 text-amber-900 rounded p-3 text-sm">
        <strong>{{ dateTime(seeing.at) }} に印刷した時のデータ</strong> (版 {{ shortHash(seeing.hash) }}) を見ています。今の数字とは違うことがあります。
        <button class="ml-2 underline" @click="verKey = ''">今のデータに戻す</button>
      </p>
      <p v-if="excelError" class="no-print bg-red-50 text-red-700 rounded p-3 text-sm">{{ excelError }}</p>
      <p v-if="excel && !excelYear" class="no-print bg-yellow-50 text-yellow-800 rounded p-3 text-sm">
        取り込んだ Excel に {{ fy }}年度 の表はありません ({{ excel.years.map(y => `${y.fy}年度`).join('・') }} があります)
      </p>
      <p v-if="data?.missing.length" class="no-print bg-yellow-50 text-yellow-800 rounded p-3 text-sm">
        {{ data.missing.map(monthLabel).join('・') }} は明細がまだありません。
        <NuxtLink to="/admin/recalc" class="underline">再計算</NuxtLink> すると出ます。
      </p>

      <section v-if="excelYear && worst.length" class="no-print bg-white rounded-lg shadow p-4">
        <h2 class="font-semibold mb-1">差異が大きいところ ({{ worst.length }} 件)</h2>
        <p class="text-xs text-gray-500 mb-2">台数は 3 台以上かつ 8% 超、金額は 10 万円超かつ 5% 超。金額は千円。</p>
        <div class="overflow-x-auto">
          <table class="text-sm">
            <thead class="bg-gray-100 text-left">
              <tr>
                <th class="px-3 py-1">営業所</th><th class="px-3 py-1">担当</th><th class="px-3 py-1">月</th>
                <th class="px-3 py-1 text-right">台数 集計 / Excel</th>
                <th class="px-3 py-1 text-right">金額 集計 / Excel</th>
                <th class="px-3 py-1 text-right">金額の差</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="w in (showAllWorst ? worst : worst.slice(0, 10))" :key="w.key" class="border-t">
                <td class="px-3 py-1">{{ w.office }}</td><td class="px-3 py-1">{{ w.name }}</td>
                <td class="px-3 py-1">{{ monthLabel(w.month) }}</td>
                <td class="px-3 py-1 text-right tabular-nums">{{ fmt(0, w.c.ours[0]) }} / {{ fmt(0, w.c.ex[0]) }}</td>
                <td class="px-3 py-1 text-right tabular-nums">{{ fmt(1, w.c.ours[1]) }} / {{ fmt(1, w.c.ex[1]) }}</td>
                <td class="px-3 py-1 text-right tabular-nums font-semibold" :class="large(w.c, 1) ? 'text-red-700' : ''">{{ signed(1, w.d) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <button v-if="worst.length > 10" class="text-sm text-blue-600 hover:underline mt-2" @click="showAllWorst = !showAllWorst">
          {{ showAllWorst ? '10 件だけにする' : `全部 (${worst.length} 件) を出す` }}
        </button>
      </section>

      <section v-if="excelYear?.broken.length" class="no-print bg-white rounded-lg shadow p-4 text-sm">
        <h2 class="font-semibold mb-1">Excel の計が、担当の合計と合わないところ</h2>
        <ul class="list-disc pl-5">
          <li v-for="b in excelYear.broken" :key="`${b.office}${b.month}${b.item}`">
            {{ b.office }}計 {{ monthLabel(b.month) }} {{ b.item }}: Excel の計 {{ fmt(b.item === '台数' ? 0 : 1, b.total) }}、担当を足すと {{ fmt(b.item === '台数' ? 0 : 1, b.sum) }}
          </li>
        </ul>
      </section>

      <section class="bg-white rounded-lg shadow">
        <p v-if="loading" class="p-8 text-center text-gray-500">読み込み中...</p>
        <div v-else-if="error" class="p-8 text-center text-red-700">
          {{ error }} <button class="ml-2 text-blue-600 hover:underline" @click="load">もう一度</button>
        </div>
        <p v-else-if="!shownLines.length" class="p-8 text-center text-gray-500">
          {{ onlyLarge ? '大きくずれている担当はいません' : 'この年度の集計はありません' }}
        </p>
        <div v-else class="yosha-scroll overflow-auto max-h-[80vh]">
          <table class="yosha-table text-sm whitespace-nowrap border-separate border-spacing-0" :style="{ '--row': mm(Math.min(printRows.honsha, printRows.branch)), '--font': printFont }">
            <thead>
              <tr>
                <th rowspan="2" class="sticky left-0 top-0 z-30 bg-gray-100 px-2 py-1 text-left border-b w-24 min-w-24">担当</th>
                <th rowspan="2" class="sticky left-24 top-0 z-30 bg-gray-100 px-2 py-1 text-left border-b border-r w-14 min-w-14">単位: 千円</th>
                <th v-for="(m, i) in months" :key="m" colspan="2" :class="hideInPrint(i) && 'no-print'" class="sticky top-0 z-20 h-6 bg-gray-100 px-2 text-center border-l">{{ monthLabel(m) }}</th>
                <th colspan="2" class="sticky top-0 z-20 h-6 bg-gray-200 px-2 text-center border-l">
                  合計<template v-if="view === 'diff'"> (Excel のある月)</template>
                </th>
              </tr>
              <tr>
                <template v-for="(m, i) in [...months, 'sum']" :key="m">
                  <th class="sticky top-6 z-20 px-2 font-normal border-b border-l" :class="[m === 'sum' ? 'bg-gray-200' : 'bg-gray-100', hideInPrint(i) && 'no-print']">傭車</th>
                  <th class="sticky top-6 z-20 px-2 font-normal border-b text-gray-500" :class="[m === 'sum' ? 'bg-gray-200' : 'bg-gray-100', hideInPrint(i) && 'no-print']">内営業所間</th>
                </template>
              </tr>
            </thead>
            <tbody
              v-for="l in shownLines"
              :key="l.key"
              :class="[skipInPrint(l) && 'no-print', l.key === firstBranch && 'yosha-break']"
              :style="{ '--row': mm(isHonsha(l) ? printRows.honsha : printRows.branch) }"
            >
              <template v-if="l">
                <tr
                  v-for="(item, k) in ITEMS"
                  :key="item"
                  :class="{ person: 'bg-white', office: 'bg-blue-50 font-semibold', out: 'bg-gray-50 text-gray-500', total: 'bg-yellow-50 font-semibold' }[l.kind]"
                >
                  <td v-if="k === 0" rowspan="3" class="sticky left-0 z-10 bg-inherit px-2 align-top pt-1 border-b">
                    <NuxtLink
                      v-if="l.kind === 'person'"
                      :to="`/person/${encodeURIComponent(l.name)}?from=${months[0]}&to=${months[11]}`"
                      class="text-blue-700 hover:underline"
                    >{{ l.name }}</NuxtLink>
                    <span v-if="l.kind === 'person' && l.solo" class="yosha-solo hidden">({{ officeName(l.office) }})</span>
                    <template v-if="l.kind !== 'person'">{{ l.name }}</template>
                    <span v-if="l.kind === 'out'" class="yosha-note block text-[11px] leading-tight whitespace-normal" :title="OUT_NOTE">※売上に含めず</span>
                  </td>
                  <td class="sticky left-24 z-10 bg-inherit px-2 border-r text-gray-600" :class="k === 2 && 'border-b'">{{ item }}</td>
                  <template v-for="(c, i) in [...l.cells, l.sum]" :key="i">
                    <td
                      class="px-2 text-right tabular-nums border-l"
                      :class="[k === 2 && 'border-b', hideInPrint(i) && 'no-print', view !== 'ours' && large(c, k) && 'bg-red-100 text-red-800 font-semibold']"
                      :title="title(c, k)"
                    >
                      <button
                        v-if="k === 0 && i < 12 && (l.kind === 'person' || l.kind === 'out') && c.ours[0] && (view === 'ours' || c.hasExcel)"
                        class="text-blue-700 hover:underline"
                        :aria-label="`${l.name} ${monthLabel(months[i]!)} の内訳`"
                        @click="pick(l, i)"
                      >{{ text(c, k) || '0' }}</button>
                      <template v-else>{{ text(c, k) }}</template>
                    </td>
                    <td class="yosha-inner px-2 text-right tabular-nums text-gray-500" :class="[k === 2 && 'border-b', hideInPrint(i) && 'no-print']" :title="k < 2 ? title(c, k, true) : undefined">
                      {{ k < 2 ? text(c, k, true) : '' }}
                    </td>
                  </template>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
      </section>

      <p v-if="view === 'ours' && shownLines.some(l => l.kind === 'out')" class="yosha-foot text-sm text-gray-700">
        ※ {{ OUT_NOTE }}<span class="no-print">台数 (青い数字) を押すと、外した理由と得意先が出ます。</span>
      </p>

      <section v-if="picked" ref="detailEl" class="no-print bg-white rounded-lg shadow p-4 text-sm">
        <div class="flex items-center mb-2">
          <h2 class="font-semibold">
            {{ officeName(picked.line.office) }} {{ picked.line.name }} {{ monthLabel(picked.month) }} の得意先別
          </h2>
          <button class="ml-auto text-blue-600 hover:underline" @click="picked = null">閉じる</button>
        </div>
        <p v-if="detailLoading" class="text-gray-500">読み込み中...</p>
        <p v-else-if="detailError" class="text-red-700">{{ detailError }}</p>
        <div v-else class="overflow-x-auto">
          <table class="w-full">
            <thead class="bg-gray-100 text-left">
              <tr>
                <th class="px-3 py-1">得意先</th><th class="px-3 py-1">{{ picked.line.kind === 'out' ? '外した理由' : 'もらった元' }}</th><th class="px-3 py-1">品名</th>
                <th class="px-3 py-1 text-right">件数</th><th class="px-3 py-1 text-right">金額 (円)</th><th class="px-3 py-1 text-right">差益 (円)</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="g in detailGroups" :key="g.key" class="border-t">
                <td class="px-3 py-1">{{ g.customer }}</td><td class="px-3 py-1">{{ g.note || g.from }}</td><td class="px-3 py-1">{{ g.item }}</td>
                <td class="px-3 py-1 text-right tabular-nums">{{ g.n }}</td>
                <td class="px-3 py-1 text-right tabular-nums">{{ g.a.toLocaleString('ja-JP') }}</td>
                <td class="px-3 py-1 text-right tabular-nums">{{ g.d.toLocaleString('ja-JP') }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <p class="no-print text-xs text-gray-500">
        台数を押すと得意先別の内訳が出ます。倉庫料・手数料や二重計上は「売上の条件」で決めたとおりに外し、「外した分」に出しています。
        内営業所間は別の営業所が稼動した分で、同じ売上がもらった側と渡した側の両方に入るため、合計では 2 回数えています。
        印刷すると、その時の集計のデータが 1 日 1 つの版として残り、「データ」からあとで見られます (紙の見出しの版の番号と同じです)。
        取り込んだ Excel はこのブラウザの中だけで使い、サーバーには送りません (版にも残りません)。
      </p>
    </main>
  </div>
</template>

<style>
@media print {
  .yosha-page { min-height: 0 !important; }
  .yosha-page main { padding: 0 !important; }
  .yosha-page main > * { margin: 0 !important; }
  .yosha-print-title { display: block !important; font-size: 12pt; font-weight: 700; height: 8mm; }
  .yosha-page section { box-shadow: none !important; border-radius: 0 !important; }
  .yosha-scroll { overflow: visible !important; max-height: none !important; }
  .yosha-table {
    width: 100%;
    border-collapse: collapse !important;
    font-size: min(var(--font), calc(var(--row) * 0.74));
    line-height: 1;
  }
  .yosha-table thead { display: table-header-group; }
  .yosha-table tbody { break-inside: avoid; font-size: min(var(--font), calc(var(--row) * 0.74)); }
  .yosha-table tbody.yosha-break { break-before: page; }
  .yosha-table tbody.no-print { display: none !important; }
  .yosha-note { font-size: 0.62em !important; line-height: 1.1 !important; }
  .yosha-foot { font-size: 8pt !important; padding-top: 1.5mm !important; }
  .yosha-solo { display: block !important; font-size: 0.8em; }
  .yosha-table :is(th, td) {
    position: static !important;
    width: auto !important;
    min-width: 0 !important;
    height: var(--row) !important;
    padding: 0 0.8mm !important;
    vertical-align: middle;
    border-color: #999 !important;
  }
  .yosha-table thead tr:first-child th:first-child { width: 17mm !important; }
  .yosha-table thead tr:first-child th:nth-child(2) { width: 11mm !important; font-size: 0.72em; }
  .yosha-table thead tr:nth-child(2) th { font-size: 0.72em; padding: 0 0.5mm !important; }
  .yosha-table .yosha-inner { font-size: 0.88em; color: #444; }
  .yosha-table thead .no-print, .yosha-table tbody .no-print { display: none !important; }
  .yosha-table tbody tr:last-child td { border-bottom: 0.3mm solid #666 !important; }
  .yosha-table :is(a, button) { color: inherit !important; text-decoration: none !important; }
}
</style>
