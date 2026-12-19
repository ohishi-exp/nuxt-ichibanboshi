<script setup lang="ts">
/**
 * 傭車 台数・売上 (担当 × 月)。社内で使っている Excel と同じ並びの表を集計から出し、
 * その Excel を取り込んで差異を見る。
 *
 * Excel はブラウザの中だけで読む (サーバーに送らない)。読んだ数字は localStorage に置き、次に開いたときも比べられる。
 */
import type { ExcelYear, OfficeMonthlyRow, Triple } from '#shared/utils/yosha'

interface Res { fy: number, months: string[], rows: OfficeMonthlyRow[] }

const EXCEL_KEY = 'ichibanboshi:yosha:excel'
const ITEMS = ['台数', '金額', '差益'] as const

const today = new Date()
const thisFy = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1
const fy = ref(thisFy)
const fyOptions = Array.from({ length: 4 }, (_, i) => thisFy - i)
const office = ref(0)
const view = ref<'ours' | 'excel' | 'diff'>('ours')
const onlyLarge = ref(false)

const data = ref<Res | null>(null)
const loading = ref(false)
const error = ref('')

async function load() {
  loading.value = true
  error.value = ''
  const want = fy.value
  try {
    const res = await $fetch<Res>(`/api/uriage/office-monthly?fy=${want}`)
    if (want === fy.value) data.value = res
  } catch (e: unknown) {
    const err = e as { statusCode?: number, message?: string }
    if (want === fy.value) {
      data.value = null
      error.value = `集計を読み込めませんでした (${err.statusCode ?? ''} ${err.message ?? ''})`
    }
  } finally {
    if (want === fy.value) loading.value = false
  }
}
watch(fy, load)

// ── Excel ──
const excel = ref<{ name: string, years: ExcelYear[] } | null>(null)
const excelError = ref('')
const excelYear = computed(() => excel.value?.years.find(y => y.fy === fy.value) ?? null)
/** Excel に 1 人でも数字がある月 (比べるのはこの月だけ) */
const excelMonths = computed(() => new Set(Object.keys(excelYear.value?.cells ?? {}).map(k => k.split('|')[2])))

async function onFile(ev: Event) {
  const input = ev.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  excelError.value = ''
  try {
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
  } finally {
    input.value = ''
  }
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
})
// 取り込んだ Excel に無い年度を選んだら、集計だけの表示に戻す
watch(excelYear, (y) => { if (!y) { view.value = 'ours'; onlyLarge.value = false } })

// ── 表 ──
interface Cell { ours: Triple, oursInner: [number, number], ex: Triple, exInner: [number, number], hasExcel: boolean }
interface Line { key: string, name: string, kind: 'person' | 'office' | 'total', cells: Cell[], sum: Cell }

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
  for (const o of YOSHA_OFFICES) {
    if (office.value && office.value !== o.id) continue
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
      return { key: `${o.id}|${name}`, name, kind: 'person', cells, sum: sumOf(cells) }
    }).filter(l => l.sum.ours.some(Boolean) || l.sum.ex.some(Boolean))
      .sort((a, b) => Math.max(b.sum.ours[1], b.sum.ex[1]) - Math.max(a.sum.ours[1], a.sum.ex[1]))
    if (!persons.length) continue
    const total = months.value.map(m => empty(excelMonths.value.has(m)))
    for (const p of persons) p.cells.forEach((c, i) => addTo(total[i], c))
    total.forEach((c, i) => addTo(all[i], c))
    out.push(...persons, { key: `t${o.id}`, name: `${o.name}計`, kind: 'office', cells: total, sum: sumOf(total) })
  }
  if (!office.value && out.length) out.push({ key: 'all', name: '合計', kind: 'total', cells: all, sum: sumOf(all) })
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
const uncomputed = computed(() => {
  const has = new Set((data.value?.rows ?? []).map(r => r.month))
  return (data.value?.months ?? []).filter(m => !has.has(m))
})
</script>

<template>
  <div class="min-h-screen bg-gray-100">
    <AppHeader title="傭車 台数・売上" max-width-class="max-w-full" />
    <main class="px-4 py-6 space-y-4">
      <div class="bg-white rounded-lg shadow p-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm no-print">
        <label>年度:
          <select v-model="fy" class="border rounded px-2 py-1 ml-1">
            <option v-for="y in fyOptions" :key="y" :value="y">{{ y }}年度</option>
          </select>
        </label>
        <label>営業所:
          <select v-model="office" class="border rounded px-2 py-1 ml-1">
            <option :value="0">全部</option>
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
        <label v-if="excelYear" class="flex items-center gap-1 cursor-pointer">
          <input v-model="onlyLarge" type="checkbox"> 大きくずれている担当だけ
        </label>
        <label class="ml-auto bg-green-700 text-white px-3 py-1 rounded cursor-pointer hover:bg-green-800 focus-within:ring-2 ring-green-400">
          Excel を取り込む
          <input type="file" accept=".xlsx" class="sr-only" @change="onFile">
        </label>
        <span v-if="excel" class="text-gray-600">
          {{ excel.name }}
          <button class="text-blue-600 hover:underline ml-1" @click="clearExcel">外す</button>
        </span>
      </div>

      <p v-if="excelError" class="bg-red-50 text-red-700 rounded p-3 text-sm">{{ excelError }}</p>
      <p v-if="excel && !excelYear" class="bg-yellow-50 text-yellow-800 rounded p-3 text-sm">
        取り込んだ Excel に {{ fy }}年度 の表はありません ({{ excel.years.map(y => `${y.fy}年度`).join('・') }} があります)
      </p>
      <p v-if="uncomputed.length" class="bg-yellow-50 text-yellow-800 rounded p-3 text-sm">
        {{ uncomputed.map(monthLabel).join('・') }} は集計がありません。
        <NuxtLink to="/admin/recalc" class="underline">再計算</NuxtLink> すると出ます。
      </p>

      <section v-if="excelYear && worst.length" class="bg-white rounded-lg shadow p-4">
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

      <section v-if="excelYear?.broken.length" class="bg-white rounded-lg shadow p-4 text-sm">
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
        <div v-else class="overflow-auto max-h-[80vh]">
          <table class="text-xs whitespace-nowrap border-separate border-spacing-0">
            <thead>
              <tr>
                <th rowspan="2" class="sticky left-0 top-0 z-30 bg-gray-100 px-2 py-1 text-left border-b w-24 min-w-24">担当</th>
                <th rowspan="2" class="sticky left-24 top-0 z-30 bg-gray-100 px-2 py-1 text-left border-b border-r w-12 min-w-12">単位: 千円</th>
                <th v-for="m in months" :key="m" colspan="2" class="sticky top-0 z-20 h-6 bg-gray-100 px-2 text-center border-l">{{ monthLabel(m) }}</th>
                <th colspan="2" class="sticky top-0 z-20 h-6 bg-gray-200 px-2 text-center border-l">
                  合計<template v-if="view === 'diff'"> (Excel のある月)</template>
                </th>
              </tr>
              <tr>
                <template v-for="m in [...months, 'sum']" :key="m">
                  <th class="sticky top-6 z-20 px-2 font-normal border-b border-l" :class="m === 'sum' ? 'bg-gray-200' : 'bg-gray-100'">傭車</th>
                  <th class="sticky top-6 z-20 px-2 font-normal border-b text-gray-500" :class="m === 'sum' ? 'bg-gray-200' : 'bg-gray-100'">内営業所間</th>
                </template>
              </tr>
            </thead>
            <tbody>
              <template v-for="l in shownLines" :key="l.key">
                <tr
                  v-for="(item, k) in ITEMS"
                  :key="item"
                  :class="{ person: 'bg-white', office: 'bg-blue-50 font-semibold', total: 'bg-yellow-50 font-semibold' }[l.kind]"
                >
                  <td v-if="k === 0" rowspan="3" class="sticky left-0 z-10 bg-inherit px-2 align-top pt-1 border-b">
                    <NuxtLink
                      v-if="l.kind === 'person'"
                      :to="`/person/${encodeURIComponent(l.name)}?from=${months[0]}&to=${months[11]}`"
                      class="text-blue-700 hover:underline"
                    >{{ l.name }}</NuxtLink>
                    <template v-else>{{ l.name }}</template>
                  </td>
                  <td class="sticky left-24 z-10 bg-inherit px-2 border-r text-gray-600" :class="k === 2 && 'border-b'">{{ item }}</td>
                  <template v-for="(c, i) in [...l.cells, l.sum]" :key="i">
                    <td
                      class="px-2 text-right tabular-nums border-l"
                      :class="[k === 2 && 'border-b', view !== 'ours' && large(c, k) && 'bg-red-100 text-red-800 font-semibold']"
                      :title="title(c, k)"
                    >{{ text(c, k) }}</td>
                    <td class="px-2 text-right tabular-nums text-gray-500" :class="k === 2 && 'border-b'" :title="k < 2 ? title(c, k, true) : undefined">
                      {{ k < 2 ? text(c, k, true) : '' }}
                    </td>
                  </template>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
      </section>

      <p class="text-xs text-gray-500">
        倉庫保管料・手数料、請求のみのまとめ行も今は売上に入っています。内営業所間は、別の営業所が稼動した分です。
        取り込んだ Excel はこのブラウザの中だけで使い、サーバーには送りません。
      </p>
    </main>
  </div>
</template>
