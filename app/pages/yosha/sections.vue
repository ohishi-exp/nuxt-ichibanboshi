<script setup lang="ts">
/** 車がどの運行課に、いつからいつまで居たか。毎朝自動で残し、間違いはここで直す。売上日計表の「売上・日計」はこの表で課に分ける */
import type { CarSection, CarSectionsRes } from '#shared/utils/carSections'

const { fy } = useYoshaFy()
const data = ref<CarSectionsRes | null>(null)
const loading = ref(false)
const busy = ref(false)
const error = ref('')
const notice = ref('')
const section = ref(0)
const word = ref('')
/** 移ったことのある車・重なっている車だけ */
const only = ref<'all' | 'moved' | 'overlap'>('all')

async function load() {
  loading.value = true
  try {
    data.value = await $fetch<CarSectionsRes>('/api/jisha/sections')
  } catch {
    error.value = '読み込めませんでした。時間をおいて開き直してください'
  } finally {
    loading.value = false
  }
}
onMounted(load)

const nameOf = (id: number) => data.value?.sections.find(s => s.id === id)?.name ?? `(無くなった課 ${id})`
const overlaps = computed(() => overlapIds(data.value?.rows ?? []))
const moved = computed(() => {
  const n = new Map<string, number>()
  for (const r of data.value?.rows ?? []) n.set(r.car, (n.get(r.car) ?? 0) + 1)
  return n
})
const rows = computed(() => (data.value?.rows ?? []).filter(r =>
  (!section.value || r.section === section.value)
  && (!word.value.trim() || carNo(r.car).includes(word.value.trim()))
  && (only.value === 'all' || (only.value === 'moved' ? moved.value.get(r.car)! > 1 : overlaps.value.has(r.id)))))

// ── 足す・直す・消す ──
interface Draft { id?: number, car: string, section: number, show_only: boolean, from: string, to: string }
const draft = ref<Draft | null>(null)
const edit = (r: CarSection) => { draft.value = { id: r.id, car: r.car, section: r.section, show_only: r.show_only, from: r.from, to: r.to ?? '' }; error.value = ''; notice.value = '' }
const add = () => { draft.value = { car: '', section: section.value || data.value?.sections[0]?.id || 0, show_only: false, from: '', to: '' }; error.value = ''; notice.value = '' }

async function send(body: Record<string, unknown>, text: string) {
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    await $fetch('/api/jisha/sections', { method: 'POST', body })
    draft.value = null
    notice.value = text
    await load()
  } catch (e) {
    error.value = (e as { statusCode?: number }).statusCode === 400 ? '車番 (4 桁か 6 桁) と日付を確かめてください。「いつまで」は「いつから」より後の日にします' : '保存できませんでした。時間をおいてもう一度押してください'
  } finally {
    busy.value = false
  }
}
async function sync() {
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    const { changed } = await $fetch<{ changed: number }>('/api/jisha/sections/sync', { method: 'POST' })
    notice.value = changed ? `変わったところが ${changed} か所ありました。今日からの行を残しました。` : '今の一覧を読み込みました。前と変わっていません。'
    await load()
  } catch {
    error.value = '社内の売上表の一覧を読み込めませんでした。時間をおいてもう一度押してください'
  } finally {
    busy.value = false
  }
}
const save = () => draft.value && send({ ...draft.value }, '保存しました。')
function remove(r: CarSection) {
  if (window.confirm(`${carNo(r.car)} の「${nameOf(r.section)}」の行を消します。この期間の売上は、この課に入らなくなります。よろしいですか?`)) send({ id: r.id, delete: true }, '消しました。')
}
const day = (d: string) => `${Number(d.slice(0, 4))}/${Number(d.slice(5, 7))}/${Number(d.slice(8))}`
</script>

<template>
  <div class="min-h-screen bg-gray-100">
    <AppHeader title="車の運行課" />
    <main class="max-w-7xl mx-auto px-4 py-6 space-y-4 text-sm">
      <div class="bg-white rounded-lg shadow p-4 flex flex-wrap items-center gap-3">
        <NuxtLink :to="{ path: '/yosha', query: { fy } }" class="border rounded px-3 py-1 hover:bg-gray-100">← 傭車の表に戻る</NuxtLink>
        <NuxtLink :to="{ path: '/yosha/excel', query: { fy } }" class="border rounded px-3 py-1 hover:bg-gray-100">Excel に書き込む</NuxtLink>
      </div>
      <section class="bg-white rounded-lg shadow p-4 text-gray-700 space-y-1">
        <p>車がどの運行課に、いつからいつまで居たかの表です。毎朝、社内の売上表の車番の一覧を見て、変わった車を自動で残します。</p>
        <p>一覧を直した日と、実際に移った日が違うときは、ここで日付を直してください。直した行は、次の朝に元へ戻りません。社内の売上表の一覧は、ここでは変わりません。</p>
        <p v-if="data?.since"><strong>{{ day(data.since) }} から記録しています。</strong>それより前の日は、その時点の一覧のまま数えます。前に移った車があれば、行を足して直してください。</p>
      </section>
      <p v-if="error" class="bg-red-50 text-red-700 rounded p-3">{{ error }}</p>
      <p v-if="notice" class="bg-green-50 text-green-800 rounded p-3">{{ notice }}</p>
      <p v-if="overlaps.size" class="bg-amber-50 border border-amber-400 text-amber-900 rounded p-3">
        同じ日に 2 つの課に入っている車があります (黄色の行)。売上が両方の課に入ります。
        <button class="underline" @click="only = 'overlap'">この行だけを見る</button>
      </p>

      <form v-if="draft" class="bg-white rounded-lg shadow p-4 flex flex-wrap items-end gap-3" @submit.prevent="save">
        <label>車番<input v-model.trim="draft.car" required pattern="\d{4}|\d{6}" placeholder="4252" class="block border rounded px-2 py-1 w-28"></label>
        <label>運行課<select v-model="draft.section" class="block border rounded px-2 py-1"><option v-for="s in data?.sections" :key="s.id" :value="s.id">{{ s.name }}</option></select></label>
        <label>いつから<input v-model="draft.from" type="date" class="block border rounded px-2 py-1"></label>
        <label>いつまで (最後の日)<input v-model="draft.to" type="date" class="block border rounded px-2 py-1"></label>
        <label class="pb-1"><input v-model="draft.show_only" type="checkbox"> 表示のみ (売上に足さない)</label>
        <button class="bg-blue-600 text-white rounded px-4 py-1.5 disabled:opacity-40" :disabled="busy">{{ draft.id ? '直す' : '足す' }}</button>
        <button type="button" class="border rounded px-3 py-1.5" :disabled="busy" @click="draft = null">やめる</button>
        <p class="w-full text-gray-500">「いつから」が空なら記録を始める前から、「いつまで」が空なら今も居ることになります。</p>
      </form>

      <section class="bg-white rounded-lg shadow p-4">
        <div class="flex flex-wrap items-center gap-3 mb-3">
          <select v-model="section" aria-label="運行課" class="border rounded px-2 py-1"><option :value="0">全部の課</option><option v-for="s in data?.sections" :key="s.id" :value="s.id">{{ s.name }}</option></select>
          <input v-model="word" aria-label="車番で探す" placeholder="車番で探す" class="border rounded px-2 py-1 w-32">
          <select v-model="only" aria-label="絞り込み" class="border rounded px-2 py-1"><option value="all">全部の車</option><option value="moved">行が 2 つ以上ある車</option><option value="overlap">重なっている車</option></select>
          <span class="text-gray-500">{{ loading ? '読み込んでいます...' : `${rows.length} 行` }}</span>
          <button class="ml-auto border rounded px-3 py-1 hover:bg-gray-100 disabled:opacity-40" :disabled="busy" @click="sync">今の一覧を読み込む</button>
          <button class="border rounded px-3 py-1 hover:bg-gray-100 disabled:opacity-40" :disabled="busy || !data?.sections.length" @click="add">行を足す</button>
        </div>
        <p v-if="data && !data.rows.length" class="text-gray-600">まだ記録がありません。「今の一覧を読み込む」を押すか、次の朝 7 時に始まります。</p>
        <div v-else class="overflow-x-auto">
          <table class="w-full">
            <thead class="bg-gray-100 text-left whitespace-nowrap"><tr><th class="px-2 py-1">車番</th><th class="px-2 py-1">運行課</th><th class="px-2 py-1">いつから</th><th class="px-2 py-1">いつまで</th><th class="px-2 py-1">残し方</th><th class="px-2 py-1" /></tr></thead>
            <tbody>
              <tr v-for="r in rows" :key="r.id" class="border-t" :class="overlaps.has(r.id) && 'bg-amber-50'">
                <td class="px-2 py-1 tabular-nums">{{ carNo(r.car) }}</td>
                <td class="px-2 py-1">{{ nameOf(r.section) }}<span v-if="r.show_only" class="ml-2 text-gray-500">表示のみ</span></td>
                <td class="px-2 py-1 tabular-nums">{{ r.from ? day(r.from) : '記録の前から' }}</td>
                <td class="px-2 py-1 tabular-nums">{{ r.to ? day(r.to) : '今も' }}</td>
                <td class="px-2 py-1 text-gray-600">{{ r.by ? `${r.by} が直した` : '自動' }}</td>
                <td class="px-2 py-1 whitespace-nowrap text-right">
                  <button class="text-blue-700 hover:underline disabled:opacity-40" :disabled="busy" @click="edit(r)">直す</button>
                  <button class="ml-3 text-red-700 hover:underline disabled:opacity-40" :disabled="busy" @click="remove(r)">消す</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </main>
  </div>
</template>
