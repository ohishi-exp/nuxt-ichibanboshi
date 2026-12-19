<script setup lang="ts">
/** Excel に書き込んだときの控え (前と後) の一覧。`refresh` が変わったら読み直す */
import type { ExcelBackup } from '#shared/utils/excelBackup'

const props = defineProps<{ refresh: number }>()
const open = ref(false)
const files = ref<ExcelBackup[] | null>(null)
const error = ref('')
/** 指定した日時 (空なら全部を出す)。datetime-local の「2026-12-19T17:30」 */
const when = ref('')
const shown = computed(() => (when.value ? backupsAt(files.value ?? [], when.value.replace('T', ' ')) : files.value ?? []))
const oldest = computed(() => files.value?.at(-1)?.at ?? '')
async function load() {
  error.value = ''
  try {
    files.value = (await $fetch<{ files: ExcelBackup[] }>('/api/excel-backup')).files
  } catch {
    error.value = '控えの一覧を読み込めませんでした'
  }
}
watch([open, () => props.refresh], () => { if (open.value) load() })
async function get(f: ExcelBackup) {
  error.value = ''
  try {
    const data = await $fetch<ArrayBuffer>('/api/excel-backup', { query: { key: f.key }, responseType: 'arrayBuffer' })
    if (await sha256Hex(data) !== f.hash) throw new Error('hash')
    download(new Uint8Array(data), f.name.replace(/\.xlsx$/i, '') + ` (${f.kind === 'before' ? '書く前' : '書いた後'} ${f.at.replace(/\D/g, '')}).xlsx`)
  } catch {
    error.value = 'ダウンロードできませんでした。1 か月たって消えたか、通信が切れています'
  }
}
</script>

<template>
  <section class="bg-white rounded-lg shadow p-4">
    <button class="font-semibold flex items-center gap-2" :aria-expanded="open" @click="open = !open"><span aria-hidden="true">{{ open ? '▼' : '▶' }}</span>書き込みの控え (1 か月分)</button>
    <template v-if="open">
      <p class="mt-2 text-gray-500">書き込むたびに、書く前と書いた後の Excel を残しています。1 か月たつと自動で消えます。元に戻すときは「書く前」をダウンロードして使います。</p>
      <p v-if="error" class="mt-2 bg-red-50 text-red-700 rounded p-3">{{ error }}</p>
      <p v-else-if="!files" class="mt-2 text-gray-500">読み込んでいます...</p>
      <p v-else-if="!files.length" class="mt-2 text-gray-600">まだありません。</p>
      <div v-if="files?.length" class="mt-3 flex flex-wrap items-center gap-3">
        <label>日時を指定 <input v-model="when" type="datetime-local" class="border rounded px-2 py-1"></label>
        <button v-if="when" class="text-blue-700 hover:underline" @click="when = ''">全部を出す</button>
        <span class="text-gray-500">{{ when ? 'その日時の時点の Excel です。書き込みと書き込みの間に Excel で直した分は、次に書き込んだときの「書く前」に入っています。' : `${oldest.slice(0, 16)} からの控えがあります。` }}</span>
      </div>
      <p v-if="files?.length && !shown.length" class="mt-2 text-gray-600">その日時の控えはありません。</p>
      <div v-if="shown.length" class="overflow-x-auto mt-2">
        <table class="w-full">
          <thead class="bg-gray-100 text-left whitespace-nowrap"><tr><th class="px-2 py-1">書き込んだ日時</th><th class="px-2 py-1">前・後</th><th class="px-2 py-1">ファイル</th><th class="px-2 py-1">書いた人</th><th class="px-2 py-1">ハッシュ</th><th class="px-2 py-1" /></tr></thead>
          <tbody>
            <tr v-for="f in shown" :key="f.key" class="border-t">
              <td class="px-2 py-1 tabular-nums whitespace-nowrap">{{ f.at }}</td>
              <td class="px-2 py-1 whitespace-nowrap">{{ f.kind === 'before' ? '書く前' : '書いた後' }}</td>
              <td class="px-2 py-1">{{ f.name }}</td>
              <td class="px-2 py-1">{{ f.by }}</td>
              <td class="px-2 py-1 font-mono text-xs" :title="f.hash">{{ f.hash.slice(0, 12) }}</td>
              <td class="px-2 py-1 text-right"><button class="text-blue-700 hover:underline whitespace-nowrap" @click="get(f)">ダウンロード</button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>
</template>
