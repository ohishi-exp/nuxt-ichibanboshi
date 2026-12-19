import type { HistoryEnv } from '../utils/yoshaHistory'

/** wrangler.toml の `[triggers] crons` から毎朝 7 時に呼ばれる */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('cloudflare:scheduled', ({ env, context }) => {
    context.waitUntil(runDaily(env as HistoryEnv, new Date()).then(
      r => console.log(`yosha daily: changed=${r.changed.map(c => c.month).join(',') || '-'} failed=${r.failed.join(',') || '-'} notifyFailed=${r.notifyFailed.length}`),
      e => console.error(`yosha daily: ${e instanceof Error ? e.message : 'error'}`),
    ))
    // 傭車の記録・通知と互いに影響しないように、別に走らせる
    context.waitUntil(runJishaDaily(env as HistoryEnv, new Date()).then(
      failed => console.log(`jisha daily: failed=${failed.join(',') || '-'}`),
      e => console.error(`jisha daily: ${e instanceof Error ? e.message : 'error'}`),
    ))
  })
})
