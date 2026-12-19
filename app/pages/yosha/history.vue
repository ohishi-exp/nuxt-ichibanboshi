<script setup lang="ts">
/** 日ごとのデータの記録。月を選び、いつ何が変わったかを見る。いちばん新しい版がその月の最終データ */
import type { HistoryRun, HistoryVersion, NotifyTarget, RowDiff } from '#shared/utils/yoshaHistory'
import type { YoshaRow } from '#shared/utils/yoshaRules'

const { fy } = useYoshaFy()
const thisMonth = jstDate(new Date()).slice(0, 7)
const months = monthsBack(thisMonth, 24)
const month = ref(thisMonth)
const versions = ref<HistoryVersion[]>([])
const run = ref<HistoryRun | null>(null)
const loading = ref(false)
const updating = ref(false)
const error = ref('')
const notice = ref('')

async function load() {
  const want = month.value
  loading.value = true
  error.value = ''
  versions.value = []
  picked.value = ''
  try {
    const res = await $fetch<{ versions: HistoryVersion[], run: HistoryRun | null }>(`/api/yosha/history?month=${want}`)
    if (month.value === want) { versions.value = res.versions; run.value = res.run }
  } catch {
    if (month.value === want) error.value = '記録を読み込めませんでした'
  } finally {
    if (month.value === want) loading.value = false
  }
}
watch(month, () => { notice.value = ''; load() })
onMounted(load)

async function update() {
  const want = month.value
  updating.value = true
  error.value = ''
  notice.value = ''
  try {
    const res = await $fetch<{ versions: HistoryVersion[], failed: string[], changed: boolean }>(`/api/yosha/history?month=${want}`, { method: 'POST' })
    if (month.value !== want) return
    versions.value = res.versions
    picked.value = ''
    notice.value = res.changed ? '変わったところがあったので、今日の版を残しました。' : '前の版から変わっていません。'
    if (res.failed.length) error.value = `読み直せなかった営業所があります (${res.failed.map(failText).join('・')})。前のデータのままです。`
  } catch {
    error.value = '更新できませんでした。時間をおいてもう一度押してください'
  } finally {
    updating.value = false
  }
}

// ── 毎朝の通知の宛先 ──
const notifyOpen = ref(false)
const choices = ref<NotifyTarget[]>([])
const chosen = ref<string[]>([])
const notifyBusy = ref(false)
const notifyMessage = ref('')
const sample = ref('')
const notifyError = ref('')
const keyOf = (t: NotifyTarget) => `${t.kind}:${t.id}`
async function openNotify() {
  notifyOpen.value = !notifyOpen.value
  if (!notifyOpen.value) return
  notifyBusy.value = true
  notifyMessage.value = ''
  notifyError.value = ''
  try {
    const res = await $fetch<{ choices: NotifyTarget[], targets: NotifyTarget[], sample: string }>('/api/yosha/notify')
    // 一覧から消えた宛先も出して、外せるようにする
    choices.value = [...res.choices, ...res.targets.filter(t => !res.choices.some(c => keyOf(c) === keyOf(t)))]
    chosen.value = res.targets.map(keyOf)
    sample.value = res.sample
  } catch {
    notifyError.value = '宛先を読み込めませんでした'
  } finally {
    notifyBusy.value = false
  }
}
async function saveNotify(test: boolean) {
  notifyBusy.value = true
  notifyMessage.value = ''
  notifyError.value = ''
  try {
    const targets = choices.value.filter(t => chosen.value.includes(keyOf(t)))
    const res = await $fetch<{ failed: string[] }>('/api/yosha/notify', { method: 'POST', body: { targets, test } })
    if (res.failed.length) notifyError.value = `送れなかった宛先があります: ${res.failed.join('・')}`
    else notifyMessage.value = test ? '保存して、試しに送りました。' : '保存しました。'
  } catch {
    notifyError.value = '保存できませんでした'
  } finally {
    notifyBusy.value = false
  }
}

// ── 前の版との違い ──
type OfficeDiff = RowDiff & { office: number }
const picked = ref('')
const diff = ref<OfficeDiff[]>([])
const diffLoading = ref(false)
const diffError = ref('')
async function pick(i: number) {
  const to = versions.value[i]!.date
  const from = versions.value[i + 1]?.date
  if (!from) return
  if (picked.value === to) { picked.value = ''; return }
  picked.value = to
  diff.value = []
  diffError.value = ''
  diffLoading.value = true
  const want = month.value
  try {
    const res = await $fetch<{ offices: OfficeDiff[] }>(`/api/yosha/history/diff?month=${want}&from=${from}&to=${to}`)
    if (picked.value === to && month.value === want) diff.value = res.offices
  } catch {
    if (picked.value === to) diffError.value = '違いを読み込めませんでした'
  } finally {
    if (picked.value === to) diffLoading.value = false
  }
}

const officeName = (id: number) => YOSHA_OFFICES.find(o => o.id === id)?.name ?? String(id)
const failText = (f: string) => { const [m, o] = f.split('/'); return `${Number(m!.slice(5))}月 ${Number(o) ? officeName(Number(o)) : o}` }
const dateTime = (at: string) => new Date(at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const total = (v: HistoryVersion) => Object.values(v.totals).reduce<[number, number]>((a, t) => [a[0] + t[0], a[1] + t[1]], [0, 0])
const yen = (n: number) => n.toLocaleString('ja-JP')
const signed = (n: number) => `${n > 0 ? '+' : ''}${yen(n)}`
/** 変わった項目を「前 → 後」で */
const LABELS: [keyof YoshaRow, string][] = [['d', '日付'], ['p', '担当'], ['cn', '得意先'], ['yn', '傭車先'], ['i', '品名'], ['b', '備考'], ['a', '金額'], ['j', '実費'], ['s', '支払'], ['k', '請求区分']]
const changes = (b: YoshaRow, a: YoshaRow) => LABELS.filter(([k]) => b[k] !== a[k]).map(([k, l]) => `${l} ${b[k] || '(空欄)'} → ${a[k] || '(空欄)'}`).join('、')
const lines = (d: OfficeDiff) => [
  ...d.added.map(r => ({ type: '追加', r, note: '' })),
  ...d.removed.map(r => ({ type: '削除', r, note: '' })),
  ...d.changed.map(c => ({ type: '変更', r: c.after, note: changes(c.before, c.after) || 'そのほかの項目' })),
].sort((x, y) => x.r.d.localeCompare(y.r.d))
</script>

<template>
  <div class="min-h-screen bg-gray-100">
    <AppHeader title="日ごとのデータ" />
    <main class="max-w-7xl mx-auto px-4 py-6 space-y-4 text-sm">
      <div class="bg-white rounded-lg shadow p-4 flex flex-wrap items-center gap-3 sticky top-0 z-20">
        <NuxtLink :to="{ path: '/yosha', query: { fy } }" class="border rounded px-3 py-1 hover:bg-gray-100">← 傭車の表に戻る</NuxtLink>
        <label>月:
          <select v-model="month" :disabled="updating" class="border rounded px-2 py-1 ml-1">
            <option v-for="m in months" :key="m" :value="m">{{ m.slice(0, 4) }}年{{ Number(m.slice(5)) }}月</option>
          </select>
        </label>
        <button class="border rounded px-3 py-1 hover:bg-gray-100 disabled:opacity-40" :disabled="updating || loading" @click="update">
          {{ updating ? '一番星から読んでいます...' : 'この月を今すぐ更新' }}
        </button>
        <button class="ml-auto border rounded px-3 py-1 hover:bg-gray-100" :aria-expanded="notifyOpen" @click="openNotify">LINE WORKS の通知先</button>
        <span v-if="run" class="text-gray-500">自動の更新: {{ dateTime(run.at) }}</span>
      </div>
      <section v-if="notifyOpen" class="bg-white rounded-lg shadow p-4 space-y-3">
        <p class="text-gray-600">毎朝 7 時に、前の日の売上とその月の累計 (営業所・担当ごとの台数・金額・差益) を、印を付けた宛先に LINE WORKS で送ります。宛先の追加は「通知」のアプリで行います。</p>
        <div class="flex flex-wrap gap-2">
          <label v-for="t in choices" :key="keyOf(t)" class="border rounded px-3 py-1 flex items-center gap-2 cursor-pointer" :class="chosen.includes(keyOf(t)) && 'bg-blue-50 border-blue-500'">
            <input v-model="chosen" type="checkbox" :value="keyOf(t)"> {{ t.name }}<span class="text-xs text-gray-500">{{ t.kind === 'channel' ? 'トークルーム' : '個人' }}</span>
          </label>
        </div>
        <div class="flex items-center gap-3">
          <button class="bg-blue-600 text-white rounded px-4 py-1 disabled:opacity-40" :disabled="notifyBusy" @click="saveNotify(false)">保存</button>
          <button class="border rounded px-4 py-1 disabled:opacity-40" :disabled="notifyBusy || !chosen.length" @click="saveNotify(true)">保存して、試しに送る</button>
          <span v-if="notifyBusy" class="text-gray-500">お待ちください...</span>
          <span v-if="notifyMessage" class="text-green-700">{{ notifyMessage }}</span>
          <span v-if="notifyError" class="text-red-700">{{ notifyError }}</span>
        </div>
        <details v-if="sample" open>
          <summary class="cursor-pointer text-gray-600">送る内容の見本 (今あるデータの、きのうの分)</summary>
          <pre class="mt-2 bg-gray-50 border rounded p-3 whitespace-pre-wrap font-sans">{{ sample }}</pre>
        </details>
      </section>
      <p v-if="run?.notifyFailed?.length" class="bg-red-50 text-red-700 rounded p-3">{{ dateTime(run.at) }} の通知を送れなかった宛先があります: {{ run.notifyFailed.join('・') }}</p>
      <p v-if="run?.failed.length" class="bg-red-50 text-red-700 rounded p-3">
        {{ dateTime(run.at) }} の自動の更新で、読み直せなかったものがあります: {{ run.failed.map(failText).join('・') }}
      </p>
      <p v-if="error" class="bg-red-50 text-red-700 rounded p-3">{{ error }}</p>
      <p v-if="notice" class="bg-green-50 text-green-800 rounded p-3">{{ notice }}</p>

      <section class="bg-white rounded-lg shadow p-4">
        <p class="text-gray-600 mb-3">毎朝 7 時に一番星から読み直し、前の版から変わっていれば前の日のデータとして残します。いちばん上がこの月の最終データです。売上の条件を当てはめる前の、一番星そのままの数字です。</p>
        <p v-if="loading" class="py-6 text-center text-gray-500">読み込み中...</p>
        <p v-else-if="!versions.length" class="py-6 text-center text-gray-500">この月の記録はまだありません</p>
        <table v-else class="w-full">
          <thead class="bg-gray-100 text-left"><tr><th class="px-2 py-1">日</th><th class="px-2 py-1 text-right">件数</th><th class="px-2 py-1 text-right">金額 (円)</th><th class="px-2 py-1 text-right">前の版との差</th><th class="px-2 py-1" /></tr></thead>
          <tbody>
            <template v-for="(v, i) in versions" :key="v.date">
              <tr class="border-t" :class="i === 0 && 'bg-blue-50 font-semibold'">
                <td class="px-2 py-2">{{ v.date }} <span v-if="i === 0" class="ml-1 text-xs bg-blue-600 text-white rounded px-1">最終データ</span></td>
                <td class="px-2 py-2 text-right tabular-nums">{{ yen(total(v)[0]) }}</td>
                <td class="px-2 py-2 text-right tabular-nums">{{ yen(total(v)[1]) }}</td>
                <td class="px-2 py-2 text-right tabular-nums">
                  <template v-if="versions[i + 1]">{{ signed(total(v)[0] - total(versions[i + 1]!)[0]) }}件 / {{ signed(total(v)[1] - total(versions[i + 1]!)[1]) }}円</template>
                  <template v-else>最初の記録</template>
                </td>
                <td class="px-2 py-2"><button v-if="versions[i + 1]" class="text-blue-700 hover:underline" :aria-expanded="picked === v.date" @click="pick(i)">{{ picked === v.date ? '閉じる' : '何が変わったか' }}</button></td>
              </tr>
              <tr v-if="picked === v.date">
                <td colspan="5" class="px-2 pb-4">
                  <p v-if="diffLoading" class="text-gray-500">読み込み中...</p>
                  <p v-else-if="diffError" class="text-red-700">{{ diffError }}</p>
                  <div v-for="d in diff" v-else :key="d.office" class="mt-2 overflow-x-auto">
                    <h3 class="font-semibold">{{ officeName(d.office) }}　追加 {{ d.added.length }}・削除 {{ d.removed.length }}・変更 {{ d.changed.length }}</h3>
                    <table class="w-full">
                      <thead class="bg-gray-50 text-left"><tr><th class="px-2 py-1" /><th class="px-2 py-1">売上日</th><th class="px-2 py-1">担当</th><th class="px-2 py-1">得意先 → 傭車先 / 品名</th><th class="px-2 py-1 text-right">金額</th><th class="px-2 py-1">備考 / 変わったところ</th></tr></thead>
                      <tbody>
                        <tr v-for="(l, n) in lines(d)" :key="n" class="border-t align-top">
                          <td class="px-2 py-1 whitespace-nowrap" :class="{ 追加: 'text-green-700', 削除: 'text-red-700', 変更: 'text-amber-700' }[l.type]">{{ l.type }}</td>
                          <td class="px-2 py-1 whitespace-nowrap">{{ l.r.d }}</td><td class="px-2 py-1 whitespace-nowrap">{{ l.r.p }}</td>
                          <td class="px-2 py-1">{{ l.r.cn }} → {{ l.r.yn || '(自社)' }} / {{ l.r.i }}</td>
                          <td class="px-2 py-1 text-right tabular-nums">{{ yen(l.r.a) }}</td>
                          <td class="px-2 py-1">{{ l.note || l.r.b }}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </section>
    </main>
  </div>
</template>
