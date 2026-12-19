<script setup lang="ts">
/**
 * 「傭車 台数・売上」の表の売上の条件: 警告の判断・得意先＋品名・二重計上の組・事務員。
 * ここで変えても一番星とダッシュボードの数字は変わらない。保存すると表にすぐ反映される (再計算は要らない)。
 */
import type { ItemRule, RowRule, YoshaRules, YoshaWarning } from '#shared/utils/yoshaRules'

interface Item { c: string, cn: string, i: string, n: number, a: number, people: string[] }
interface Res { rules: YoshaRules, version: string, missing: string[], people: { name: string, office: number }[], warnings: YoshaWarning[], items: Item[] }

const today = new Date()
const thisFy = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1
const fy = ref(thisFy)
const tab = ref<'warn' | 'item' | 'lump' | 'blank' | 'clerk'>('warn')
const data = ref<Res | null>(null)
const rules = ref<YoshaRules | null>(null)
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const saved = ref(false)
const snapshot = ref('')
const dirty = computed(() => !!rules.value && JSON.stringify(rules.value) !== snapshot.value)

function take(r: YoshaRules, version: string) {
  rules.value = structuredClone(r)
  snapshot.value = JSON.stringify(r)
  if (data.value) data.value.version = version
}
const reason = (e: unknown) => {
  const x = e as { data?: { message?: string }, message?: string }
  return x.data?.message || x.message || String(e)
}

async function load() {
  const want = fy.value
  loading.value = true
  error.value = ''
  saved.value = false
  try {
    const res = await $fetch<Res>(`/api/yosha/check?fy=${want}`)
    if (want !== fy.value) return
    data.value = res
    take(res.rules, res.version)
  } catch (e) {
    if (want === fy.value) error.value = `読み込めませんでした: ${reason(e)}`
  } finally {
    if (want === fy.value) loading.value = false
  }
}
onMounted(load)

function changeFy(ev: Event) {
  const el = ev.target as HTMLSelectElement
  if (dirty.value && !window.confirm('保存していない変更があります。捨てて年度を変えますか?')) {
    el.value = String(fy.value)
    return
  }
  fy.value = Number(el.value)
  load()
}
onBeforeRouteLeave(() => !dirty.value || window.confirm('保存していない変更があります。捨てて移動しますか?'))

async function save() {
  if (!rules.value || !data.value) return
  saving.value = true
  error.value = ''
  try {
    const res = await $fetch<{ rules: YoshaRules, version: string }>('/api/yosha/rules', { method: 'POST', body: { rules: rules.value, version: data.value.version } })
    take(res.rules, res.version)
    saved.value = true
  } catch (e) {
    error.value = `保存できませんでした: ${reason(e)}`
  } finally {
    saving.value = false
  }
}
watch(dirty, (d) => { if (d) saved.value = false })

const officeName = (id: number) => YOSHA_OFFICES.find(o => o.id === id)?.name ?? ''
const yen = (n: number) => n.toLocaleString('ja-JP')
const people = computed(() => [...(data.value?.people ?? [])].sort((a, b) =>
  YOSHA_OFFICES.findIndex(o => o.id === a.office) - YOSHA_OFFICES.findIndex(o => o.id === b.office) || a.name.localeCompare(b.name, 'ja')))

// ── 警告 ──
const showDecided = ref(false)
const TYPE = { name: '振替先に入っていない', note: '備考と担当が違う', lump: '二重計上の疑い' } as const
const warnings = computed(() => (data.value?.warnings ?? []).filter(w => showDecided.value || !rules.value?.rows[w.key] || !w.decided))
const left = computed(() => (data.value?.warnings ?? []).filter(w => !rules.value?.rows[w.key]).length)
/** 選んだ担当 (判断する前の候補) */
const target = reactive<Record<string, string>>({})
const targetOf = (w: YoshaWarning) => target[w.key] ?? rules.value?.rows[w.key]?.person ?? w.guess

function decide(w: YoshaWarning, action: RowRule['action']) {
  if (!rules.value) return
  const rule: RowRule = { action }
  if (action === 'move' || action === 'add') {
    const p = people.value.find(x => x.name === targetOf(w))
    if (!p) return
    rule.office = p.office
    rule.person = p.name
  }
  rules.value.rows[w.key] = rule
}
function undo(key: string) { if (rules.value) delete rules.value.rows[key] }
/** 同じ営業所・同じ書き方の、まだ決めていない行 */
const sameOf = (w: YoshaWarning) => (data.value?.warnings ?? []).filter(x =>
  x.key !== w.key && x.type === w.type && x.type !== 'lump' && x.office === w.office && x.row.b.trim() === w.row.b.trim() && !rules.value?.rows[x.key])
function applySame(w: YoshaWarning) {
  const r = rules.value?.rows[w.key]
  if (r) for (const x of sameOf(w)) rules.value!.rows[x.key] = { action: r.action, office: r.office, person: r.person }
}
const decisionText = (r: RowRule) => ({
  exclude: '売上に入れない', ok: 'このままでよい', move: `${r.person}の売上に移す`, add: `${r.person}にも入れる`,
})[r.action]

// ── 得意先＋品名 ──
const query = ref('')
const onlyOut = ref(false)
const norm = (s: string) => s.replace(/[\s\u3000]/g, '')
const exact = (x: { c: string, i: string }) => rules.value?.items.find(r => r.c === x.c && norm(r.i) === norm(x.i))
const common = (x: { i: string }) => rules.value?.items.find(r => !r.c && norm(r.i) === norm(x.i))
const included = (x: Item) => (exact(x) ?? common(x))?.include ?? true
const items = computed(() => {
  const q = norm(query.value)
  return (data.value?.items ?? []).filter(x => norm(x.i)
    && (!q || norm(`${x.cn}${x.i}${x.people.join('')}`).includes(q)) && (!onlyOut.value || !included(x)))
})
function setItem(x: Item, include: boolean) {
  if (!rules.value) return
  const rest = rules.value.items.filter(r => r !== exact(x))
  // 既定 (全得意先の設定、無ければ「入れる」) と同じなら設定を残さない
  const base = common(x)?.include ?? true
  const next: ItemRule[] = include === base ? rest : [...rest, { c: x.c, cn: x.cn, i: x.i, include }]
  rules.value.items = next
}

// ── 二重計上の組 ──
const newLump = reactive({ pair: '', min: 1000000 })
const pairs = computed(() => {
  const m = new Map<string, { c: string, cn: string, y: string, yn: string }>()
  for (const w of data.value?.warnings ?? []) if (w.type === 'lump') m.set(`${w.row.c}|${w.row.y}`, w.row)
  return [...m].filter(([k]) => !rules.value?.lumps.some(l => `${l.c}|${l.y}` === k)).map(([key, v]) => ({ key, ...v }))
})
function addLump() {
  const p = pairs.value.find(x => x.key === newLump.pair)
  if (!p || !(newLump.min > 0)) return
  rules.value?.lumps.push({ c: p.c, cn: p.cn, y: p.y, yn: p.yn, min: newLump.min })
  newLump.pair = ''
}

// ── 備考が空欄の行 ──
const splitWords = (s: string) => [...new Set(s.split(/[、,，\s\u3000]+/).filter(Boolean))]
function setWords(i: number, s: string) {
  const w = splitWords(s)
  if (w.length) rules.value!.blanks[i]!.words = w
}
const newBlank = reactive({ from: '', words: '', person: '' })
function addBlank() {
  const from = people.value.find(p => p.name === newBlank.from)
  const words = splitWords(newBlank.words)
  if (!from || !newBlank.person || !words.length) return
  rules.value!.blanks.push({ office: from.office, from: from.name, words, person: newBlank.person })
  Object.assign(newBlank, { from: '', words: '', person: '' })
}

function toggleClerk(name: string) {
  if (!rules.value) return
  const c = rules.value.clerks
  rules.value.clerks = c.includes(name) ? c.filter(x => x !== name) : [...c, name]
}
</script>

<template>
  <div class="min-h-screen bg-gray-100">
    <AppHeader title="売上の条件">
      <template #extra><NuxtLink to="/yosha" class="text-sm text-blue-600 hover:underline">← 傭車の表に戻る</NuxtLink></template>
    </AppHeader>
    <main class="max-w-7xl mx-auto px-4 py-6 space-y-4 text-sm">
      <div class="bg-white rounded-lg shadow p-4 flex flex-wrap items-center gap-3 sticky top-0 z-20">
        <label>年度:
          <select :value="fy" class="border rounded px-2 py-1 ml-1" @change="changeFy">
            <option v-for="n in 3" :key="n" :value="thisFy - n + 1">{{ thisFy - n + 1 }}年度</option>
          </select>
        </label>
        <div class="flex border rounded overflow-hidden" role="tablist">
          <button
            v-for="[k, label] in ([['warn', `警告 (${left})`], ['item', '得意先＋品名'], ['lump', '二重計上の組'], ['blank', '備考が空欄'], ['clerk', '事務員']] as const)"
            :key="k" role="tab" :aria-selected="tab === k" class="px-3 py-1"
            :class="tab === k ? 'bg-blue-600 text-white' : 'hover:bg-gray-100'" @click="tab = k"
          >{{ label }}</button>
        </div>
        <span class="ml-auto text-gray-500">
          <template v-if="dirty">保存していない変更があります</template>
          <template v-else-if="saved">保存しました</template>
          <template v-else-if="rules?.updated_at">最終保存 {{ new Date(rules.updated_at).toLocaleString('ja-JP') }} {{ rules.updated_by }}</template>
        </span>
        <button class="bg-blue-600 text-white px-4 py-1 rounded disabled:opacity-40" :disabled="!dirty || saving" @click="save">
          {{ saving ? '保存中...' : '保存' }}
        </button>
      </div>

      <p v-if="error" class="bg-red-50 text-red-700 rounded p-3">{{ error }} <button class="underline ml-2" @click="load">読み直す</button></p>
      <p v-if="data?.missing.length" class="bg-yellow-50 text-yellow-800 rounded p-3">
        {{ data.missing.map(m => `${Number(m.slice(5))}月`).join('・') }} は明細がまだ無いので、警告や品名に出ません。<NuxtLink to="/admin/recalc" class="underline">再計算</NuxtLink> すると出ます。
      </p>
      <p v-if="loading" class="bg-white rounded-lg shadow p-8 text-center text-gray-500">読み込み中...</p>

      <template v-else-if="rules && data">
        <section v-if="tab === 'warn'" class="bg-white rounded-lg shadow p-4">
          <div class="flex flex-wrap gap-3 mb-2">
            <p class="text-gray-600">一番星は直さず、この表の中だけで読み替えます。</p>
            <label class="ml-auto flex items-center gap-1 cursor-pointer"><input v-model="showDecided" type="checkbox"> 判断済みも出す</label>
          </div>
          <p v-if="!warnings.length" class="py-6 text-center text-gray-500">判断が要る行はありません</p>
          <div v-else class="overflow-x-auto">
            <table class="w-full">
              <thead class="bg-gray-100 text-left whitespace-nowrap">
                <tr><th class="px-2 py-1">日 / 営業所</th><th class="px-2 py-1">今の担当</th><th class="px-2 py-1">得意先 → 傭車先 / 品名</th><th class="px-2 py-1 text-right">金額</th><th class="px-2 py-1">備考 (一番星のまま) と警告</th><th class="px-2 py-1">判断</th></tr>
              </thead>
              <tbody>
                <tr v-for="w in warnings" :key="w.key" class="border-t align-top" :class="rules.rows[w.key] && 'bg-green-50'">
                  <td class="px-2 py-2 whitespace-nowrap">{{ w.row.d }}<br>{{ officeName(w.office) }}</td>
                  <td class="px-2 py-2 whitespace-nowrap">{{ w.row.p }}</td>
                  <td class="px-2 py-2">{{ w.row.cn }} → {{ w.row.yn || '(自社)' }}<br><span class="text-gray-500">{{ w.row.i }}</span></td>
                  <td class="px-2 py-2 text-right tabular-nums">{{ yen(w.row.a) }}</td>
                  <td class="px-2 py-2 min-w-72">
                    <p class="text-base font-bold whitespace-pre-wrap break-all">{{ w.row.b || '(備考は空欄)' }}</p>
                    <p class="mt-1 text-gray-600"><span class="text-xs bg-amber-100 text-amber-900 rounded px-1">{{ TYPE[w.type] }}</span> {{ w.message }}</p>
                  </td>
                  <td class="px-2 py-2 min-w-64">
                    <div v-if="rules.rows[w.key]">
                      <strong>{{ decisionText(rules.rows[w.key]!) }}</strong>
                      <button class="ml-2 text-blue-600 hover:underline" @click="undo(w.key)">取り消す</button>
                      <button v-if="sameOf(w).length" class="block text-blue-600 hover:underline" @click="applySame(w)">同じ書き方の {{ sameOf(w).length }} 件も同じにする</button>
                      <span v-if="rules.rows[w.key]!.by" class="block text-xs text-gray-500">{{ rules.rows[w.key]!.by }}</span>
                    </div>
                    <div v-else class="flex flex-wrap gap-1 items-center">
                      <template v-if="w.type !== 'lump'">
                        <select :value="targetOf(w)" class="border rounded px-1 py-0.5" aria-label="正しい担当" @change="target[w.key] = ($event.target as HTMLSelectElement).value">
                          <option value="">担当を選ぶ</option>
                          <option v-for="p in people" :key="p.name" :value="p.name">{{ officeName(p.office) }} {{ p.name }}</option>
                        </select>
                        <button class="border rounded px-2 py-0.5 hover:bg-gray-100 disabled:opacity-40" :disabled="!targetOf(w)" @click="decide(w, w.type === 'name' ? 'add' : 'move')">
                          {{ w.type === 'name' ? 'この担当にも入れる' : 'この担当に移す' }}
                        </button>
                      </template>
                      <button v-else class="border rounded px-2 py-0.5 hover:bg-gray-100" @click="decide(w, 'exclude')">売上に入れない</button>
                      <button class="border rounded px-2 py-0.5 hover:bg-gray-100" @click="decide(w, 'ok')">{{ w.type === 'lump' ? 'このままでよい' : `このまま (${w.row.p}だけ)` }}</button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section v-else-if="tab === 'item'" class="bg-white rounded-lg shadow p-4">
          <div class="flex flex-wrap gap-3 items-center mb-2">
            <input v-model="query" type="search" placeholder="得意先・品名・担当で探す (例: 倉庫保管料)" class="border rounded px-3 py-1 w-80">
            <label class="flex items-center gap-1 cursor-pointer"><input v-model="onlyOut" type="checkbox"> 入れないものだけ</label>
            <span class="text-gray-500">{{ items.length }} 件<template v-if="items.length > 200"> (上から 200 件を表示)</template></span>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full">
              <thead class="bg-gray-100 text-left"><tr><th class="px-2 py-1">売上に</th><th class="px-2 py-1">得意先</th><th class="px-2 py-1">品名</th><th class="px-2 py-1">担当</th><th class="px-2 py-1 text-right">件数</th><th class="px-2 py-1 text-right">金額</th></tr></thead>
              <tbody>
                <tr v-for="x in items.slice(0, 200)" :key="`${x.c}|${x.i}`" class="border-t" :class="!included(x) && 'bg-gray-100 text-gray-500'">
                  <td class="px-2 py-1">
                    <select :value="included(x) ? '1' : '0'" class="border rounded px-1 py-0.5" :aria-label="`${x.cn} ${x.i} を売上に`" @change="setItem(x, ($event.target as HTMLSelectElement).value === '1')">
                      <option value="1">入れる</option><option value="0">入れない</option>
                    </select>
                  </td>
                  <td class="px-2 py-1">{{ x.cn || x.c }}</td><td class="px-2 py-1">{{ x.i }}</td><td class="px-2 py-1">{{ x.people.slice(0, 4).join('・') }}{{ x.people.length > 4 ? ' ほか' : '' }}</td>
                  <td class="px-2 py-1 text-right tabular-nums">{{ x.n }}</td><td class="px-2 py-1 text-right tabular-nums">{{ yen(x.a) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section v-else-if="tab === 'lump'" class="bg-white rounded-lg shadow p-4 space-y-3">
          <p class="text-gray-600">毎日の行と、まとめの行の両方が入っている得意先・傭車先です。この組の「非請求」でない大きな行を売上から外します。毎日の行が 0 円の月は外しません。</p>
          <table class="w-full">
            <thead class="bg-gray-100 text-left"><tr><th class="px-2 py-1">得意先</th><th class="px-2 py-1">傭車先</th><th class="px-2 py-1">外す金額 (円以上)</th><th /></tr></thead>
            <tbody>
              <tr v-for="(l, i) in rules.lumps" :key="`${l.c}|${l.y}`" class="border-t">
                <td class="px-2 py-1">{{ l.cn }}</td><td class="px-2 py-1">{{ l.yn }}</td>
                <td class="px-2 py-1"><input v-model.number="l.min" type="number" min="1" step="10000" class="border rounded px-2 py-0.5 w-36 text-right" :aria-label="`${l.cn} の外す金額`"></td>
                <td class="px-2 py-1"><button class="text-red-700 hover:underline" @click="rules.lumps.splice(i, 1)">外す</button></td>
              </tr>
            </tbody>
          </table>
          <div v-if="pairs.length" class="flex flex-wrap gap-2 items-center">
            <select v-model="newLump.pair" class="border rounded px-2 py-1"><option value="">警告に出ている組から足す</option><option v-for="p in pairs" :key="p.key" :value="p.key">{{ p.cn }} → {{ p.yn }}</option></select>
            <input v-model.number="newLump.min" type="number" min="1" step="10000" class="border rounded px-2 py-1 w-36 text-right" aria-label="外す金額"> 円以上
            <button class="border rounded px-3 py-1 hover:bg-gray-100 disabled:opacity-40" :disabled="!newLump.pair" @click="addLump">足す</button>
          </div>
          <div>
            <h2 class="font-semibold mt-4">担当が決まっている得意先・傭車先</h2>
            <ul class="list-disc pl-5"><li v-for="a in rules.assigns" :key="`${a.c}|${a.y}`">{{ a.cn }} → {{ a.yn }}: {{ officeName(a.office) }} {{ a.person }}</li></ul>
          </div>
        </section>

        <section v-else-if="tab === 'blank'" class="bg-white rounded-lg shadow p-4 space-y-3">
          <p class="text-gray-600">備考に担当名が無い行は、入力した人の売上になります。品名か得意先に次の語句を含むものは、決めた担当に入れます。</p>
          <table class="w-full">
            <thead class="bg-gray-100 text-left"><tr><th class="px-2 py-1">入力した人</th><th class="px-2 py-1">語句 (「、」で区切る)</th><th class="px-2 py-1">入れる担当</th><th /></tr></thead>
            <tbody>
              <tr v-for="(b, i) in rules.blanks" :key="i" class="border-t">
                <td class="px-2 py-1 whitespace-nowrap">{{ officeName(b.office) }} {{ b.from }}</td>
                <td class="px-2 py-1"><input :value="b.words.join('、')" class="border rounded px-2 py-0.5 w-full" :aria-label="`${b.from}の語句`" @change="setWords(i, ($event.target as HTMLInputElement).value)"></td>
                <td class="px-2 py-1">
                  <select v-model="b.person" class="border rounded px-1 py-0.5" aria-label="入れる担当">
                    <option v-for="p in people.filter(x => x.office === b.office)" :key="p.name" :value="p.name">{{ p.name }}</option>
                  </select>
                </td>
                <td class="px-2 py-1"><button class="text-red-700 hover:underline" @click="rules.blanks.splice(i, 1)">外す</button></td>
              </tr>
            </tbody>
          </table>
          <div class="flex flex-wrap gap-2 items-center">
            <select v-model="newBlank.from" class="border rounded px-2 py-1"><option value="">入力した人</option><option v-for="p in people" :key="p.name" :value="p.name">{{ officeName(p.office) }} {{ p.name }}</option></select>
            <input v-model="newBlank.words" placeholder="語句 (例: 肉牛、乳牛)" class="border rounded px-2 py-1 w-72">
            <select v-model="newBlank.person" class="border rounded px-2 py-1">
              <option value="">入れる担当</option>
              <option v-for="p in people.filter(x => x.office === people.find(y => y.name === newBlank.from)?.office)" :key="p.name" :value="p.name">{{ p.name }}</option>
            </select>
            <button class="border rounded px-3 py-1 hover:bg-gray-100" @click="addBlank">足す</button>
          </div>
        </section>

        <section v-else class="bg-white rounded-lg shadow p-4">
          <p class="text-gray-600 mb-3">印を付けた人が備考の「A→B」の A にいる行は、B さん自身の売上として扱い、A さんには入れません。印の無い人は配車担当です。</p>
          <div class="flex flex-wrap gap-x-6 gap-y-2">
            <label v-for="p in people" :key="p.name" class="flex items-center gap-1 cursor-pointer">
              <input type="checkbox" :checked="rules.clerks.includes(p.name)" @change="toggleClerk(p.name)"> {{ officeName(p.office) }} {{ p.name }}
            </label>
          </div>
        </section>
      </template>
    </main>
  </div>
</template>
