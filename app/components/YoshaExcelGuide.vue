<script setup lang="ts">
/** 「Excel に書き込む」の手順 (図つき)。閉じたら、次に開いたときも閉じておく */
const KEY = 'ichibanboshi:yosha:excel-guide'
const open = ref(true)
onMounted(() => { open.value = localStorage.getItem(KEY) !== 'closed' })
function toggle() {
  open.value = !open.value
  localStorage.setItem(KEY, open.value ? 'open' : 'closed')
}
</script>

<template>
  <section class="bg-white rounded-lg shadow p-4">
    <button class="font-semibold flex items-center gap-2" :aria-expanded="open" @click="toggle"><span aria-hidden="true">{{ open ? '▼' : '▶' }}</span>書き込みの手順</button>
    <template v-if="open">
      <ol class="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <li class="guide">
          <svg viewBox="0 0 160 96" aria-hidden="true">
            <rect x="18" y="10" width="124" height="76" rx="6" class="paper" />
            <path d="M18 28h124" class="line" />
            <text x="80" y="23" text-anchor="middle" class="t b">12月</text>
            <g v-for="(d, i) in [15, 16, 17, 18, 19, 20]" :key="d">
              <rect :x="28 + (i % 3) * 37" :y="35 + Math.floor(i / 3) * 24" width="30" height="18" rx="3" :class="d === 17 || d === 18 ? 'on' : 'cell'" />
              <text :x="43 + (i % 3) * 37" :y="48 + Math.floor(i / 3) * 24" text-anchor="middle" class="t" :class="(d === 17 || d === 18) && 'w'">{{ d }}</text>
            </g>
          </svg>
          <h3><b>1</b>日を選ぶ</h3>
          <p>取り込みたい日に印を付けます。<strong>何日でも</strong>選べます。</p>
        </li>
        <li class="guide">
          <svg viewBox="0 0 160 96" aria-hidden="true">
            <path d="M14 24a5 5 0 0 1 5-5h34l9 10h79a5 5 0 0 1 5 5v46a5 5 0 0 1-5 5H19a5 5 0 0 1-5-5z" class="folder" />
            <rect x="36" y="40" width="88" height="34" rx="4" class="paper" />
            <rect x="42" y="47" width="20" height="20" rx="3" class="xl" /><text x="52" y="62" text-anchor="middle" class="t b w">X</text>
            <text x="69" y="55" class="t s">売上日計表</text><text x="69" y="67" class="t s">更新用.xlsx</text>
          </svg>
          <h3><b>2</b>Excel を選ぶ</h3>
          <p>共有フォルダのファイルを選びます。次からは覚えています。<strong>Excel で開いている人がいたら、先に閉じてもらいます。</strong></p>
        </li>
        <li class="guide">
          <svg viewBox="0 0 160 96" aria-hidden="true">
            <text x="46" y="16" text-anchor="middle" class="t s">今の Excel</text><text x="116" y="16" text-anchor="middle" class="t s">書く数字</text>
            <rect x="14" y="23" width="64" height="20" rx="3" class="cell" /><text x="46" y="37" text-anchor="middle" class="t g">(空き)</text>
            <rect x="14" y="50" width="64" height="20" rx="3" class="red" /><text x="46" y="64" text-anchor="middle" class="t">110,001</text>
            <rect x="84" y="23" width="64" height="20" rx="3" class="cell" /><text x="116" y="37" text-anchor="middle" class="t b">331,500</text>
            <rect x="84" y="50" width="64" height="20" rx="3" class="red" /><text x="116" y="64" text-anchor="middle" class="t b">110,500</text>
            <text x="80" y="88" text-anchor="middle" class="t s r">赤 = すでに数字がある (上書き)</text>
          </svg>
          <h3><b>3</b>比べる</h3>
          <p>一番星から最新を読み (30 秒ほど)、違うところを並べます。<strong>まだ書き込みません。</strong></p>
        </li>
        <li class="guide">
          <svg viewBox="0 0 160 96" aria-hidden="true">
            <rect x="10" y="12" width="84" height="66" rx="5" class="paper" />
            <text x="52" y="30" text-anchor="middle" class="t s">書き込みますか?</text>
            <text x="52" y="44" text-anchor="middle" class="t s r">上書き 3 か所</text>
            <rect x="28" y="53" width="48" height="17" rx="3" class="on" /><text x="52" y="65" text-anchor="middle" class="t w s">OK</text>
            <path d="M98 45h12m-4-4 4 4-4 4" class="arrow" />
            <rect x="115" y="14" width="36" height="28" rx="3" class="xl" /><text x="133" y="32" text-anchor="middle" class="t w s">更新用</text>
            <rect x="115" y="50" width="36" height="28" rx="3" class="paper" /><text x="133" y="67" text-anchor="middle" class="t s">控え</text>
          </svg>
          <h3><b>4</b>書き込む</h3>
          <p>ブラウザに「変更を保存しますか」と出たら<strong>許可</strong>します。書く前のファイルは、控えとしてダウンロードに残ります。</p>
        </li>
        <li class="guide">
          <svg viewBox="0 0 160 96" aria-hidden="true">
            <rect x="22" y="10" width="116" height="76" rx="5" class="paper" /><rect x="22" y="10" width="116" height="15" rx="5" class="xl" />
            <text x="32" y="40" class="t s">18日</text><text x="128" y="40" text-anchor="end" class="t s">110,500</text>
            <text x="32" y="54" class="t s">19日</text><text x="128" y="54" text-anchor="end" class="t s">331,500</text>
            <path d="M28 60h104" class="line" />
            <text x="32" y="75" class="t s b">計</text><text x="128" y="75" text-anchor="end" class="t s b">442,000 ✓</text>
          </svg>
          <h3><b>5</b>Excel で開いて保存</h3>
          <p>開くと合計が計算し直されます。<strong>そのまま保存</strong>すれば終わりです。</p>
        </li>
      </ol>
      <p class="mt-3 text-gray-600">書き換えるのは「本社傭車」「帯広」などの日ごとの表の、台数 (自社・傭車)・売上・傭車費 (自社・計) と、「自社の車の売上も比べて書く」に印があるときは「本社」「佐賀」などの表の、売上・日計・営業所間・バルク車・家畜車だけです。合計などの式、書式、ほかのシートは変わりません。間違えたときは、ダウンロードにある控えのファイルで元に戻せます。</p>
      <p class="mt-2 text-gray-600"><strong>前の日を取り込み直すと</strong>、その日の数字が今の一番星の数字に置き換わります (足されません)。ほかの日は変わりません。一番星で日付を直した仕事があるときは、直す前の日と後の日の両方を選んでください。書き込んだ後は、上の「今の Excel と集計の差」で残りの違いを確かめられます。</p>
      <div class="mt-3 grid gap-3 md:grid-cols-2">
        <div class="border border-green-300 bg-green-50 rounded p-3">
          <h3 class="font-semibold text-green-900 mb-1">Excel をこう変えても大丈夫</h3>
          <ul class="list-disc pl-5 space-y-0.5">
            <li>シートの順番を変える、ほかのシートを足す・消す</li>
            <li>担当の列 (11 列のまとまり) を足す・入れ替える</li>
            <li>表の上に行を足す、色・罫線・列の幅を変える</li>
            <li>ファイルの名前や置き場所を変える (選び直すだけ)</li>
          </ul>
        </div>
        <div class="border border-amber-400 bg-amber-50 rounded p-3">
          <h3 class="font-semibold text-amber-900 mb-1">制限 (変えると書けなくなるもの)</h3>
          <ul class="list-disc pl-5 space-y-0.5">
            <li><strong>シートの名前</strong>: 本社傭車・佐賀傭車・諸富傭車・北九傭車・広島傭車・大阪傭車・宮崎傭車・釧路傭車・帯広</li>
            <li><strong>担当の名前の見出し</strong>: 一番星の担当と同じ名字にする</li>
            <li><strong>11 列の並び</strong>: 途中に列を足す・消す・入れ替えるのは不可。A 列は「日付」と 1〜31 のまま</li>
            <li>1 人を 2 つの列に分けて、両方に数字がある人 (山﨑3・山﨑5 など) には書けない</li>
            <li>1 つのファイルは 1 か月分。月は「売上実績」の B4 の日付で確かめる</li>
            <li>.xlsx だけ。パスワード付きや、だれかが Excel で開いているときは書けない</li>
            <li>パソコンの Chrome か Edge だけ</li>
          </ul>
          <p class="mt-2">書けない所は飛ばし、「この月で書けないもの」に理由を出します。</p>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.guide { border: 1px solid #e5e7eb; border-radius: 8px; padding: 10px; }
.guide svg { width: 100%; max-width: 220px; margin: 0 auto 8px; display: block; background: #f8fafc; border-radius: 6px; }
.guide h3 { font-weight: 600; margin-bottom: 4px; }
.guide h3 b { display: inline-flex; width: 22px; height: 22px; margin-right: 6px; border-radius: 50%; background: #2563eb; color: #fff; align-items: center; justify-content: center; font-size: 13px; }
.guide p { font-size: 13px; line-height: 1.6; color: #4b5563; }
.paper { fill: #fff; stroke: #94a3b8; }
.cell { fill: #fff; stroke: #cbd5e1; }
.on { fill: #2563eb; }
.red { fill: #fee2e2; stroke: #f87171; }
.folder { fill: #fde68a; stroke: #d97706; }
.xl { fill: #15803d; }
.line { stroke: #cbd5e1; }
.arrow { stroke: #475569; stroke-width: 2; fill: none; }
.t { font-size: 11px; fill: #1f2937; }
.s { font-size: 9px; }
.b { font-weight: 700; }
.w { fill: #fff; }
.g { fill: #94a3b8; }
.r { fill: #b91c1c; }
</style>
